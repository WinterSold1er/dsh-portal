# DSH Portal — E2E 证据报告（v3 最终验收 · redroid · 2026-11-30）

- **目标**: redroid（快速回归）上干净安装 release APK 并端到端验证连接页、直连模式、SSH 隧道模式（主链路）、TOFU、错误路径、后台停隧道、不干扰手机使用；产出可复现证据。真机 oneplus-pjz110 由 Lead 另行安排（未操作）。
- **相关文件**: `tests/e2e/run.sh`、`tests/e2e/teardown.sh`、`tests/e2e/driver.py`、`tests/e2e/.env`（gitignore，密码/token/登录链永不入库）、`tests/e2e/evidence/`
- **APK**: `android/app/build/outputs/apk/release/app-release.apk`（versionCode=3, versionName=1.0, compileSdk 35, minSdk 24, targetSdk 34, only INTERNET）

## 一句话结论

**安装/冒烟/直连模式/不干扰：PASS。SSH 隧道模式（主链路）：FAIL/不可验证 —— 发现源码缺陷（原生 Promise 序列化 bug，见「源码缺陷清单」）。错误路径与后台停隧道：UNVERIFIED（被同一 bug 阻塞）。**

## 结果总表

| # | 步骤 | 结论 | 证据 / 说明 |
|---|------|------|-------------|
| 1 | 干净安装（卸载旧 → 装 v3 → versionCode=3） | **PASS** | `dumpsys package` 输出 `versionCode=3 minSdk=24 targetSdk=34`, `versionName=1.0` |
| 2 | 冒烟（无 FATAL / 无 Promise must / 无 AndroidRuntime；连接页渲染） | **PASS** | `evidence/v3-smoke-logcat.log`（94 行，grep 无 FATAL/Promise must/AndroidRuntime）；`evidence/v3-01-connection-page.png` / `.xml`（连接页正常渲染） |
| 3 | 直连模式（100.92.178.83:8088 → WebView 显示服务端 401 登录页，不出现 App 自己的错误页） | **PASS** | `evidence/v3-direct-browse.png`（111KB）；`evidence/v3-direct-after-connect.xml`（BrowseScreen + 「直连模式」 + 设置/重载/断开）；无「页面无法加载/页面加载失败」文本；日志干净（chromium WebView 125 sandboxed 进程）；服务端侧 `curl -s -i http://100.92.178.83:8088/` → HTTP 401，body 含 "Connect to this Host"（未展示 token）；断开后回到连接页且 draft 保留（`evidence/v3-direct-after-disconnect.xml`：host/port/tunnel 开关 3080 保留） |
| 4 | 隧道模式（主链路）：TOFU 弹窗 → 确认 → connected + localPort → ss -tlnp 仅 127.0.0.1:<port> → WebView 登录页 → 登录 → DSH 主界面 → 断开 | **FAIL（源缺陷，未完成）** | 见下节详述。connect 触发后流程失败且无可操作界面；未生成任何隧道/ss 证据 |
| 5 | 错误路径：错误密码 → AUTH_FAILED；端口不可达 → SSH_UNREACHABLE；HOST_KEY_MISMATCH | **UNVERIFIED（被步骤 4 缺陷阻塞）** | 流程在首次 native 调用前/中即失败，永不到达 SSH 握手与认证；图中无 TOFU/认证/错误路径证据 |
| 6 | 后台停隧道：connected 时 HOME → 3-5s 后端口关闭 → 回 App 有重连提示 | **UNVERIFIED（被步骤 4 缺陷阻塞）** | 隧道从未建立 |
| 7 | 不干扰：无前台服务 / 无 VpnService / 无 wakelock；force-stop 后无残留 | **PASS** | `evidence/v3-activity-services.txt`：无 dshportal 服务，所有 `startForegroundCount=0`；`dumpsys power`：`PowerManagerService.WakeLocks: ref count=0`；`ss -tlnp`（force-stop 后）：仅 system 端口（adb 5555、6311、6211、6111），无 App 监听；`am force-stop` 后 `pidof` 无返回 |
| 8 | 本报告 | **PASS（本次更新）** | — |

## 步骤 4 隧道模式（主链路）详情 — FAIL

**现象**：连接页（服务器地址 100.92.178.83、端口 3080、开启「通过 SSH 隧道」、SSH 主机 100.92.178.83、SSH 端口 22、SSH 用户名 dshportal-e2e、密码已输入（masked ✓）），点「连接」后：
- 界面立即切换到 SSH 配置区；不出现 TOFU 指纹弹窗；不显示状态条；不进入 BrowseScreen；无「已连接/localPort」确认；
- 连接流程阻塞/失败；内部错误 banner 在 `setError(null)` 后清除，随后不再渲染（app 无 JS console 输出，日志为空）。

**证据**：
- `evidence/v3-tunnel-connect-failure.png`（74727B，连接页状态）
- `evidence/v3-tunnel-connect-failure.xml`（13018B，uiautomator dump：ssh-host/ssh-port/ssh-user/password-input/remember-secrets/advanced-toggle，无 tofu-* testID，无 浏览页）
- `evidence/v3-tunnel-connect-failure.logcat.txt`（29KB；无 FATAL/AndroidRuntime/Promise must —— 原生层也无未捕获异常可见）

**根因（源码缺陷，未修）**：所有 Promise 返回方法在 Kotlin 侧 resolve 时传入 **Java `Map`**，而旧 React Native bridge（newArchEnabled=false，RN 0.76.9）用 `Arguments.fromJavaArgs()` 序列化 promise 结果，其支持类型仅为 `null / Boolean / Integer / Double / Float / String / WritableNativeMap / WritableNativeArray`。`LinkedHashMap` 抛出 `RuntimeException("Cannot convert argument of type class java.util.LinkedHashMap")`。
- 出错点：`SshTunnelModule.kt` 中 `probeHostKey`（`promise.resolve(mapOf("algorithm" to …, "fingerprintSha256" to …, "publicKeyBase64" to …))`）、`getTrustedHostKey`（同模式）、`start`/`stop`/`getStatus`（`promise.resolve(status.toMap())`，`TunnelModels.toMap()` 为 `linkedMapOf(...)`），以及状态事件 `context.emitDeviceEvent("DSHTunnelStatusChanged", status.toMap())`（同样的 marshal 问题，被 try/catch 静默吞掉）。
- 连接流程的第一个 native 调用即 `Promise.all([getTrustedHostKey, probeHostKey])`（`src/lib/connect.ts`），因此**未到达 TOFU / 认证 / SSH 握手任何阶段**。
- 直连模式不触发任何 native 调用，故 v3 直连模式正常 —— 这是唯一绕开该缺陷的路径。
- 早期 v26 截图曾捕获到可见 banner 文本：`内部错误：请稍后重试（Internal error: Cannot convert argument of type class java.util.LinkedHashMap）` + `错误码：INTERNAL`（证据保存在内存记录中，该 banner 在 handleConnect 内 `setError(null)` 后清除）。

**注**：隧道连接过程会先 probe 主机密钥并展示 TOFU 指纹（`confirmations.confirmTofu(fingerprint)`），但因上述缺陷，probe 即失败，流程永不进入 TOFU。

## 源码缺陷清单（未修复，源码未改动）

1. **[严重·阻塞]** `SshTunnelModule.kt` + `TunnelModels.kt`：所有 Promise-返回方法 resolve/emit 传入 Java `Map`（`mapOf`/`linkedMapOf`），桥接器无法序列化 → 隧道模式整个不可用（probeHostKey/getTrustedHostKey/start/stop/getStatus/status-changed 事件均失败）。直连模式不受影响。修复方向（交 Lead/源码 owner 决定）：以 `WritableNativeMap`（`Arguments.createMap()` / `ARG ` map builder）替换 Java Map 作为 promise 值与事件 payload。未修改源码（见「复现约束」）。

## 未验证项（明确列出）

- **隧道模式全链路**（TOFU 指纹确认、connected 状态条、localPort=3080、ss -tlnp 仅 `127.0.0.1:3080`、WebView 登录页、.env 登录链接登录、DSH 主界面文本、断开流程）— 已明确标 FAIL/UNVERIFIED，原因见上。
- **错误路径**（AUTH_FAILED / SSH_UNREACHABLE / HOST_KEY_MISMATCH）— UNVERIFIED（被 defect #1 阻塞；尝试从 App 数据目录/原生模块直接调用亦受同缺陷拦截）。
- **后台停隧道**（HOME → 端口释放 → 重连提示）— UNVERIFIED（隧道未建立）。
- **WebView 内部 HTML 语义**：截图/文本仅能佐证页面存在；逐字文本与层级需真机视觉确认。已保存截图 `evidence/v3-direct-browse.png`，但无法在 CI 中做像素比对。
- **真机 oneplus-pjz110 最终验收** — 由 Lead 另行安排（本次未操作手机）。

## 命令记录（本次 v3 最终验收）

- 安装：`adb -s 127.0.0.1:5555 uninstall com.wintersold1er.dshportal`（如存在）→ `adb install -r android/app/build/outputs/apk/release/app-release.apk` → 验证 `dumpsys package com.wintersold1er.dshportal | grep -E "versionCode|versionName"` → `versionCode=3 minSdk=24 targetSdk=34`, `versionName=1.0`（PASS）
- 冒烟：`am start -n com.wintersold1er.dshportal/.MainActivity` → `logcat -d | grep -E "FATAL|Promise must|AndroidRuntime"`（无输出，PASS；保存到 `evidence/v3-smoke-logcat.log`）
- 直连：服务器地址 100.92.178.83 / 端口 8088 → 连接 → 断开；已保存 `evidence/v3-direct-browse.png` + `evidence/v3-direct-after-disconnect.xml`
- 隧道：连接页隧道模式配置 → 点「连接」→ 无 TOFU 弹窗/状态条/浏览页（FAIL）；截图与 dump 已存 `evidence/v3-tunnel-connect-failure.*`
- 不干扰：`dumpsys activity services`（grep dshportal → 0 服务；startForegroundCount=0）、`dumpsys power`（ref count=0）、`ss -tlnp`（force-stop 后仅 system 端口）
- 清理：`am force-stop com.wintersold1er.dshportal` → `pidof` 无返回（PASS）

## 复现约束

- 不要手动删测试账号/第二实例以外的系统文件；
- 不要重启 `deepseek-harness-official.service`（main DSH 3080 仅供读，禁止写操作）；
- 不要把 `.env`、token、cookie 写进报告/截图/chat（本报告未含任何凭据）；
- 不要 commit/push（evidence/ 与 .env 均 gitignored）；
- 隧道模式验证一切前置条件（缺陷修复）未落地前，禁止用旁路手段宣称隧道 PASS。

---

# DSH Portal — E2E 证据报告（v4 最终验收 · redroid · 2026-11-30）

**v4 APK（versionCode=4，versionName=1.0）** —— 承接 e2e-v4 在 19:21 因 DSH 宿主优雅重启而中断的验收收尾。本节只记录 redroid 单机验收，未碰真机 oneplus-pjz110。

**一句话结论：安装/冒烟/隧道主链路/错误路径/不干扰：PASS。后台停隧道（主动退到背景 → 端口 3080 关闭 + 回前台重连提示）：FAIL（复现 2 次）。19:21 DSH 宿主重启为环境事件（非被测 App 缺陷）。**

## 环境事件记录（非缺陷）

- **19:21 左右 DSH 宿主（deepseek-harness-official.service）优雅重启（restart_dsh）**：e2e-v4 在 19:19 收尾 `v4-25-bg-connected.*` 证据后被迫中断，未写最终报告。此服务重启非被测 App 行为；重启后 127.0.0.1:3080 返回 401（登录页），服务 active，已正常恢复。本节证据均为重启后 fresh 取证或 e2e-v4 已留存证据，不计为 App 缺陷。

## 实测证据

### 0. DSH 健康与安装版本（PASS）

- `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3080/` → **401** ✓
- `adb -s 127.0.0.1:5555 shell dumpsys package com.wintersold1er.dshportal` → `versionCode=4 minSdk=24 targetSdk=34 versionName=1.0` ✓（安装时间 2026-11-30 10:47:17）

### 1. 冒烟（PASS）

- `logcat -d | grep -E "FATAL|Promise must|AndroidRuntime"` → 无匹配；`evidence/v4-smoke-logcat.log`（91 行）

### 2. 隧道主链路（PASS）

| 步骤 | 结论 | 证据 |
|------|------|------|
| 连接页渲染（隧道开关、SSH 主机/端口/用户名/密码、记住秘密、高级选项） | PASS | `v4-01-connection-page.xml` / `.png`、`v4-02-tunnel-on.xml` |
| 填写配置 → 点「连接」 | PASS | `v4-06-filled.xml` / `v4-06-ready-full.xml`、`v4-06-ready.png` |
| TOFU 指纹弹窗（首次连接 · 主机密钥指纹） | PASS | `v4-07-tofu.png` / `.xml`（「首次连接 · 主机密钥指纹」 + SHA256 指纹 + 确认并信任/取消按钮） |
| connected + localPort=3080（状态条「已连接 · 本地端口 3080」） | PASS | `v4-08-connected.png` / `.xml`；fresh 重取证 `v4-26-connected.png` / `.xml` |
| `adb shell ss -tlnp`：tunnel 仅限 127.0.0.1:3080（`[::ffff:127.0.0.1]:3080`，限 loopback；其余 0.0.0.0:6311/6211/6111 为 redroid 系统服务默认监听，非本 App） | PASS | `v4-26-ss-connected.txt`（fresh） |
| WebView / DSH 主界面（已登录，非登录页；DSH Local Build / Into the Unknown / Standard mode / Send message 等） | PASS | `v4-09-dsh-main-ui.png` / `.xml` / `.log` |
| 断开 → 回到连接页（draft 保留） | PASS | `v4-10-disconnected.xml`（服务器地址 100.92.178.83 / 端口 3080 / 隧道开关 / SSH dshportal-e2e / 22 保留） |

注意事项：v3 报告中的原生 Promise 序列化缺陷已修复（v4 native 侧使用 `Arguments.makeNativeMap`，见 `SshTunnelModule.kt`），隧道主链路可走通。

### 3. 错误路径（PASS）

- **AUTH_FAILED（错误密码）**：`v4-21-auth-failed.png` / `.xml` / `.log`——界面文本「认证失败：请检查用户名与密码/私钥（SSH authentication failed）」+「错误码：AUTH_FAILED」；SSH 端口 22 不变（实际是认证失败，非连通性问题）。`v4-14-auth-fail.*` 为同一类 dump（连接页，无错误码，早期草稿）。
- **SSH_UNREACHABLE（SSH 端口 1）**：`v4-24-unreachable.png` / `.xml` / `.log`——界面文本「SSH 不可达：请检查主机、端口与网络（SSH host unreachable）」+「错误码：SSH_UNREACHABLE」；`v4-22-unreachable.xml` / `v4-23-unreachable.xml` 为 pre-error dump（SSH 端口 1 已填）。

### 4. 后台停隧道（FAIL — 需源码 owner 修复）

目标行为（`src/App.tsx` AppState 1.5s 定时器 → `stopTunnel()`）：connected 时 `input keyevent HOME` → 3-5s 内端口关闭 → 回 App 有重连提示。

实测（fresh，HOME 于 20:23:14 发出）：

- 6s 后 `ss -tln` 仍显示 `[::ffff:127.0.0.1]:3080` LISTEN；13s 后依旧存在 → **端口未关闭，不符合 3-5s 要求**
- `dumpsys window` 确认 app 已在背景（QuickstepLauncher 聚焦）；`pidof com.wintersold1er.dshportal` 仍为 38230（进程仍存活 — 这是设计）
- 回前台（`am start`）→ UI 显示「已连接 · 本地端口 3080」，**无「隧道已断开」/「重连」按钮** → 无重连提示
- evidence: `v4-27-bg.png` / `v4-27-bg.xml`（HOME 后 dump = launcher）、`v4-28-bg-return.png` / `v4-28-bg-return.xml`（回前台 dump，无 reconnect-button）、`v4-26-ss-connected.txt`（connected 时的 ss 基线）
- 复现：2 次（20:20 与 20:23）均出现同一结果。疑似根因：JS 端 setTimeout 在后台被挂起/不触发，或 background 事件未送达 JS（RN AppState 在后台不保证立即执行），导致 1.5s 定时器未执行 `stopTunnel()`。需源码 owner 核实；**本任务未改源码**。

### 5. 不干扰检查（PASS）

- `dumpsys activity services`：本 App 无 foregrounded service（`startForegroundCount=0`）；WebView SandboxedProcessService 为 chromium 内部进程，非前台服务
- `dumpsys power`：`PowerManagerService.WakeLocks: ref count=0`（无 wakelock），`mHoldingWakeLockSuspendBlocker=false`
- `dumpsys connectivity`：无 VpnService / 无 VPN 网络请求（`NOT_VPN`）
- force-stop 后（`am force-stop com.wintersold1er.dshportal`）：`ss -tln` 无 3080 监听；`pidof com.wintersold1er.dshportal` 返回空（退出码 1）→ **无残留**

## 源码缺陷清单（v4 新发现，未修复，源码未改动）

1. **[中·后台停隧道未触发]** `src/App.tsx` AppState useEffect：background 后 1.5s 定时器未能在背景停止隧道（端口 3080 长时间不关闭；回前台也无重连提示）。影响：隧道模式在退到背景后仍占用本地端口 3080 并仍维持 SSH session，违反「后台停隧道」验收要求。修复方向（交 Lead/源码 owner 决定）：以 native 层（Android 生命周期 onPause/onStop）或前台服务保证停止；不能仅依赖 JS 端 setTimeout。

## v4 结论清单

| # | 步骤 | 结论 | 风险 |
|---|------|------|------|
| 0 | DSH 健康 + versionCode=4 | **PASS** | — |
| 1 | 冒烟（无 FATAL / Promise must / AndroidRuntime） | **PASS** | — |
| 2 | 隧道主链路（TOFU→connected→ss→WebView/DSH主界面→断开复位） | **PASS** | — |
| 3 | AUTH_FAILED（错误密码） | **PASS** | — |
| 4 | SSH_UNREACHABLE（端口 1） | **PASS** | — |
| 5 | 后台停隧道（HOME→端口关闭→重连提示） | **FAIL** | 隧道残留占用端口 3080；回前台无提示（需源码修复） |
| 6 | 不干扰（前台服务/wakelock/VpnService/残留） | **PASS** | — |

## v5 补充验收 — 后台停隧道（仅首次 HOME 失败，第二次正常）

- **APK**: `android/app/build/outputs/apk/release/app-release.apk`（versionCode=5, versionName=1.0，已 `adb install -r` 覆盖安装保留数据，versionCode=5 已确认）
- **设备**: redroid（127.0.0.1:5555）, 不碰真机
- **结论：第 4 步（冷启动后的第一次 HOME）FAIL —— 端口 3080 在 3s/6s 后仍在监听。第 6 步（第二次 episode）PASS —— 端口 t+~1s 即消失。根因与已知风险一致：ActivityLifecycleCallbacks 在 `SshTunnelModule.initialize()`（RN 模块惰性初始化，JS mount 后首次 native call 时注册）注册；冷启动时 Activity.onStart 先于 module initialize，`LifecycleGate.activityStopped()` 要求 `sawStarted=true`（由 `activityStarted()` 置位）——但该 gate 从未见过 onStart，故首次 HOME 不触发 `onBackground`，隧道不停。返回前台后再 HOME（Gate 重新 armed）会正常停。**v5 原生注册时机是「仅首次失败、后续正常」的唯一根因。**

### 事件时间线（Asia/Shanghai，redroid）

| 时间 | 事件 | 结果 |
|------|------|------|
| 22:29:00 | `am force-stop` → `am start` 冷启动 | 启动成功 |
| ~22:30:56 | 连接隧道（UI「已连接 · 本地端口 3080」；ss 有 `[::ffff:127.0.0.1]:3080`） | connected |
| 22:31:35 | 基线：`ss -tln` 有 `[::ffff:127.0.0.1]:3080`；截图+UI dump 已存 | — |
| 22:31:40 | HOME（**第一次 HOME，冷启动后**） | 返回 launcher |
| 22:31:41 | t+~1s：ss 仍有 `[::ffff:127.0.0.1]:3080` | **未消失** |
| 22:31:45 | t+~3s：ss 仍有 `[::ffff:127.0.0.1]:3080` | **未消失（FAIL 判定线）** |
| 22:31:50 | t+~6s：ss 仍有 `[::ffff:127.0.0.1]:3080`；mCurrentFocus=QuickstepLauncher；pidof=44236 | **FAIL** |
| 22:32:46 | 返回 App（`am start`，task 已返回前台） | ss 仍有 3080（端口未关闭）；UI 显示「已连接 · 本地端口 3080」（**非预期假 connected**，无重连提示） |
| 22:33:16 | HOME（**第二次 HOME**） | 返回 launcher |
| 22:33:18 | t+~1s：ss 无 3080（grep rc=1） | **已消失** |
| 22:33:22 | t+~3s：ss 无 3080 | 仍无 |
| 22:33:37 | 返回 App：ss 无 3080；UI 显示「隧道已断开」/「未连接」/「重连」（reconnect-button）+「点击重连，重新建立 SSH 隧道并加载页面。」 | **PASS（已正常断开+重连提示）** |
| 22:33:40 | force-stop | ss 无 3080；pidof 返回空 |

### 证据

- 基线：`evidence/v5-01-connection-page.{png,xml}`（连接页）、`evidence/v5-03-baseline.{png,xml}`、`evidence/v5-03-ss-baseline.txt`
- 第一次 HOME FAIL（t+~1s/3s/6s 均仍有端口）：`evidence/v5-04-ss-timeline.txt`、`evidence/v5-04-background.png`、`evidence/v5-04-logcat.txt`
- 回前台（失败后态）：`evidence/v5-05-return.{png,xml,txt}`（UI 假 connected，无重连提示）
- 第二次 episode（正常）：`evidence/v5-06-ss.txt`、`evidence/v5-06-return.{png,xml}`（隧道断开 + 重连提示 + 端口消失）

### 复核（不干扰）

- `dumpsys activity services`：`startForegroundCount=0`（无前台服务）
- `dumpsys power`：`PowerManagerService.WakeLocks: ref count=0`、`mHoldingWakeLockSuspendBlocker=false`（无 wakelock）
- `dumpsys connectivity`：无 VpnService / `NOT_VPN`
- force-stop 后：`ss -tln` 无 3080 监听；pidof 返回空 → **无残留**
- 不干扰前未见 FATAL / Promise must / AndroidRuntime（logcat 中仅 uiautomator dump 日志，无 App crash）

### 源码根因（已核实，未改源码）

1. `LifecycleGate`（`android/app/src/main/java/com/wintersold1er/dshportal/tunnel/LifecycleGate.kt`）：`activityStopped()` 在 `startedCount==0 && sawStarted && !alreadyFired` 时才 fire `onBackground`；`sawStarted` 仅由 `activityStarted()` 置位。
2. `SshTunnelModule.initialize()`（`.../tunnel/SshTunnelModule.kt` 第 101–109 行）：注册 `activityLifecycleCallbacks` 在 module 惰性初始化时（JS 首次调用原生模块，JS mount 后）。
3. 冷启动顺序：`am start` → Activity.onStart（Gate 未注册）→ JS bundle 加载 → React 挂载 → `onTunnelStatusChanged()` / 首次 native call → module initialize() → 注册回调。`activityStarted` 从来没触发过 → `sawStarted=false` 永久 → 第一次 HOME 不 fire `onBackground` → 隧道不停。返回前台后 `activityStarted` 才触发 → 后续 episode 正常。
4. 已知修复方向（交 Lead / native-bg-fix-2，未在本任务内改源码）：把 `registerActivityLifecycleCallbacks` 提前到 `Application.onCreate`（不依赖 RN 模块惰性初始化）。

## v6 复测 — 冷启动首次 HOME 停隧道（v6 修复生效）

- **APK**: `android/app/build/outputs/apk/release/app-release.apk`（versionCode=6, versionName=1.0，由 build-final-4 构建；`adb install -r` 覆盖安装保留数据，`dumpsys package` 确认 versionCode=6）
- **设备**: redroid（127.0.0.1:5555），不碰手机
- **修复**: `MainApplication.onCreate` 中 `BackgroundGateRegistry.install(this)`（早于任何 onStart），源码已核实（`MainApplication.kt:42`，`BackgroundGateRegistry.kt`）
- **判据（核心，第 3 步）**: 冷启动后首次 HOME，`127.0.0.1:3080` 必须 t+3s 内消失 —— **PASS**
- **结论**: 第 3 步 PASS（端口 t+~1s 即消失）；第 4 步（回前台 UI 校正）PASS；第 5 步（第二次 episode）PASS；第 6/7 步 PASS；无失败无残留。**v6 修复生效，v5 首次 HOME FAIL 已修复。**

### 事件时间线（Asia/Shanghai，redroid，versionCode=6）

| 时间 | 事件 | 结果 |
|------|------|------|
| ~22:41 | APK versionCode=6 已安装；`am force-stop` → `am start` 冷启动 | 启动成功（连接页加载） |
| ~22:42 | 填 SSH 密码 + 连接（100.92.178.83:3080、开隧道、dshportal-e2e） | UI「已连接 · 本地端口 3080」；ss 有 `[::ffff:127.0.0.1]:3080` |
| 22:42:45 | HOME（**第一次 HOME，冷启动后**） | 返回 launcher |
| 22:42:46 | t+~1s：ss 无 3080（仅 0.0.0.0:6311/6211/6111、`*:5555`）；pidof=45986 | **已消失** |
| 22:42:51 | t+~3s：ss 无 3080 | **仍无（PASS）** |
| 22:42:56 | t+~6s：ss 无 3080；mCurrentFocus=QuickstepLauncher | **仍无（PASS）** |
| ~22:43:0x | 返回 App：UI 显示「未连接」+「隧道已断开」+「点击重连，重新建立 SSH 隧道并加载页面。」+「重连」按钮（status-bar/reconnect-button 存在） | **PASS（非假 connected）** |
| ~22:43 | 点击重连 → 连接成功；ss 有 `[::ffff:127.0.0.1]:3080`；UI「已连接 · 本地端口 3080」 | connected |
| 22:43:48 | HOME（**第二次 episode**） | 返回 launcher |
| 22:43:49 | t+~1s：ss 无 3080 | **已消失（PASS）** |
| 22:43:53 | t+~3s：ss 无 3080 | **仍无（PASS）** |
| 22:43:56 | t+~6s：ss 无 3080；pidof=45986 | **仍无（PASS）** |
| ~22:44 | 返回 App：UI 再次显示「未连接」+「隧道已断开」+「重连」；ss 无 3080 | **PASS** |
| ~22:44 | `am force-stop` | ss 无 3080；pidof 无返回 → **无残留** |

### 证据

- 安装确认：`dumpsys package com.wintersold1er.dshportal`（versionCode=6）
- 基线：`evidence/v6-03-baseline.{png,xml}`、`evidence/v6-03-ss-baseline.txt`
- 第一次 HOME（t+1s/3s/6s）：`evidence/v6-04-ss-timeline.txt`、`evidence/v6-04-background.png`、`evidence/v6-04-services.txt`、`evidence/v6-04-power.txt`
- 回前台（UI 校正）：`evidence/v6-05-return.{png,xml}`（status-bar「未连接」+ 隧道已断开 + 重连按钮）
- 第二次 HOME：`evidence/v6-06-ss-timeline.txt`、`evidence/v6-06-return.{png,xml}`、`evidence/v6-06-services.txt`、`evidence/v6-06-power.txt`、`evidence/v6-06-logcat.txt`
- force-stop 后：ss 无 3080；pidof 无返回

### 不干扰

- **主链路仍可用**：基线与第二次 episode 的 WebView 均显示 DSH 主界面（「DSH Local Build」「Open right sidebar」「Choose workspace」「Standard mode」「Open sidebar」等），连接状态条「已连接 · 本地端口 3080」+「断开」按钮；回后台后 WebView 仍以最后快照呈现（不假 connected，状态校正显示未连接）
- **无前台服务**：`dumpsys activity services` — dshportal 仅 `org.chromium.content.app.SandboxedProcessService0`（Chromium WebView 沙箱服务，非 App 自建）；`startForegroundCount=0`；无自定义 Service
- **无 VpnService**：dumpsys services/power 全文件 grep Vpn → 0 命中
- **无 wakelock**：`dumpsys power` — `mHoldingWakeLockSuspendBlocker=false`、`Wake Locks: size=0`、`PowerManagerService.WakeLocks: ref count=0`
- **未见 FATAL / Promise must / AndroidRuntime**（v6-06-logcat.txt 仅 ReactNativeJNI TRIM_MEMORY_UI_HIDDEN 提示与 launcher 启动日志，无 App crash）
- **日志缺陷说明**：第一次 HOME episode 的 logcat 未完整捕获（后台流式捕获在 bash 工具调用结束时被回收），保留的关联证据（ss/pidof/focus/services/power）签名完整；第二次 HOME episode 的 logcat 已由 `adb logcat -d` 捕获（v6-06-logcat.txt，应用层无原生 Log 调用，DSHTunnelStatusChanged 事件在 JS 侧以 global emitter 发出，不可由 logcat 采集）

（本次复测不碰手机（oneplus-pjz110）；不 commit/push；不重启 main DSH；不写入任何凭据。）

## 复现约束

- 不要手动删测试账号/第二实例以外的系统文件；
- 不要重启 `deepseek-harness-official.service`（main DSH 3080 仅供读，禁止写操作）；
- 不要把 `.env`、token、cookie 写进报告/截图/chat（本报告未含任何凭据）；
- 不要 commit/push（evidence/ 与 .env 均 gitignored）；
- 隧道模式验证一切前置条件（缺陷修复）未落地前，禁止用旁路手段宣称隧道 PASS。
