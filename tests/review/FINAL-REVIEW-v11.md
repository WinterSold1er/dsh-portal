# DSH Portal — 独立对抗式审查报告 v11（reviewer-2）

## 结论

**VERDICT: REJECT**

v10 所列 **H1、H2、H3、M2、L1** 均已真实修复并有对应单测覆盖，**C1** 的第 8 次后无限重连及手动重连失败误触发主路径亦已阻断，**M1** 的自动在途清理与 TOFU 弹窗隔离已落地。但在深度审查中发现 **2 处真实状态机竞态/过度抑制缺陷**（1 HIGH + 1 MEDIUM），均属于「修复引入新竞态或回归」：

1. **[HIGH] C1 抑制窗口在重连成功后未清零，导致短时间内真实断线被永久吞掉（且回归测试用 `advanceTimersByTime(4000)` 掩盖了该缺陷）**。
2. **[MEDIUM] `cancelAutoReconnect` 在 `AppState` 非活跃/后台时递增 `manualOpEpochRef`，会误杀正在等待用户确认 TOFU 的手动重连；同时过期失败路径跳过抑制窗口且 `onTunnelStatusChanged` 缺少前台复核**。

另有一处文档数字滞后（`README.md:61` 仍写 `Jest 156 个`，实际为 `171 个`）及 `docs/BUILD-NOTES.md` 待 `build-v11` 更新（不作为 REJECT 依据）。

---

## 一、v10 问题逐项复核证据

### 1. C1：原生 `start()` 失败延迟投递 `ERROR` 事件

- **主路径已修复**：
  - `src/App.tsx:100, 102` 新增 `suppressAutoRetryUntilRef`（3 秒抑制窗口）与 `autoRetryExhaustedRef`（耗尽标志）。
  - `runAutoRetryAttempt` 失败/异常路径（`src/App.tsx:162, 169, 187, 188`）写入 `suppressAutoRetryUntilRef.current = Date.now() + 3000`，当 `!retryable || attempt >= MAX_AUTO_ATTEMPTS` 时置 `autoRetryExhaustedRef.current = true` 并显示「自动重连失败……请手动重连」。
  - `handleReconnect` 失败/异常路径（`src/App.tsx:448, 453`）在 `finally` 复位 `manualOperationRef.current = false`（`458`）之前先写入 `suppressAutoRetryUntilRef.current = Date.now() + 3000`。
  - `onTunnelStatusChanged`（`src/App.tsx:298-307`）在 `Date.now() < suppressAutoRetryUntilRef.current` 或 `autoRetryExhaustedRef.current` 时直接 `return`，阻断来自 `SshTunnelCore.kt:109-121` / `SshTunnelModule.kt:41` 的下一帧延迟 `ERROR` 事件。
  - **Timer 路径不受抑制**：`scheduleAutoRetry`（`src/App.tsx:203-227`）通过 `setTimeout` 直接调用 `runAutoRetryAttempt`，不经过 `onTunnelStatusChanged`，第 1..8 次指数退避正常执行。
  - **耗尽标志复位时机**：`cancelAutoReconnect`（`118`）、`runAutoRetryAttempt` 成功（`147`）、`handleReconnect` 成功（`437`）、`onTunnelStatusChanged` 收到 `connected`（`296`）均将其复位为 `false`。
- **遗留实质缺陷（见问题清单 [H1-NEW]）**：`suppressAutoRetryUntilRef.current` 在上述成功路径中**从未清零为 `0`**，导致「第 1 次失败 → 第 2 次（2s 后）成功 → 1s 内真实断线」或「手动失败 → 立即手动成功 → 3s 内真实断线」时，真实断线事件被误抑制，永不再触发自动重连。

### 2. H1：`AppState` `'active'` 中 `getTunnelStatus()` 异步竞态

- **结论：通过**。
- **证据**：`src/App.tsx:325-360`：
  - 每次 `AppState` `'change'` 事件先递增 `const epoch = ++appStateEpochRef.current`（`327`）；非 `'active'` 时调用 `cancelAutoReconnect()` 并提前返回（`328-335`）。
  - `await getTunnelStatus()`（`340`）返回后，依次复核：`if (cancelled) return;`（`341`）、`if (epoch !== appStateEpochRef.current) return;`（`342`）、`if (AppState.currentState !== 'active') return;`（`344`）、以及 `stateRef.current` 的 `scrNow !== 'browse' || resNow?.mode !== 'tunnel'`（`346-347`）。
  - 其余 `await` 路径核查：引导 `useEffect`（`src/App.tsx:241-274`）双次校验 `cancelled`；`runAutoRetryAttempt`（`137-145`）校验 `epoch !== autoRetryEpochRef.current`；`handleReconnect`（`427-435`）校验 `manualOpEpoch !== manualOpEpochRef.current || stateRef.current.screen !== 'browse'`。

### 3. H2：重连成功后 `BrowseScreen` 卡在错误页

- **结论：通过**。
- **证据**：`src/screens/BrowseScreen.tsx:210-216` 在 `[url, reloadKey]` 的 `useEffect` 中同时重置 `setPageScheme(null)`、`setLoadError(null)`、`setCrashed(false)`、`setHttpNotice(null)`、`setInterceptMessage(null)`。
- **无副作用核查**：
  - 子资源 `onError`（`416-425`）因 `failedUrl !== currentUrlRef.current` 仅调用 `event.preventDefault?.()`，既不置 `loadError` 也不改 `url`/`reloadKey`；
  - `onHttpError`（`426-430`）仅设置非阻断 `httpNotice`，不改 `url`/`reloadKey`，401 等服务端页面保持挂载和可交互；
  - 隧道断开期间 `status.state !== 'connected'`，`App.tsx:472-475` 回退到 `result.status.localPort`，`url` 不变，不会误清错误页；仅当重连成功（`reloadKey` 递增或 `localPort` 变化）时才清错误页并重新挂载 `<WebView key={reloadKey}>`。

### 4. H3：`StatusBar` 背景色跟随页面主题

- **结论：通过**。
- **证据**：`src/screens/BrowseScreen.tsx:290` 为 `<StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.card} />`，与顶栏 `status-bar`（`296`）同用 `theme.card`（暗色 `#151c24` / 亮色 `#ffffff`）。
- **无副作用核查**：直连模式（`mode === 'direct'`）与隧道模式共享同一 `theme` 与 `StatusBar`；未上报或重载后 `pageScheme === null`，`resolveChromeScheme(null, osScheme)`（`src/lib/theme.ts:33-37`）仍准确回退系统主题；返回连接页卸载 `BrowseScreen` 后由 RN `StatusBar` 栈自动恢复。

### 5. M1：取消后孤立隧道清理、TOFU 弹窗关闭、`handleReconnect` 守卫

- **部分通过（核心路径修复，存在状态边界缺陷 [M1-NEW]）**：
  - 过期清理：`runAutoRetryAttempt`（`src/App.tsx:139-145`）与 `handleReconnect`（`429-435`）在 epoch/screen 失效且 `r.ok && r.mode === 'tunnel'` 时均调用 `void stopTunnel().catch(() => {})`。
  - TOFU/mismatch 弹窗隔离：`cancelAutoReconnect`（`112-131`）先于 `autoRetryEpochRef.current += 1` 捕获 `autoInFlight`，仅当 `autoInFlight === true` 时才清空 `pendingResolveRef`、关闭弹窗并 `p?.(false)`，不误关用户手动连接（`ConnectionScreen` 或手动 `handleReconnect`）弹出的指纹确认框。
  - **遗留问题（见问题清单 [M1-NEW]）**：`cancelAutoReconnect` 第 `116` 行无条件 `manualOpEpochRef.current += 1`；若用户在手动 `handleReconnect` 弹出 TOFU 框期间切去后台/下拉通知栏查看指纹再切回确认，已通过的隧道会被当作过期并 `stopTunnel()`；同时 `handleReconnect` 的 `finally`（`457-460`）未校验 `manualOpEpoch === manualOpEpochRef.current`，`cancelAutoReconnect` 也未重置 `reconnectPending`。

### 6. M2：`THEME_SCRIPT` 幂等与 `onLoadStart` 回退

- **结论：通过（附带轻微闪烁权衡记录）**。
- **证据**：
  - `src/screens/BrowseScreen.tsx:123-137`：顶层 `report()`（`124`）位于 `if (!window.__dshPortalThemeBridge)`（`127`）之外，每次注入（含 `onLoadEnd` 的 `injectJavaScript`）必上报一次；`install()` 仅在首次注入执行，内部对 `document.body` 未就绪情况注册 `DOMContentLoaded` 监听（`112-119`）并补调 `report()`，不会重复安装 `MutationObserver`。
  - `onLoadStart={() => setPageScheme(null)}`（`415`）：仅在主文档加载启动时回退系统主题（Android `WebViewClient.onPageStarted` 仅触发于主 frame，不会被子资源误判），兑现 `docs/ARCHITECTURE.md:216`「WebView 重载后回退 `useColorScheme()`」。
  - 轻微权衡（非缺陷）：当系统主题与 DSH 主题相反时，慢网络重载在 `onLoadStart` 至 `DOMContentLoaded` 之间会有短暂系统主题闪烁，随后恢复页面主题。

---

## 二、测试真实性与回归输出

### 1. 测试执行真实输出

复跑全量 Jest 与 TypeScript 类型检查：

```text
$ npx jest --silent
PASS __tests__/state/types.test.ts
PASS __tests__/lib/theme.test.ts
PASS __tests__/lib/errors.test.ts
PASS __tests__/state/storage.test.ts
PASS __tests__/state/secrets.test.ts
PASS __tests__/lib/reconnect.test.ts
PASS __tests__/native/tunnel.test.ts
PASS __tests__/lib/connect.test.ts
PASS __tests__/lib/url.test.ts
PASS __tests__/BrowseScreen.test.tsx
PASS __tests__/App.test.tsx
PASS __tests__/ConnectionScreen.test.tsx
PASS __tests__/AppAutoConnect.test.tsx
PASS __tests__/AppState.test.tsx
PASS __tests__/AppReconnect.test.tsx

Test Suites: 15 passed, 15 total
Tests:       171 passed, 171 total
Snapshots:   0 total
Time:        1.646 s, estimated 2 s

$ npx tsc --noEmit
（退出码 0，无任何输出）
```

### 2. 新增 15 个测试逐项评估 & 既有 156 用例抽查

- **既有 156 用例**：抽查 `__tests__/AppReconnect.test.tsx:264-398`（a–f）、`__tests__/AppState.test.tsx:254-348`（6 个原有生命周期与原生事件用例）及 `__tests__/BrowseScreen.test.tsx`，原有断言与语义完整保留，未被弱化。
- **新增 15 个测试质量评估**：
  - `__tests__/AppReconnect.test.tsx`（+6，共 12）：
    - **C1 三个用例**（`412-526`）：验证了第 8 次失败后延迟 `ERROR` 不再调用 `connect`（`callsAfterExhaustion === 9`）、耗尽后手动重连失败后延迟 `ERROR` 不拉起自动重连。**盲区**：第 3 个用例 `耗尽后手动重连（成功）→ 耗尽/抑制被复位`（`487-525`）在第 `498-502` 行人为推进 `jest.advanceTimersByTime(4000)`「让 3s 抑制窗口消退」，掩盖了成功路径未重置 `suppressAutoRetryUntilRef` 的问题！
    - **M1 三个用例**（`534-625`）：验证了在途 `connect` 挂起后点击断开或切后台再 resolve 成功会调用 `stopTunnel`、以及在途挂起 TOFU 弹窗时点击断开使 `confirmTofu` 返回 `false` 且弹窗卸载。**盲区**：未覆盖 `handleReconnect` 在途取消。
  - `__tests__/AppState.test.tsx`（+3，共 9）：`H1-A`、`H1-B`、`H1-C`（`357-467`）分别验证 pending 期间用户断开、pending 期间切回后台、以及正常 `active` + `idle` 不被过度抑制（`connectMock` 从 1 次变为 2 次）。断言扎实（检查按钮、WebView 卸载、`connectMock` 次数、`stopTunnelMock` 未误调）。
  - `__tests__/BrowseScreen.test.tsx`（+6，共 22）：`H2a`、`H2b`（`337-377`）验证真实 `WebView` 卸载与 `reloadKey` 递增后的新实例重新渲染；`H3`（`379-399`）断言 `StatusBar.props.backgroundColor` 随暗/亮切换为 `#151c24` / `#ffffff`；`M2a`（`402-417`）验证 `onLoadStart` 回退；`M2b`（`419-436`）为源码字符串位置断言（单看较弱），但 **`M2c`（`438-492`）** 使用 `new Function('window', 'document', 'MutationObserver', script)` 在 fake-DOM 中真实执行脚本两次，实测每次都 `postMessage` 且 `observers` 保持 2 个未重复安装，具备行为验证强度。
- **关于“手术式回溯修复前代码”的声明**：由于工作区基于初始文档提交（`src/` 与 `__tests__/` 均为未跟踪文件，无 v10→v11 的 git commit 历史），无法通过 git checkout 直接复跑回溯对比，但经逐行对照 v10 代码位置与测试逻辑，除 `M2b`（纯字符串断言）及 `AppReconnect.test.tsx:498-502` 存在 `4000ms` 掩盖外，其余测试逻辑上均能捕捉对应 v10 缺陷。

---

## 三、图标与文档核验

### 1. 图标资源（PIL 实测）

- **`ic_launcher_monochrome.png`（L1 修复完成）**：
  - `mipmap-mdpi`: `(108, 108)` RGBA, alpha bbox `(35, 33, 73, 75)`
  - `mipmap-hdpi`: `(162, 162)` RGBA, alpha bbox `(52, 49, 110, 113)`
  - `mipmap-xhdpi`: `(216, 216)` RGBA, alpha bbox `(70, 66, 146, 150)`
  - `mipmap-xxhdpi`: `(324, 324)` RGBA, alpha bbox `(105, 99, 219, 225)`
  - `mipmap-xxxhdpi`: `(432, 432)` RGBA, alpha bbox `(140, 132, 292, 300)`（居中且位于 66% 安全区内）
- **`ic_launcher_foreground.png`**：`108/162/216/324/432 px` RGBA，bbox 合规。
- **`ic_launcher.png` / `ic_launcher_round.png`**：`48/72/96/144/192 px` RGBA，bbox 合规。
- **XML 资源**：`mipmap-anydpi-v26/ic_launcher.xml`、`ic_launcher_round.xml`、`values/ic_launcher_background.xml`（`#0B0F14`）均合法且引用一致。

### 2. 文档与契约核验

- **`docs/ARCHITECTURE.md` §12（208-232 行）**：除下文问题清单中的状态机遗留缺陷外，主题桥顺序/幂等/StatusBar（§12.1）、自动重连有界退避/错误码/TOFU（§12.2）、图标规格（§12.3）与实际实现一致。
- **`README.md`**：已更新至 `v11 / versionCode 11`（与 `android/app/build.gradle:85` 一致），补充了 108dp monochrome 图标与自动重连/主题桥说明；但第 `61` 行测试数仍为 `Jest 156 个`（实际 `171 个`），且提及「C2 状态机竞态」（v10 编号为 C1 与 H1–H3）。
- **`docs/BUILD-NOTES.md`**：目前停留在 v7/v10 预审记录（`223` 行），待并行 `build-v11` 更新（按规则不作为 REJECT 依据）。

---

## 四、问题清单

### CRITICAL
无。

### HIGH

#### [H1-NEW] C1 抑制窗口 `suppressAutoRetryUntilRef` 在连接成功后未清零，导致短时重连成功后再断线被永久吞掉
- **证据位置**：
  - `src/App.tsx:146-159, 162, 294-300, 436-448`
  - `__tests__/AppReconnect.test.tsx:487-525`（第 `498-502` 行人为等待 `4000ms`）
- **缺陷说明**：
  1. `runAutoRetryAttempt` 失败时设置 `suppressAutoRetryUntilRef.current = Date.now() + 3000`（`162, 187`），`handleReconnect` 失败时亦同（`448, 453`）。
  2. 但当后续连接**成功**时——无论是自动重连成功（`147`）、手动重连成功（`437`）、还是 `onTunnelStatusChanged` 收到 `connected`（`296`）——均只重置了 `autoRetryExhaustedRef.current = false`，**未将 `suppressAutoRetryUntilRef.current` 清零为 `0`**。
  3. **真实故障反例**：
     - 第 1 次自动重连失败（`t=0`，设置 3s 抑制至 `t=3000ms`），第 2 次退避 `2000ms` 后尝试并于 `t=2100ms` 连接成功；若隧道在 `t=2500ms`（重连成功后 400ms）再次真实断开并触发 `ERROR(SSH_UNREACHABLE/FORWARD_FAILED)`，`onTunnelStatusChanged` 在第 `300` 行命中 `Date.now() < suppressAutoRetryUntilRef.current`，**静默丢弃断线事件，不再自动重连**（原生此后处于 `ERROR` 态，不会再发事件）。
     - 同理，用户手动重连失败后立即再点手动重连并成功，3 秒内真实断开同样不会触发自动重连。
  4. `__tests__/AppReconnect.test.tsx:487` 标题声明验证「耗尽/抑制被复位」，但测试第 `498-502` 行在点击手动重连前先推进 `4000ms` 绕过了抑制窗口；若去掉该 `4000ms` 等待，用例直接失败。
- **修复建议**：
  - 在 `runAutoRetryAttempt` 成功分支（`147`）、`handleReconnect` 成功分支（`437`）以及 `onTunnelStatusChanged` 的 `s.state === 'connected'` 分支（`296`）同步置 `suppressAutoRetryUntilRef.current = 0;`。
  - 在 `__tests__/AppReconnect.test.tsx:487`（以及补充「第 1 次失败 → 第 2 次 2s 后成功 → 500ms 内再次 ERROR」）验证不等待 4s 时抑制窗口确已复位。

### MEDIUM

#### [M1-NEW] `cancelAutoReconnect` 在非活跃/后台时递增 `manualOpEpochRef` 误杀手动 TOFU 确认，且过期失败分支未抑制延迟 `ERROR`
- **证据位置**：
  - `src/App.tsx:110-132, 139-145, 298-307, 429-435, 457-460`
- **缺陷说明**：
  1. **手动重连 TOFU 遇切换后台/通知栏被误杀**：`handleReconnect` 进行中弹出 TOFU/mismatch 确认框时，若用户下拉通知栏（`inactive`）或切至终端核对 SSH 指纹（`background`），`AppState` 监听器调用 `cancelAutoReconnect()`，第 `116` 行无条件执行 `manualOpEpochRef.current += 1`（而 `autoInFlight` 为 `false`，弹窗仍留存）。用户切回并点击「确认并信任」后，`handleReconnect` 第 `429` 行因 `manualOpEpoch !== manualOpEpochRef.current` 判定已过期，**直接 `stopTunnel()` 杀掉用户刚确认建立的隧道**。
  2. **非活跃态延迟 `ERROR` 漏网**：当自动重连或手动重连在途期间 `AppState` 变为 `inactive`（仍在 `browse` 屏），`cancelAutoReconnect()` 使 epoch 递增；随后在途 `connect()` 失败，因提前在 `139` / `434` 行返回而跳过 `suppressAutoRetryUntilRef` 设置，且 `finally` 复位 `manualOperationRef.current = false`。下一帧原生投递的延迟 `ERROR` 到达 `onTunnelStatusChanged`（`298-307`）时，由于 `onTunnelStatusChanged` 未校验 `AppState.currentState === 'active'`，会在 `inactive` 状态下重新排程自动重连 timer。
  3. **附带**：`handleReconnect` 的 `finally`（`457-460`）未校验 `manualOpEpoch === manualOpEpochRef.current`，且 `cancelAutoReconnect` 未清除 `reconnectPending`，极端情况下可能影响跨页重建后的按钮状态。
- **修复建议**：
  - 将 `manualOpEpochRef` 仅用于用户显式退出/断开（`handleDisconnect` / `handleBack` / `handleSettings` / 新 `handleReconnect` / 卸载），不要在 `AppState !== 'active'` 的 `cancelAutoReconnect` 中递增（或若需取消手动重连则在 `AppState` 后台也一并取消其弹窗并清 `reconnectPending`）。
  - `onTunnelStatusChanged` 排程自动重连前校验 `AppState.currentState === 'active'`；对 `handleReconnect` 的 `finally` 增加 `if (manualOpEpoch === manualOpEpochRef.current)` 守卫；补测 `handleReconnect` 在途被断开/返回的取消用例。

### LOW

#### [L1-NEW] `README.md:61` 测试总数与 v10 编号描述过时
- **证据位置**：`README.md:61`
- **说明**：当前 Jest 实际为 `171` 个测试（15 suites），`README.md:61` 仍写 `Jest 156 个`，且提及 `C2 状态机竞态`（v10 报告实际为 `C1` 与 `H1–H3`）。

---

## 五、三项用户要求达成度

| 用户要求 | 当前实现状态 | 结论 |
|---|---|---|
| ① 顶栏与 DSH 页面使用同一主题 | `src/lib/theme.ts` 与 `BrowseScreen.tsx`（含 `StatusBar backgroundColor`、幂等且每次上报的 `THEME_SCRIPT`、`onLoadStart` 回退）已完整覆盖并经单测验证 | **已满足** |
| ② SSH 隧道断开后自动重连 | C1 主循环、H1 `AppState` 竞态、H2 错误页清理已修复；但成功路径未清零 `suppressAutoRetryUntilRef`（[H1-NEW]）与 `cancelAutoReconnect` 递增 `manualOpEpochRef`（[M1-NEW]）仍构成真实断线漏重连与手动确认误杀风险 | **未完全满足（需修 H1-NEW / M1-NEW）** |
| ③ 替换默认图标（好看） | 自适应图标、108dp `ic_launcher_monochrome.png`（108–432 px）、legacy 图标与 XML 资源全部合规且处于安全区内 | **已满足** |

---

## 六、未验证事项

1. 真机 / redroid 上 `build-v11` APK 的 `assembleRelease` 与端到端验收（包括真实 System WebView 主题同步、`StatusBar` 着色、第 8 次自动重连失败后真实 `SshTunnelCore.start()` 时序、Android 13+ 桌面主题图标渲染）由并行 `build-v11` 与 Lead 汇总。
2. `docs/BUILD-NOTES.md` 待 `build-v11` 落盘后核对版本号与测试总数。

---

VERDICT: REJECT
