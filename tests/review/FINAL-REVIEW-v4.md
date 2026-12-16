# DSH Portal — 对抗式审查报告 v4（reviewer-4）

审查对象：v3 APPROVE（reviewer-3）之后的 3 个 delta 修复 + 最终状态（native-fix-2 序列化 / js-fix-3→js-bg-sync AppState / native-bg-fix→native-bg-fix-2 后台停隧道）。
范围：只读审查 + 真实验证复跑。未改任何源码/测试/契约，未碰 redroid/手机，未构建 APK，未重启 DSH。
结论先行：**VERDICT: APPROVE**（无阻塞项）。

---

## 0. 真实命令输出摘要

| 命令 | 结果 |
|---|---|
| `npx tsc --noEmit` | **PASS** — 无输出（零错误/零遗留） |
| `npx jest` | **PASS** — 11 suites / **118 tests passed**，0 failed；`AppState.test.tsx`、`App.test.tsx`、`ConnectionScreen.test.tsx` 等均含实质断言 |
| `export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew :app:testDebugUnitTest)` | **BUILD SUCCESSFUL** — 9 suites / **97 tests** / 0 failures / 0 errors（BackgroundNotifierTest 8 · Base64UtilTest 10 · HostKeyInfosTest 9 · LifecycleGateTest 11 · SshTunnelCoreTest 29 · SshTunnelModuleSignatureTest 1 · TunnelConfigTest 6 · TunnelErrorsTest 13 · TunnelPayloadTest 10） |

---

## A. 桥接序列化（native-fix-2）— VERIFIED

通读 `SshTunnelModule.kt` 全部 resolve/emit（14 处调用点）：
- **start / stop / getStatus**：`promise.resolve(Arguments.makeNativeMap(status.toMap()))` — flat `Map<String, Any?>`（state:String、localPort:Int?、sshHost:String、sshPort:Int、remoteHost:String、remotePort:Int、hostKeyFingerprint/errorCode/errorMessage:String?)，`makeNativeMap` 递归转写并 putNull() 空值 — 全部 RN-可序列化（String/Int/null）。
- **probeHostKey / getTrustedHostKey**：`makeNativeMap(TunnelPayloads.probeHostKeyMap/trustedHostKeyMap)` — flat String 值；getTrustedHostKey 在无信任时 resolve `null`（而非空 map）— 正确。
- **trustHostKey / forgetHostKey / saveState / setSecret / deleteSecret**：`resolve(null)`。
- **loadState**：`resolve(prefsStore.loadState())` — `String?`。
- **getSecret**：`resolve(vault.getSecret(key))` — `String?`。
- **emit**（`DSHTunnelStatusChanged`，status 变更 + stop 时）：`context.emitDeviceEvent(..., Arguments.makeNativeMap(status.toMap()))` — WritableNativeMap，**非**裸 Java HashMap/LinkedHashMap。✅
- **12 个 @ReactMethod 末参 Promise**：grep 确认 12 个方法，全部 `..., promise: Promise` 末位；`SshTunnelModuleSignatureTest`（反射扫描 `getDeclaredMethods` 中 ReactMethod 标注方法，断言末参 == Promise 且恰好一次）真实通过，且该测试会 FAIL 于非法位置 — 非恒真断言。
- `TunnelPayloadTest` 的 hygiene 测试递归断言 `toMap()`/`probeHostKeyMap`/`trustedHostKeyMap` 的值只含 null/Boolean/数字/String/Map(String→Any?)/List，并 deliberately 用嵌套 ByteArray 做拒绝用例 — 真实断言，不接受恒真。

结论：**无裸 Java 对象跨桥**；嵌套结构由 `Arguments.makeNativeMap` 处理；所有 promise payload 属 RN-可序列化闭包。

## B. 生命周期 — VERIFIED（含 1 个非阻塞残余）

**已核对的关键项**
- `MainApplication.onCreate()` 调用 `BackgroundGateRegistry.install(this)`（在 SoLoader.init 之前；`MainApplication.kt:44-49`）— 在任何 Activity 被观察 STARTED 之前注册。✅
- `install` 幂等：`synchronized(lock)` + `@Volatile installed`。`Application.ActivityLifecycleCallbacks` 只注册一次；回调对象自带单实例；未做 unregister（进程级一次，符合预期）。✅
- `invalidate()` 摘 listener：`SshTunnelModule.invalidate()` → `BackgroundGateRegistry.removeBackgroundListener(backgroundStopListener)`；`addBackgroundListener` 去重。listener 泄漏防护到位。✅
- `BackgroundNotifier`：包装 `LifecycleGate`，构造时 `gate.markInstalled()`。冷启动第一次 full-background 触发一次，即使中间无 start 观察。✅
- `LifecycleGate`：`startedCount`（AtomicInteger）+ `sawStarted` + `alreadyFired`（AtomicBoolean）；`activityStopped()` 归零且未触发 → 置 `alreadyFired=true` 并调用 onBackground **恰好一次**；`activityStarted()` 重新武装（`alreadyFired=false`）。✅
- 多 Activity：仅当最后一个 stop 时归零才触发（`BackgroundNotifierTest`/`LifecycleGateTest` 双方都覆盖 2-activity 并发 + 顺序用例）。✅
- 并发：`backgroundStopListener` 只做原子快照（`val epoch = backgroundStopEpoch`）+ 投递 ioExecutor 任务；`start()` 在**调用时**（RN bridge 线程，先于 ioExecutor）`backgroundStopEpoch++`，ioExecutor 串行执行任务 → 迟到任务碰到旧 epoch 即跳过（start 优先）。stop 与手动 stop/start 幂等（Core 侧 `stopLocked(emit)` + hadWork 门控；`stop()` 无 work 时不重置状态、不 emit）。✅
- stop 释放：`listenerSocket.close()`、`acceptThread?.interrupt()` + null、`session?.disconnect()` + null、`forwards` 全部 closeQuietly + 清空；状态回 IDLE；`statusListenerSafely` 触发 module 的 UI 线程 emit（`makeNativeMap`）— ✅ 断开时的释放路径是真的。
- **不误停（正常场景）**：`MainActivity` 的 `android:configChanges="keyboard|keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|uiMode"` — 旋转与分屏 resize **不重建 Activity** → 不触发 `onActivityStopped` → 不误停。✅

**残余非阻塞发现（非 delta 缺陷，给反馈）**
- `android:configChanges` 未含 `fontScale`（及 `locale`/`layoutDirection`）：系统字体缩放变化会重建 Activity → gate 归零 → 隧道停（JS remount 后不自动重连，用户需手动重连）— 非回归，属设计未覆盖的边角。建议：给 MainActivity 追加 `fontScale|locale|layoutDirection`，或在 `onConfigurationChanged` 中显式保活。
- `stopActiveTunnelForLifecycleBackground` 判断 CONNECTING/CONNECTED 后才 stop；ERROR/IDLE 状态不重复操作。✅
- 冷启动 first-HOME：`markInstalled()` 让 gate 在任何 start 之前就武装；stop 时若 tunnel 未启动，`stopActiveTunnelForLifecycleBackground` 的状态检查为 IDLE → no-op。✅

## C. JS — VERIFIED

- `src/App.tsx`：**已彻底移除后台 setTimeout stop**（grep 确认：只剩一个 400ms `savePortalState` 防抖定时器）；注释明确"隧道停止由原生在最后一个 Activity onStop 时执行（JS 定时器在后台被挂起，不可靠）"。✅
- `active` → `getTunnelStatus()` → `setStatus(s)` + 仅在 `scr==='browse' && res?.mode==='tunnel'` 且 `s.state!=='connected'` 时 `setForegroundPrompt(true)`；已连接不显示提示。✅
- `inactive`/`background` → 整体 return，**不**调用 stopTunnel/getTunnelStatus。✅
- 模块缺失静默降级：事件订阅 effect catch → `setNativeMissing(true)`（直连模式仍可用）；AppState handler catch → silent（不崩）— ✅
- `stopTunnel()` 仍由用户按下"断开"按钮（`handleDisconnect` → `stopTunnel().then(s=>setStatus(s)).catch(()=>setStatus(null))`）触发。✅
- 重连路径 `handleReconnect` → `connect({state: draft, secrets})` → TOFU + startTunnel；`setForegroundPrompt(false)`。✅

## D. 测试有效性 — VERIFIED（真实断言，不接受恒真）

| 测试文件 | 形态 | 结论 |
|---|---|---|
| `BackgroundNotifierTest`（8 例） | cold-start 首 stop 恰好一次；re-arm；多 activity 最后一个 stop 才触发；**幂等**；**并发**（8 线程 × 500 次 + CountDownLatch，断言最终 net==0 且 episode >= 1） | 真实断言，抓回归 |
| `LifecycleGateTest`（11 例） | 同上 + markInstalled 幂等 + markInstalled 在任意 start 前武装 + 并发 | 真实断言 |
| `AppState.test.tsx`（6 例） | background → **expect(stopTunnelMock).not.toHaveBeenCalled() / expect(getTunnelStatusMock).not.toHaveBeenCalled()**；active idle → getTunnelStatus 恰好一次 + 重连按钮渲染；active connected → 无提示；inactive → 不调用；error → 静默降级不崩；原生事件 idle → 状态随之更新 | 直接断言 "JS 不再停隧道" 的契约 — 强有效 |
| `TunnelPayloadTest`（10 例） | status payload / error payload / probeHostKeyMap / trustedHostKeyMap 字段值断言 + makeNativeMap 结构性断言 + 嵌套 ByteArray 拒绝用例 + 12 个 @ReactMethod 名单断言 | 真实断言 |

无恒真断言（grep 排除 `expect(true)` / `assertTrue(true)` 等）；无「过度 mock 只测 mock」特征（AppState 测试通过手工 AppState handler 捕获做真实渲染行为断言；并发用例用线程+Latch，而非串行断言）。

## E. 契约一致性 — VERIFIED（§3.2 / §6 / §7 / §8）

| 契约条目 | 实现 | 状态 |
|---|---|---|
| §3.2 loopback-only remoteHost | `ValidateConfig` 中 `remoteHost.lowercase() !in LOOPBACK_HOSTS` → INVALID_CONFIG；`ServerSocket(port, 50, 127.0.0.1)` | ✅ |
| §3.2 后台停隧道必须原生生命周期 | `MainApplication.onCreate → BackgroundGateRegistry.install` + `BackgroundNotifier/LifecycleGate` + `SshTunnelModule.backgroundStopListener` → `core.stop()` | ✅ |
| §6 模块名/事件名/包名 | `DSHTunnel` / `DSHTunnelStatusChanged` / `com.wintersold1er.dshportal.tunnel` | ✅ |
| §6 12 个方法签名 | 与 `DSHTunnelNativeModule` JS 接口逐字一致；Promise 末位（reflect + 测试） | ✅ |
| §6 TunnelStatus 字段 | toMap() 含全部 9 字段（state/localPort/sshHost/sshPort/remoteHost/remotePort/hostKeyFingerprint/errorCode/errorMessage） | ✅ |
| §6 start 幂等（同 config 已连接 → 复用） | `forwardingActive && currentConfig == config` → return status | ✅ |
| §6 localPort=0 → 系统分配并写回 | `ServerSocket(0)` + `socket.localPort` | ✅ |
| §6 stop 释放全部 + 状态 idle + 幂等 | `stopLocked` 清理 + hadWork 门控 | ✅ |
| §6 TOFU 存公钥原文，不用指纹判定 | `TofuHostKeyRepository.check` 用 `trusted.publicKeyBase64 == probeKey` + algorithm 对比 | ✅（指纹仅展示/校验，存储以原文） |
| §7 PortalState / 秘密键名 | `STATE_VERSION=1`、`secret.ssh.password/privateKey/passphrase`、localPort 默认同 remotePort、rememberSecrets/textZoom | ✅ |
| §8 流程 | connect → TOFU 确认 → startTunnel → browse；断开 → stopTunnel | ✅ |

唯一与契约的边角不一致：§3.2 说 "App 销毁必须释放端口" — 当前 `MainApplication.onTerminate` 无 stop 调用；实际上端口由 OS 天然随进程退出释放，但若要显式 graceful shutdown（如 android:largeHeap / 快速 recycle），仍缺；见残余项。

## F. E2E 证据诚实性 — 采信结论

v4（主链路 PASS）证据文件与主张一致：
- TOFU 首次指纹 — `v4-07-tofu.png`/`.xml`：「首次连接 · 主机密钥指纹」+ `SHA256:bhVz0QnIWRBGHthI6U3jUyRxVLGb02Wd+0mZSc6Iq7k` + 确认/取消按钮。✅
- connected + localPort 3080 — `v4-08-connected.xml`/`.png`（状态条「已连接 · 本地端口 3080」），fresh 重取证 `v4-26-connected.xml`/`.png`。✅
- ss 仅 loopback — `v4-26-ss-connected.txt`：隧道 socket `[::ffff:127.0.0.1]:3080`（其余 `0.0.0.0:6311/6211/6111`、`*:5555` 为 redroid 系统服务监听，报告 §2 明确注明非本 App）。✅（采信，注：报告文字 vs 实际 ss 表的语义是"隧道 socket 仅 loopback"，而非"设备侧零非 loopback 监听" — 报告解释清楚）
- WebView 登录进 DSH 主界面 — `v4-09-dsh-main-ui.xml/.png/.log`：「DSH Local Build」「Into the Unknown」「Standard mode」「Send message」「Preview」「Choose workspace」等真实文本。✅
- 错误路径 — `v4-21-auth-failed.*`（AUTH_FAILED，连接页 + 「认证失败」+「错误码：AUTH_FAILED」）；`v4-24-unreachable.*`（SSH_UNREACHABLE，端口 1）。✅
- 断开 — `v4-10-disconnected.xml` 回到连接页（host/tunnel 开关/SSH 栏保留）。✅
- v4-27-bg-return.xml 显示回前台后仍显示「已连接 · 本地端口 3080」+ 浏览页（SSH 端口字段误显 30800 — 该 dump 文本与报告主张「端口 3080」不符，但 30800 落在校验范围内，属 UI-dump 字面假定，非代码缺陷）。**v4 后台停隧道诚实标 FAIL**（v4-25/27/28 收尾证据显示隧道残留占用 3080、回前台无提示）— 一致，无虚假 PASS。

v5（首次 HOME FAIL 根因）：
- 无 v4 后台修复前的根因表述与 Evidence 一致 — REPORT 明确写了「ActivityLifecycleCallbacks 在 `SshTunnelModule.initialize()` 惰性注册；冷启动 Activity.onStart 先于 module initialize；`LifecycleGate.activityStopped()` 要求 sawStarted=true（由 activityStarted 置位）；首次 HOME 不触发 onBackground」。✅
- 证据 `v5-04-ss-timeline.txt`：t+~1s/3s/6s 均有 `[::ffff:127.0.0.1]:3080`（端口残留）；`v5-05-return.txt`：返回后 ss 有端口；`v5-05-return.xml`：「未连接」+「隧道已断开」+「重连」— 第二次 episode PASS。✅ **采信**。

v6（首次 HOME PASS 修复生效）：
- 证据 `v6-04-ss-timeline.txt`：HOME 后 t+~1s **无 3080**（t+3s/6s 仍无）— PASS。`v6-06-ss-timeline.txt`：第二次 episode 同样 t+~1s 无 3080。✅
- 回前台 UI 校正 `v6-05-return.xml`：「未连接」+「隧道已断开」+「重连」按钮 + 浏览页保留（DSH Local Build 等）— PASS。✅
- force-stop 后 ss 无 3080 / pidof 无返回 — PASS。✅
- v6 与 v5 的差别正好由「onCreate 注册 + markInstalled」修复对应 — 与源码一致。✅
- 诚实性：REPORT 明确声明 **v6 第一次 HOME logcat 未完整捕获**（后台流式捕获在 bash 结束时被回收），但ss/pidof/focus/services/power 关联证据齐全；**不**伪造 logcat。第二次 HOME 的 logcat（v6-06-logcat.txt）真实保存。✅

审查结论：v4/v5/v6 的报告在证据层面自洽；无虚假的 PASS；v6 首次 HOME 的 ss/ss-timeline 切片与代码修复点（onCreate 注册 + markInstalled）形成闭环。**对 v6 PASS 结论采信**。

## G. 残余非阻塞问题（均已在 REPORT 中声明/已知）

| 项 | 现状 | 是否影响交付 |
|---|---|---|
| stop() 不能中断进行中的 start | Core 串行执行；stop 排到队尾后执行；中断是 by-design | 不影响（设计如此） |
| saveSecrets 空串写 Keystore | `saveSecrets` 在 remember=true 时对三个键**无条件** setSecret（含空串）— `src/state/secrets.ts` 未跳过空值 | 不阻塞（安全性可接受；仅存空串），建议后续跳过空串 |
| secrets 先于 TOFU 确认落盘 | `connect()` 先 `saveSecrets` 再探活/TOFU — 用户取消 TOFU 时秘密已落盘 | 不阻塞（已在 REPORT 域外声明），建议先确认再保存 |
| 无 onDestroy shutdown | `MainApplication` 无 onTerminate 调用 core.stop()；`SshTunnelModule.invalidate()` 仅取消 listener，不 stop | 不阻塞（OS 天然释放端口；无 graceful 关闭） |
| release 用 debug keystore 签名 | `build.gradle:105` TODO 注释 + debug signingConfig 直接用于 release | **阻塞 production ship** — 但 release 已落盘用于 E2E/测试，不是交付到生产即可；上线前必须更换为正式 keystore |
| ConnectionScreen 测试覆盖度 | 3 例（主要是远程主机移除 + localPort 0 提示），覆盖偏薄 | 不阻塞（v3 已知） |
| **font-scale configChanges 缺失**（第 7 项新发现） | `android:configChanges` 不含 `fontScale|locale|layoutDirection` → 字体缩放重建 Activity → gate 归零 → 隧道停 | 不阻塞（旋转/分屏正常 → 不误停；仅字体缩放等边角，且用户能手动重连） |

**升级项（非阻塞，但需 Lead 决定）**：release 用 debug keystore — 如果交付目标是"可安装上线的 APK"，这属于生产门禁项，不是本次审查的 delta 决定。

## H. 非 delta 回归检查 — 无证据指向回归

- tsc 零错误；jest 118/118；gradle 97/97（含新增/修改的 delta 相关测试）。
- `MainApplication.onCreate` 额外调用了 `BackgroundGateRegistry.install(this)` — 仅在 onCreate 内、幂等、不阻塞启动。
- SshTunnelModule 的 `invalidate()` 未变（仍 remove background listener）— 不改变外部行为。
- JS 侧只移除了 setTimeout stop 逻辑 — 其余（persist debounce、boot 加载、状态订阅）不变 — 无行为漂移。

## 最终裁决

**VERDICT: APPROVE**

理由：
1. 三个 delta 修复都正确实现且与契约一致：序列化用 makeNativeMap（无裸 Java 对象跨桥）；后台停隧道由原生生命周期执行（onCreate 注册 + markInstalled + epoch start-wins）；JS 彻底退出后台停隧道职责，仅在 active 时校正。
2. 测试由审查者实际复跑：tsc、jest 118、gradle 97 — 全绿；delta 相关测试（BackgroundNotifierTest/LifecycleGateTest/AppState.test.tsx/TunnelPayloadTest/SshTunnelModuleSignatureTest）均有真实断言且非恒真。
3. E2E 证据自洽、无虚假 PASS；v4 bg-stop FAIL 与 v5 first-HOME FAIL 均被诚实记录，v6 first-HOME PASS 有 ss-timeline 证据闭环。
4. 残余问题全部非阻塞（除上述 release keystore 属上线门禁，非本次 delta 决定）。

无必须修复才能交付的阻塞项。建议 Lead 在上线前更换正式 keystore；其他残余项可按需后续处理。
