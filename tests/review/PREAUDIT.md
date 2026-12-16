# DSH Portal 预审报告（Pre-Audit）

**审查对象**：`docs/ARCHITECTURE.md`（DSH Portal 架构契约 v1）及其在 `android/`/`src/` 中的 scaffold 实现。
**审查方式**：只读取证（源码 + 只读 HTTP 探测 + 构建/测试复跑），不改任何源码、不重启服务、不触碰手机/原生设施。
**环境**：`ANDROID_HOME` 默认未设（构建时显式 `export ANDROID_HOME=/opt/android-sdk`）；DSH 服务 `deepseek-harness-official.service` 运行于 `127.0.0.1:3080`（`--trusted-host 100.92.178.83 --trusted-host 192.168.0.15 --trusted-host qianting-superserver.tailea7a0c.ts.net`）。

---

## 1. 主机/Origin 围栏 & SSH 隧道

### 1.1 围栏规则（已核实，可执行验证）

`packages/client/connection/src/api-request-trust.ts`（DSH 源码，176 行）：

- **Host 围栏**：`isTrustedApiRequest()` 要求 Host 头存在且可解析；`isLoopbackHostname`（含 `127.x`/`localhost`/`::1`/`[::]`/`0.0.0.0` 但不含 `0.0.0.0`? 实际 loopback 子集为 `isLoopback`）→ **loopback 主机名在任意端口通过**；`trustedHosts` 条目是**不带端口**的（仅 hostname，任意端口）或显式 `host:port`；绑定地址字面量（`bindHost`，如 `127.0.0.1`）在任意端口通过。`evil.example` → 403。
- **跨站围栏**：`sec-fetch-site: cross-site` → 直接 403。
- **Origin 围栏**：Origin 必须存在且与 Host 同一 authority（经 `isSameAuthorityOrigin`：scheme 仅 http/https，按 Origin 的 scheme 比对 Host，默认端口归一化）。`Origin: http://evil.example` 与 Host `127.0.0.1:3080` → 403。
- **读证据（实测，主实例 `127.0.0.1:3080`）**：
  - `Host: 127.0.0.1:3081` → **401**（通过围栏，未认证）— 端口不影响 loopback 判定 ✔
  - `Host: evil.example` → **403** ✔
  - `Host: 127.0.0.1:3080` → 401 ✔
  - `Host: 127.0.0.1:3080` + `Origin: http://evil.example` → 403 ✔
  - WebSocket `upgrade` 路径用同一 `authorize()`：`Host: 127.0.0.1:3081` + `Origin: http://127.0.0.1:3081` → **401**（通过围栏）；`Origin: http://evil.example` → **403**；`Host: evil.example` → **403** ✔（证据：`curl --max-time 10 -H 'Connection: Upgrade' ... /api/remote.mux`）

**结论 1.1**：纯 TCP 转发（隧道）+ Host 不变时，Origin 校验通过。隧道本地端口任意（只要 loopback）均通过 Host 围栏。App 的 WebView 加载 `http://127.0.0.1:<localPort>/`，相对请求经 `document.baseURI` 解析 → 同源 → 通过 Origin 围栏。**无任何端口绑定限制在围栏层面。**

### 1.2 Cookie 与“隧道本地端口必须等于远程端口”

`packages/host/authentication-token/src/browser-auth.ts` 与 `packages/client/remote-connection/src/remote-auth.ts` 确认：

- **Cookie 名称绑定 authority**（`dsh-auth-<base64url(sha256(authority))>`，authority 即请求的 Host 头 `host:port`（HTTP）或 origin）。两个用户空间的 credential secret、cookie 名称均不同。
- 鉴权检查时，服务器以当前请求 Host 头重算 authority 并查找同名 cookie。**同一 host 不同 port 的 cookie 互不匹配**。
- Cookie **本身**（浏览器/WebView 语义）按域名（`127.0.0.1`）发送、不含端口，但**服务器按 authority 名查 cookie** → 跨端口复用无效。

**结论 1.2**：契约“隧道本地端口必须等于远程端口”在**围栏层面不是必需**（任何 loopback 端口都通过围栏），但在**Cookie 稳定性层面是事实上必需的**：若 `localPort=0`（自动分配），每次隧道启动端口变化 → authority 变化 → 登录 cookie 失效 → 每次重启隧道都必须重新登录。且 QR 票据流（`handleLogin`）要求 `${root.protocol}//${host}` === root.host，严格限制本地端口必须等于远程端口。App 默认 `localPort = 默认同远程端口（3080）`（src/state/types.ts:50）是正确选择，但 `0 = 自动` 这条语义应在契约中明确标注并在 UI/文档中警告“自动端口会失去 Cookie 持久性”。

### 1.3 隧道端点约束

`SshTunnelCore.kt:240-250`：`ServerSocket(localPort, 50, InetAddress.getByName("127.0.0.1"))` — **只绑定 127.0.0.1**，符合契约 §3.2。转发目标来自 `config.remoteHost`（契约默认 `127.0.0.1`），未做任何强制 loopback 限制，仅是默认值。
- **建议**：在契约 §3.2 中明确要求 `remoteHost` 必须为 loopback（或至少要求 UI 警告非 loopback 目标），否则隧道可成为跳板（SSH 端口转发可达远程主机上任意地址）。App 约束 `remoteHost` 为必填非空（validateConfig），但对非 loopback 值无校验。

---

## 2. 登录流程（`/?token=` 交换）

### 2.1 交换路径（已核实）

- 服务端 `authentication-token` 插件：`processLaunchToken()`（进程级，仅内存、仅存一次）生成 32 字节 base64url 的 launch token（`TOKEN_QUERY='token'`）。
- Web 入口（`authenticatedUrl()`）把 launch token 拼进 entry-url：`http://<advertised>/?token=<token>`。
- GET `/?token=X`（恰好一个 token）→ `authorizeIndex()` → 验证 `tokenMatches`（timing-safe sha256 比较）→ 颁发 `dsh-auth-<hash>` cookie（Max-Age=`cookieMaxAgeDays` 默认 30 天，`Path=/`，`HttpOnly`，`SameSite=Strict`，HTTPS 时加 `Secure`）→ **303 跳转 `./`** → 索引页。
- 任何其他（无 token）GET `/` → 最小 401 响应。
- 匿名登录页（`login-page.ts`）由 root 路由渲染（`remote-connection/src/index.ts` `readRoot()`）：`tokenLoginEnabled = tokenLoginUrl(getAdvertisedUrl()) !== undefined` → 对 loopback 部署此值非 undefined，故**token form 会渲染**，且通过清 `history.replaceState` 去除 token；form 提交时用 JS fetch 到 `form.action?token=<token>`（redirect follow）→ 303 → `location.replace('./')`。
- **Launch token 不是一次性的**（process-lifetime 持久、不消费、不落盘）。契约 §7/§9 描述为“一次性登录链接”，与实现不符（每次 GET 都可再颁发 cookie）。

### 2.2 Cookie 持久性与 WebView

- `react-native-webview@13.12.5`（Android oldarch）使用系统 Chromium cookie store；`sharedCookiesEnabled` 仅 iOS（HTTPCookieStorage）有效，Android 不受该 prop 影响。
- Cookie 由 WebView 写入 App 私有存储（`app_webview` 目录），**重启 App 后保留**（除非用户清 App 数据或调用 `clearHistory()`）；cookie 以 `http://127.0.0.1:<port>/` 加载时自动发送。
- WebView 不通过 App 级设置调用设置/清除 cookie（react-native-webview 无 `setCookie` API）。App **不清除 Cookie**，这与契约 §8「WebView 需自行完成该登录页流程并持久化 Cookie」一致。
- **注意**：App 没有独立的“已登录”检测/注销路径；用户登录态由服务端 cookie 决定。`WebView → 登录页` 流程对未登录用户正常工作（401 + 登录页渲染）。

### 2.3 QR 登录票据（loopback 部署不可用）

`remote-connection/src/index.ts` `deployment()`（索引 295-310）：对默认 advertised URL `http://127.0.0.1:3080`，hostname 以 `127.` 开头且 isIPv4 → `{ availability: 'unreachable-host', loginUrlAllowed }` → `create()`（QR ticket 创建）**抛 `RemoteError('remote-connection/unavailable')`**；QR 登录流不可用。Token 登录路径不受影响（token form 正常渲染）。
— 契约 §9 最后一行提到的“读取 `RemoteBrowserAuth` 的 credential secret 铸造 browser-session cookie → 调用登录票据接口”**对本 loopback 部署不可行**（QR 接口根本无法创建票据；`RemoteBrowserAuth` 是 QR 流专用，不被 token 流使用）。详见 §5。

### 2.4 Token 泄露面

`/?token=...` 每次请求都带 token 在 Query 中；登录页清除 URL 但原始链接可能被存入浏览器/WebView history 或服务器 access log。DSH 服务本身记录 entry-url（含 token）到**日志/控制台**（entry-url emission）。契约 §9/E2E 证据应包含“DSH 访问日志”时，必须明确排除或脱敏包含 launch token 的 URL。

---

## 3. 安全：TOFU / Keystore / 日志 / WebView / 明文 HTTP / Loopback 转发

### 3.1 TOFU（已核实，与契约有偏差）

- 核心：`TofuHostKeyRepository.check()` 比对公钥**原文**（`HostKeyInfos.base64Of(key)`），`OK`/`CHANGED`（不是指纹比较）✔，符合契约 §6。
- `HostKeyStore`（SharedPreferences，键 `host:port`）按 host:port 固定 ✔。
- **偏差（重要）**：App 层（`src/lib/connect.ts:96-111`）指纹不匹配时**不硬失败**，而是弹 `confirmMismatch` 对话框，确认后 `forgetHostKey` + `trustHostKey`（重新钉住）。契约 §3.4/§6/DoD#4 明确要求“已固定后指纹变化必须硬失败（`HOST_KEY_MISMATCH`）”。App 未在任何路径上返回 `HOST_KEY_MISMATCH`（仅 core 的 JSch 层 `CHANGED` → 本地连接失败，但 JS 侧未把它映射为 HostKeyMismatch，只是以 `CANCELLED`/错误退出）。**契约漂移。** 建议：mismatch 时直接返回 `{ok:false, code:'HOST_KEY_MISMATCH'}`，不提示“是否信任新密钥”；首次 trust（TOFU）保持现状。

### 3.2 Keystore AES-GCM（已核实）

`SecureVault.kt`：单一非导出 256-bit AES-GCM key（固定 alias `dsh_portal_secret_key.v1`，AndroidKeyStore），随机 IV 12 字节，`AES/GCM/NoPadding`，加密后 payload = base64(iv + ciphertext)，存储于 SharedPreferences（加密 blob）。`getOrCreateKey()` 未设 `setKeyValidity`/`setUserAuthenticationRequired`，默认即非导出，密钥仅用于 encrypt/decrypt（`PURPOSE_ENCRYPT | PURPOSE_DECRYPT`）。✔ 与契约 §3.3 一致。
- 注意：`deleted before prune` —— `setSecret` 覆盖写入；删除密钥（`deleteSecret`）返回 existed 布尔供调用方判断。

### 3.3 日志与崩溃信息

`TunnelErrors.kt::classify()` 在错误信息构建时调用 `scrub(error, secrets)`，secrets = `config.password/privateKey/passphrase` 过滤非空；非空秘密被替换成 `***`（未观察到明文落盘路径）。`shortMessage()` 截断并扁平化。✔ 契约 §3.3 一致。
- 注意：`errors.ts::normalizeError()` 对已知 Error 只透传 `.message` 原文到 UI；若 JSch 异常消息中包含秘密（如私钥内容），scrub 依赖 `shortMessage()` 截断长度，被截断的边界可能保留秘密的前半段（>N 字符秘密仍会泄露）。未实测触发，标为 Low 风险。

### 3.4 WebView 配置（已核实）

`BrowseScreen.tsx` WebView props：`javaScriptEnabled`、`domStorageEnabled`、`sharedCookiesEnabled`（仅在 iOS 生效，Android 无操作）、`thirdPartyCookiesEnabled={false}`、`allowFileAccess={false}`、`allowUniversalAccessFromFileURLs={false}`、`setSupportMultipleWindows={false}`、`javaScriptCanOpenWindowsAutomatically={false}`。`allowFileAccess=false` 原样生效。✔
- **未设置**：`mixedContentMode`（Android 14+ 默认 STRICT — 页面内 `http://` 子资源会被拦截；DSH 页面自身是 `http://127.0.0.1`，已是同源/明文，混合内容不会触发）。
- `onShouldStartLoadWithRequest` 只允许 `http/https`（`isAllowedNavigationUrl`），**不限制域名**。契约 §8 要求“仅允许 http/https 导航” ✔，但不禁止离开服务器主机（如跳转到外部 `https://example.com`）。建议契约明确“WebView 仅导航到服务器 authority”或至少 UI 加提示。

### 3.5 明文 HTTP 边界

DSH 默认 bind `127.0.0.1`，`http://` 明文传输在身份边界内（loopback）或通过 SSH 端口转发。远程直连模式（`direct.host = 100.92.178.83:3080`）经明文 HTTP 传输 Cookie + 凭据，且 Host 围栏**不校验证书**。契约未要求 TLS。
- 风险：直连模式 + 非loopback host（`100.92.178.83`）下 Cookie 流经明文 HTTP —— Tailscale 加密隧道可缓解（实测截图确认无 HTTPS）。建议契约标注“直连模式仅限 loopback / Tailscale 等加密传输”，或要求注入 HTTPS，至少加一条校验。

### 3.6 隧道只监听 127.0.0.1（已核实）

契约 §3.2 ✔（代码：`ServerSocket(..., InetAddress.getByName("127.0.0.1"))`，`SshTunnelCore.kt:242`）。**不监听 0.0.0.0**。
- 转发目标（`remoteHost`）**不强制 loopback**（仅是默认值 127.0.0.1）。建议契约 §3.2 明确“remoteHost 必须为 loopback”。

---

## 4. 构建可行性

### 4.1 工具链（已复跑）

- JDK 17（`/usr/bin/java`，OpenJDK 17.0.21.1+2）✔（契约 §9 要求 JDK 17）
- ANDROID_HOME 未设默认（需 `export ANDROID_HOME=/opt/android-sdk`）✔（契约 §9）
- `/opt/android-sdk/` 安装了 `platforms/android-35` 和 `android-37.0`，`build-tools/34.0.0/35.0.0/37.0.0` ✔（contract §4: compileSdk 35 / buildTools 35.0.0 可用）
- `RN 0.76.9 + newArchEnabled=false + Hermes` ✔（gradle.properties）
- `react-native-webview@13.12.5` ✔（package.json）— oldarch 兼容性 ✔（`android/oldarch/` 路径存在）
- `compileSdk 35 / buildTools 35.0.0 / targetSdk 34 / minSdk 24` ✔（`android/build.gradle`、`android/app/build.gradle`）— `initialize` 检查通过（通过 aapt2 badging：minSdk 24, targetSdk 34, compileSdk 35）
- Kotlin 1.9.25，NDK 26.1.10909125（未实际用 NDK）
- JSch 0.2.20（pure Java，`implementation("com.github.mwiede:jsch:0.2.20")`）✔
- 构建产物：`android/app/build/outputs/apk/release/app-release.apk`（28,118,353 字节，16:52 构建）
- 签名：v2 scheme，debug.keystore（v1/v3/v4 均未验证 — 仅 v2）— 契约允许 test-only debug 签名 ✔
- **Jest 96/96 通过；`tsc --noEmit` 通过；Release APK 构建成功** ✔

### 4.2 JSch 0.2.20 算法支持（已核实）

`com/jcraft/jsch/jce/` 目录含 `AES128CTR`/`AES256CTR`/`AES128CBC`/`AES256CBC`/`AES128GCM`/`AES256GCM`/`AESGCM` 全部（pure Java）✔
- Ed25519：`KeyPairEd25519` + `SignatureEd25519` + `SignatureEd448` 存在 ✔（但 `SignatureEd25519` 抛 `UnsupportedOperationException`："SignatureEd25519 requires Java15+" —— 在 Android 上**Ed25519 签名不可用**，但 ssh-ed25519 作为**公钥类型**（host key 验证）通常能工作 — JSch 默认 Ed25519 host key 走 raw SSH-ASN.1 解析，不进入签名路径。**注意**：若需要用 Ed25519 客户端签名（私钥认证），JSch 0.2.20 在 Android API 24+ 上**不支持**（JVM 15+ 才能）。契约未对此做明确要求（SSH 密码/RSA 私钥流程）。
- RSA-SHA2-256/512：`rsa-sha2-256`/`rsa-sha2-512` 在 JSch `public_key` 列表中 ✔
- AES-GCM 在 JSch 0.2.20 中**作为算法编码支持**（AES128GCM/AES256GCM）但 JSch 是 SSH2 客户端，**默认不主动选择 GCM**（服务器算法协商决定）。RSA 私钥认证（契约 `authType: 'key'`）走 `KeyPair` + `JSch.addIdentity()`，`KeyPairRSA` 与 RSA-SHA2 大规模可用 ✔

### 4.3 与契约的具体偏差

- 契约 §4 明确 `buildTools 35.0.0`，`build-tools/35.0.0` 未在 `/opt/android-sdk/build-tools` 中验证 — 实测目录存在 `34.0.0`/`35.0.0`/`37.0.0`，✔
- Android 17 真机（arm64/SDK 37）与 `targetSdk 34`：APK 安装正常（targetSdk 34 不阻塞 Android 17）✔；但 Android 17 实际运行中即将要求 targetSdk 36+（Play Store policy），测试-only 直接安装无障碍

---

## 5. E2E 防假阳性

### 5.1 Login 票据自动化路径（契约 §9 描述）

契约 §9 最终句："E2E 需要有效登录票据时，允许用服务器侧工具（读取 `RemoteBrowserAuth` 的 credential secret 并按其 HMAC 格式铸造 browser-session cookie，再用它调用登录票据接口）生成一次性登录链接；不得修改 DSH 源码。"

实际情况（已核实）：
- `RemoteBrowserAuth`（`dsh-remote-` cookie）对应 QR 票据流；QR 票据流在 loopback 部署下**连创建都抛错**（`remote-connection/unavailable`）。
- QR 票据的“调用登录票据接口”实际是匿名 POST `/?login=qr`（无 cookie 校验），服务端 `handleLogin()` 验证 `Host === root.host`（对应 root.advertisedUrl），**cookie 是给调用者返回**，不是给调用接口的鉴权。
- 契约 §7 描述的**实际可行** E2E 登录路径是 token 流（token-form）+ 服务器侧铸造 `dsh-auth-<sha256(authority)>` cookie（从 `client-connection/browser-session`  secret 计算）。在 E2E 环境下（第二实例 `127.0.0.1:<port>`），token 流对 loopback 可用 ✔
- 建议契约 §9 改成“E2E 用服务器侧工具铸造 `dsh-auth-` cookie（`client-connection/browser-session` secret 的 HMAC-SHA256 格式，authority = 实际 WebView 访问 authority），再把 cookie 注入 WebView（通过 `http://127.0.0.1:<localPort>/` 加载或 URL 注入）”；`RemoteBrowserAuth`/QR 描述应明确为**不适用于** loopback 部署。

### 5.2 E2E 防假阳性校验

契约 §9/§10 的验收条件（截图、uiautomator dump、device `ss -tlnp`、server `ss -tnp`、DSH 访问日志、构建日志）+ “不影响手机”（无 VpnService/前台服务/wakelock；隧道断开后无残留监听；App 后台后隧道停止；测试完停止 App 并保留普通安装）。
- **风险**：截图和 `ss -tlnp` 都是**证据存在**的手段，不是**断言**的手段。建议契约 §10 增加：`ss -tlnp | grep` 该端口的**否定断言**（断开后无残留监听），以及 `adb shell ps`/`dumpsys package` 检查无残留前台服务。
- **手机日常不受影响的验证**：`pm list packages`/`dumpsys power`（确认无 wakelock）→ 建议加入 §10 验收的显式步骤。

### 5.3 第二实例部署

契约 §9 写第二实例 `--host 100.92.178.83 --port 8081 --no-open`（DSH_HOME=/tmp/dsh-e2e）。实测：
- 端口 8081 被 `python3`（PID 3320358）占用（0.0.0.0，200 OK）——契约的 8081 分配**与现实冲突**（teardown.sh 注释也承认 8081 是未知用途占用）。
- 已存在的第二实例实际绑定 100.92.178.83:8088（`dsh --profile web --host 100.92.178.83 --port 8088 --no-open`）——这是实际用法。
- 建议契约 §9 改为 **8088**（或选未占用端口），并明确 `DSH_HOME=/tmp/dsh-e2e` 的实例由 E2E 严格控制。

---

## 6. 契约矛盾 / 遗漏汇总

| # | 位置 | 问题 | 严重度 | 建议 |
|---|------|------|--------|------|
| C1 | §9/§10 | E2E 端口 8081 与现实占用冲突（python3/200 OK）；实际用 8088 | 中 | 契约改 8088 或选未占用端口 |
| C2 | §9 最终句 | `RemoteBrowserAuth` cookie 铸造 + “调用登录票据接口”对 loopback 部署无法工作（QR 流 `create()` 抛错） | 高 | 改用 token 流铸造 `dsh-auth-` cookie |
| C3 | §6/DoD#4 | 契约要求 TOFU mismatch 硬失败；App 实为“确认后重新钉住” | 中 | 改为硬失败（HOST_KEY_MISMATCH），不提示重钉 |
| C4 | §7 状态契约 | `localPort` 默认语义："默认同远程端口；0=自动" —— 但零=自动破坏 cookie 持久性 | 中 | 契约明确 "0 不建议作为默认值；默认必须固定远程端口" |
| C5 | §3.2 | 契约要求 remoteHost 默认 127.0.0.1，但未限制非 loopback | 低 | 契约明确 remoteHost 必须为 loopback |
| C6 | §9/§10 | E2E 日志/凭据约束："读取 `RemoteBrowserAuth` credential secret" 暗含读取 `~/.dsh/.credentials.yaml`，契约未规定该 secret 如何保管/清除 | 低 | 契约 §9 增加 "secret 仅本机 E2E 使用，不得入 Git" |
| C7 | §8 | isAllowedNavigationUrl 仅限制 http/https，不限制域名 — 契约未禁止离开服务器 | 低 | 契约明确导航仅允许服务器 authority |
| C8 | §7 | 契约未明确 launch token 与“一次性”语义（实际 process-lifetime 可复用） | 低 | 契约改成“传输中的一次性动作”而非“一次性令牌” |

---

## 7. 结论

**PREAUDIT: BLOCKING**

唯一阻塞项（**C2 / C1**）：契约 §9 的 E2E 登录自动化路径与实现不符（QR 流 loopback 不可用；E2E 端口 8081 已被占用）。修正文档描述或实现后再视为 OK。

其他项（C3 硬失败 TOFU、C4/C5 局部约束强化、C6/C7/C8 契约澄清）均为非阻塞建议，但需在 E2E 准备阶段处理。

**注意**：本文档不修改 DSH 源码或手机状态。
