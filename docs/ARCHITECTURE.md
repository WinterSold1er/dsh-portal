# DSH Portal 架构契约（v1，Lead 所有，禁止其他成员修改）

## 1. 目标

Android App（React Native）作为部署在服务器上的 DSH 的**纯呈现客户端**：

- 用户填写服务器地址 + 端口即可访问；
- 可选开启内置 SSH 隧道，开启后所有 WebView 流量走 SSH 本地端口转发；
- DSH 界面（含登录页）由服务端渲染，App 只做 WebView 呈现 + 连接管理；
- 在 tailscale 设备 `oneplus-pjz110` 上做端到端测试，**不得影响手机日常使用**。

## 2. 已核实的环境事实（不要重复踩坑）

| 项 | 事实 |
|---|---|
| 仓库 | `/home/csy/Code/Github/dsh-portal`，git 空仓库（只有 README.md / CLAUDE.md / 配置目录） |
| JS 工具链 | Node 26.13.1，pnpm 11.7.0 |
| JDK | OpenJDK 17（`java -version` 17.0.21） |
| Android SDK | `/opt/android-sdk`，已装 platform-37 / build-tools-37；`sdkmanager` 在 `/opt/android-sdk/tools/bin`；`ANDROID_HOME` **未设置**，构建时 `export ANDROID_HOME=/opt/android-sdk` |
| 网络 | npm registry 可用；repo1.maven.org 可用；dl.google.com 慢(~7s)但可用；maven.aliyun.com 镜像快 |
| 宿主 | 40 核 / 188G 内存；`deepseek-harness-official.service` 正在运行（**本会话宿主，严禁重启/停止**） |
| DSH 实例 | 监听 `127.0.0.1:3080`；未登录请求返回 401 登录页；Host 必须 loopback 或 bind/trusted authority，否则 403 |
| DSH 认证 | 浏览器 Cookie 认证（`RemoteBrowserAuth`，HMAC 签名，payload 含 `authority`），首次通过「Settings → Remote connection」的登录链接 `/?token=...` 换取 Cookie。WebView 需自行完成该登录页流程并持久化 Cookie |
| 手机 | `ssh root@oneplus-pjz110` 可 root 登录（KernelSU），arm64-v8a，Android 17 / SDK 37 |
| 模拟器 | `adb -s 127.0.0.1:5555`，redroid x86_64 Android 11，WebView 125，可访问宿主 tailscale IP |
| 服务器 SSH | `csy@100.92.178.83:22`，`PasswordAuthentication yes`，本机 `sudo` 免密可用 |
| tailscale | 本机 100.92.178.83；手机 100.124.191.2（在线） |

## 3. 硬性安全与不干扰约束

1. App 申请 `INTERNET`（可选 `ACCESS_NETWORK_STATE`）；`POST_NOTIFICATIONS` 为既有声明（commit 0fc6bec，用于让外部以本 App 身份投递的通知不被 Android 13+ 拦截）；v20 通知读取未新增权限。**禁止** `VpnService`、前台 Service、`BOOT_COMPLETED`、`WAKE_LOCK`、无障碍服务、默认应用替换。
2. SSH 隧道只监听 `127.0.0.1`，绝不监听 `0.0.0.0`；转发目标 `remoteHost` 仅允许 loopback（`127.0.0.1` / `::1` / `localhost`），App 不提供任意主机转发（原生侧校验，非 loopback 一律 `INVALID_CONFIG`）。App **完全进入后台**（最后一个 Activity `onStop`，不是 `onPause`/`inactive`）必须立即停止隧道并释放端口；该逻辑必须由**原生生命周期**实现（Android 后台会挂起 JS 定时器），不得依赖 JS `setTimeout`。JS 回到前台时用 `getStatus()` 校正 UI。App 销毁必须释放端口。
3. 秘密（SSH 密码 / 私钥 / passphrase）不得明文落盘、不得写入日志与崩溃信息；只有用户显式勾选"记住"才用 Android Keystore AES-GCM 加密保存。
4. SSH 主机密钥必须 TOFU 固定：首次连接展示 SHA256 指纹并请求确认；已固定后指纹变化默认硬失败（`HOST_KEY_MISMATCH`），**禁止** `StrictHostKeyChecking=no` 或静默接受。唯一例外：用户在明确高危提示下**两次确认**「忘记并重新信任」后重新走 TOFU 并重钉；该路径必须显式、可审计，绝不能自动重钉。
5. 不得修改手机系统分区/系统设置/已装应用；E2E 只安装普通 data app；测试结束停止 App、关闭隧道；删除临时服务器测试账号与临时密钥。
6. 不得重启 DSH 宿主服务；如测试需要第二个 DSH 实例，使用独立 `DSH_HOME` 与独立端口。

## 4. 技术选型（锁定，不要擅自升级）

- React Native **0.76.9**，`newArchEnabled=false`，Hermes。
- `react-native-webview@13.12.5`（兼容旧架构）。
- Android：`compileSdk 35`、`buildTools 35.0.0`、`targetSdk 34`、`minSdk 24`；ABI `arm64-v8a` + `x86_64`。
- 包名 `com.wintersold1er.dshportal`；应用名「DSH 门户」。
- Release 变体暂用 debug keystore 签名（仅测试用，文档注明）。
- SSH 客户端：`com.github.mwiede:jsch:0.2.20`（纯 Java，支持端口转发；如需 Ed25519 内部实现不足再加 BouncyCastle，先不加）。
- 秘密存储：Android Keystore + AES/GCM/NoPadding 自行实现，不引入额外依赖。
- 不引入 AsyncStorage / MMKV / keychain 等额外原生依赖；配置持久化走本模块的 `saveState/loadState`。
- JS 用 TypeScript + Jest（`preset: react-native`，`ts-jest` 或 babel-jest 按模板能力选最简方案）。

## 5. 文件归属（互斥写范围）

| 成员 | 写范围 |
|---|---|
| scaffold | `package.json`、`pnpm-lock.yaml`、`app.json`、`babel.config.js`、`metro.config.js`、`tsconfig.json`、`jest.config.js`、`.gitignore`、`index.js`、`android/**`（含 `MainActivity.kt`、`MainApplication.kt`、gradle 文件、Manifest）、`docs/BUILD-NOTES.md`、`src/App.tsx` 占位 |
| tunnel-native | `android/app/src/main/java/com/wintersold1er/dshportal/tunnel/**`、`android/app/src/test/java/com/wintersold1er/dshportal/tunnel/**`、`tests/tunnel/**` |
| app-js | `src/**`（覆盖占位）、`__tests__/**` |
| e2e | `tests/e2e/**` |
| reviewer | `tests/review/**`（只写报告，不改源码） |
| lead | `docs/ARCHITECTURE.md` |

跨范围改动必须先报告 Lead，由 Lead 协调，不得直接改别人文件。

## 6. 原生桥接契约（tunnel-native 实现；app-js 只按此调用）

- 模块名：`DSHTunnel`（`NativeModules.DSHTunnel`）
- 事件名：`DSHTunnelStatusChanged`（通过 `new NativeEventEmitter(NativeModules.DSHTunnel)` 订阅）
- Kotlin 包：`com.wintersold1er.dshportal.tunnel`；`SshTunnelPackage` 由 scaffold 在 `MainApplication.kt` 中注册。

### 方法

```ts
probeHostKey({ sshHost: string, sshPort: number }):
  Promise<{ algorithm: string, fingerprintSha256: string, publicKeyBase64: string }>

trustHostKey({ sshHost, sshPort, algorithm, publicKeyBase64 }): Promise<void>
forgetHostKey({ sshHost, sshPort }): Promise<void>
getTrustedHostKey({ sshHost, sshPort }):
  Promise<{ algorithm, fingerprintSha256, publicKeyBase64 } | null>

start({
  sshHost, sshPort, sshUser,
  authType: 'password' | 'key',
  password?: string,
  privateKey?: string,       // OpenSSH/PEM 文本
  passphrase?: string,
  remoteHost: string,        // 默认 '127.0.0.1'
  remotePort: number,
  localPort: number,         // 0 = 让系统分配；>0 = 固定端口
  connectTimeoutMs?: number,
}): Promise<TunnelStatus>

stop(): Promise<TunnelStatus>
getStatus(): Promise<TunnelStatus>

saveState(json: string): Promise<void>   // 非秘密配置，SharedPreferences
loadState(): Promise<string | null>
setSecret(key: string, value: string): Promise<void>
getSecret(key: string): Promise<string | null>
deleteSecret(key: string): Promise<void>
```

### 类型

```ts
type TunnelStatus = {
  state: 'idle' | 'connecting' | 'connected' | 'error'
  localPort: number | null
  sshHost: string
  sshPort: number
  remoteHost: string
  remotePort: number
  hostKeyFingerprint?: string
  errorCode?: string
  errorMessage?: string
}
```

错误码固定集合：`HOST_KEY_UNKNOWN | HOST_KEY_MISMATCH | AUTH_FAILED | SSH_UNREACHABLE | FORWARD_FAILED | INVALID_CONFIG | CANCELLED | INTERNAL`。Promise reject 的 `code` 字段必须是其中之一，`message` 为人可读（可带原始原因，但不含秘密）。

### 行为要求

- `start` 幂等：已连接且配置相同直接返回 `connected`；配置变化先 `stop` 再连。
- `localPort=0` 时用 `ServerSocket(0)` 语义分配并把实际端口写回 `status.localPort`。
- 只绑定 `127.0.0.1`；每个入站连接建立一条 `direct-tcpip` channel，双向拷贝，任一方向 EOF 关闭；channel/session 异常要上报 `FORWARD_FAILED` 并清理。
- `stop` 必须：关闭监听 socket、关闭所有转发连接、断开 SSH session、取消重连、把状态置 `idle`，重复调用安全。
- 连接失败/断开时状态置 `error` 并带 errorCode；`start` 内只有一次连接尝试，原生层不做自动重试。自动重连由 JS 层实现（见第 12 节），必须有界、可取消，且只在应用前台与隧道浏览页生效。
- `probeHostKey` 不认证，仅取主机公钥；指纹格式 `SHA256:<base64 无填充>`（OpenSSH 风格）。
- TOFU 存储按 `host:port` 键保存 `{algorithm, publicKeyBase64}`；比对用公钥原文，不用指纹。

## 7. JS 状态契约（app-js）

持久化（`saveState`/`loadState`，键内容自定，建议 `portal.state.v1`）：

```ts
type PortalState = {
  version: 1
  direct: { host: string, port: number }        // 默认空/3080
  tunnel: {
    enabled: boolean
    sshHost: string
    sshPort: number            // 22
    sshUser: string
    authType: 'password' | 'key'
    remoteHost: string         // '127.0.0.1'
    remotePort: number         // 默认同 direct.port
    localPort: number          // 默认同 remotePort（Cookie authority 稳定）；0=自动分配，不推荐，UI 需提示会因端口漂移导致需重新登录
  }
  rememberSecrets: boolean
  textZoom: number             // 100
}
```

秘密键：`secret.ssh.password`、`secret.ssh.privateKey`、`secret.ssh.passphrase`。仅当 `rememberSecrets` 为 true 时写入；否则只保留在内存。读取失败/不存在要优雅处理。

URL 规则：
- 隧道开启：`http://127.0.0.1:${status.localPort}/`
- 直连：`http://${formatHost(host)}:${port}/`（IPv6 加方括号）

## 8. UI 流程（app-js）

1. **连接页**：服务器地址/端口、`通过 SSH 隧道` Switch、SSH 主机/端口/用户名/认证方式、密码或私钥输入、`记住秘密` 勾选、高级项（远程主机/端口、本地端口、文字缩放）；按钮「连接」「测试 SSH（probeHostKey）」；字段级校验与中文错误提示。
2. 首次连接某 SSH 主机：弹出指纹确认对话框（显示 `SHA256:...`），用户确认后 `trustHostKey` 再 `start`；指纹不匹配时只允许「忘记并重新信任」并强提示风险。
3. **浏览页**：全屏 WebView（`javaScriptEnabled`、`domStorageEnabled`、cookie 持久化，`allowFileAccess=false`、`allowUniversalAccessFromFileURLs=false`、`setSupportMultipleWindows(false)`）；导航只允许 http/https 且**同 origin**（当前服务器 authority），外部链接交给系统浏览器；顶部细状态条显示隧道状态/本地端口 + 「设置」「重载」「断开」；**HTTP 状态错误（含 401/403/5xx）不得隐藏 WebView**——响应体原样呈现（DSH 登录页就是 401+HTML）；仅主文档网络层错误（`onError`）显示中文错误页与重试，子资源错误忽略。
4. Android 返回键：WebView 可后退则后退，否则二次确认退出连接页。
5. 隧道停止由**原生**在 App 完全进入后台（最后一个 Activity onStop）时执行；JS 不再用 `setTimeout` 停隧道。回到前台时调用 `getStatus()` 校正状态，停在浏览页且隧道已断开时提示「隧道已断开，点击重连」。
6. 兼容暗色模式；不锁横竖屏；输入框可滚动可达。

## 9. 构建与 E2E

- 构建：`export ANDROID_HOME=/opt/android-sdk && pnpm install && (cd android && ./gradlew assembleRelease)`；产物 `android/app/build/outputs/apk/release/app-release.apk`。
- **E2E 必须用 release APK**（debug APK 依赖 Metro，在手机上不可用）。
- E2E 设备：redroid（`adb -s 127.0.0.1:5555`，x86_64，快速回归）+ 真机 `root@oneplus-pjz110`（arm64，最终验收）。
- 直连模式 E2E：用独立 `DSH_HOME=/tmp/dsh-e2e` 启动第二实例 `--host 100.92.178.83 --port 8088 --no-open`（绝不影响 3080 主实例；8081 被无关进程占用，不要动它）。
- 隧道模式 E2E：手机/模拟器 → SSH → `127.0.0.1:3080` 主实例。测试凭据用临时系统账号（sudo 创建，测试后删除）。
- DSH 登录：WebView 中加载服务端登录页（401 + HTML，App 必须原样呈现）。E2E 自动化路径（已实测）：服务器侧读取 `client-connection/browser-session` credential secret，按 `RemoteBrowserAuth` 的 HMAC-SHA256 格式为 **origin authority**（如 `127.0.0.1:3080`）铸造 `dsh-auth-<sha256(authority)>` cookie；再带该 cookie 调 `remoteConnection/loginUrl`（method `remoteConnection/loginUrl`，payload `{"args":{}}`）取得 token 链接，在 WebView 登录页粘贴完成登录。QR 路径在 loopback 部署下不可用。secret/token 仅本机 E2E 使用，不入 Git、不打印。不得修改 DSH 源码。
- 证据：截图、`uiautomator dump`、设备端 `ss -tlnp`、服务器端 `ss -tnp`、DSH 访问日志、构建日志；保存在 `tests/e2e/evidence/`。
- 不干扰验收：手机上无 VpnService/前台服务/wakelock；隧道断开后无残留监听端口；App 后台后隧道停止；测试完停止 App 并保留普通安装（报告卸载命令）。

## 10. Definition of Done

1. `assembleRelease` 成功，APK 可安装于 Android 11（x86_64）与 Android 17（arm64）。
2. 连接页可配置地址/端口；直连模式能加载服务端渲染页面（登录页或 DSH UI）。
3. 开启 SSH 隧道后，WebView 通过 `127.0.0.1:<localPort>` 加载 DSH，服务端可见来自 SSH 的转发流量；关闭后隧道端口释放。
4. 主机密钥 TOFU 生效：首次弹指纹确认；篡改后 `HOST_KEY_MISMATCH`；错误密码 `AUTH_FAILED`；不可达 `SSH_UNREACHABLE`。
5. Jest 单测 + Kotlin 单测/集成测试通过；reviewer 独立复跑通过并给出 APPROVE。
6. 真机 E2E 报告齐全，且不干扰手机日常使用（证据 + 清理脚本）。

## 11. v2 变更（2026-12-02，Lead 定稿）

用户要求：SSH 改用**密钥认证**；未连接时 App 展示**自己的公钥**并提供**复制按钮**；由外部把公钥加入服务器 `authorized_keys`；SSH 传输优先用 **OpenSSH**（系统自带可复用，否则打包）；WebView 用系统 WebView。

1. **认证默认 `key`**：App 首次使用生成 Ed25519 密钥对（`ssh-keygen -t ed25519 -N "" -C "dsh-portal"`），私钥存 `filesDir/ssh/id_ed25519`（0600），公钥为 `id_ed25519.pub`。密码认证保留为可选项。
2. **公钥展示**：连接页在未连接时显示「本机公钥」全文 + `复制` 按钮（原生 Clipboard）。公钥需由用户/运维加入服务器 `~/.ssh/authorized_keys`（建议 `restrict,port-forwarding,permitopen="127.0.0.1:3080"`）。
3. **OpenSSH 后端**（优先）：定位顺序 = `nativeLibraryDir/libdshssh.so`（未来打包）→ `/system/usr/libexec/ssh-core/ssh` → `/system/bin/ssh`；`ssh-keygen` 同理。可用则用子进程建隧道：
   `ssh -N -p <port> -i <key> -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=<filesDir/ssh/known_hosts> -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -L 127.0.0.1:<localPort>:<remoteHost>:<remotePort> <user>@<host>`
   - 主机密钥继续用现有 TOFU：`probeHostKey`（JSch 探测）→ 用户确认 → 将 pin 写成 known_hosts 行；OpenSSH 用 `StrictHostKeyChecking=yes`，不匹配即 `HOST_KEY_MISMATCH`。
   - 进程退出/错误映射：`Permission denied (publickey)`→`AUTH_FAILED`；`Address already in use`→`FORWARD_FAILED`；连接失败→`SSH_UNREACHABLE`；其余→`INTERNAL`（stderr 截断、脱敏）。
   - OpenSSH 不可用时回退现有 JSch 实现（密码/RSA/ECDSA 私钥）。
4. **新增原生方法**：
   - `ensureKey(): Promise<{ publicKey: string, fingerprintSha256: string, algorithm: string, keyPath: string }>`
   - `getPublicKey(): Promise<string | null>` / `regenerateKey(): Promise<{...}>`
   - `copyToClipboard(text: string): Promise<void>`
   - `start(config)` 中 `authType='key'` 时使用 App 密钥（`keyPath` 由模块管理，JS 不传私钥内容）。
5. **自动连接**：`PortalState.autoConnect?: boolean`。为 true 且隧道配置有效时，App 挂载后自动执行连接（用于无触摸环境的 E2E 与日常免点）。UI 高级项可开关，默认 false。
6. **WebView**：继续用系统 WebView（react-native-webview），不打包任何 WebView 引擎。
7. **E2E**：设备安装后从 App 数据目录读取 `id_ed25519.pub`，由 Lead 加入本机 `~/.ssh/authorized_keys`（带限制），再以 `autoConnect=true` 启动并验证 `127.0.0.1:3080` 可达。

## 12. v1.0.10 变更（2026-12-03，Lead 定稿）

用户要求：① 顶栏与 DSH 页面使用同一主题；② SSH 隧道断开后自动重连；③ 替换默认图标。

### 12.1 主题桥（WebView ↔ RN）

1. **主题来源**：DSH 服务端渲染的页面在 `body` 上以 `data-ds-dark-theme` 属性表示暗色；`html[data-ds-theme-source] ∈ {dark, light, system}`；从未上报时按 body 背景亮度兜底。登录页（401）用 `color-scheme: light dark` 跟随系统，可回退 `useColorScheme()`。
2. **上报路径**：`BrowseScreen` 用 `injectedJavaScriptBeforeContentLoaded` 注入只读检测脚本，`onLoadEnd` 再注入一次兜底（`window.__dshPortalThemeBridge` 幂等）；脚本用 `MutationObserver` 监听上述属性变化，经 `window.ReactNativeWebView.postMessage(JSON.stringify({type:'dsh-theme', scheme}))` 上报。脚本只上报颜色方案，不读取页面内容、无网络与存储副作用。
3. **RN 规则**：`src/lib/theme.ts` 严格解析上报（坏 JSON / 未知 type / 非法 scheme 一律忽略）；页面主题优先于系统主题；未上报或 WebView 重载后回退 `useColorScheme()`。顶栏、`StatusBar` 与页面容器使用同一暗/亮色板。

### 12.2 自动重连（JS 层，有界）

原生契约不变：`start` 只做一次连接尝试；自动重连由 `src/App.tsx` 状态机负责，纯策略在 `src/lib/reconnect.ts`。

1. **触发**：`screen === 'browse'` 且 `result.mode === 'tunnel'` 且应用处于前台：
   - 隧道状态变为 `error` 且 `errorCode ∈ {SSH_UNREACHABLE, FORWARD_FAILED, INTERNAL}`；
   - 回到前台后 `getTunnelStatus()` 显示非 `connected`（包含原生后台停隧道后的 `idle`）。
2. **重试**：最多连续 8 次，指数退避 1/2/4/8/16/30/30/30 秒；每次复用 `connect()`（配置校验 + TOFU 主机密钥校验 + 密码/私钥路径），**不得绕过 TOFU**。
3. **停止**：`AUTH_FAILED`、`HOST_KEY_UNKNOWN`、`HOST_KEY_MISMATCH`、`INVALID_CONFIG`、`CANCELLED` 及未知错误码不重试；达到 8 次后停止，显示手动「重连」入口与错误信息。
4. **取消**：用户断开/返回/设置页、应用进入后台或非活跃、组件卸载、手动重连开始时，清理定时器并使在途尝试失效；在途 `connect` 的结果若已过期必须丢弃，不得复活已断开的 UI。
5. **成功**：更新 `result.status` 与 `status`；自动重连与 browse 内手动重连保持同一本地端口（配置 `localPort=0` 时固定首次成功分配的端口，重连发起时以副本携带，绝不修改持久化配置），URL 不变则**不重载 WebView**，页面内实时连接自行恢复；仅在端口确实变化（pin 失效回退为新临时端口，或配置本身为固定端口）时，由 URL 变化自然导航 WebView。带 pin 端口的尝试失败时，**仅当失败码为 `FORWARD_FAILED`（本机端口被占用/端口转发失败）才放弃固定端口**、清除 pin 让下一次尝试重新由系统分配（自动重连的耗尽/不可重试停手路径与手动重连失败路径同样仅在该码下清 pin）；其余可重试失败（如 `SSH_UNREACHABLE` 主机不可达/超时，与 pin 端口无关）保留固定端口，以维持 URL 稳定与静默重连语义——短暂断网恢复后不会因换端口而整页刷新。

### 12.3 应用图标

替换 RN 默认图标：深色底 + 渐变门户拱门 + 终端提示符图形；提供 Android 8+ 自适应图标（`mipmap-anydpi-v26/`，含 `<monochrome>` 主题图标层）、传统方形/圆形图标（48–192 px）与 `design/icon/` 矢量源文件和预览。
