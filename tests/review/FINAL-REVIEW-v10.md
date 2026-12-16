# DSH Portal — 独立对抗式审查报告 v10（reviewer）

- **审查对象**：`/home/csy/Code/Github/dsh-portal`（工作区未提交改动，对应 `docs/ARCHITECTURE.md` §12）
- **审查方式**：只读代码与资源取证 + 独立复跑 `npx jest --silent`、`npx tsc --noEmit`、`npx jest`、Python PNG/SVG 核验与 `rsvg-convert` 复现比对；不采信口头承诺与并行构建产物。
- **核心结论**：**REJECT**（存在 CRITICAL 级别原生异步事件导致的无限自动重连漏洞，以及 HIGH 级别状态机竞态、`BrowseScreen` 无法从重连错误页恢复、Android `StatusBar` 背景色未跟随页面主题等问题）。

---

## 一、复跑验证与测试质量摘要

### 1.1 命令复跑真实结果

| 命令 | 退出码 | 真实输出摘要 |
|---|---:|---|
| `npx jest --silent` | `0` | `Test Suites: 15 passed, 15 total`；`Tests: 156 passed, 156 total`；`Snapshots: 0 total`；`Time: 2.501 s` |
| `npx tsc --noEmit` | `0` | 无任何 TypeScript 错误输出 |
| `npx jest`（全输出） | `0` | 15 suites / 156 tests 全绿；`__tests__/AppReconnect.test.tsx` 存在若干 React `Function components cannot be given refs` 与 `ConnectionScreen` `not wrapped in act(...)` 警告（源自 `WebView` mock 未使用 `forwardRef` 及异步 key 加载） |
| `rsvg-convert` 复现校验 | `0` | `design/icon/ic_launcher.svg` → `192x192` 与 `mipmap-xxxhdpi/ic_launcher.png` 逐字节一致；`ic_launcher_foreground.svg` → `432x432` 与 `mipmap-xxxhdpi/ic_launcher_foreground.png` 逐字节一致 |

### 1.2 测试质量抽查（实质性 vs 盲区）

- `__tests__/lib/theme.test.ts`（72 行）：对 `parseThemeMessage` 与 `resolveChromeScheme` 进行了扎实的断言，覆盖合法消息、额外字段、坏 JSON、未知 `type`、前后空格/大小写非法 `scheme`、非字符串与非对象 JSON，以及 `(page, os)` 全组合兜底语义；无恒真断言。
- `__tests__/BrowseScreen.test.tsx`（336 行）：原有 HTTP 错误与导航策略断言完整保留；新增主题用例（`275–336`）断言了脚本关键字、`onMessage` 后 `StatusBar.barStyle` 与 `status-bar` `backgroundColor` 切换、非法消息忽略以及 `reloadKey` 变化重置。**盲区**：未测试 `StatusBar.backgroundColor` 属性（恰好漏掉了下文 H3 缺陷）；未在真实 DOM/JSDOM 中执行 `THEME_SCRIPT` 验证探测优先级；未测试 `url` 变化触发重置及 `mode='tunnel'` 路径。
- `__tests__/lib/reconnect.test.ts`（67 行）：验证 `MAX_AUTO_ATTEMPTS === 8`、第 1..8 次退避数组 `[1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]`、越界与非整数输入、`isRetryableErrorCode` 全部已知/未知码与 `formatRetryNotice`，断言真实有效。
- `__tests__/AppReconnect.test.tsx`（395 行）：验证了失败后第 1..8 次重试次数（`1 + 8` 次）、向 `connect()` 传递真实 `{ state, secrets }` 与 `confirmations` 回调、`AUTH_FAILED` 不重试、`handleDisconnect` 取消、`AppState` `'active'` + `idle` 触发重连、`localPort` 变化更新 `webview.props.source.uri` 与 `reloadKey` 重挂载。**关键盲区**：直接 mock 了 `src/lib/connect`，未让 `native.startTunnel()` 失败并模拟原生 `SshTunnelCore.start()` 异步投递 `DSHTunnelStatusChanged(ERROR)` 的真实时序，导致未捕获下文 C1 无限重连漏洞；同时缺少 `background`/`inactive`、`handleBack`/`handleSettings`、在途 `connect()` 完成后被丢弃、以及 `getTunnelStatus()` 异步竞态的测试。
- `__tests__/AppState.test.tsx`（342 行）：未被修改，6 个原有测试全部通过。

---

## 二、逐项审查发现（按严重度排序）

### CRITICAL

#### [C1] 原生 `start()` 失败延迟投递 `ERROR` 事件导致第 8 次自动重连后无限循环（及手动重连失败后误触发自动重连）

- **证据位置**：
  - `android/app/src/main/java/com/wintersold1er/dshportal/tunnel/SshTunnelCore.kt:109-121`
  - `android/app/src/main/java/com/wintersold1er/dshportal/tunnel/SshTunnelModule.kt:41, 125-129`
  - `src/App.tsx:110-160, 166-190, 253-263, 367-392`
- **反例复现路径**：
  1. 在真机/原生桥接下，`SshTunnelCore.start()` 捕获连接异常后，先在 `109-120` 行调用 `setStatusLocked(ERROR)`，通过 `SshTunnelModule.kt:41` 的 `context.runOnUiQueueThread { emitStatusChanged(status) }` **异步 post** 到 Android UI 线程；紧接着 `121` 行抛出 `tunnelError`，`runOnIO`（`SshTunnelModule.kt:125`）在 IO 线程直接 `promise.reject(...)`。
  2. 因此 JS 线程会**先**收到 `connect()` 返回的失败结果（`{ ok: false, code: 'SSH_UNREACHABLE', ... }`），随后下一帧才收到 UI 线程投递来的 `DSHTunnelStatusChanged(ERROR)` 事件。
  3. **第 8 次自动重连无限循环**：当 `runAutoRetryAttempt(8, epoch)` 收到失败后，`src/App.tsx:134-139` 停止排程并显示「自动重连失败……请手动重连」，`finally`（`156-158`）将 `autoRetryInFlightEpochRef.current` 清为 `null`。此时 `autoRetryTimerRef.current` 与 `autoRetryInFlightEpochRef.current` 均为 `null`。下一 tick 上述由第 8 次 `start()` 自己发出的 `ERROR(SSH_UNREACHABLE)` 事件到达 `onTunnelStatusChanged`（`255-263`），因 `scr === 'browse'`、`res?.mode === 'tunnel'`、`!manualOperationRef.current`，调用 `scheduleAutoRetry(1, 1000)`，**从第 1/8 次重新开启新一轮 8 次重连并永不停止**。
  4. **手动重连失败误触发自动重连**：同理，`handleReconnect`（`367-392`）在 `connect()` 失败返回后，`finally`（`389`）立即把 `manualOperationRef.current` 置回 `false`；下一 tick `start()` 发出的延迟 `ERROR` 事件到达 `255-263` 行时，`manualOperationRef.current` 已为 `false`，导致即使用户已达上限后尝试手动重连失败，也会重新拉起自动重连。
- **修复建议**：
  - `src/App.tsx:90-198, 253-263, 367-392`：
    1. 在 `runAutoRetryAttempt` 执行 `connect()` 期间保持抑制来自 `start()` 自身的 `onTunnelStatusChanged(ERROR)`（或记录当前已有连接尝试刚失败/已耗尽次数 `autoRetryExhaustedRef`，在耗尽后直到用户手动操作或隧道真正 `connected` 前，不再由 `onTunnelStatusChanged(error)` 自动重新开启新循环）；
    2. 对每次 `connect()` 触发（含手动 `handleReconnect` 与自动 `runAutoRetryAttempt`），记录最近一次主动连接结束时间戳或递增连接序列号，或在 `handleReconnect` 中待状态事件窗口/仅对「曾处于 `connected`（或非本次 `connect` 发起期间）发生的意外断线」触发自动重连，而非对 `start()` 自身的失败事件二次触发。
    3. 在 `__tests__/AppReconnect.test.tsx` 中新增使用真实 `connect()` + 模拟原生 `startTunnel` 抛错并异步 `emitTunnelStatus(errorStatus('SSH_UNREACHABLE'))` 的用例验证第 8 次后确实永久停手。

---

### HIGH

#### [H1] `AppState` `'active'` 监听器的异步 `getTunnelStatus()` 存在状态漂移竞态，可在连接页或后台拉起自动重连

- **证据位置**：`src/App.tsx:278-313`（具体 `289-306`）
- **缺陷说明**：
  - 回到前台时 `AppState` 回调发起异步 `const s = await getTunnelStatus()`（`293`）。`await` 返回后仅检查 `if (cancelled) return;`（`294`，该标志只在整个 `App` 卸载时置 `true`）。
  - **反例 A（用户快速断开/返回/进设置）**：App 回前台触发 `getTunnelStatus()`，在其未返回前用户点击「断开」或「返回」，`screen` 已切回 `'connect'`；随后 `getTunnelStatus()` 返回 `idle`，`295-302` 行仍执行 `setStatus(s)`、`setForegroundPrompt(true)` 并调用 `startAutoRetry()`，在用户已离开浏览页后启动自动重连。
  - **反例 B（快速切回后台）**：`active` 发起 `getTunnelStatus()` 后用户立即切到 `background`，`background` 分支执行 `cancelAutoReconnect()`；随后先前那次 `getTunnelStatus()` 返回 `idle`，`302` 行仍执行 `startAutoRetry()`，导致 **App 在后台排程定时器并尝试建立隧道**，违反契约 §12.2.1「只在应用前台与隧道浏览页生效」。
- **修复建议**：
  - `src/App.tsx:278-313`：引入 `foregroundCheckEpochRef`（在 `next !== 'active'` 及离开 `browse`/断开时递增），并在 `await getTunnelStatus()` 之后同时校验：`if (cancelled || checkEpoch !== foregroundCheckEpochRef.current || AppState.currentState !== 'active') return;` 以及 `const { screen: scrNow, result: resNow } = stateRef.current; if (scrNow !== 'browse' || resNow?.mode !== 'tunnel') return;`。

#### [H2] 重连成功后 `BrowseScreen` 未清理 `loadError` / `crashed`，页面会卡死在错误页

- **证据位置**：`src/screens/BrowseScreen.tsx:189-190, 200-203, 273, 380, 424-452`
- **缺陷说明**：
  - 隧道断开期间若 WebView 主文档发生加载/刷新（例如用户操作、页面 JS 请求或跳转），`WebView.onError` 会将 `loadError` 置为 `'页面加载失败：请检查网络连接'`（或 `onRenderProcessGone` 将 `crashed` 置为 `true`），使 `needsRetry`（`273`）为 `true`，`BrowseScreen` 卸载 `<WebView>` 并显示错误页（`380, 424`）。
  - 当自动重连或手动重连成功后，`App.tsx:125, 382` 递增 `reloadKey` 期望重载 WebView，但 `BrowseScreen.tsx:201-203` 的 `useEffect(..., [url, reloadKey])` 仅执行 `setPageScheme(null)`，**没有重置 `setLoadError(null)` 与 `setCrashed(false)`**。
  - 结果：顶栏显示「已连接」、重连提示卡片消失，但 WebView 区域仍然卡在「页面无法加载」错误页（因为 `!needsRetry` 仍为 `false`），`url` 在端口不变时也不会改变，用户必须再额外手动点一次错误页「重试」按钮。
- **修复建议**：
  - `src/screens/BrowseScreen.tsx:201-203`：在 `[url, reloadKey]` 的 `useEffect` 中一并重置 `setLoadError(null); setCrashed(false);`（以及必要时 `setInterceptMessage(null); setHttpNotice(null);`）。

#### [H3] Android `StatusBar` 未同步设置 `backgroundColor`，系统主题与页面主题不一致时状态栏仍沿用系统底色

- **证据位置**：
  - `src/screens/BrowseScreen.tsx:277`
  - `android/app/src/main/res/values/styles.xml:4`
  - `android/app/src/main/java/com/wintersold1er/dshportal/MainActivity.kt:8-22`
- **缺陷说明**：
  - `AppTheme` 继承 `Theme.AppCompat.DayNight.NoActionBar`，且 `MainActivity` 未启用 edge-to-edge。Android 系统状态栏拥有独立的实色背景，由原生主题决定。
  - `BrowseScreen.tsx:277` 仅传入 `<StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />`，**未设置 `backgroundColor`**。
  - 当手机系统为浅色模式而 DSH 网页为暗色主题时，`barStyle` 切为 `light-content`（白色图标），但 Android 状态栏背景仍为系统的浅色/白色（白底白字）；反之系统暗色 + DSH 浅色时为黑底黑字（`dark-content` 落在暗色系统状态栏上）。即使在可读的情况下，状态栏底色依然是系统主题而非顶栏/容器色板，违背 `docs/ARCHITECTURE.md` §12.1.3「顶栏、`StatusBar` 与页面容器使用同一暗/亮色板」。
- **修复建议**：
  - `src/screens/BrowseScreen.tsx:277`：改为 `<StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.card} />`（与紧邻的 `status-bar` 背景色 `theme.card` 保持一致；或使用 `theme.bg` 并在契约中统一），并在 `__tests__/BrowseScreen.test.tsx` 增加对 `StatusBar` `backgroundColor` 的断言。

---

### MEDIUM

#### [M1] 在途 `connect()` / `handleReconnect` 被取消或离开浏览页后，可能残留孤立原生隧道、阻塞 TOFU 弹窗或更新已断开状态

- **证据位置**：
  - `src/App.tsx:56-77`（`pendingResolveRef` / `tofuDialog` / `mismatchDialog`）
  - `src/App.tsx:113-128`（`runAutoRetryAttempt` 丢弃过期结果）
  - `src/App.tsx:367-392`（`handleReconnect`）
- **缺陷说明**：
  1. `runAutoRetryAttempt` 在等待 `connect()` 期间若发生 `handleDisconnect()` 或切后台（`cancelAutoReconnect()` 递增了 `epoch`），一旦原生 `startTunnel()` 最终完成并返回 `r.ok === true`，`115` 行仅 `return` 丢弃 JS 状态，**未调用 `stopTunnel()` 清理刚建成的原生隧道**（若 `handleDisconnect` 的 `stopTunnel()` 先于 `startTunnel()` 完成，或后台切回导致原生未再次 stop，就会残留运行中的隧道）。
  2. 若重连过程中的 `connect()` 触发了 `confirmTofu` / `confirmMismatch`（`66-77`），在用户点击断开/切后台触发 `cancelAutoReconnect()` 时，`pendingResolveRef.current` 未被主动 reject/resolve(false)，`tofuDialog`/`mismatchDialog` 模态框会一直挂在界面上。
  3. 手动 `handleReconnect`（`367-392`）没有任何取消/epoch 守卫：若用户在手动重连飞行途中点击「断开」或「返回」，`connect()` 返回后仍会执行 `setResult` / `setStatus` / `setReloadKey`（`374-385`）。
- **修复建议**：
  - `cancelAutoReconnect` 时若存在 `pendingResolveRef.current`，调用 `resolvePending(false)` 关闭遗留弹窗。
  - 在 `runAutoRetryAttempt` 与 `handleReconnect` 中均校验 epoch 与当前 `stateRef.current.screen === 'browse'`；若已过期且 `r.ok && r.mode === 'tunnel'`，调用 `void stopTunnel().catch(() => {})` 避免孤立原生隧道。

#### [M2] `THEME_SCRIPT` 在极少数非标准加载时序与页面重加载场景存在小缺陷

- **证据位置**：`src/screens/BrowseScreen.tsx:38-131, 201-203, 312, 418-422`
- **说明**：
  1. `THEME_SCRIPT`（`40-41`）在 IIFE 入口立即设置 `window.__dshPortalThemeBridge = true`。若注入发生在 `document.readyState === 'interactive'` 且 `document.body` 尚未就绪（极少见），`116-120` 行虽会在 `DOMContentLoaded` 后补挂 `observer.observe(document.body)`，但回调内**未再次调用 `report()`**，且后续 `onLoadEnd` 因标志位已置 `true` 会直接返回，不会再兜底上报。
  2. 用户点击顶栏「重载」（`312`）或错误页「重试」（`442`）直接调用 `webViewRef.current?.reload()`，未修改 `url` 或 `reloadKey`，故 `pageScheme` 不会回退为 `null`（若新页面无属性且透明背景则返回 `null`，`post(null)` 静默忽略，仍保留重载前的主题）。

#### [M3] 架构/项目文档存在过时与矛盾描述

- **证据位置**：
  - `docs/ARCHITECTURE.md:216, 225-228`（受 C1、H1、H2、H3 影响，当前代码未完全兑现契约）
  - `README.md:33, 46, 56, 58, 63, 74`
  - `docs/BUILD-NOTES.md:1-191`
- **说明**：
  - `README.md:33` 仍写 `versionCode 9`（`android/app/build.gradle:85` 已更新为 `versionCode 10`）。
  - `README.md:56` 仍写 `Jest 130 个`（当前为 `15 suites / 156 tests`）。
  - `README.md:46, 63` 仍描述「回到前台可重连 / 需重连」，未反映 v1.0.10 新增的自动重连与顶栏主题同步特性；`58, 74` 行仍停留在 `v9`。
  - `docs/BUILD-NOTES.md` 目前只记录到 v6/v9，尚无 v10 记录（并行构建尚未落盘可理解，需在最终合入前补齐或确认）。

---

### LOW

#### [L1] `ic_launcher_monochrome.png` 分辨率按传统图标尺寸（48–192 px）导出而非自适应 108dp 规格（108–432 px）

- **证据位置**：
  - `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml:5`
  - `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml:5`
  - `android/app/src/main/res/mipmap-*/ic_launcher_monochrome.png`
- **核验结果**：
  - `ic_launcher.xml` 与 `ic_launcher_round.xml` XML 合法，`@color/ic_launcher_background`（`#0B0F14`）、`@mipmap/ic_launcher_foreground`、`@mipmap/ic_launcher_monochrome` 全部存在；`AndroidManifest.xml:9-10` 正确引用 `@mipmap/ic_launcher` 与 `@mipmap/ic_launcher_round`。
  - `ic_launcher_foreground.png` 为标准自适应 108dp 密度尺寸（`108/162/216/324/432 px`），经 PIL alpha 边界框实测（xxxhdpi `432x432` 下 `bbox(a>0) = (111, 104, 321, 327)`，占比 X: 25.7%–74.3%、Y: 24.1%–75.7%），完全落在中央 66% 安全区内；`ic_launcher.png` / `ic_launcher_round.png`（`48/72/96/144/192 px`）均为 8-bit RGBA、四角透明、无残留 RN 默认绿色机器人图标。
  - **轻微不足**：`ic_launcher_monochrome.png` 尺寸为 `48/72/96/144/192 px`（xxxhdpi bbox `(62, 58, 130, 134)`，占比 32.3%–67.7% × 30.2%–69.8%），在 `<adaptive-icon>` 中会被系统拉伸 2.25 倍以匹配 108dp 图层，导致 Android 13+ 主题图标边缘略糊。建议按 `108/162/216/324/432 px` 重新由 `design/icon/ic_launcher_monochrome.svg` 导出。

#### [L2] `App.tsx` 顶部 `loadError` 横幅使用系统主题而非页面主题

- **证据位置**：`src/App.tsx:24-34, 431-439`
- **说明**：在浏览页若启动期存在 `loadError` 警告横幅，其配色取自 `App.tsx` 顶层 `useColorScheme()` 而非当前 `BrowseScreen` 页面主题；触发频率极低（仅存储读取异常时出现），影响轻微。

---

## 三、用户三项要求达成度评估

| 用户要求 | 当前实现状态 | 结论 |
|---|---|---|
| ① 顶栏与 DSH 页面使用同一主题 | `src/lib/theme.ts` 与 `THEME_SCRIPT` 的检测顺序（`body[data-ds-dark-theme]` → `html[data-ds-theme-source]` → 背景亮度 → `useColorScheme()`）、幂等注入、直连/隧道共生效及消息严格校验已实现；但 `BrowseScreen.tsx:277` 遗漏 `StatusBar` 的 `backgroundColor`（H3），导致 Android 状态栏底色仍跟随系统主题 | **部分满足（需补 `StatusBar backgroundColor`）** |
| ② SSH 隧道断开后自动重连 | 退避纯函数 `src/lib/reconnect.ts` 正确，但 `src/App.tsx` 与原生 `SshTunnelCore.start()` 异步错误事件存在竞态导致第 8 次后无限重试（C1）、`AppState` 异步竞态可在连接页/后台重连（H1）、重连后未清 `BrowseScreen` 错误页（H2）、取消后未清理孤立隧道/弹窗（M1） | **未满足（存在阻塞级缺陷）** |
| ③ 替换默认图标（好看） | 深色底 + 蓝紫渐变门户拱门 + 终端提示符，视觉完整美观，自适应图标 XML、legacy 圆/方图标、SVG 源文件与预览图齐全且 `rsvg-convert` 字节级可复现，安全区合规；仅 `ic_launcher_monochrome.png` 尺寸偏小（L1） | **基本满足** |

---

## 四、未验证事项（受限于代码审查范围）

1. 未在真实 Android 设备 / 模拟器上执行 `assembleRelease` 与真机 E2E（并行 `build` 成员负责），故未实测：
   - 真实 DSH Web 服务页面在 Android System WebView 中 `injectedJavaScriptBeforeContentLoaded`、`MutationObserver` 切换主题、`401` 登录页回退系统主题的实际表现；
   - 真实 Android 桌面与 Android 13+ 主题图标（monochrome）渲染效果；
   - Kotlin 单测/集成测试（本轮未改动 Kotlin 代码，但 C1 缺陷与 `SshTunnelCore.kt` 事件时序直接耦合）。

---

VERDICT: REJECT
