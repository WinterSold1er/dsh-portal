# DSH Portal — 独立对抗式终审报告 v12（reviewer-3）

## 一、结论

本轮对 `fix-app-2` 提交的 4 项修复、15 个 Jest 测试套件（175 个用例）、TypeScript 类型检查，以及主题统一、自动重连、应用图标和文档一致性进行了独立复核。

- `fix-app-2` 确实修复了 v11 遗留的 3 处问题：
  1. `suppressAutoRetryUntilRef` 已在 `runAutoRetryAttempt` 成功、`onTunnelStatusChanged('connected')`、`handleConnected`、`handleReconnect` 成功路径全部清零，窗口内再次断线可正常恢复自动重连；
  2. 过期失败/异常路径已在 epoch 校验前写入 3s 抑制窗口，且过期成功尝试仍调用 `stopTunnel()` 清理孤立隧道；
  3. `onTunnelStatusChanged` 的前台校验仅在 `AppState.currentState != null && AppState.currentState !== 'active'` 时跳过，兼容 Jest 测试环境且不误伤真实前台场景。
- **但发现 1 项阻断级实质缺陷（HIGH）**：在「手动重连挂起 TOFU/不匹配确认 → 下拉通知栏（`inactive`）或切后台（`background`）核对指纹 → 回到前台（`active`）」的真实时序下，`AppState` 的 `'active'` 回调（`src/App.tsx:348-368`）**未检查 `manualOperationRef.current`**。由于 TOFU 确认发生在 `startTunnel()` 之前，原生隧道状态此时必然是 `idle` 或 `error`（而非 `connected`），回到前台后 `startAutoRetry()` 被无条件触发，导致并发 `connect()` 覆盖 `pendingResolveRef.current`、永久挂起 `handleReconnect()` 并把 `manualOperationRef.current` 锁死为 `true`（或在 <1s 内确认后额外发起重复连接）。对应测试 `__tests__/AppReconnect.test.tsx:733` 人为 mock 了 `state: 'connected'`（`"假隧道仍 connected"`），掩盖了该真实缺陷。

因此本轮终审裁决为 **REJECT**，需修复该 HIGH 缺陷（并建议顺手补齐 `handleReconnect` `finally` 的 epoch 守卫）后复审。

---

## 二、真实测试与类型检查输出

### 1. Jest 单元测试（`npx jest --silent`）

```text
npm notice run dsh-portal@0.0.1 npx
npm notice run 'jest' --silent
PASS __tests__/lib/url.test.ts
PASS __tests__/lib/reconnect.test.ts
PASS __tests__/lib/connect.test.ts
PASS __tests__/state/storage.test.ts
PASS __tests__/native/tunnel.test.ts
PASS __tests__/state/secrets.test.ts
PASS __tests__/lib/theme.test.ts
PASS __tests__/lib/errors.test.ts
PASS __tests__/state/types.test.ts
PASS __tests__/BrowseScreen.test.tsx
PASS __tests__/App.test.tsx
PASS __tests__/ConnectionScreen.test.tsx
PASS __tests__/AppAutoConnect.test.tsx
PASS __tests__/AppState.test.tsx
PASS __tests__/AppReconnect.test.tsx

Test Suites: 15 passed, 15 total
Tests:       175 passed, 175 total
Snapshots:   0 total
Time:        1.756 s, estimated 2 s
```

- 退出码：`0`（15 suites / 175 tests 全部通过，比 v11 的 171 tests 新增 4 个用例）。

### 2. TypeScript 类型检查（`npx tsc --noEmit`）

```text
tsc exit: 0
npm notice run dsh-portal@0.0.1 npx
npm notice run 'tsc' --noEmit
```

- 退出码：`0`（0 errors）。

---

## 三、逐项证据核验

### 1. `fix-app-2` 四项修复核验（`src/App.tsx` 与 `__tests__/AppReconnect.test.tsx`）

1. **抑制窗口在成功 / `connected` / 首次连接清零，窗口内断线恢复自动重连**
   - `src/App.tsx:152-155`：`runAutoRetryAttempt` 隧道成功时执行 `autoRetryExhaustedRef.current = false; suppressAutoRetryUntilRef.current = 0;`。
   - `src/App.tsx:301-306`：`onTunnelStatusChanged` 收到 `s.state === 'connected'` 时清零 `autoRetryExhaustedRef.current = false; suppressAutoRetryUntilRef.current = 0;`。
   - `src/App.tsx:388-394`：`handleConnected`（首次连接/连接页切入浏览页）执行 `suppressAutoRetryUntilRef.current = 0;`。
   - `src/App.tsx:460-463`：`handleReconnect` 手动重连成功时执行 `autoRetryExhaustedRef.current = false; suppressAutoRetryUntilRef.current = 0;`。
   - 测试断言核验：
     - `__tests__/AppReconnect.test.tsx:487-520`：已移除 v11 中掩盖缺陷的 `advanceTimersByTime(4000)`，耗尽后手动重连成功立即 `emitTunnelStatus(errorStatus('SSH_UNREACHABLE'))`，真实断言 UI 出现 `'自动重连中'` 且 `connectMock` 被调用 `callsAfterExhaustion + 2` 次。
     - `__tests__/AppReconnect.test.tsx:522-561`：新增用例验证第 1 次自动重连失败（1000ms 后设抑制至 `t0+4000`）→ 第 2 次（+2000ms）成功 → 500ms 后（仍在第 1 次失败的 3s 抑制窗口内）再发 `ERROR` → 触发 `'自动重连中'` 且 `connectMock` 调用 4 次。Fake timers 同步推进 `Date.now()`，无真实时钟竞争，断言真实有效。

2. **`cancelAutoReconnect` 不再递增 `manualOpEpochRef`，用户显式取消路径递增；后台/非活跃→前台 TOFU 流程**
   - `src/App.tsx:110-133`：`cancelAutoReconnect` 仅递增 `autoRetryEpochRef.current += 1`（`src/App.tsx:115`），不再修改 `manualOpEpochRef`。
   - `src/App.tsx:412`（`handleDisconnect`）、`src/App.tsx:426`（`handleSettings`）、`src/App.tsx:435`（`handleBack`）及 `src/App.tsx:443`（`handleReconnect` 开始）均显式递增 `manualOpEpochRef.current`。
   - 新增取消用例 `__tests__/AppReconnect.test.tsx:662-701` 真实验证了手动重连在途被 `status-disconnect` 取消后，延迟成功会调用 `stopTunnel()` 且 `webview` 数为 `0`。
   - **未闭合漏洞（详见第四节 [H1-v12]）**：`src/App.tsx:348-368` 的 `AppState` `'active'` 分支未检查 `manualOperationRef.current`，而 `__tests__/AppReconnect.test.tsx:732-740` 在该用例中把 `getTunnelStatusMock` mock 成 `state: 'connected'`（现实中 TOFU 阶段 `startTunnel()` 尚未调用，隧道不可能是 `connected`），导致测试通过但真实场景下仍会触发 `startAutoRetry()` 并发冲突。

3. **过期失败路径先写抑制窗口再 `return`，过期成功仍 `stopTunnel`**
   - `src/App.tsx:138-151`：`runAutoRetryAttempt` 在 `await connect(...)` 返回后先执行 `if (!(r.ok && r.mode === 'tunnel')) { suppressAutoRetryUntilRef.current = Date.now() + 3000; }`（`141-143`），之后才判断 `if (epoch !== autoRetryEpochRef.current)`（`145`），若过期且建立隧道成功仍 `void stopTunnel().catch(() => {})`（`147-149`）。
   - `src/App.tsx:193-194`：`runAutoRetryAttempt` `catch` 分支先写 `suppressAutoRetryUntilRef.current = Date.now() + 3000` 再校验 `epoch`。
   - `src/App.tsx:447-459`：`handleReconnect` 在 `await connect(...)` 返回后先执行 `if (!r.ok) { suppressAutoRetryUntilRef.current = Date.now() + 3000; }`（`449-451`），再判断 `manualOpEpoch !== manualOpEpochRef.current || stateRef.current.screen !== 'browse'`（`453`），过期成功仍调用 `stopTunnel()`（`455-457`）。
   - `src/App.tsx:478-479`：`handleReconnect` `catch` 分支先写抑制窗口。
   - 测试验证：`__tests__/AppReconnect.test.tsx:571-629`（自动重连过期成功清理隧道）、`662-701`（手动重连过期成功清理隧道）、`764-797`（自动重连在途 `inactive` 后失败、延迟 `ERROR` 不再排程，`connectMock` 保持 2 次）。

4. **`onTunnelStatusChanged` 的 `active` 校验兼容性与真实场景影响**
   - `src/App.tsx:315-316`：`if (AppState.currentState != null && AppState.currentState !== 'active') return;`
   - 在 Jest 默认未设置 `AppState.currentState`（`undefined`）时放行，在明确设置为 `'inactive'` / `'background'` 时跳过排程，且不影响第 `300` 行的 `setStatus(s)` 状态更新与第 `301-306` 行的 `connected` 状态复位。真实 Android RN 环境下 `AppState.currentState` 为 `'active'` / `'background'` / `'inactive'`，不会误伤正常前台重连。

### 2. 回归与测试质量检查

- 15 个套件 / 175 个用例无弱化或删除旧断言的情况（`__tests__/AppReconnect.test.tsx:498` 移除了掩盖 bug 的 `4000ms` 等待，属于增强而非弱化）。
- `__tests__/AppReconnect.test.tsx` 所有新增异步时序均使用 `jest.useFakeTimers()` + `jest.advanceTimersByTime(...)` + `flushMicrotasks()`，未依赖真实墙钟 `setTimeout` 竞态。
- 全 `src/` 检索未发现业务代码中的空 `catch` 吞异常、硬编码测试分支或无界重试（`src/screens/BrowseScreen.tsx:47,76,82,95,116,120` 为注入 WebView 的 ES5 DOM 检测字符串内的保护性 `try/catch`；`BrowseScreen.tsx:267`、`App.tsx:148,416,456` 为 best-effort 清理/外链打开忽略拒绝）。

### 3. 主题 / 图标 / 文档一致性核验

- **主题统一**：
  - `src/lib/theme.ts:14-37`：`parseThemeMessage` 严格校验 JSON 与 `type === 'dsh-theme'` 及 `scheme ∈ {'dark','light'}`；`resolveChromeScheme` 确保页面上报优先，无上报回退 `os !== 'light'`。
  - `src/screens/BrowseScreen.tsx:38-139`：`THEME_SCRIPT` 顶层每次注入均执行 `report()`，并以 `window.__dshPortalThemeBridge` 保证 `MutationObserver` 安装幂等，不重复注册观察器。
  - `src/screens/BrowseScreen.tsx:210-216`：`[url, reloadKey]` 变化重置 `pageScheme`、`loadError`、`crashed`、`httpNotice`、`interceptMessage`；`src/screens/BrowseScreen.tsx:415` `onLoadStart` 重置 `pageScheme(null)`；`432-436` `onLoadEnd` 清除 `crashed` 并再次注入 `THEME_SCRIPT` 兜底。
  - `src/screens/BrowseScreen.tsx:290,296`：`StatusBar` 的 `backgroundColor` 与顶栏同为 `theme.card`，`barStyle` 随 `isDark` 同步切换。
  - 对应单测 `__tests__/lib/theme.test.ts` 与 `__tests__/BrowseScreen.test.tsx:379-493` 覆盖上述路径并全部通过。
- **应用图标**：
  - `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` 与 `ic_launcher_round.xml` 均为合法 `<adaptive-icon>`，同时引用 `@color/ic_launcher_background`（`#0B0F14`，`android/app/src/main/res/values/ic_launcher_background.xml:3`）、`@mipmap/ic_launcher_foreground`、`@mipmap/ic_launcher_monochrome`。
  - PNG 尺寸实测合规：`ic_launcher_monochrome.png` 与 `ic_launcher_foreground.png` 在 `mdpi/hdpi/xhdpi/xxhdpi/xxxhdpi` 分别为 `108x108`、`162x162`、`216x216`、`324x324`、`432x432`；legacy `ic_launcher.png` 与 `ic_launcher_round.png` 分别为 `48x48`、`72x72`、`96x96`、`144x144`、`192x192`。
  - `android/app/src/main/AndroidManifest.xml:9-10` 正确声明 `android:icon="@mipmap/ic_launcher"` 与 `android:roundIcon="@mipmap/ic_launcher_round"`。
  - `design/icon/` 保留完整 SVG 源文件与预览图（`ic_launcher*.svg`、`preview-*.png`）。
- **文档与版本一致性**：
  - `docs/ARCHITECTURE.md:208-232`（§12）关于主题桥、JS 层有界自动重连、应用图标的架构描述与实现一致。
  - `android/app/build.gradle:85` 已升级至 `versionCode 12`。`README.md:7,61` 与 `docs/BUILD-NOTES.md:231-260` 仍为 v11 / 171 测试（因 `build-v12` 并行进行，记为 LOW，不作为 REJECT 依据）。

---

## 四、问题清单

### CRITICAL
无。

### HIGH

#### [H1-v12] 手动重连挂起 TOFU 确认期间切后台/通知栏回前台时，`AppState` `'active'` 回调未守卫 `manualOperationRef.current`，仍会并发拉起自动重连
- **证据位置**：
  - `src/App.tsx:348-368`（`AppState` `'active'` 分支）
  - `src/App.tsx:66-78`（`confirmationsRef` 共用单一 `pendingResolveRef.current`）
  - `src/App.tsx:460-471`（`handleReconnect` 成功路径未清可能存在的自动重连定时器）
  - `src/lib/connect.ts:74-126`（`probeHostKey` → `confirmTofu`/`confirmMismatch` → `startTunnel`）
  - `__tests__/AppReconnect.test.tsx:731-740`（测试中 `getTunnelStatusMock` 假定返回 `state: 'connected'`）
- **缺陷说明**：
  1. 手动重连 `handleReconnect()`（`src/App.tsx:440`）仅在隧道已断开（`idle` 或 `error`）时触发，且 `connect()` 在 `startTunnel()` 之前先执行 `probeHostKey()` 并弹出 TOFU/不匹配确认框（`src/lib/connect.ts:74-112`）。因此确认框挂起期间，原生 `getTunnelStatus()` 的真实状态必然是 `idle` 或 `error`，**绝不会是 `connected`**。
  2. 当用户下拉通知栏（`inactive`）或切去终端核对指纹（`background`）后返回前台（`active`）：
     - `src/App.tsx:352` 拿到 `s.state !== 'connected'`，第 `367` 行无条件调用 `startAutoRetry()`；
     - 立即将横幅改为 `"自动重连中：第 1/8 次，1s 后重试…"`, 并排程 1000ms 定时器；
     - **若用户 ≥1s 后点击「确认并信任」**：`runAutoRetryAttempt` 执行第二个 `connect()` 并覆盖 `pendingResolveRef.current`（`src/App.tsx:69`），导致 `handleReconnect()` 的 `await connect()` **永不 resolve**，`manualOperationRef.current` 永久卡在 `true`（此后所有 `onTunnelStatusChanged` 断线事件均被永久忽略）且 `reconnectPending` 永久卡在 `true`；
     - **若用户 <1s 内点击「确认并信任」**：`handleReconnect()` 成功返回后（`src/App.tsx:460-471`）未调用 `cancelAutoReconnect()`，第 `367` 行排出的 1000ms 定时器仍会在稍后触发一次重复 `connect()`。
  3. `__tests__/AppReconnect.test.tsx:733` 将回前台后的 `getTunnelStatusMock` 设为 `state: 'connected'`（注释写明「假隧道仍 connected，不再排程自动重连」），与真实运行条件矛盾并掩盖了该 bug。
- **可操作修复建议**：
  1. 在 `src/App.tsx:361-368` 的 `s.state === 'connected'` 判断之后、`setForegroundPrompt(true)` / `startAutoRetry()` 之前增加守卫：
     ```ts
     if (manualOperationRef.current) return;
     ```
  2. 在 `src/App.tsx:460` `handleReconnect()` 成功分支同步调用 `cancelAutoReconnect()`（与 `handleConnected` 一致，彻底消除残余定时器风险）。
  3. 修改 `__tests__/AppReconnect.test.tsx:703-762`：回前台时将 `getTunnelStatusMock` 改为真实的 `idleStatus()`（或 `errorStatus('SSH_UNREACHABLE')`），推进定时器 ≥ 1500ms 后再点击 `tofu-confirm`，断言期间未显示 `'自动重连中'`、未触发额外 `connect()`（总计仍 2 次）、确认后正常挂载 `54322` 且后续断线事件仍可触发自动重连。

### MEDIUM

#### [M1-v12] `handleReconnect` 的 `finally` 缺少 `manualOpEpoch` 校验，且用户取消路径未重置挂起的手动确认弹窗
- **证据位置**：
  - `src/App.tsx:482-485`（`finally` 无条件写 `manualOperationRef.current = false; setReconnectPending(false);`）
  - `src/App.tsx:126-132`（`cancelAutoReconnect` 仅在 `autoInFlight` 时清理 `pendingResolveRef`）
- **说明**：
  - 该问题已在 `FINAL-REVIEW-v11.md:167` 作为附带项指出。若 `handleReconnect` #1 在途期间用户触发 `handleDisconnect`（`manualOpEpochRef` 递增）→ 重新连接 → 再次发起 `handleReconnect` #2，之后 #1 才 settle，则 #1 的 `finally` 会提前将 #2 的 `manualOperationRef.current` 与 `reconnectPending` 置为 `false`。
- **可操作修复建议**：
  - 在 `src/App.tsx:482-485` 改为 `if (manualOpEpoch === manualOpEpochRef.current) { manualOperationRef.current = false; setReconnectPending(false); }`；并在 `handleDisconnect` / `handleSettings` / `handleBack` 显式递增 `manualOpEpochRef.current` 时一并清理 `manualOperationRef.current = false; setReconnectPending(false);` 及可能未决的 `pendingResolveRef`（若存在手动确认弹窗）。

### LOW

#### [L1-v12] `README.md` 与 `docs/BUILD-NOTES.md` 仍停留在 v11 / 171 测试（待 `build-v12` 同步）
- **证据位置**：`README.md:7, 61`、`docs/BUILD-NOTES.md:231-260`、`android/app/build.gradle:85`。
- **说明**：`build.gradle` 已更新为 `versionCode 12`，Jest 实际已达 `15 suites / 175 tests`；`README.md` 仍标注 `v11` / `171` 个 Jest 用例，`docs/BUILD-NOTES.md` 尚无 v12 记录。因 `build-v12` 与本审并行执行，本项仅作记录、不阻塞裁决。

---

## 五、三项用户要求达成度

| 用户要求 | 当前状态 | 结论 |
|---|---|---|
| ① 顶栏与 DSH 页面使用同一主题 | `src/lib/theme.ts`、`src/screens/BrowseScreen.tsx`（`StatusBar backgroundColor`、幂等且每次上报的 `THEME_SCRIPT`、`onLoadStart` 回退、重载清错）完整实现且单测通过 | **已满足** |
| ② SSH 隧道断开后自动重连 | C1 抑制窗口清零、过期失败抑制与过期成功清理、非 active 校验已修复；但手动重连 TOFU 挂起期间切后台/通知栏回前台仍被 `AppState` `'active'` 误触发 `startAutoRetry()` 并发撞车（[H1-v12]） | **未完全满足（存在 HIGH 缺陷）** |
| ③ 替换默认图标 | 自适应图标 XML、108dp `ic_launcher_monochrome.png`（108–432 px）、`ic_launcher_foreground.png`（108–432 px）、legacy 图标（48–192 px）及 Manifest 引用完整合规 | **已满足** |

---

## 六、未验证事项

1. **自动重连设备级 E2E**：真机/模拟器上 `SshTunnelCore` 断线投递 `ERROR` → 指数退避自动重连、第 8 次失败后延迟 `ERROR` 阻断、以及真机 HOME 切后台停隧道 → 回前台自动恢复的端到端实测尚未完成（待 `build-v12` 修复后执行）。
2. **桌面图标视觉显示**：Android 启动器主屏图标及 Android 13+ 主题图标（monochrome）真实渲染效果尚未在设备桌面截图核验。
3. **v12 APK 构建与 Kotlin JVM 单测**：因 `build-v12` 并行构建中，本审未占用 Gradle 锁运行 `./gradlew assembleRelease` / `testReleaseUnitTest`。

---

VERDICT: REJECT
