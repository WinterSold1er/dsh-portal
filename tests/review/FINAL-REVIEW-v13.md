# DSH Portal — 独立对抗式终审报告 v13（reviewer-4）

## 1. 结论

**裁决：`VERDICT: APPROVE`**

`fix-app-3` 已实质修复 `FINAL-REVIEW-v12.md` 指出的 1 项 HIGH 与 1 项 MEDIUM 缺陷，未引入新的竞态、状态卡死或 UI 复活回归；主题桥/状态栏/错误清理、Android 自适应与 monochrome 图标资源、`docs/ARCHITECTURE.md` §12 均与实现一致。全量 `npx jest --silent`（15 个套件 / 177 个用例）与 `npx tsc --noEmit`（0 错误）实测通过。发现 2 项 **LOW** 建议（文档版本/测试数字待同步、极窄时序下 `makeConfirmations` 进入弹窗前的代际早退保护），均不构成阻断。

---

## 2. 逐项审查证据（文件:行号）

### 2.1 `fix-app-3` 并发与代际修复深审（`src/App.tsx`）

1. **`AppState` `'active'` 守卫（HIGH 修复）**：
   - `src/App.tsx:374` 先调用 `setStatus(s)` 刷新隧道状态显示。
   - `src/App.tsx:379-381` 检查 `if (manualOperationRef.current || pendingResolveRef.current != null) return;`：
     - 当手动重连在途（含挂起在 TOFU/不匹配确认框、此时原生 `getTunnelStatus()` 为 `idle`/`error`）且用户下拉通知栏（`inactive`）或切后台再回到前台（`active`）时，仅更新 `status`，**不**调用 `setForegroundPrompt(true)` 与 `startAutoRetry()`，避免并发 `connect()` 覆盖 `pendingResolveRef.current` 导致 `handleReconnect()` 永久挂起或 `manualOperationRef.current` 锁死。
     - 正常自动重连流程中，`manualOperationRef.current` 始终保持 `false`（仅 `handleReconnect` 在 `src/App.tsx:493` 置 `true`）；若自动重连在途曾挂起确认框，进入 `inactive`/`background` 时 `cancelAutoReconnect()`（`src/App.tsx:139-146`）会提前 `resolve(false)` 并清空 `pendingResolveRef.current = null`。因此回到 `active` 时守卫不会误伤正常自动重连。
2. **`handleReconnect` 成功路径清重连定时器**：
   - `src/App.tsx:514-527` 在 `r.ok` 安装结果前先调用 `cancelAutoReconnect()`（`src/App.tsx:516`），并复位 `autoRetryExhaustedRef.current = false`、`suppressAutoRetryUntilRef.current = 0`，防止成功后再有已排程或残留的自动重连触发多余 `connect()`。
3. **`pendingOwnerEpochRef` 归属标签与 `makeConfirmations`**：
   - `src/App.tsx:58-90`：共享确认（`confirmationsRef = useRef(makeConfirmations(null))`，用于用户首次连接与自动重连）`ownerEpoch` 为 `null`；手动重连通过 `makeConfirmations(manualOpEpoch)`（`src/App.tsx:499`）将 `pendingOwnerEpochRef.current` 绑定为当次 `manualOpEpoch`。
   - `cancelAutoReconnect()`（`src/App.tsx:123-147`）不再无条件递增 `manualOpEpochRef`，且仅在 `autoInFlight === true` 时清理挂起确认（`src/App.tsx:139-146`），确保 `inactive`/`background` 不会误关手动重连的 TOFU 弹窗。
   - `handleDisconnect`（`src/App.tsx:429-451`）、`handleSettings`（`src/App.tsx:453-470`）、`handleBack`（`src/App.tsx:472-489`）作为用户主动取消路径，均同步递增 `manualOpEpochRef.current += 1`、复位 `manualOperationRef.current = false` / `setReconnectPending(false)`、并清空/关闭挂起的确认框（`p?.(false)`）。
4. **`handleReconnect` `finally` 代际守卫（MEDIUM 修复）**：
   - `src/App.tsx:538-553`：`finally` 仅在 `manualOpEpoch === manualOpEpochRef.current` 时复位 `manualOperationRef.current = false` 与 `setReconnectPending(false)`；否则仅当 `pendingOwnerEpochRef.current === manualOpEpoch && pendingResolveRef.current != null` 时才会 `resolve(false)` 并关闭弹窗。
   - 状态释放完备性核查：每次 `handleReconnect` 若未被取消/覆盖，其 `finally` 必满足 `manualOpEpoch === manualOpEpochRef.current` 而复位标志；若已被断开/设置/返回或新一轮 `handleReconnect` 替代，前者已同步复位标志，后者将在新一轮 `finally` 复位，不存在 `manualOperationRef` 永久卡死或过期任务误清/误关新操作状态及弹窗的问题。
   - 取消后防 UI 复活：`src/App.tsx:507-513` 对 `manualOpEpoch !== manualOpEpochRef.current || stateRef.current.screen !== 'browse'` 丢弃结果并在 `r.ok && r.mode === 'tunnel'` 时调用 `stopTunnel()` 清理孤立隧道；`runAutoRetryAttempt` 同理（`src/App.tsx:159-165`）。

### 2.2 测试质量审计

1. **`__tests__/AppReconnect.test.tsx`（18 tests 全过）**：
   - **修复后改写的 TOFU 并发测试**（`__tests__/AppReconnect.test.tsx:703-786`）：`getTunnelStatusMock` 改为真实反映 TOFU 挂起期状态的 `idleStatus()`（移除了 v12 中掩盖缺陷的 `connectedStatus()` mock），覆盖 `confirmTofu` 挂起 → `inactive` → `active(idle)` → `jest.advanceTimersByTime(1500)` 越过 1000ms 退避窗口 → 断言 `connectMock` 次数未增、无 `'自动重连中'`、弹窗留存 → 确认后加载 `http://127.0.0.1:54322/` 且未调用 `stopTunnel` → 再次 `active(idle)` 后仍可正常再次手动重连至 `54323`。
   - **新增用例 1**（`__tests__/AppReconnect.test.tsx:788-834`）：覆盖手动重连挂起 TOFU 确认期间直接收到 `AppState` `'active'` 事件（`idleStatus()`），断言 `connectMock` 保持 2 次、无 `'自动重连中'`、`tofu-confirm` 未被覆盖，确认后正常渲染 `http://127.0.0.1:54322/`。
   - **新增用例 2**（`__tests__/AppReconnect.test.tsx:836-918`）：覆盖 `op #1` 挂起 → `status-disconnect` 取消 → 重连回 `browse` → `op #2` 挂起于 TOFU（`54326`） → `op #1` 过期 settle（`54325`）→ 断言 `op #2` 的 `tofu-confirm` 弹窗未关闭、`connectMock` 保持 4 次、触发 `errorStatus('SSH_UNREACHABLE')` 不拉起 `'自动重连中'`（直接验证 `manualOperationRef` 未被过期 `finally` 误清）→ 确认 `op #2` 后正确渲染 `54326` 并清除 `'重连中…'`。
   - 其余 15 个既有用例（含 C1 抑制窗口清零、M1 取消清理、`inactive` 后延迟 `ERROR` 抑制等）均完整保留，无硬编码/特判/恒真断言（全 `__tests__/` 未见 `expect(true)`/`expect(false)`），全部使用确定性 fake timers + microtask flush。
2. **`__tests__/AppState.test.tsx`（9 tests 全过）**：
   - 原有 `background`/`inactive`/`active(idle)`/`active(connected)`/`getTunnelStatus` 抛错/原生事件以及 H1-A/H1-B/H1-C 竞态用例原意全部保留且通过。

### 2.3 主题 / 图标 / 文档核查

1. **主题桥与状态栏**（`src/screens/BrowseScreen.tsx` & `src/lib/theme.ts`）：
   - `StatusBar`：`src/screens/BrowseScreen.tsx:290` 使用 `barStyle={isDark ? 'light-content' : 'dark-content'}` 与 `backgroundColor={theme.card}`，与顶栏 `status-bar`（`src/screens/BrowseScreen.tsx:296`）同色板（暗 `#151c24` / 亮 `#ffffff`）。
   - `loadError`/`crashed` 清理：`src/screens/BrowseScreen.tsx:210-216` 在 `[url, reloadKey]` 变化时清零 `pageScheme`/`loadError`/`crashed`/`httpNotice`/`interceptMessage`；`onLoadEnd`（`src/screens/BrowseScreen.tsx:433`）复位 `crashed`；重连成功均递增 `reloadKey`（`src/App.tsx:178,426,527`）。
   - `THEME_SCRIPT` 幂等与上报：`src/screens/BrowseScreen.tsx:124` 的顶层 `report()` 位于 `if (!window.__dshPortalThemeBridge)`（`src/screens/BrowseScreen.tsx:127`）之前，保证重复注入必上报，同时 `MutationObserver` 安装（`install()`）仅首次执行。
   - `onLoadStart` 回退：`src/screens/BrowseScreen.tsx:415` 在新页面开始加载时重置 `setPageScheme(null)`，经 `resolveChromeScheme(null, osScheme)` 回退到系统主题。
2. **Android 图标资源**（`android/app/src/main/`）：
   - `AndroidManifest.xml:9-10` 引用 `@mipmap/ic_launcher` 与 `@mipmap/ic_launcher_round`。
   - `res/mipmap-anydpi-v26/ic_launcher.xml:1-6` 与 `ic_launcher_round.xml:1-6` 均为合法 `<adaptive-icon>`，引用 `@color/ic_launcher_background`（`#0B0F14`，`res/values/ic_launcher_background.xml:3`）、`@mipmap/ic_launcher_foreground` 与 `@mipmap/ic_launcher_monochrome`。
   - 5 套密度 PNG 实测全部为合法 8-bit RGBA PNG（`color_type=6`）：
     - `ic_launcher_monochrome.png` / `ic_launcher_foreground.png`：`108x108`（mdpi）、`162x162`（hdpi）、`216x216`（xhdpi）、`324x324`（xxhdpi）、`432x432`（xxxhdpi）。
     - `ic_launcher.png` / `ic_launcher_round.png`：`48x48`（mdpi）、`72x72`（hdpi）、`96x96`（xhdpi）、`144x144`（xxhdpi）、`192x192`（xxxhdpi）。
   - 矢量源文件与预览位于 `design/icon/`（4 个 `.svg` + 4 个预览 `.png`）。
3. **文档一致性**：
   - `docs/ARCHITECTURE.md:208-232`（§12）关于主题桥、JS 层有界 8 次自动重连（含 TOFU 复用与取消清理）、应用图标规范与当前代码实现完全一致。

---

## 3. 真实测试输出

### 3.1 `npx jest --silent`

```text
npm notice run dsh-portal@0.0.1 npx
npm notice run 'jest' --silent
PASS __tests__/lib/url.test.ts
PASS __tests__/lib/theme.test.ts
PASS __tests__/state/types.test.ts
PASS __tests__/lib/reconnect.test.ts
PASS __tests__/lib/connect.test.ts
PASS __tests__/state/storage.test.ts
PASS __tests__/state/secrets.test.ts
PASS __tests__/lib/errors.test.ts
PASS __tests__/native/tunnel.test.ts
PASS __tests__/BrowseScreen.test.tsx
PASS __tests__/App.test.tsx
PASS __tests__/ConnectionScreen.test.tsx
PASS __tests__/AppAutoConnect.test.tsx
PASS __tests__/AppState.test.tsx
PASS __tests__/AppReconnect.test.tsx

Test Suites: 15 passed, 15 total
Tests:       177 passed, 177 total
Snapshots:   0 total
Time:        1.941 s, estimated 2 s
```

### 3.2 `npx tsc --noEmit`

```text
npm notice run dsh-portal@0.0.1 npx
npm notice run 'tsc' --noEmit
(exit code 0, 0 errors)
```

---

## 4. 问题清单

- **CRITICAL**：无
- **HIGH**：无
- **MEDIUM**：无
- **LOW**：
  1. **文档版本号与测试数待随 `build-v13` 同步**：`android/app/build.gradle:85` 已更新为 `versionCode 13`，但 `README.md:7` 仍写 `v12 / versionCode 12`、`README.md:38` 写 `versionCode 11`、`README.md:61` 写 `Jest 175 个`（实际已为 177 个）；`docs/BUILD-NOTES.md` 目前记录至 v12（`versionCode=12`）。建议在 `build-v13` 完成后统一更新。
  2. **`makeConfirmations` 弹窗前代际早退保护（窄时序边界）**：`src/App.tsx:73-89` 中 `confirmTofu`/`confirmMismatch` 未在设置 `pendingResolveRef.current` / 打开弹窗前校验 `ownerEpoch != null && ownerEpoch !== manualOpEpochRef.current`。若手动重连尚处于 `probeHostKey()` 阶段即被用户断开并回到连接页再次发起 TOFU 连接，旧 `probeHostKey()` 随后返回时仍可能弹出过期的 TOFU 确认框。此为原有确认机制的极窄边界（非 `fix-app-3` 引入回归），后续可在 `makeConfirmations` 入口加一行 `if (ownerEpoch != null && ownerEpoch !== manualOpEpochRef.current) return Promise.resolve(false);` 进一步收口。

---

## 5. 三项用户要求达成度

| 用户要求 | 达成情况 | 依据 |
|---|---|---|
| ① 顶栏与 DSH 页面使用同一主题 | **已达成** | `src/lib/theme.ts` + `src/screens/BrowseScreen.tsx:38-139,190-193,290,296,408-436` + `__tests__/BrowseScreen.test.tsx` / `__tests__/lib/theme.test.ts` 全过 |
| ② SSH 隧道断开后自动重连 | **JS 状态机与单测已达成；设备级自动重连 E2E 待补充** | `src/lib/reconnect.ts` + `src/App.tsx:123-255,311-554` + `__tests__/AppReconnect.test.tsx`（18 tests）/ `__tests__/AppState.test.tsx`（9 tests）全过；v12 已知并发问题已修复 |
| ③ 替换默认图标 | **资源与配置已达成；设备桌面图标显示待真机核验** | `android/app/src/main/AndroidManifest.xml:9-10` + `mipmap-anydpi-v26/` + 20 个合规 PNG（108–432 / 48–192）+ `design/icon/` |

---

## 6. 未验证事项

1. **自动重连设备级 E2E**：因 x86_64 redroid 模拟器无 `ssh-keygen` 且缺少真实 SSH 服务端环境，真机/模拟器上 `SshTunnelCore` 断线投递 `ERROR` → 指数退避自动重连、第 8 次失败后延迟 `ERROR` 阻断、HOME 切后台停隧道 → 回前台自动恢复尚未完成端到端实测。
2. **桌面图标视觉显示**：Android 启动器 apps drawer 中（redroid QuickstepLauncher 仅显示系统自带少数应用）未列出应用图标，主屏图标与 Android 13+ monochrome 主题图标的真实桌面渲染尚未在设备截图核验（APK 内 PNG 尺寸/格式已合规）。
3. **v13 APK 构建与 Kotlin JVM 单测**：本独立终审未运行 `./gradlew assembleRelease` / `testReleaseUnitTest`（留待并行 `build-v13` 完成打包与校验）。

---

VERDICT: APPROVE
