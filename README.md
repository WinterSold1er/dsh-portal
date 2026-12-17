# DSH 门户（DSH Portal）

一个 Android 客户端（React Native），用于访问部署在服务器上的 **DSH（DeepSeek Harness）**。

界面完全由服务端 DSH 渲染，App 只负责连接管理与 WebView 呈现；自带可选 SSH 隧道，开启后所有 WebView 流量经 SSH 本地端口转发到达服务器，无需在服务器上暴露 DSH 端口。

当前版本：**v23 / versionCode 23**（2026-12-17，硬件返回键 DSH 插件桥接 + 主题化退出确认弹窗：浏览页硬件返回键先经 `injectJavaScript` 调用 DSH 页面暴露的 `window.__DSH_BACK_BRIDGE__.handleBack()` 关闭图片预览/弹窗/菜单等弹层（结果经 `postMessage` 回传 `dsh-portal-back-result`；超时 250ms、桥缺失、`handled=false`、注入失败或异常时走回退）；无弹层可关时若有历史则 `goBack()`，否则弹出随 App 主题配色的自定义 `Modal` 退出确认弹窗（移除旧 `Alert.alert`）；依赖独立仓库 DSH 插件 `dsh-back-bridge`）。保留 v22 全部能力：通知协议载体迁移（系统通知可见 subText 改为人类可读副标题，机器可读结构化协议 v1 由 ColorOS LSPosed 模块写入的隐藏自定义 extra `dsh.meta` 承载，App NLS 优先解析 `dsh.meta` 并保留旧版 subText JSON legacy 回退，clickUrl 深链跳转不变）、点击通知跳转对应对话（深链 `dshportal://session/<id>` 打开对应会话，App 内横幅/卡片「打开对话」入口，未连接时连接后自动打开；依赖投递侧 clickUrl，真机点击跳转未实测，见 `docs/NOTIFICATIONS.md` §4.4）、通知读取（原生 NotificationListenerService 只读消费以本 App 身份投递的 `dsh_events` 通知，连接页展示历史通知列表与权限卡片，浏览页/全局为实时通知横幅与权限失效提示）、应用主题设置（跟随系统/白天/夜间，持久化，全应用与 DSH 页面同步）、白屏闪烁修复 + 亮色 DeepSeek 蓝底图标、隧道断开有界自动重连。

## 功能

- 填写服务器地址 + 端口即可访问；直连 / SSH 隧道两种模式。
- 主题单向强制注入：浏览页向 WebView 单向注入 ES5 主题脚本（设置 `html.style.colorScheme`、`html[data-ds-theme-source]`、`body[data-ds-dark-theme]` 并预铺 `<style data-dsh-theme-preload>`），页面不再向 App 上报 `dsh-theme` 消息（`parseThemeMessage` 仅保留于 `src/lib/theme.ts` 与其测试中，运行时无消费方）。
- 应用主题设置：设置页可切换 跟随系统 / 白天 / 夜间（持久化），设置页、顶栏与 StatusBar 统一跟随；向 WebView 注入脚本强制 DSH 页面同 scheme（`data-dsh-theme-preload` / `data-ds-theme-source`），页面首帧即跟随，白屏闪烁修复保留。
- 硬件返回键桥接 + 主题化退出确认弹窗：浏览页硬件返回键优先经 `injectJavaScript` 调用 DSH 页面暴露的 `window.__DSH_BACK_BRIDGE__.handleBack()`（同步返回严格 `true` 表示已关闭一层 DSH 弹层，结果经 `ReactNativeWebView.postMessage` 回传 `{type:'dsh-portal-back-result', requestId, handled}`；按 `requestId` 匹配单一在途请求，连按去重）；超时 250ms、桥缺失、`handled=false`、注入失败或异常时走回退——WebView 有历史则 `goBack()`，否则弹出随 App 主题配色的自定义 `Modal` 退出确认弹窗（移除旧 `Alert.alert`，标题「返回连接页？」，按钮「继续浏览」/「返回连接页」；弹窗显示时硬件返回只关弹窗）。依赖 DSH 侧插件 `dsh-back-bridge`（独立仓库，本仓库仅对接契约）。
- SSH 隧道断开自动重连：有界自动重连（最多 8 次，指数退避 1s → 30s），可取消；App 完全回到前台且非 connected 时自动重连/重新计数；认证失败等不可重试错误不重试。
- 新应用图标：亮色 DeepSeek 蓝底，胸像放大、去头后鲸尾光晕（基于社区二创素材修改，CC BY-NC-SA 4.0 非商业，署名见 `design/icon/community/CREDITS.md`），自适应图标（foreground 108dp 画布）+ monochrome 图层（Android 13+ 主题图标，同为 108dp 画布导出 108/162/216/324/432 px）+ 圆形/方形图标；背景为亮色高饱和 DeepSeek 蓝渐变（`#5E7CFD→#3B55E0`）+ 细白环 + 白星。
- 内置 SSH 隧道：
  - **密钥认证为默认**：首次使用在 App 内生成 Ed25519 密钥对，连接页展示「本机公钥」并提供**复制**按钮；把公钥加入服务器 `~/.ssh/authorized_keys` 即可连接。
  - **自带 OpenSSH**（arm64-v8a：`ssh`/`ssh-keygen` + 匹配的 `libcrypto.so` 打包在 APK 内，从 `nativeLibraryDir` 执行）；密码认证与手工私钥仍走 JSch 回退。
  - 仅监听 `127.0.0.1` 的本地端口转发（默认本地端口 = 远程端口，保证 DSH 登录 Cookie 的 authority 稳定）。
  - 主机密钥 TOFU：首次连接显示 `SHA256:` 指纹并要求确认；已固定后指纹变化默认拒绝，只能在明确高危提示下「忘记并重新信任」。OpenSSH 隧道通过 `-o HostKeyAlgorithms=<pin 算法>` 与 pin 使用同一把主机密钥。
  - 可选「启动时自动连接」：配置有效时打开 App 自动建立隧道并加载页面。
- SSH 密码 / 私钥 / passphrase 可选记住，使用 Android Keystore（AES-256-GCM，不可导出密钥）加密存储；不勾选则只留在内存。
- App 完全进入后台（最后一个 Activity `onStop`）时由**原生**立即停止隧道并释放端口，不依赖 JS 定时器。
- DSH 通知读取：基于 `NotificationListenerService` 只读消费以本 App 身份投递的 `dsh_events` 通知（解析隐藏 extra `dsh.meta` 承载的结构化协议 v1：event/session/turn/reason/time/cwd；subText 仅为人类可读副标题，旧版 subText JSON 走 legacy 回退）。连接页展示历史通知列表与权限卡片（`NotificationsCard`）；浏览页/全局（App 顶层渲染）展示实时通知横幅与权限失效提示（`NotificationBanner` / `ListenerPermissionBanner`）。需用户在系统设置**手动授予通知使用权**，App 仅检查并引导跳转，不自动授予；只按包名 + 通道过滤，**不读取/转发其他 App 通知**，不参与通知投递、不代发推送。⚠️ ColorOS 上 NLS 回调生效情况需用户授权后实测确认（见 `docs/NOTIFICATIONS.md` §5.4）。
- 点击通知跳转对应对话：深链 `dshportal://session/<sessionId>`（Manifest `.MainActivity` VIEW + DEFAULT + BROWSABLE intent-filter；RN `Linking` 冷启动 `getInitialURL()` / 运行中 `url` 事件接收）。WebView 加载前预注入 localStorage `dsh.sessions.current` 定位会话，加载后以 `[data-row-key="session:<id>"]` 点击侧边栏会话行兜底；App 内通知横幅/历史卡片「打开对话」走同一路径；未连接时记为 pending，连接完成后自动打开目标会话（不强制自动连接）。依赖投递侧 clickUrl（web profile forward-events 对带 session 事件已自动生成，显式 `DSH_NOTIFY_CLICK_URL` 优先）；sessionId 校验 `^[A-Za-z0-9._:-]{1,200}$`。⚠️ 真机点击跳转（含 ColorOS）未实测，本轮未跑 E2E（见 `docs/NOTIFICATIONS.md` §4.4）。
- 无 VPN、无前台服务、无开机自启、无唤醒锁；权限为 `INTERNET` + `POST_NOTIFICATIONS`（`POST_NOTIFICATIONS` 为既有声明，commit 0fc6bec，用于让外部以本 App 身份投递的通知不被 Android 13+ 拦截；v20 通知读取未新增权限）。
- 使用系统 WebView（不打包任何 WebView 引擎）。
- SSH 连接后 WebView 使用暗色占位，无白屏闪烁：WebView 就绪前保持暗色占位层（`data-dsh-dark-preload` 暗色预铺 + 窗口 `windowBackground` 暗色），就绪后淡入，消除冷启动/首帧纯白闪烁。
- WebView 安全收敛：禁止 file/universal 访问、禁止多窗口、仅同 origin 导航、外链交给系统浏览器；HTTP 4xx/5xx 响应体原样呈现（DSH 登录页就是 401 + HTML）。

## 构建

环境：Node ≥ 20、JDK 17、Android SDK（`platforms;android-35`、`build-tools;35.0.0`）。

```bash
export ANDROID_HOME=/opt/android-sdk
npm install
cd android && ./gradlew assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

- `versionCode 23 / versionName 1.0`，`minSdk 24 / targetSdk 34 / compileSdk 35`。
- `jniLibs/arm64-v8a/` 内置 OpenSSH 二进制（`libdshssh.so`、`libdshssh-keygen.so`）与 `libcrypto.so`；`extractNativeLibs=true` + `useLegacyPackaging=true`。
- ABI：`arm64-v8a` + `x86_64`（真机 + 模拟器）。
- ⚠️ 当前 release 使用 **debug keystore** 签名，仅供测试；正式分发前必须换成正式签名。

## 使用

1. 安装 APK，打开「DSH 门户」。
2. 填写服务器地址与端口（如 `100.x.x.x` / `3080`）。
3. 如需隧道：打开「通过 SSH 隧道」，填写 SSH 主机、端口（22）、用户名；默认「密钥」认证。
4. 把连接页展示的**本机公钥**加入服务器 `~/.ssh/authorized_keys`（建议 `restrict,port-forwarding,permitopen="127.0.0.1:3080"`）。
5. 首次连接确认 SSH 主机指纹（`SHA256:...`）。
6. WebView 会显示 DSH 自己的登录页：在已登录设备上进入 `设置 → 远程连接` 复制登录链接，粘贴到登录页即可（Cookie 会持久化）。
7. 断开后本地端口立即释放；App 切到后台（或锁屏）会自动停止隧道，回到前台自动重连（有界 8 次，指数退避）或手动重连。

## 已验证（redroid，Android 11 / x86_64 / WebView 125）

- 安装与启动：无崩溃、无 FATAL。
- 直连模式：显示服务端 401 登录页。
- 隧道主链路：TOFU 指纹 → connected + `localPort=3080` → 设备端 `ss` 仅 `127.0.0.1:3080` → 登录进入 DSH 主界面 → 断开后端口释放。
- 错误路径：错误密码 → `AUTH_FAILED`；SSH 不可达 → `SSH_UNREACHABLE`（中文提示）。
- 后台停隧道：冷启动后**首次** HOME，1 秒内端口消失；回前台时隧道断开（v11 起自动重连，有界 8 次，指数退避；v9 历史验证时为「隧道已断开，点击重连」）；第二次前后台同样正常。
- 不干扰：无前台服务、无 VpnService、无唤醒锁；force-stop 后无残留。
- 测试：Jest 382 个 + Kotlin JVM 186 个（含 OpenSSH 命令/密钥/错误映射、通知模块与深链；Jest 新增返回键桥接与退出弹窗用例，`27 个套件/382 个用例 PASS`，tsc 0 errors，eslint 4 个改动文件 `--quiet` 无告警，Kotlin JVM `tests=186 failures=0 errors=0 skipped=0`）；v21 深链经 reviewer-3 审查发现 M1（WebView 失败真实时序下提前清空注入目标导致重试丢目标）+ LOW 项，fix-deeplink 修复后全部测试重跑通过并重建重装手机（versionCode 保持 21，详见 `docs/BUILD-NOTES.md` v21 记录）；独立审查报告见 `tests/review/`（v10 报告判定 REJECT：C1 自动重连无限循环、C2 状态机竞态、浏览页恢复与 StatusBar 背景色等问题，分别由各成员修复/验证后再以实际结果为准；终审 reviewer-2 发现 v11 有 C1 抑制窗口成功后未清零、后台取消误杀手动重连等问题，v12 已修复；终审 reviewer-3 再发现 v12 有 1 HIGH（后台→前台与手动重连 TOFU 并发，覆盖 pendingResolve 导致 handleReconnect 挂起）+ 1 MEDIUM（handleReconnect finally 未校验代际），**v13 经 reviewer-4 终审 APPROVE（tests/review/FINAL-REVIEW-v13.md），为最终交付版本**）。

## 真机（oneplus-pjz110，v9 历史验证）密钥认证 E2E

- App 生成 Ed25519 公钥：`ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEuh5E50ge/HZw0CqOCx/orcrU9lkVYpYP9quFPq639U dsh-portal`，已加入本机 `~/.ssh/authorized_keys`（`restrict,port-forwarding,permitopen="127.0.0.1:3080",from="100.124.191.2"`）。
- `autoConnect=true` 冷启动后：手机 `ss -tlnp` 显示 `127.0.0.1:3080` 由 App 的 `libdshssh.so`（UID 10241）监听；服务器 sshd 日志 `Accepted publickey for csy ... SHA256:pr1X06HAZS/YlQ0HUGwYctvCeZqm/DAHDGd2xVp4gNc`（与 App 公钥一致）。
- WebView 经 `127.0.0.1:3080` 显示 DSH 服务端登录页（截图："已连接 · 本地端口 3080" + "连接到此 Host"）。
- 切后台/锁屏 → 隧道停止、3080 释放（设计行为）；回到 App 时 v11 自动重连（有界 8 次，指数退避）或冷启动自动连接（v9 历史验证时为手动重连或冷启动自动连接）。

详细证据与步骤：`tests/e2e/REPORT.md`、`tests/e2e/evidence/`、`tests/review/`。
架构与契约：`docs/ARCHITECTURE.md`；构建记录：`docs/BUILD-NOTES.md`。

## 已知限制

- OpenSSH 二进制仅打包了 **arm64-v8a**；x86_64 模拟器上「密钥（App 自带）」会报 `OPENSSH_UNAVAILABLE`，请用密码/手工私钥或真机。
- 隧道转发目标仅允许 loopback（`127.0.0.1` / `::1` / `localhost`），不支持转发到服务器所在网段的其它主机。
- 本地端口填 `0`（自动分配）会导致每次重启隧道后需重新登录 DSH（Cookie 与 authority 绑定）；建议保持默认（= 远程端口）。
- 字体缩放变化会重建 Activity，可能触发一次隧道停止（旋转/分屏已处理）。
- 真机密钥认证 E2E 已在 oneplus-pjz110 完成（v9 历史验证，见上）；App 保留安装，`autoConnect=true`。
- 旧 KernelSU 隧道模块已停用（它和 App 隧道都占用 3080，不能同时开）；若要锁屏/后台时也保持 3080，可改回模块 + App 直连模式。

## 目录

```
android/                     Android 工程（MainActivity/MainApplication/manifest）
  app/src/main/java/com/wintersold1er/dshportal/tunnel/   原生 SSH 隧道模块
src/                         TS/TSX 应用（连接页、浏览页、状态/秘密管理）
__tests__/                   Jest 单测
docs/ARCHITECTURE.md         架构契约（桥接 API / 状态 / 安全约束 / 验收标准）
docs/BUILD-NOTES.md          构建记录
docs/NOTIFICATIONS.md        通知读取开发文档（NLS 接入 / `dsh.meta` 结构化协议 v1）
tests/e2e/                   E2E 驱动脚本与报告
tests/tunnel/                JVM + 真实 sshd 集成测试
tests/review/                独立审查报告
```

## 许可

尚未确定。
