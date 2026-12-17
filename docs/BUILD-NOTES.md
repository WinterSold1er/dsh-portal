# DSH Portal — 构建与自检笔记

RN 0.76.9 / Android release 工程骨架。架构契约见 `docs/ARCHITECTURE.md`（Lead 所有）。

## 工具链版本

| 项 | 值 |
|---|---|
| Node | v26.13.1（npm 12.2.3） |
| JDK | OpenJDK 17（build 17.0.21.1） |
| React Native | 0.76.9（newArchEnabled=false，Hermes 开启） |
| React | 18.3.1 |
| react-native-webview | 13.12.5 |
| Gradle | 8.10.2（wrapper，`gradle-8.10.2-all`） |
| Gradle JVM args | `-Xmx4g -XX:MaxMetaspaceSize=1g` |
| Android Gradle Plugin | （RN 0.76.9 模板默认，见 android/build.gradle） |
| Kotlin | 1.9.25 |

## Android SDK 组件

`ANDROID_HOME=/opt/android-sdk`（环境变量未预置，构建时显式 `export ANDROID_HOME=/opt/android-sdk`）。

已通过 `sudo` 安装 / 就位：
- `platforms;android-35`
- `build-tools;35.0.0`
- `build-tools;34.0.0`（react-native-webview 的 `generateReleaseRFile` 需要；SDK 目录 root 所有，Gradle 自动安装会失败，需预装）
- `platforms;android-37` / `build-tools;37.0.0`（已就位，未用为主依据）
- NDK: 未安装（release 不需要；模板声明 ndkVersion 26.1.10909125 但构建未触发 NDK）

> **坑点**：`/opt/android-sdk/tools/bin/sdkmanager`（旧 tools 包）在 JDK 17 下直接崩溃（`NoClassDefFoundError: javax/xml/bind/annotation/XmlSchema`）。已改用现代 `cmdline-tools`，安装于 `/opt/android-sdk/cmdline-tools/latest/bin/sdkmanager`（从 `commandlinetools-linux-11076708_latest.zip` 解压）。

## 构建命令

```bash
cd /home/csy/Code/Github/dsh-portal
export ANDROID_HOME=/opt/android-sdk
npm install
(cd android && flock /tmp/dsh-portal-gradle.lock -c './gradlew assembleRelease')
```

或：`npm run android:release`（等价 `cd android && ./gradlew assembleRelease`）。

## 产物

`android/app/build/outputs/apk/release/app-release.apk`（约 28 MB，arm64-v8a + x86_64）

## 关键输出摘要

- `npm install`：953 packages，约 3 min。
- Baseline 构建（未注册 SshTunnelPackage，16:20）：`BUILD SUCCESSFUL in 2m 55s`，108 actionable tasks: 98 executed, 10 up-to-date。
- **集成构建（已注册 SshTunnelPackage + versionCode 2，16:51）：`BUILD SUCCESSFUL in 15s`，108 actionable tasks: 23 executed, 85 up-to-date。** 编译警告仅存在于 tunnel-native 文件（HostKeyInfos.kt / SshTunnelCore.kt：条件恒真、未使用变量等），无错误。
- `tsc --noEmit`：0 错误。
- `npx jest`：8 个 suites / 96 个测试全绿。

## 验证（release APK）

`/opt/android-sdk/build-tools/35.0.0/aapt2 dump badging android/app/build/outputs/apk/release/app-release.apk`：
- `package: name='com.wintersold1er.dshportal' versionCode='2' versionName='1.0' compileSdkVersion='35'`
- `minSdkVersion:'24'`、`targetSdkVersion:'34'`
- `uses-permission: android.permission.INTERNET`（及自动生成的 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`）
- `application-label:'DSH 门户'`
- `native-code: 'arm64-v8a' 'x86_64'`
- `launchable-activity: name='com.wintersold1er.dshportal.MainActivity'`
- `apksigner verify`：v2 scheme 验证通过（signer 1）

## ABI 与签名策略

- 两个 buildTypes（debug / release）的 `ndk abiFilters` 只保留 `arm64-v8a` 与 `x86_64`。
- Release 用 debug keystore 签名（`android/app/debug.keystore`，password `android`），仅用于测试，**注释明确标注，禁止用于生产**。

## 坑点记录

1. **SDK 目录 root 所有**（`/opt/android-sdk`，csy 需 `sudo`）。Gradle 自动安装缺失组件会失败（`The SDK directory is not writable`）；用 `sudo` 预装依赖组件。
2. **旧 sdkmanager 与 JDK 17 不兼容** → 用 cmdline-tools 的 sdkmanager。
3. **react-native-webview 需要 build-tools;34.0.0**（`generateReleaseRFile`），未预装会失败。
4. **Gradle 下载慢**（dl.google.com ~7s/次）：首次构建 ~11 min（含 wrapper 496MB 下载）；后续增量 ~3 min。
5. **并发构建串行化**：仓库里 tunnel-native 与本 scaffold 可能并发构建，所有 Gradle 调用都用 `flock /tmp/dsh-portal-gradle.lock -c '<cmd>'` 串行化。
6. **app-js 并发写 src/**：`./src` 与 `__tests__` 由 app-js 全覆盖；scaffold 不得覆盖。`__tests__/App.test.tsx` 的 `useColorScheme` 时序失败是 app-js 中断写入造成的瞬时态，全量复跑全绿。

## SshTunnelPackage 注册状态

- 已注册：`MainApplication.kt`（`import com.wintersold1er.dshportal.tunnel.SshTunnelPackage` + `add(SshTunnelPackage())`）。
- 隧道模块 dex 已确认进入 APK（`android/app/build/intermediates/project_dex_archive/release/dexBuilderRelease/out/.../tunnel/*.dex`，含 `SshTunnelPackage.dex`、`SshTunnelModule$*.dex`）。

## v3 记录（最终版 release APK）

- 时间：2026-11-30 17:25 CST
- 版本：versionCode 3（由 2 改），versionName 保持 `1.0`（未改其他 line；仅允许改 versionCode 1 行）
- 构建命令：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)`
- 构建结果：`BUILD SUCCESSFUL in 11s`，108 actionable tasks: 23 executed, 85 up-to-date；墙钟 11.27s
- 产物：`android/app/build/outputs/apk/release/app-release.apk`
  - 大小：28,119,037 bytes（约 26.8 MB）
  - 文件 mtime：2026-11-30 17:25:48（构建时间）
- aapt2 badging（build-tools/35.0.0）：
  - package=`com.wintersold1er.dshportal`、versionCode=`3`、versionName=`1.0`、compileSdkVersion=`35`
  - minSdkVersion=`24`、targetSdkVersion=`34`
  - label=`DSH 门户`（application-label）
  - 权限仅 `INTERNET` + 自动生成的 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
  - native-code 含 `arm64-v8a` 与 `x86_64`
  - launchable-activity=`com.wintersold1er.dshportal.MainActivity`
- apksigner verify（35.0.0）：v2 scheme 验证通过（signer 1）；v1 / v3 / v3.1 未签（release 仍用测试 debug keystore，见签名策略节）
- 隧道 dex：intermediates（`project_dex_archive/release/dexBuilderRelease/out/.../tunnel/*.dex`）含 `SshTunnelPackage.dex`、`SshTunnelModule$*.dex`；未压缩后的 `classes.dex` 含 SshTunnelModule（5 hits）与 SshTunnelPackage（2 hits）
- JS bundle 新鲜度：APK 内 `assets/index.android.bundle`（881,616 bytes，构建时间标记为 1981-01-01 固定时间以保持可重复构建；对应生成文件 mtime 2026-11-30 17:24:41，晚于 src 修改时间 src/screens/ConnectionScreen.tsx 17:18:03 / src/screens/BrowseScreen.tsx 17:10:35）。bundle 含 app-js-2 新增文案：
  - `onHttpError`（1 处）、`statusCode`（1 处）、`local-port-zero-hint`（1 处）、`ConnectionScreen`/`BrowseScreen`
  - 「自动分配端口会导致每次启动需重新登录（Cookie 与端口绑定）。推荐默认值（同远程端口）。」（1 处；Hermes bytecode 以 UTF-16LE 存储，grep UTF-8 会 0 命中，需以 UTF-16LE 检索）
- @ReactMethod 静态核对：`SshTunnelModule.kt` 中 12 个 `@ReactMethod` 全部最后一个参数为 `Promise`（start/stop/getStatus/probeHostKey/trustHostKey/forgetHostKey/getTrustedHostKey/saveState/loadState/setSecret/getSecret/deleteSecret）——PASS

## v4 记录（2026-11-30 18:44 CST）

- 时间：2026-11-30 18:44 CST
- 版本：versionCode 4（由 3 改），versionName 保持 `1.0`（仅允许改 versionCode 1 行）
- 依据：v3 在 redroid 上隧道主链路 FAIL（原生 Promise resolve 传 Java LinkedHashMap 无法序列化）；native-fix-2 已把所有 resolve/emit payload 改为 `Arguments.makeNativeMap`；js-fix-3 已修复 AppState inactive 误断隧道。
- 静态核对（ssh_tunnel_module.kt）：`SshTunnelModule.kt` 6 处 `makeNativeMap`——行 48（emitDeviceEvent 状态推送）、行 64（start）、行 72（stop）、行 79（getStatus）、行 94（probeHostKey）、行 132（getTrustedHostKey）。其余 resolve：null 或 String（loadState→String?、getSecret→String?）。**不存在裸 Map/List resolve**。
- 构建命令：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)`
- 构建结果：`BUILD SUCCESSFUL in 10s`，108 actionable tasks: 23 executed, 85 up-to-date；墙钟约 10s
- 产物：`android/app/build/outputs/apk/release/app-release.apk`
  - 大小：28,118,941 bytes（约 26.8 MB）
  - 文件 mtime：2026-11-30 18:44:30（构建时间）
- aapt2 badging（build-tools/35.0.0）：
  - package=`com.wintersold1er.dshportal`、versionCode=`4`、versionName=`1.0`、compileSdkVersion=`35`
  - minSdkVersion=`24`、targetSdkVersion=`34`
  - label=`DSH 门户`（application-label）
  - 权限仅 `INTERNET` + 自动生成的 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
  - native-code 含 `arm64-v8a` 与 `x86_64`
  - launchable-activity=`com.wintersold1er.dshportal.MainActivity`
- apksigner verify（35.0.0）：v2 scheme 验证通过（signer 1，CN=Android Debug）；v1 / v3 / v3.1 / v4 未签（release 仍用测试 debug keystore，见签名策略节）
- 隧道 dex：intermediates（`project_dex_archive/release/dexBuilderRelease/out/.../tunnel/*.dex`）含 `SshTunnelPackage.dex`、`SshTunnelModule$*.dex`；未压缩后的 `classes.dex` 含 SshTunnelModule（5 hits，含 SshTunnelPackage 2 hits）与 makeNativeMap 引用——PASS
- JS bundle 新鲜度：APK 内 `assets/index.android.bundle`（881,632 bytes；生成文件 mtime 2026-11-30 18:42:31，晚于 js-fix-3 的 src/App.tsx 18:38）。bundle 含 app-js-2 的 401 非阻断/同 origin 文案与 js-fix-3 的 AppState 逻辑：
  - UTF-8 含：`onHttpError`（1 处）、`statusCode`（1 处）、`local-port-zero-hint`（1 处）、`AppState`（4 处）、`HTTP`（4 处）
  - UTF-16LE（Hermes bytecode）含：`自动分配端口`（1 处）、`服务端返回`（1 处）、`页面按原样显示`（1 处）、`页面无法加载`（1 处）、`等待隧道分配端口`（1 处）
- @ReactMethod 静态核对：`SshTunnelModule.kt` 中 12 个 `@ReactMethod` 全部最后一个参数为 `Promise`——PASS

## v5 记录（2026-11-30 22:27 CST）

- 时间：2026-11-30 22:27 CST
- 版本：versionCode 5（由 4 改），versionName 保持 `1.0`（仅允许改 versionCode 1 行）
- 依据：v4 在 redroid 上仅剩「App 切后台隧道不停」FAIL；native-bg-fix 已实现原生 `ActivityLifecycleCallbacks` 后台停隧道（`LifecycleGate` + `SshTunnelModule`），js-bg-sync 已删除 JS 定时器并改为回前台 `getTunnelStatus()` 校正 + 「隧道已断开，点击重连」提示（`src/App.tsx` 行 134-160）。
- 静态核对（`SshTunnelModule.kt`）：
  - 注册/反注册：`initialize()` 行 104-108 中 `registerActivityLifecycleCallbacks`（行 106，经 `callbacksRegistered.compareAndSet` 守门）；`invalidate()` 行 110-117 中 `unregisterActivityLifecycleCallbacks`（行 113）；`lifecycleGate` 定义行 60-68（`onBackground` → `ioExecutor.execute` → `stopActiveTunnelForLifecycleBackground()`）；`activityLifecycleCallbacks` 定义行 69-85（`onActivityStarted`/`onActivityStopped` → `lifecycleGate.activityStarted()`/`activityStopped()`）；`stopActiveTunnelForLifecycleBackground()` 行 94-98（仅 CONNECTING/CONNECTED 才 `core.stop()`，复用 stop 流，状态经 makeNativeMap 推送）。
  - resolve/emit：6 处 `Arguments.makeNativeMap`——行 128（`emitStatusChanged` → `emitDeviceEvent(EVENT_STATUS_CHANGED, …)`）、行 146（`start`）、行 154（`stop`）、行 161（`getStatus`）、行 176（`probeHostKey`）、行 214（`getTrustedHostKey`）。其余 resolve：null（行 190/201/225/242/257）或 String（`loadState` → String? 行 232；`getSecret` → String? 行 249）。**不存在裸 Map/List resolve**。
- 构建命令：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)`
- 构建结果：`BUILD SUCCESSFUL in 13s`，108 actionable tasks: 23 executed, 85 up-to-date；墙钟约 13s
- 产物：`android/app/build/outputs/apk/release/app-release.apk`
  - 大小：28,118,885 bytes（约 26.8 MB）
  - 文件 mtime：2026-11-30 22:27:37（构建时间）
- aapt2 badging（build-tools/35.0.0）：
  - package=`com.wintersold1er.dshportal`、versionCode=`5`、versionName=`1.0`、compileSdkVersion=`35`
  - minSdkVersion=`24`、targetSdkVersion=`34`
  - label=`DSH 门户`（application-label）
  - 权限仅 `INTERNET` + 自动生成的 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
  - native-code 含 `arm64-v8a` 与 `x86_64`
  - launchable-activity=`com.wintersold1er.dshportal.MainActivity`
- apksigner verify（35.0.0）：v2 scheme 验证通过（signer 1，CN=Android Debug，SHA-256 fac61745…）；v1 / v3 / v3.1 / v4 未签（release 仍用测试 debug keystore，见签名策略节）
- 隧道 dex：intermediates（`project_dex_archive/release/dexBuilderRelease/out/.../tunnel/*.dex`）含 `LifecycleGate.dex`、`SshTunnelPackage.dex`、`SshTunnelModule.dex` 与 `SshTunnelModule$*.dex`；未压缩后的 `classes.dex`+`classes2.dex` 含 `LifecycleGate`（3 hits）、`SshTunnelModule`（26 hits）、`SshTunnelPackage`（2 hits）、`makeNativeMap`（1 hit）、`ActivityLifecycleCallbacks`（5 hits）、`registerActivityLifecycleCallbacks`（2 hits）、`unregisterActivityLifecycleCallbacks`（1 hit）——PASS
- JS bundle 新鲜度：APK 内 `assets/index.android.bundle`（881,448 bytes；生成文件 mtime 2026-11-30 22:26:07，晚于 js-bg-sync 的 src/App.tsx 22:13:32）。bundle 含重连提示与回前台校正逻辑：
  - UTF-8 含：`getTunnelStatus`（1 处）
  - UTF-16LE（Hermes bytecode）含：`隧道已断开`（1 处）、`重连`（2 处）
- @ReactMethod 静态核对：`SshTunnelModule.kt` 中 12 个 `@ReactMethod` 全部最后一个参数为 `Promise`——PASS

## v6 记录（2026-11-30 22:38 CST）

- 时间：2026-11-30 22:38 CST
- 版本：versionCode 6（由 5 改），versionName 保持 `1.0`（仅允许改 versionCode 1 行）
- 依据：v5 首次 HOME FAIL 根因是生命周期注册晚于首次 onStart；native-bg-fix-2 已把 `BackgroundGateRegistry` / `BackgroundNotifier` 注册提前到 `MainApplication.onCreate` 并重建 versionCode 5 的 APK。v6 仅对版本号 +1 以让设备区分；源码未改。
- 构建：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → BUILD SUCCESSFUL（11s，108 tasks，23 executed / 85 up-to-date）。输出 `android/app/build/outputs/apk/release/app-release.apk`（28,118,885 bytes，2026-11-30 22:38）。
- aapt2 badging（build-tools 35.0.0）：versionCode=`6`，versionName=`1.0`；application-label=`DSH 门户`；仅 `uses-permission: android.permission.INTERNET`（外加 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`）；`native-code: 'arm64-v8a' 'x86_64'`——PASS
- apksigner verify（35.0.0）：v2 scheme 验证通过（signer 1，CN=Android Debug，SHA-256 fac61745…）；v1 / v3 / v3.1 / v4 / SourceStamp 未签（release 仍用测试 debug keystore）——PASS
- dex 符号核对（classes.dex / classes2.dex）：`BackgroundGateRegistry`（5 hits，全在 classes.dex）、`BackgroundNotifier`（2 hits）、`LifecycleGate`（2 hits）、`SshTunnelModule`（24 hits）——PASS；classes2.dex 无符号
- MainApplication 注册行号：`MainApplication.kt` 第 42 行 `BackgroundGateRegistry.install(this)`（onCreate 内，注册发生在 super.onCreate() 之后、SoLoader 之前）——PASS
- JS bundle 新鲜度：`android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`（881,448 bytes；mtime 2026-11-30 22:26:07，晚于 src/App.tsx 22:13:32，符合「mtime 晚于源」要求）；APK 内 `assets/index.android.bundle`（881,448 bytes）内容一致；bundle 含重连提示与回前台校正逻辑：UTF-8 含 `getTunnelStatus`（1 处）；UTF-16LE（Hermes bytecode）含 `隧道已断开`（1 处）、`重连`（2 处）——PASS
- 静态核对（SshTunnelModule 不再自行 registerActivityLifecycleCallbacks）：`SshTunnelModule.kt` 行 80 `BackgroundGateRegistry.addBackgroundListener(backgroundStopListener)`，行 85 `removeBackgroundListener`；全仓 `registerActivityLifecycleCallbacks` 仅出现在 `BackgroundGateRegistry.kt` 第 70 行——PASS
- APK 路径/大小/时间：`android/app/build/outputs/apk/release/app-release.apk`，28,118,885 bytes（~28.1 MB），2026-11-30 22:38 CST（v5 APK 同 22:26 生成 bundle 未重建，Bundle 未变——无源码变化）

## v7 记录（2026-12-02 10:33 CST）

- 时间：2026-12-02 10:33 CST
- 版本：`versionCode 7`（由 `6` 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle` 第 85 行）
- 依据：`tunnel-openssh` 已实现 OpenSSH 后端与 `ensureKey` / `getPublicKey` / `regenerateKey` / `copyToClipboard`；`app-js-key` 已实现公钥卡片 / 复制 / `autoConnect`。
- 构建命令：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → `BUILD SUCCESSFUL in 14s`
- `aapt2 dump badging` 核验：
  - `package: name='com.wintersold1er.dshportal' versionCode='7' versionName='1.0'`
  - `application-label:'DSH 门户'`
  - `uses-permission: name='android.permission.INTERNET'`（另含 AndroidX 自动注入的 `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`）
  - `native-code: 'arm64-v8a' 'x86_64'`
- `apksigner verify --verbose`：`Verifies`、`Verified using v2 scheme (APK Signature Scheme v2): true`（v1/v3/v4 false）
- dex 符号核对（`classes.dex` 9,519,548 bytes / `classes2.dex` 482,992 bytes）：`classes.dex` 含 `OpenSsh`（22 hits）、`ensureKey`（2 hits）、`copyToClipboard`（2 hits）、`SshTunnelModule`（28 hits）、`getPublicKey`（6 hits）、`regenerateKey`（2 hits）；`classes2.dex` 含 `getPublicKey`（1 hit）
- JS bundle 新鲜度与字符串证据：`android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`（887,660 bytes，mtime `2026-12-02 10:30:44`，晚于最新源码 `src/App.tsx` 的 `2026-12-02 10:25:48`），且与 APK 内 `assets/index.android.bundle`（887,660 bytes）字节完全一致；Hermes bytecode 含：
  - UTF-16LE：`本机公钥`（2 处）、`复制公钥`（1 处）、`启动时自动连接`（1 处）、`ensureKey`（1 处）、`getPublicKey`（1 处）、`regenerateKey`（1 处）、`copyToClipboard`（1 处）
  - UTF-8：`ensureKey`（1 处）、`getPublicKey`（1 处）、`regenerateKey`（1 处）、`copyToClipboard`（1 处）、`autoConnect`（1 处）
- `@ReactMethod` 静态核对（`SshTunnelModule.kt`）：共 16 个（原有 12 个 + 新增 4 个：`ensureKey` / `getPublicKey` / `regenerateKey` / `copyToClipboard`），全部末参均为 `promise: Promise`
- APK 路径/大小/时间：`android/app/build/outputs/apk/release/app-release.apk`，28,138,305 bytes（~28.1 MB），2026-12-02 10:33:12 CST

## v10 记录（2026-12-03 16:13 CST）⚠️ 审查前构建 · 非最终交付

> **重要声明**：本节为 v10（主题统一 + 自动重连 + 新图标）记录，**本 APK 在独立审查中被 REJECT**（无限重连竞态等问题），最终交付以修复后的 v11 取代。本条记录仅反映 v10 审查前的真实状态：主题 E2E 到位、自动重连未完成。**请勿将本节作为已交付验收依据。**

- 时间：2026-12-03 16:13 CST
- 版本：`versionCode 10`（由 `9` 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle` 第 85 行）
- 依据：主题统一（`body[data-ds-dark-theme]` / `html[data-ds-theme-source]` / 背景亮度 + postMessage `{type:'dsh-theme', scheme}`；顶栏/StatusBar 跟随页面主题；MutationObserver 实时跟随）+ 自动重连（JS 层状态机，重试≤8，1/2/4/8/16/30/30/30s 退避，成功后 `reloadKey++`，偏好当前 localPort）+ 新图标（adaptive + monochrome + legacy 48–192 + foreground 108–432 + `design/icon/` 矢量）。契约见 `docs/ARCHITECTURE.md` §12（未改）。
- 测试重跑（全部通过）：jest `15 个套件/156 个用例 PASS`；tsc 0 errors；Kotlin JVM `tests=115 failures=0 errors=0 skipped=0`。
- 构建命令：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → `BUILD SUCCESSFUL`。
- `aapt2 dump badging` 核验：
  - `package: name='com.wintersold1er.dshportal' versionCode='10' versionName='1.0'`
  - `application-label:'DSH 门户'`
  - `minSdk 24 / targetSdk 34 / compileSdk 35`
  - 仅 `uses-permission: name='android.permission.INTERNET'` + AndroidX 注入的 `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`
- `apksigner verify --verbose`：`Verifies`，v2 scheme `true`（v1/v3/v3.1/v4 false）。
- 图标核验（PIL 像素对比，RGBA，与 repo 文件逐像素一致；binary SHA 差异仅为 PNG 重编码）：ic_launcher mdpi/hdpi/xhdpi/xxhdpi/xxxhdpi 48/72/96/144/192、ic_launcher_foreground 108/162/216/324/432、ic_launcher_monochrome 48/72/96/144/192、ic_launcher_round 48/72/96/144/192、adaptive XMLs（anydpi-v26，背景 `@color/ic_launcher_background` #ff0b0f14）；APK 内 res 映射已确认（mdpi=res/9w.png / hdpi=res/yn.png / xhdpi=res/FS.png / xxhdpi=res/RJ.png / xxxhdpi=res/o-.png 等）。
- JS bundle 新鲜度与字符串证据：`android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`（894,516 bytes，mtime `2026-12-03 16:12:45`）晚于最新源码 `src/App.tsx`（mtime `2026-12-03 16:05:43`），且与 APK 内 `assets/index.android.bundle` sha256（`4687e36a77937a27bc2f0030363d4be6007263cf2342945ef1f44314be05c357`）完全一致；Hermes bytecode 命中：
  - UTF-8：`data-ds-dark-theme`（×3）、`dsh-theme`（×1）、`data-ds-theme-source`（×2）
  - UTF-16LE：`自动重连中`（×1）
- APK 路径/大小/时间：`android/app/build/outputs/apk/release/app-release.apk`，15,575,133 bytes（~15.6 MB），2026-12-03 16:13 CST
- 设备安装（redroid，Android 11 x86_64，720x1280，无 OpenSSH 二进制）：`adb install -r` → `Success`；App 数据/密钥完整保留。`dumpsys package` 确认：versionCode=10，versionName=1.0，minSdk=24，targetSdk=34，lastUpdateTime=2026-12-03 08:14:25
- 冒烟测试：`adb shell am start -n com.wintersold1er.dshportal/.MainActivity` → 正常启动，logcat 无 FATAL / AndroidRuntime / Promise 异常
- **主题 E2E（必需）：✅ 通过**（直连模式；宿主 `python3 -m http.server 8099 --bind 0.0.0.0 --directory /tmp/dsh-theme-fixture`）
  - 配置：host `100.92.178.83`、port `8099`（直连），隧道开关关闭。证据：`tests/e2e/evidence/v10-connection-page.png` / `v10-theme-dark.png` + `.xml` / `v10-theme-light.png` + `.xml`。
  - 暗色页（fixture body 带 `data-ds-dark-theme`，bg `#151517`）：顶栏 RN 行像素 `(360,50)=(360,95)=(360,130)=(21,28,36)` = **#151c24**；页面背景 `(360,300)=(21,21,23)` = **#151517**；顶栏文字 `(100,95)=(232,237,243)` = #e8edf3（亮色文字配暗色顶栏 ✓）。
  - 点页面 toggle 后页面变亮 `(360,300)=(242,245,249)` = **#f2f5f9**；等待 ~1.5s 后顶栏 `(360,50)=(360,95)=(360,130)=(255,255,255)` = **#ffffff** ✓；UI 按钮文本从 `toggle dark/light` 变为 `toggle dark/light (light)`。
  - 说明：Android 系统状态栏在 redroid 上绘制为灰色 `(117,117,117)`（系统自绘，App 无法控制）；断言针对 RN 顶栏（status-bar 行）与页面背景，结果符合预期。
- **自动重连 E2E：❌ 未完成（如实记录）**
  - 配置（随 App 本地状态保留）：隧道开关 ON；SSH host `100.92.178.83`；端口 `22`；用户名 `csy`；认证方式 `密钥`（密钥签名）；远程端口 `3080`；本地端口 `3080`；本机公钥获取失败（`OPENSSH_UNAVAILABLE: ssh-keygen binary not found`，redroid 上预期行为——未影响其他路径，v6 曾成功建立隧道）。
  - 结果：连接未建立——`ss -tln | grep 3080` 全程无监听；连接页 `连接` 按钮（XML 中显示 bounds `[158,999][222,1042]`，但 `logcat AccessibilityNodeInfoDumper` 报告该按钮 `visible:false`）在多次点击（190,1020 / 190,1010）后 UI 未改变、ss 无变化、logcat 无新连接日志。已按负责人指令停止本实验。
  - 结论：**自动重连 E2E 为 v10 审查前未完成，不可作为验收依据。** 需修复后（v11，含无限重连竞态修正）由后续成员重新验证。

## v11 记录（2026-12-03 16:57 CST）⚠️ 审查前构建（被 v12 取代）— 非最终交付

> **重要声明**：本节为 v11（主题统一 + 自动重连 + 新图标，含 C1 无限重连竞态修正）的审查**前**构建记录。截至本记录时，终审 reviewer-2 又发现 2 个需修复问题（C1 抑制窗口成功后未清零、后台取消误杀手动重连），**v11 将作为审查前构建被 v12 取代**；最终交付以 v12 为准。本节仅反映 v11 构建时的真实状态，**请勿将本节作为已交付验收依据**。

- 版本：`versionCode 11`（由 `10` 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle` 第 85 行；未改任何 src/**、res/**、构建配置以外的文件）
- 测试重跑（全部通过）：
  - Jest `15 个套件/171 个用例 PASS`（`npx jest --silent`，1.828s）
  - tsc `0 errors`（`npx tsc --noEmit`）
  - Kotlin JVM `tests=115 failures=0 errors=0 skipped=0`（`testReleaseUnitTest`，本轮未改 Kotlin）
- 构建：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → `BUILD SUCCESSFUL in 27s`；产物 `android/app/build/outputs/apk/release/app-release.apk`（15,580,869 bytes，约 14.85 MB，16:56 生成）
- aapt2 badging：`versionCode='11'` / `versionName='1.0'` / `minSdkVersion='24'` / `targetSdkVersion='34'` / `compileSdkVersion='35'`；uses-permission 仅 `INTERNET` + `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`；launchable-activity `com.wintersold1er.dshportal.MainActivity`（label `DSH 门户`，icon 继承 application icon）
- apksigner：`Verifies` — v2 scheme `true`（v1/v3/v3.1/v3.2/v4 均 false），1 signer
- 图标核验（解包对比仓库资源，像素级 PIL 比对，共 20/20 匹配）：
  - legacy `ic_launcher.png`：48/72/96/144/192（mdpi→xxxhdpi）✓
  - adaptive foreground `ic_launcher_foreground.png`：108/162/216/324/432 ✓
  - adaptive monochrome `ic_launcher_monochrome.png`：108/162/216/324/432（本轮已重导出，108–432）✓
  - round `ic_launcher_round.png`：48/72/96/144/192 ✓
  - adaptive XML：`mipmap-anydpi-v26` 下 `ic_launcher.xml` / `ic_launcher_round.xml`，background `@color/ic_launcher_background`（#0B0F14）、foreground id `0x7f0c0001`、monochrome id `0x7f0c0002`；`ic_launcher`→`res/BW.xml`、`ic_launcher_round`→`res/0K.xml`（anydpi-v26）
  - **byte-level hash（sha256）不匹配**：APK 内 PNG 与仓库字节不同（aapt2 可能重新编码），但像素级（RGBA 全像素逐点比对）20/20 完全一致
- JS bundle 新鲜度与内容：
  - 路径 `android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`（895,700 bytes，mtime `2026-12-03 16:56:01`，晚于最新源码 `src/App.tsx`/`src/screens/BrowseScreen.tsx` 的 `16:54:03`）✓
  - 与 APK 内 `assets/index.android.bundle` 字节完全一致（sha256 `0efd20e910d439691eb8358fbd5069075d1141cb2daf97e5555b9699003bbfc6`）✓
  - 内容：`data-ds-dark-theme` ✓、`dsh-theme` ✓、`自动重连中` ✓（UTF-16LE 嵌入）、`直连模式不支持自动重连` ✓（UTF-16LE）
- 设备安装（redroid `127.0.0.1:5555`，Android 11 x86_64）：`adb install -r` → `Success`（保留数据）；`dumpsys package`：versionCode=11，versionName=1.0，minSdk=24，targetSdk=34，lastUpdateTime=2026-12-03 08:57:49
- 冒烟：`am start -n com.wintersold1er.dshportal/.MainActivity` → ReactNativeJS `Running "DshPortal"`，logcat 无 FATAL / AndroidRuntime / Promise 异常；证据 `tests/e2e/evidence/v11-connection-page.png`
- **主题 E2E（必需）：✅ 通过**（直连模式；宿主 `python3 -m http.server 8099 --bind 0.0.0.0`，fixture 为 `/tmp/dsh-theme-fixture`（暗色 body[data-ds-dark-theme] + toggle 按钮，重建））
  - 配置：host `100.92.178.83`、port `8099`（直连），隧道开关关闭。证据：`tests/e2e/evidence/v11-theme-dark.png` + `.xml` / `v11-theme-light.png` + `.xml`
  - 暗色页：顶栏 RN 行 `(360,70)/(360,90)/(360,115)/(30,70)` = `(21,28,36)` = **#151c24** ✓；页面背景 `(100,160)/(360,1100)` = `(21,21,23)` = **#151517** ✓
  - 点 toggle 后页面变亮（`(100,160)/(360,1100)` = `(242,245,249)` = **#f2f5f9**）；等待 ~1.5s 后顶栏 `(360,70)/(360,90)/(360,115)/(30,70)` = `(255,255,255)` = **#ffffff** ✓；并已切回暗色恢复初始状态
- **桌面图标：⚠️ 未完成（如实记录）**
  - 证据：`tests/e2e/evidence/v11-launcher.png`（HOME 截图）
  - 发现：redroid 上 QuickstepLauncher 可用，但可见 apps drawer（含搜索）仅列 Contacts / Gallery / WebView Browser Tester / Search，**DSH 门户 图标不出现在可见列表**（该 launcher 为初始精简列表，非 App 缺失——`adb shell pm list packages` 确认 `com.wintersold1er.dshportal` 已安装，APK 内图标 20/20 像素一致）
  - 结论：**主屏图标显示未经验证**。不伪造结论。
- **自动重连 E2E：❌ 未完成（如实记录）**
  - 原因：v11 被终审 reviewer-2 发现 2 个新问题（C1 抑制窗口成功后未清零、后台取消误杀手动重连）而安排 v12 取代；按负责人指令本节立即停止本实验。本轮未发起隧道连接：隧道开关保持关闭，App 停留在连接页（直连 8099 模式），**未做 HOME→回前台 自动恢复验证**。
  - 结论：**自动重连设备 E2E 未验证**，不作 v11 验收依据。v12 版由后续成员按修复后的行为重新验证。
- 资源清理：`8099` fixture 服务已停止（`ss -tln | grep 8099` 无监听）；未 uninstall `com.wintersold1er.dshportal`；App 数据/密钥保留；设备保持可用

## v12 记录（2026-12-03 17:15 CST）⚠️ 审查前构建（被 v13 取代）— 非最终交付

> **重要声明**：本节为 v12（v11 修复后的重建，versionCode 11→12，仅 `android/app/build.gradle` 一行）的审查**前**构建记录。终审 reviewer-3（`tests/review/FINAL-REVIEW-v12.md`）对 v12 判定 **REJECT**：1 HIGH（后台→前台与手动重连 TOFU 并发，覆盖 pendingResolve 导致 handleReconnect 挂起）+ 1 MEDIUM（handleReconnect finally 未校验代际）。**V12 被 v13 取代，最终交付以 v13 为准**。本节仅反映 v12 构建时的真实状态，**请勿将本节作为已交付验收依据**。

- 版本：`versionCode 12`（由 11 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle` 第 85 行；未改任何 src/**、res/**、构建配置以外的文件）
- 测试重跑（全部通过）：
  - Jest `15 个套件/175 个用例 PASS`（`npx jest --silent`，1.766s）
  - tsc `0 errors`（`npx tsc --noEmit`）
  - Kotlin JVM `tests=115 failures=0 errors=0`（`testReleaseUnitTest`，11 个结果文件；本轮未改 Kotlin）
- 构建：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → `BUILD SUCCESSFUL in 13s`；产物 `android/app/build/outputs/apk/release/app-release.apk`（15,580,929 bytes，约 14.85 MB，17:13 生成）；APK sha256 `1059326bc22c9440c2a6547d7223af65cb57f6f0e3a904411c148b49573f4cd1`
- APK 静态核验（aapt2 2.20）：
  - `aapt2 dump badging`：versionCode=12、versionName=1.0、minSdk=24、targetSdk=34、compileSdk=35（BUILD_TOOLS 35.0.0）、仅 `android.permission.INTERNET` + `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`、launchable-activity `com.wintersold1er.dshportal.MainActivity` ✓
  - `apksigner verify --verbose`：通过（v2 scheme）；Number of signers: 1
  - 图标 20/20 资源与 APK 像素级一致（RGBA 全像素逐点比对，20/20 一致）：legacy `ic_launcher` 48/72/96/144/192、legacy round 同为 48–192（5 个）、foreground 108/162/216/324/432（5 个）、monochrome 108/162/216/324/432（5 个）；adaptive XML `mipmap-anydpi-v26/ic_launcher.xml` 与 `ic_launcher_round.xml`（background `@color/ic_launcher_background`（#0B0F14）、foreground `0x7f0c0001`、monochrome `0x7f0c0002`）✓；background `#ff0b0f14`（#0B0F14）✓（字节级 sha256 不匹配：aapt2 可能重新编码，像素级一致）
  - JS bundle 新鲜度与内容：路径 `android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`（895,864 bytes，mtime `2026-12-03 17:13:12`，晚于最新源码 `src/App.tsx` 的 `17:10:35`）✓；与 APK 内 `assets/index.android.bundle` 字节完全一致（sha256 `1cdc0463adad2f72300d8ef2ba0ca6ff4fad38007ef55546c4e231df8e4bae6b`）✓；内容：`data-ds-dark-theme` ✓（UTF-8）、`dsh-theme` ✓（UTF-8）、`自动重连中` ✓（UTF-16LE 嵌入）、`直连模式不支持自动重连` ✓（UTF-16LE）
- 设备安装（redroid `127.0.0.1:5555`，Android 11 x86_64）：`adb install -r` → `Success`（保留数据）；`dumpsys package`：versionCode=12，versionName=1.0，minSdk=24，targetSdk=34，lastUpdateTime=2026-12-03 09:14:55
- 冒烟：`am start -n com.wintersold1er.dshportal/.MainActivity` → ReactNativeJS `Running "DshPortal"`，logcat 无 FATAL / AndroidRuntime / Promise 异常；证据 `tests/e2e/evidence/v12-connection-page.png`
- **主题 E2E（必需）：✅ 通过**（直连模式；宿主 `python3 -m http.server 8099 --bind 0.0.0.0`，fixture 为 `/tmp/dsh-theme-fixture`（暗色 body[data-ds-dark-theme] + toggle 按钮，已重建））
  - 配置：host `100.92.178.83`、port `8099`（直连），隧道开关关闭（toggle 前 checked=false；本节末尾已恢复为关闭）
  - 暗页：顶栏像素（10,50）与（360,40）均为 RGB(21,28,36) = **#151c24**；证据 `tests/e2e/evidence/v12-theme-dark.png` + `.xml`
  - toggle（点击 fixture `toggle dark/light` 按钮，界面确认按钮文本切为 `(light)`）后等待约 2s：顶栏像素（10,50）与（360,40）均为 RGB(255,255,255) = **#ffffff**；证据 `tests/e2e/evidence/v12-theme-light.png` + `.xml`
- **自动重连设备 E2E：❌ 未完成（如实记录，未伪造）**
  - 尝试：开启隧道开关（复用保存的 SSH 配置：host 100.92.178.83、port 22、user csy、auth 默认密钥认证）查看连接页，确认连接页无**密码输入框（密钥认证为默认）**；APP 显示 `本机公钥获取失败：OPENSSH_UNAVAILABLE: ssh-keygen binary not found（checked /data/app/.../lib/x86_64/libdshssh-keygen.so, /system/usr/libexec/ssh-core/ssh-keygen, /system/bin/ssh-keygen）（可切换为密码认证）`。
  - 根因：**APK 仅为 arm64-v8a 打包自带 OpenSSH（`libdshssh.so` / `libdshssh-keygen.so` / `libcrypto.so`）**（见 `android/app/build/outputs/apk/release/app-release.apk` 的 `lib/arm64-v8a/` 与 `lib/x86_64/` 差异：x86_64 仅含 React Native 库，无 ssh-keygen），redroid 为 x86_64；系统也无 `ssh-keygen`。密钥认证在本设备无法建立隧道。
  - 备选：密码认证（用户可在连接页切换）——**本轮无密码可用**（dshportal-e2e 密码由 run.sh 每次随机生成且从未持久化，`tests/e2e/.env` 不存在；本轮不伪造密码）；无论如何 10 分钟限时内未完成隧道建立。
  - 结论：**自动重连设备 E2E 未验证**；HOME→回前台自动恢复/重连未做验证；隧道开关已关闭（本轮未维持隧道连接）。v13 成员可在 arm64 真机或提供密码的情况下重做。不作 v12 验收依据。
- **桌面图标：未验证（重复 v11 结论）**
  - 重试：HOME → QuickstepLauncher apps drawer（含搜索）仅列 Gallery / Contacts / WebView Browser Tester / Search，**DSH 门户 图标不出现在可见列表**（与 v11 相同）；搜索/HOME 后再次 dump 复现同一结果。
  - 结论：**主屏图标显示未经验证**。不伪造结论。APK 内图标 20/20 像素一致，非 App 资源问题。
- 资源清理：`8099` fixture 服务已停止（`ss -tln | grep 8099` 无监听）；未 uninstall `com.wintersold1er.dshportal`；App 数据/密钥保留（versionCode=12 已装）；设备保持可用（HOME 屏）；隧道开关保持关闭

## v13 记录（2026-12-03 17:40 CST）✅ 最终交付 — reviewer-4 终审 APPROVE

> **说明**：本节为 v13（v12 的审查后修复版本，versionCode 12→13，仅 `android/app/build.gradle` 一行）的构建与设备验证记录。三轮审查缺陷已由各成员修复（C1/H1/H2/H3/M1/M2、抑制窗口、后台误杀手动重连、TOFU 并发与 finally 代际）。终审 `tests/review/FINAL-REVIEW-v13.md`（reviewer-4）结论：**VERDICT: APPROVE**（Jest 15 suites/177 tests、tsc 0 errors；主题桥、图标资源、自动重连状态机均复核通过；仅余文档同步与设备级自动重连未验证两类 LOW/未验证项）。

- 版本：`versionCode 13`（由 12 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle` 第 85 行；未改任何 src/**、res/**、构建配置以外的文件）
- 测试（复跑，实际输出）：
  - Jest：`npx jest --silent` → `Test Suites: 15 passed, 15 total` / `Tests: 177 passed, 177 total`（Time: 1.784s）
  - tsc：`npx tsc --noEmit` → exit 0（0 errors）
  - Kotlin：`cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew testReleaseUnitTest` → `BUILD SUCCESSFUL`；结果文件 `android/app/build/test-results/testReleaseUnitTest/*.xml` 汇总 `tests=115 skipped=0 failures=0 errors=0`（11 个结果文件）
- 构建：`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)` → `BUILD SUCCESSFUL in 12s`（108 actionable tasks: 25 executed, 83 up-to-date）
- 产物：`android/app/build/outputs/apk/release/app-release.apk`，15,581,257 bytes（2026-12-03 17:30:11）；sha256=`536168e07719969d4e1849376e5a3f4de374431ccc2d3406e049b810a5f05d40`；已被 v12（审查前构建）取代为当前最终候选
- 静态核验（aapt2 / apksigner / 像素级图标比对 / bundle 新鲜度）：
  - aapt2 badging：`versionCode='13' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，仅 `INTERNET` + `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`，launchable-activity `.MainActivity`（`DSH 门户`）
  - apksigner verify --verbose：v2 scheme 通过（1 signer）；v1/v3/v3.1/v4/SourceStamp 未使用（debug keystore 签名，仅供测试）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png RGBA 逐像素一致（legacy 48–192、foreground/monochrome 108–432、round 48–192，全绿；aapt2 字节级 sha256 不匹配但像素干净）
  - adaptive XML（ic_launcher.xml / ic_launcher_round.xml）：background→`@color/ic_launcher_background`（`#ff0b0f14`，对应 `#0B0F14`）、foreground→`@mipmap/ic_launcher_foreground`（0x7f0c0001）、monochrome→`@mipmap/ic_launcher_monochrome`（0x7f0c0002）——与 v12 一致
  - JS bundle：`android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle` mtime 17:29:56（晚于最新 src 文件 `src/App.tsx` 17:27:29）；APK `assets/index.android.bundle` 字节一致（size=896,600，sha256=`824b582b8c5335e7ca81b44c052c477cb4ec1925b3725dfc41298989bbd36258`）；含 `data-ds-dark-theme`（3×）、`dsh-theme`（1×）、`自动重连中`（UTF-16LE 1×）、`直连模式不支持自动重连`（UTF-16LE 1×）
- 设备（redroid `adb -s 127.0.0.1:5555`）：
  - 安装：`adb install -r` → `Success`（保留数据）；`dumpsys package` → `versionCode=13 versionName=1.0`（lastUpdateTime 2026-12-03 09:31:39）
  - 冒烟：`am start -n com.wintersold1er.dshportal/.MainActivity` → ReactNativeJS `Running "DshPortal"`（+239ms），logcat 无 FATAL / AndroidRuntime / Promise 异常（仅 2 条已知 NativeEventEmitter 警告）；证据 `tests/e2e/evidence/v13-connection-page.png`（66,028 bytes）
  - 主题 E2E（必做，已完成）：重建 `/tmp/dsh-theme-fixture`（index.html，直连 100.92.178.83:8099，隧道关）→ `python3 -m http.server 8099 --bind 0.0.0.0`，curl 200；连接页 `连接` 后直连 fixture；暗页顶栏 RN 行 RGB `(21,28,36)` = **#151c24** ✓；(tesseract 定位按钮 (360,502)) 点击后约 2.5s：亮页顶栏 RGB `(255,255,255)` = **#ffffff** ✓、页面背景 RGB `(242,245,249)` = **#f2f5f9** ✓（OCR 确认按钮文案已切为 "(light)"）；证据 `tests/e2e/evidence/v13-theme-dark.png`/`.xml` 与 `v13-theme-light.png`/`.xml`
- 未验证/限制（如实记录）：
  - **自动重连设备 E2E：未验证（与 v12 相同的已知不可行）**
    - 复核：设备无 `ssh-keygen`（`which ssh-keygen` → rc=1；无 /system/usr/libexec）；APK `lib/x86_64/` 仅含 React Native 库（libfbjni.so/libhermes.so/libreactnative.so 等），无 `libdshssh.so`/`libdshssh-keygen.so`/`libcrypto.so`（这些仅存在于 `lib/arm64-v8a/`）；redroid 为 x86_64，密钥认证无法建立隧道。
    - `测试 SSH` 按钮已点：~30s 内无可见结果（探活 probe 未返回 UI 反馈）；隧道开关两次 tap 均未切换（`checked` 保持 false）；本轮不扩大范围。不作 v13 验收依据。
    - 密码认证：无可用密码（dshportal-e2e 密码从未持久化，`tests/e2e/.env` 不存在；不伪造）。v14 成员可在 arm64 真机/提供密码的情况下重做 HOME→回前台自动恢复验证。
  - **桌面图标：已验证（更正 v11/v12 结论）**
    - HOME → 长滑动手势打开 QuickstepLauncher apps drawer：可见列表含 **Calendar / Clock / Contacts / DSH / Gallery / Search / Settings / WebView Browser Tester**，含 **DSH 门户**；前景图标已呈现（图标区像素 `(580,470)`–`(580,550)` = RGB `(0,133,119)`，teal 品牌色）；截图取证 `tests/e2e/evidence/v13-drawer-icon.png`（tesseract OCR 确认 "DSH" 标签）。**v11/v12 的"drawer 不列该 app"结论已被本次证伪**（猜测为旧手势/误读）。主屏图标显示已经验证；不再标记为未验证。
  - 资源清理：fixture 服务已停止（`ss -tln` 无 8099 监听；`kill 3203785`）；未 uninstall `com.wintersold1er.dshportal`（versionCode=13 已装）；App 数据/密钥保留；设备保持可用（HOME 屏）；隧道开关保持关闭；App 停留在连接页。

## v14 记录（2026-12-03 18:13 CST）✅ 图标更新 — 鲸鱼娘

> **说明**：v14 为图标更新版本，`versionCode 13→14`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。图标已由 icon-whale 成员替换为鲸鱼娘（自创）：`android/app/src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png`（自适应/legacy/monochrome + round，共 20 个文件）与 `mipmap-anydpi-v26/`（ic_launcher.xml / ic_launcher_round.xml，background→`@color/ic_launcher_background`、foreground→`@mipmap/ic_launcher_foreground`、monochrome→`@mipmap/ic_launcher_monochrome`）。旧拱门图标已无残留。

- 版本：`versionCode 14`（由 13 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle`；未改任何 src/**、res/**、构建配置以外的文件）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL in 24s**（29 executed / 79 up-to-date）
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,575,369 bytes；sha256：`d71b7892837af6154a2939bc3cb92f06b024dcf1a91a78c7423f4c785a1da542`；mtime：2026-12-03 18:12:44 +0800
  - aapt2 dump badging：`package: name='com.wintersold1er.dshportal' versionCode='14' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，launchable-activity `.MainActivity`（`DSH 门户`）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png RGBA 逐像素一致（repository PNG 字节级 sha256 与 APK 解包 PNG 不一致，但像素比对全部 EXACT；新鲸鱼娘图标，旧拱门图标无残留）
- 设备（root@oneplus-pjz110，保留数据、不启动 App）：
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v14-whale.apk` → `pm install -r` → `Success`；`dumpsys package com.wintersold1er.dshportal` → `versionCode=14 minSdk=24 targetSdk=34`、`versionName=1.0`
  - 清理：`rm -f /data/local/tmp/dsh-portal-v14-whale.apk`（已确认目录无残留）
  - 设备状态：App 未启动（未 `am start`）；隧道保持关闭；未改系统设置；设备仍可用（HOME 屏）

## v15 记录（2026-12-03 22:55 CST）✅ 鲸鱼娘图标第 2 版（DeepSeek 大肥鱼风格）

> **说明**：v15 为鲸鱼娘图标第 2 版更新版本，`versionCode 14→15`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。图标已由 icon-whale-2 成员替换为「鲸鱼娘（自创，参考 DeepSeek 大肥鱼共性特征：蓝渐变长发+呆毛+鲸鳍+女仆装+大鲸尾）」：`android/app/src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png`（自适应/legacy/monochrome + round，共 20 个文件）与 `mipmap-anydpi-v26/`（ic_launcher.xml / ic_launcher_round.xml，background→`@color/ic_launcher_background`、foreground→`@mipmap/ic_launcher_foreground`、monochrome→`@mipmap/ic_launcher_monochrome`）。旧拱门图标与 v14 鲸鱼娘图标均无残留。

- 版本：`versionCode 15`（由 14 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle`；未改任何 src/**、res/**、构建配置以外的文件）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL**
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,720,037 bytes；sha256：`75301d50b8b27b909932747954bdcfa976e642c6b70245e3848ff8e6a44a33d2`；mtime：2026-12-03 22:54:00 +0800
  - aapt2 dump badging：`package: name='com.wintersold1er.dshportal' versionCode='15' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，launchable-activity `.MainActivity`（`DSH 门户`）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png 逐像素比对 20/20 一一对应（匹配 APK 文件各为不同的 hash PNG，全部仅 alpha>0 像素逐像素一致；源 PNG 与 APK 解包 PNG 字节级差异仅来自全透明像素 RGB 噪声与 PNG 编码，不影响视觉）；旧拱门图标/旧鲸鱼娘图标均无残留
- 设备（root@oneplus-pjz110，保留数据、不启动 App）：
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v15-whale.apk` → `pm install -r` → `Success`；`dumpsys package com.wintersold1er.dshportal` → `versionCode=15 minSdk=24 targetSdk=34`、`versionName=1.0`
  - 清理：`rm -f /data/local/tmp/dsh-portal-v15-whale.apk`（已确认目录无残留；设备上遗留的 `dsh-portal-v13.apk` 为旧文件，未触碰）
  - 设备状态：App 未启动（未 `am start`）；隧道保持关闭；未改系统设置；设备仍可用（HOME 屏）

## v16 记录（2026-12-03 23:46 CST）✅ 白屏闪烁修复 + 社区鲸鱼娘图标（finalize）

> **说明**：v16 为白屏闪烁修复 + 社区鲸鱼娘图标的收口版本，`versionCode 15→16`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮两处已完成的改动（均未在本记录中重写测试结论，测试结论以上置 v15 与相关成员验证为准）：
> 1. **白屏闪烁修复**（flash-fixer）：`src/screens/BrowseScreen.tsx`（webviewReady 占位层/opacity/renderLoading/THEME_SCRIPT 暗色预铺）、`android/app/src/main/res/values/styles.xml` + 新建 `values/colors.xml`（`window_background` 窗口背景等）——冷启动/首帧前保持暗色（`#0B0F14`），消除纯白帧。
> 2. **社区鲸鱼娘图标**（icon-community-2，基于社区二创素材修改）：原作 ZipZipPipe「溟月」（B 站上善无形二创素材，`design/icon/community/candidates/sheets-illustration-whale-maid.png`，来源 ai-chan-sheets 仓库 raw URL，约 1152×2048），裁切胸像 + 鲸尾光环 + 深蓝底（`#0B0F14 → #111C2E` 渐变），落地 `android/app/src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png`（20 个 PNG：legacy 48–192、round 48–192、foreground 108–432、monochrome 108–432）。⚠️ **署名/许可风险提示**：上游未逐图明确许可，社区口径为 **CC BY-NC-SA 4.0 非商业使用**；本图为改编成品（裁切/重排/合成/缩放），按 CC BY-NC-SA 4.0 共享相同方式，**仅限个人/非商业用途**；署名与经过见 `design/icon/community/CREDITS.md`，使用者须自行核实逐图许可并保留署名后再对外发布。

- 版本：`versionCode 16`（由 15 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle`；未改任何 src/**、res/**、构建配置以外的文件）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL**（25s）
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,788,385 bytes；sha256：`c796d5c4bbb1c53c1f29c0c2a25dda59366760a186cc5445eb6de644ed6e9ebc`；mtime：2026-12-03 23:46:07 +0800
  - aapt2 dump badging：`package: name='com.wintersold1er.dshportal' versionCode='16' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，uses-permission：`INTERNET` + `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`，launchable-activity `.MainActivity`（`DSH 门户`）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png 逐像素比对 20/20 一一对应（全部仅 alpha>0 像素逐像素一致；源 PNG 与 APK 解包 PNG 字节级差异仅来自全透明像素 RGB 噪声与 PNG 编码，不影响视觉）；旧拱门图标/旧鲸鱼娘图标无残留（res/drawable 下仅剩 `rn_edit_text_material.xml`，anydpi 仅 ic_launcher{,_round}.xml）
  - 白屏修复确认：APK `assets/index.android.bundle` 内可检索到 `data-dsh-dark-preload`（2 处）与源码 `webviewReady`/`opacity: webviewReady ? 1 : 0` 对应的 dark-preload 预铺逻辑；JS 标识符经压缩重命名，仅文本字面量可逐字匹配
- 设备（root@oneplus-pjz110，保留数据、不启动 App）：
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v16.apk` → `pm install -r` → `Success`；`dumpsys package com.wintersold1er.dshportal` → `versionCode=16 minSdk=24 targetSdk=34`、`versionName=1.0`
  - 清理：`rm -f /data/local/tmp/dsh-portal-v16.apk`（已确认文件不存在）
  - 设备状态：App 未启动（未 `am start`，ps 无 dshportal 进程）；3080 端口无 listener（隧道保持关闭）；未改系统设置；设备仍可用（HOME 屏）

## v17 记录（2026-12-04 08:45 CST）✅ 图标重制（去头后鲸尾光晕 + 亮色高饱和背景）

> **说明**：v17 为图标重制收口版本，`versionCode 16→17`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮改动（白屏闪烁修复未动）：
> - **图标去头后鲸尾光晕，放大胸像**：`icon-bright` 重制——去掉头后鲸尾光晕，放大胸像，背景改亮色高饱和 DeepSeek 蓝渐变（`#5E7CFD→#3B55E0`，angle 90 + 细白环 + 白星；平均亮度 127/255），色值与 drawable 逻辑见 `android/app/src/main/res/drawable/ic_launcher_background.xml`。
> - **资源落地**：`android/app/src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png` 20 个文件刷新（legacy 48–192、round 48–192、foreground 108–432、monochrome 108–432）；新增矢量渐变背景 `drawable/ic_launcher_background.xml`；`values/ic_launcher_background.xml` fallback 改 `#4D6BFE`；`mipmap-anydpi-v26/ic_launcher{,_round}.xml` 的 background 改指向 `@drawable/ic_launcher_background`。

- 版本：`versionCode 17`（由 16 改），`versionName` 保持 `1.0`（仅修改 `android/app/build.gradle`；未改任何 src/**、res/**、构建配置以外的文件）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL**（新 APK 产出；二次确认 BUILD SUCCESSFUL in 2s）
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,922,933 bytes；sha256：`5a66ec6f15202ac74a5c2527e21ce48599f9893ab1d0c6b3006c6bbbfe77ed23`；mtime：2026-12-04 08:44:24 +0800
  - aapt2 dump badging：`package: name='com.wintersold1er.dshportal' versionCode='17' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，uses-permission：`INTERNET` + `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`，launchable-activity `.MainActivity`（`DSH 门户`）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png 逐像素比对 20/20 一致（legacy 48–192、round 48–192、foreground 108–432、monochrome 108–432；src PNG 与 APK 解包 PNG 仅 alpha>0 像素逐像素一致）
  - adaptive 背景：anydpi `ic_launcher{,_round}.xml` 的 background 均指向 `@drawable/ic_launcher_background`（aapt2 dump xmltree 解码确认：`background=@0x7f070058` → drawable/ic_launcher_background），drawable 解码为 rectangle + gradient `#5e7cfd→#3b55e0` angle 90；`values/ic_launcher_background` color 为 `#ff4d6bfe` fallback（已存在）；旧稿无残留（res/drawable 下仅 `rn_edit_text_material` 与 `ic_launcher_background`，mipmap 仅 ic_launcher{,_foreground,_monochrome,_round}）
- 设备（root@oneplus-pjz110，保留数据、不启动 App）：
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v17.apk` → `pm install -r` → `Success`；`dumpsys package com.wintersold1er.dshportal` → `versionCode=17 minSdk=24 targetSdk=34`、`versionName=1.0`
  - 清理：`rm -f /data/local/tmp/dsh-portal-v17.apk`（已确认文件不存在）
  - 设备状态：App 未启动（未 `am start`，ps 无 dshportal 进程）；3080 端口无 listener（隧道保持关闭）；未改系统设置；设备仍可用（HOME 屏）

## v18 记录（2026-12-04 10:42 CST）✅ 应用主题设置（跟随系统/白天/夜间）

> **说明**：v18 为应用主题设置版本，`versionCode 17→18`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮改动（主题设置，白屏闪烁修复保留）：
> - **主题设置（跟随系统/白天/夜间）**：设置页可选 跟随系统 / 白天 / 夜间（持久化存储，默认跟随系统）；设置页、顶栏与 StatusBar 统一跟随（`resolveSchemeForMode(themeMode, osScheme)`，system 时回退系统色调）。
> - **DSH 页面强制跟随**：通过注入脚本向 WebView 注入 `<style data-dsh-theme-preload>` 与 `data-ds-theme-source`，强制 DSH 页面按同 scheme 渲染（首帧即跟随，消除白屏/暗色不一致）；主题变化时即时重应用注入脚本；与主题桥（顶栏/状态栏随 `dsh-theme` 消息同步）叠加生效，未上报时回退系统语义。
> - 不改测试代码、不改 src/、不做 UI 验证/截图；不启动 App、不改设置。
- 构建（`export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease)`）：BUILD SUCCESSFUL（`BUILD SUCCESSFUL in 1s`，102 up-to-date / 6 executed）。
- 产物 APK（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,923,905 bytes（~15.2 MB）；sha256：`7a198952454d9c68dcce297da11177bf4da17a5ad4926e30f8b0762fdc930d97`；时间：2026-12-04 10:42:30 +0800
  - aapt2 dump badging：`package: name='com.wintersold1er.dshportal' versionCode='18' versionName='1.0'`，`minSdk=24 targetSdk=34 compileSdk=35`，uses-permission：`INTERNET` + `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`，launchable-activity `.MainActivity`（`DSH 门户`）
  - 图标 20/20：src/main/res/mipmap-*/ic_launcher{,_round,_foreground,_monochrome}.png 与 APK res/*.png 逐像素比对 20/20 一致（legacy 48–192、round 48–192、foreground 108–432、monochrome 108–432；src PNG 与 APK 解包 PNG 仅 alpha>0 像素逐像素一致）
  - adaptive 背景：anydpi `ic_launcher{,_round}.xml` 的 background 均指向 `@drawable/ic_launcher_background`（aapt dump xmltree 解码确认：`background=@0x7f070058` → drawable/ic_launcher_background；foreground `@0x7f0c0001` → mipmap/ic_launcher_foreground；monochrome `@0x7f0c0002` → mipmap/ic_launcher_monochrome；0K.xml 与 BW.xml 均为同等 adaptive-icon 结构）
  - JS bundle（`assets/index.android.bundle`，Hermes bytecode v96）主题字符串确认：`data-dsh-theme-preload`（UTF-8 ×1）、`data-ds-theme-source`（UTF-8 ×4）、`data-ds-dark-theme`（UTF-8 ×6）、`resolveSchemeForMode`（UTF-8 ×1）、`themeMode`（UTF-8 ×1）、`theme-mode-`（UTF-8 ×1，模板前缀，运行时组合为 theme-mode-system/light/dark）、`跟随系统`/`白天`/`夜间`（UTF-16LE ×1 各）
- 设备（root@oneplus-pjz110，保留数据、不启动 App）：
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v18.apk` → `pm install -r` → `Success`；`dumpsys package com.wintersold1er.dshportal` → `versionCode=18 minSdk=24 targetSdk=34`、`versionName=1.0`
  - 清理：`rm -f /data/local/tmp/dsh-portal-v18.apk`（已确认文件不存在；设备上遗留的 `dsh-portal-v13.apk` 为旧文件，未触碰）
  - 设备状态：App 未启动（未 `am start`，ps 无 dshportal 进程）；3080 端口无 listener（隧道保持关闭）；未改系统设置；设备仍可用（HOME 屏）

## v20 记录（2026-12-15 11:17 CST）✅ 通知读取能力

> **说明**：v20 为通知读取能力版本，`versionCode 19→20`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮改动（构建/验证成员未改任何源码）：
> - **原生 NLS**：`DshNotificationListener`（`NotificationListenerService`，manifest 中 `exported="false"` + `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE`），只读消费以本 App 身份投递到 `dsh_events` 通道的通知（subText 协议 v1），不读取/转发其他 App 通知，不参与投递。
> - **RN 模块**：`DshNotificationModule` / `DshNotificationPackage`（桥名 `DSHNotifications`，事件 `DSHNotificationPosted`）。
> - **JS hook/UI**：连接页展示历史通知列表与权限卡片（`NotificationsCard`），浏览页/全局（App 顶层渲染）展示实时通知横幅与权限失效提示（`NotificationBanner` / `ListenerPermissionBanner`）；权限只能由用户在系统设置手动授予「通知使用权」，App 仅检查并引导跳转，不自动授予。
> - 开发文档与契约细节见 `docs/NOTIFICATIONS.md`。⚠️ ColorOS 上 NLS 回调是否生效**未实测**（需用户授权后人工确认，见 NOTIFICATIONS.md §5.4）。

- 版本：`versionCode 20`（由 19 改），`versionName` 保持 `1.0`（versionCode 变更仅修改 `android/app/build.gradle`；本轮其余源码改动为 LOW 修复，见下方「审查后重建」段）
- 测试（全部真实运行；以下为 LOW 修复后重建时的复跑结果）：
  - `npx tsc --noEmit`：0 errors（exit 0）
  - `npx jest --silent`：**24 suites / 297 tests 全部 PASS**（exit 0，2.1s）
  - `flock /tmp/dsh-portal-gradle.lock ./gradlew testReleaseUnitTest`（`ANDROID_HOME=/opt/android-sdk`）：BUILD SUCCESSFUL in 1s；汇总 `android/app/build/test-results/testReleaseUnitTest/*.xml`（17 个文件）：**tests=170 failures=0 errors=0 skipped=0**（含通知模块 Kotlin 单测；LOW 修复新增 4 个后由 166→170）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL in 12s**（108 tasks：14 executed / 94 up-to-date）
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,947,165 bytes；sha256：`bc1b621a42bf837287122231e95d6a17f8384c4efbb8ece574c4a0887b911bfc`；mtime：2026-12-15 11:33:30 +0800
  - aapt2（build-tools 35.0.0）dump badging：`package: name='com.wintersold1er.dshportal' versionCode='20' versionName='1.0' compileSdkVersion='35'`，`minSdkVersion='24' targetSdkVersion:'34'`，uses-permission：`INTERNET` + `POST_NOTIFICATIONS` + `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`（v20 未新增权限；POST_NOTIFICATIONS 为既有声明，commit 0fc6bec），launchable-activity `.MainActivity`，application-label `DSH 门户`
  - manifest XML（aapt2 dump xmltree）：`<service>` `com.wintersold1er.dshportal.DshNotificationListener`，`permission=android.permission.BIND_NOTIFICATION_LISTENER_SERVICE`，`exported=false`，intent-filter 含 action `android.service.notification.NotificationListenerService` ✓
  - apksigner verify --verbose：`Verified using v2 scheme (APK Signature Scheme v2): true`（v1/v3/v3.1/v4 均 false，debug keystore 签名，与既往版本一致）
  - dex 核验（解包 classes*.dex 只读检索）：`classes.dex` 中存在 `DshNotificationListener`、`DshNotificationModule`、`DshNotificationPackage`、`DSHNotifications` 四个符号 ✓
  - JS bundle 核验：APK 内 `assets/index.android.bundle` 与 `android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle` sha256 一致（`66e896febf7db9dcfdfa8a7447fdbe03189f417fa78199b28e692d88210b2559`）；bundle 生成时间 11:32:20 晚于最新 src 文件（`src/hooks/useDshNotifications.ts` 11:31:45）✓；关键字符串：`DSHNotifications`（UTF-8 ×1、UTF-16LE ×3）、`DSHNotificationPosted`（UTF-8 ×1）、`通知使用权`（UTF-16LE ×6）、`DSH 通知`（UTF-16LE ×1）均存在 ✓
- 设备（root@oneplus-pjz110，保留数据、不启动 App、未跑 E2E）：
  - 安装前状态：`versionCode=19 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-14 22:01:33`；ps 中存在一个**安装前即有**的 dshportal 进程（PID 13129，`do_freezer_trap` 系统冻结态，非本会话启动）
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v20.apk` → `pm install -r` → `Success`
  - 安装后核验：`dumpsys package com.wintersold1er.dshportal` → `versionCode=20 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-15 11:33:52`（LOW 修复后重装，已更新）；`ps -A | grep dshportal` 无进程（重装后系统未拉起 App）✓
  - 清理：`rm -f /data/local/tmp/dsh-portal-v20.apk`（已确认文件不存在）
  - 设备状态：未 `am start`、未跑 E2E、未改系统设置、未触碰其他应用
- **审查后重建（LOW 修复，2026-12-15 11:33 CST）**：
  - reviewer 终审结论 **APPROVE（仅 LOW 项）**。fix-low 修复项：错误文案包名、去重标记后移到持久化成功后、prefs 损坏防御与 store 按 id 去重（新增 4 个 Kotlin 单测，tests 166→170）、日志注释修正、卸载晚 resolve 测试鉴别力增强、文档同步。
  - 修复后重新运行全部测试（tsc 0 errors / Jest 24 suites 297 tests / Kotlin 170 tests 全过）并 `assembleRelease`，产物如上（sha256 `bc1b621a…`）。
  - 重装 oneplus-pjz110（保留数据）：安装前 `versionCode=20`（旧 v20，`lastUpdateTime=2026-12-15 11:16:19`）、ps 无 dshportal 进程；`scp` → `/data/local/tmp/dsh-portal-v20.apk` → `pm install -r` → `Success`；安装后 `versionCode=20 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-15 11:33:52`（已更新）、ps 无 dshportal 进程；临时文件已删除并确认不存在。未 `am start`。

## v21 记录（2026-12-15 12:15 CST）✅ 点击通知跳转对应对话

> **说明**：v21 为「点击通知跳转对应对话」版本，`versionCode 20→21`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮改动（构建/验证成员未改任何源码）：
> - **App 深链**：`dshportal://session/<sessionId>`——`AndroidManifest.xml` 在 `.MainActivity` 上声明 VIEW + DEFAULT + BROWSABLE intent-filter（`data scheme="dshportal" host="session"`）；RN `Linking` 冷启动经 `getInitialURL()`、运行中经 `onNewIntent` 的 `url` 事件接收。
> - **WebView 导航实现**（`src/lib/sessionDeepLink.ts`）：WebView 内容加载前预注入脚本设置 localStorage `dsh.sessions.current`（`{"sessionId":"<id>"}`）；页面加载后再注入兜底脚本点击侧边栏会话行 `[data-row-key="session:<id>"]`。
> - **App 内入口**：通知横幅/历史卡片「打开对话」走同一跳转路径；未连接时目标记为 pending，连接完成后自动打开目标会话（连接页显示 pending 提示），不强制自动连接。
> - **投递侧**（本仓库外）：web profile forward-events 脚本对带 session 的事件自动生成 `clickUrl`（显式 `DSH_NOTIFY_CLICK_URL` 优先）；`docs/NOTIFICATIONS.md` §4.4 已同步更新。
> - ⚠️ 真机点击跳转与 ColorOS NLS 回调**尚未实测**，本轮未跑 E2E、未启动 App。

- 版本：`versionCode 21`（由 20 改），`versionName` 保持 `1.0`（versionCode 变更仅修改 `android/app/build.gradle`；本轮其余源码改动为前序 deep-link-app / deep-link-hook 成员完成，构建/验证成员未改源码）
- 测试（全部真实运行）：
  - `npx tsc --noEmit`：0 errors（exit 0）
  - `npx jest --silent`：**26 suites / 350 tests 全部 PASS**（exit 0，3.189s；较 v20 的 24/297 新增深链相关套件，M1/LOW 修复后由 343→350）
  - `flock /tmp/dsh-portal-gradle.lock ./gradlew testReleaseUnitTest`（`ANDROID_HOME=/opt/android-sdk`）：BUILD SUCCESSFUL in 14s（60 actionable tasks：6 executed / 54 up-to-date）；汇总 `android/app/build/test-results/testReleaseUnitTest/*.xml`（17 个文件）：**tests=170 failures=0 errors=0 skipped=0**
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL in 3s**（108 tasks：9 executed / 99 up-to-date）
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,950,733 bytes；sha256：`06b27fe7c88d0227c5bfd68a6f696a7cc7831b0423f899977e46864f16b9f456`；mtime：2026-12-15 12:32:04 +0800
  - aapt2（build-tools 35.0.0）dump badging：`package: name='com.wintersold1er.dshportal' versionCode='21' versionName='1.0' compileSdkVersion='35'`，`minSdkVersion='24' targetSdkVersion:'34'`，uses-permission：`INTERNET` + `POST_NOTIFICATIONS` + `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`（v21 未新增权限），launchable-activity `.MainActivity`，application-label `DSH 门户`
  - manifest XML（aapt2 dump xmltree）：`.MainActivity` 两个 intent-filter——① MAIN + LAUNCHER；② VIEW + DEFAULT + BROWSABLE，`data scheme="dshportal" host="session"`（scheme/host 实际写入）✓；`<service>` `com.wintersold1er.dshportal.DshNotificationListener` `exported=false` + `android.permission.BIND_NOTIFICATION_LISTENER_SERVICE` + intent-filter action `android.service.notification.NotificationListenerService` 仍在 ✓
  - apksigner verify --verbose：`Verified using v2 scheme (APK Signature Scheme v2): true`（v1/v3/v3.1/v4 均 false，debug keystore 签名，与既往版本一致）
  - dex 核验（解包 classes*.dex 只读检索）：`classes.dex` 中存在 `DshNotificationListener`、`DshNotificationModule`、`DshNotificationPackage`、`DSHNotifications` 四个符号 ✓
  - JS bundle 核验：APK 内 `assets/index.android.bundle` 与 `android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle` sha256 一致（`3a5e323cfa848f54e7a239ddb75e65a4b333dc89abf19071d7810b1f7be0cdb0`）；bundle 生成时间 12:31:57 晚于最新 src 文件（`src/screens/BrowseScreen.tsx` 12:29:40、`src/App.tsx` 12:28:50）✓；关键字符串：`dshportal`（UTF-8 ×2 / UTF-16LE ×2，含深链正则 `^dshportal:\/\/session\/([^/?#]*)(\/?)$`）、`dsh.sessions.current`（UTF-8 ×1）、`data-row-key`（UTF-8 ×1，注入脚本 `document.querySelector('[data-row-key="' + ROW_KEY + '"]')`）、`打开对话`（UTF-16LE ×1）、`已记录要打开的对话`（UTF-16LE ×1，ConnectionScreen pending 文案，M1/LOW 修复后由「已记录通知对话目标，连接后将自动打开对话」改为「已记录要打开的对话，连接后将自动打开」，`连接后将自动打开` UTF-16LE ×1）、`通知使用权`（UTF-16LE ×6）、`DSH 通知`（UTF-16LE ×1）均存在 ✓。注：`sessionDeepLink` 为模块标识符，压缩后重命名，bundle 中无法逐字匹配（与 v16 记录「仅文本字面量可逐字匹配」口径一致），深链代码以以上字符串字面量实证。
- 设备（root@oneplus-pjz110，保留数据、不启动 App、未跑 E2E）：
  - 安装前状态：`versionCode=21 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-15 12:14:53`（前次 v21 构建安装）；ps 无 dshportal 进程
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v21.apk` → `pm install -r` → `Success`
  - 安装后核验：`dumpsys package com.wintersold1er.dshportal` → `versionCode=21 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-15 12:32:38`（M1/LOW 修复后重建重装，已更新）；`ps -A | grep dshportal` 无进程（App 未被本会话启动）✓
  - 清理：`rm -f /data/local/tmp/dsh-portal-v21.apk`（已确认文件不存在）
  - 只读深链解析（未启动 App）：`cmd package resolve-activity --brief -a android.intent.action.VIEW -d 'dshportal://session/session-test-123' com.wintersold1er.dshportal` → `com.wintersold1er.dshportal/.MainActivity`（`priority=0 preferredOrder=0 match=0x308000 specificIndex=-1 isDefault=true`）✓
  - 设备状态：未 `am start`、未跑 E2E、未改系统设置、未触碰其他应用；真机点击跳转 / ColorOS NLS 回调未实测

- **审查后重建（M1/LOW 修复，2026-12-15 12:33 CST）**：
  - reviewer-3 对 v21 深链实现审查结论 **REJECT（M1/LOW）**。M1：`BrowseScreen` 失败时序——WebView 真实失败时序中 `onLoadEnd` 可能先于 `onError` 到达，原实现据此提前清空 `injectedSessionId`，导致失败重试时丢失目标会话；原测试以不真实的事件顺序构造，未覆盖该场景。
  - fix-deeplink 修复：① `onLoadStart`/`onLoadEnd`/`onError` 引入代际（generation）+ 延迟确认的成功判定，失败路径保留目标会话不提前清空；② 测试改为真实事件顺序（fake order）并加负控验证；③ 首帧即有目标时不多余 remount WebView；④ App 深链事件 1s 去重；⑤ ConnectionScreen pending 文案修正（「已记录要打开的对话，连接后将自动打开」）；⑥ web profile forward-events 脚本校验 sessionId 与 App 侧一致；⑦ `docs/NOTIFICATIONS.md` 过期描述修正。
  - 修复后重新运行全部验证（均真实执行）：tsc 0 errors；Jest **26 suites / 350 tests** 全 PASS（由 343→350）；Kotlin `testReleaseUnitTest` **tests=170 failures=0 errors=0 skipped=0**；`assembleRelease` BUILD SUCCESSFUL，产物如上（APK sha256 `06b27fe7…`、bundle sha256 `3a5e323c…`）。
  - 重装 oneplus-pjz110（保留数据）：安装前 `versionCode=21`（`lastUpdateTime=2026-12-15 12:14:53`）、ps 无进程；`scp` → `/data/local/tmp/dsh-portal-v21.apk` → `pm install -r` → `Success`；安装后 `versionCode=21 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-15 12:32:38`（已更新）、ps 无进程；临时文件已删除并确认不存在；只读 `resolve-activity` 深链解析仍为 `.MainActivity`。未 `am start`、未跑 E2E。versionCode 保持 21（不 bump）。

## v22 记录（2026-12-16 17:50 CST）✅ 通知 subText 可读化 + meta 隐藏结构化元数据

> **说明**：v22 为「通知 subText 可读化 + meta 隐藏结构化元数据」版本，`versionCode 21→22`（`android/app/build.gradle`；`versionName` 保持 `1.0`）。本轮改动（构建/验证成员未改任何源码）：
> - **投递侧**（本仓库外）：web profile forward-events 脚本 subText 恢复人类可读 `第 {turn} 轮 · {reason} · {cwd}`（v22 初始口径；其中 `{cwd}` 项已被文末「v22 补充（2026-12-16）」修正为工作区名称（basename），完整 cwd 仅保留在隐藏 meta；缺失项省略、全空不发 subText）；同时 `body['meta']` 始终携带紧凑 JSON 协议 v1（字段序 v,event,session?,turn?,reason?,time?,cwd?，空值省略，turn ASCII 数字转 int）；clickUrl 深链逻辑保留（显式 `DSH_NOTIFY_CLICK_URL` 优先；session 匹配 `^[A-Za-z0-9._:-]{1,200}$` 自动生成 `dshportal://session/<quoted>`；否则不发）。
> - **ColorOS 模块**（coloros-notification-hook 仓库）：meta 写入**隐藏通知 extra** `dsh.meta`（`HookConstants.META_EXTRA_KEY`），不再占用可见 subText；新增 `NotificationExtraFields.kt` 纯 helper（`build(apiLevel,meta)`：API>=37 preferSmallIcon=true；meta trim 非空写 `dsh.meta`；`applyTo` 类型安全路由，payload meta 支持 String/JSONObject、非法类型 null）；`ColorOsNotificationDispatcher.buildNotification` 构造 extras Bundle + addExtras，native service 与 local fallback 两路径均经 buildNotification；subText 仍人类可读 setSubText；`app/build.gradle.kts` versionCode 1→2。
> - **App 端**：`StructuredDataParser` 以 `dsh.meta` 为权威严格解析（非法不回退）；仅当 meta 缺失/空白才走 legacy 回退（旧 subText：空白→no_subtext、非 `{` 开头纯文本→no_subtext、`{` 开头严格解析旧 JSON）。`NotificationExtrasParser` 共享 `snapshot(lookup)` 同时读 `dsh.meta` 与 legacy `android.subText`；`DshNotificationListener` posted/removed 共用 snapshot/parse/identity（主线程只取字符串，JSON 解析在 worker）；`NotificationTarget.META_EXTRA_KEY="dsh.meta"`。点击跳转仍由 clickUrl 深链承担。
> - **隐私说明（v22 初始口径，已被文末 v22 补充修正）**：session 不再出现在可见 subText（改放隐藏 extra `dsh.meta`）。v22 初始构建时 reason/turn/cwd 在可见 subText 中可见；经「v22 补充（2026-12-16）」修正后，可见 subText 的 cwd 项已改为工作区名称（basename），完整 cwd 仅存于隐藏 extra `dsh.meta`，不再出现在可见 subText。
> - ⚠️ 新模块 LSPosed 代码需重启手机（或至少重启 `com.heytap.mcs` 进程）后才生效；本轮真机点击跳转与 ColorOS NLS 回调仍未实测。

- 版本：`versionCode 22`（由 21 改），`versionName` 保持 `1.0`（module 侧 `versionCode 1→2`、`versionName` 保持 `1.0.0`；本轮构建/验证成员未改源码）
- 兼容矩阵：旧投递（无 meta、subText 为旧协议 JSON 或纯文本）→ App legacy 回退仍工作；新投递（meta + 可读 subText）→ 结构化解析；模块旧版（无 `dsh.meta` extra）+ App 新版 → 自动走 legacy subText 路径；App 旧版 + 新投递 → 忽略 meta，按旧逻辑读 subText（可读文本按 no_subtext/解析失败路径处理，不崩溃）
- 测试（全部真实运行，2026-12-16）：
  - Portal `npx tsc --noEmit`：0 errors（exit 0）
  - Portal `npx jest --silent`：**26 suites / 350 tests 全部 PASS**（exit 0，2.272s）
  - Portal `flock /tmp/dsh-portal-gradle.lock ./gradlew testReleaseUnitTest`（`ANDROID_HOME=/opt/android-sdk`）：BUILD SUCCESSFUL in 2s（60 tasks：5 executed / 55 up-to-date）；汇总 `android/app/build/test-results/testReleaseUnitTest/*.xml`：**tests=186 failures=0 errors=0 skipped=0**（186 为 fix-portal 增加共享 extras/identity 测试后由 176→186）
  - Module `flock /tmp/coloros-hook-gradle.lock ./gradlew testDebugUnitTest`：BUILD SUCCESSFUL in 1s（28 tasks up-to-date）；汇总 XML：**tests=149 failures=0 errors=0 skipped=0**（149 为 fix-module 增加 NotificationExtraFields 12 项测试后由 137→149）
  - 交付侧 dsh-event-hooks `node --test test/`：**tests 60 / pass 60 / fail 0 / cancelled 0 / skipped 0**（duration 2156ms）
- 构建：
  - Portal `assembleRelease` → **BUILD SUCCESSFUL in 25s**（108 tasks：17 executed / 91 up-to-date）
  - Module `assembleDebug` → **BUILD SUCCESSFUL in 1s**（39 tasks up-to-date）
- Portal 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,952,337 bytes；sha256：`1d613df3114db14a642a2cc36ae7c31756d3b87fff79942b88ca03096cc78e83`；mtime：2026-12-16 17:48:40 +0800
  - aapt2（build-tools 35.0.0）dump badging：`package: name='com.wintersold1er.dshportal' versionCode='22' versionName='1.0' compileSdkVersion='35'`，uses-permission：`INTERNET` + `POST_NOTIFICATIONS` + `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`（v22 未新增权限），launchable-activity `.MainActivity`，label `DSH 门户`
  - apksigner verify --verbose：`Verified using v2 scheme (APK Signature Scheme v2): true`（v1/v3/v3.1/v4 均 false，debug keystore 签名，与既往版本一致）
  - dex 核验（解包 classes*.dex 只读检索）：`classes.dex` 存在 `StructuredDataParser`、`NotificationExtrasParser` 符号及 `dsh.meta` 字面量 ✓；旧 `SubTextParser` 类描述符 `Lcom/wintersold1er/dshportal/notification/SubTextParser;` 与字符串在全部 dex 中均不存在（R8 已移除，无残留）✓
  - JS bundle 核验：APK 内 `assets/index.android.bundle`（Hermes bytecode v96）与 `android/app/build/generated/assets/createBundleReleaseJsAndAssets/index.android.bundle`、`intermediates/assets/release/mergeReleaseAssets/index.android.bundle` 三处 sha256 一致（`dff53f6b339417324c87f9b075ab5c60c8fa938bc731f4904bf92d4100dc6019`，bundle 生成 17:26:50）；Hermes 字节码内关键字符串 `no_subtext` ×1、`dshportal://session/` ×1 存在 ✓。注：`dsh.meta` 字面量不在 JS bundle——`META_EXTRA_KEY` 是原生 Kotlin 常量（已在 dex 实证）；模块标识符压缩重命名与 v16/v21 口径一致
- Module 产物（coloros-notification-hook `app/build/outputs/apk/debug/app-debug.apk`）：
  - 大小：15,042,336 bytes；sha256：`2fc772ec4aa434f17b8831f2f74b3504ec023a6112a82eb0fe190e50428267af`（与成员报告一致）；mtime：2026-12-16 17:38:18 +0800
  - `output-metadata.json`：versionCode=2、versionName=1.0.0 ✓；apksigner verify --verbose：v2 scheme true（debug 签名）
  - dex 核验：`classes7.dex` 存在 `Lio/github/wintersold1er/coloroshook/hook/NotificationExtraFields;`（含 `NotificationExtraFields.kt`、`PREFER_SMALL_ICON_MIN_API`/`PREFER_SMALL_ICON_KEY` 常量）与 `ColorOsNotificationDispatcher`（含 `buildNotification$2`/`$3`）✓；`dsh.meta` 字面量存在于 `classes4.dex` 与 `classes7.dex` ✓
- 交付侧只读复核（未改 profile、未运行真实通知、未重启 DSH，HMR 热加载）：
  - 活文件 `/home/csy/.dsh/profiles/web/cordis.patch.yml`：mode 600、29,575 bytes、mtime 2026-12-16 17:28:59 +0800
  - 备份 `cordis.patch.yml.bak-subtext-20261216-172332`：mode 600、28,698 bytes、mtime 2026-12-15 15:16:53 +0800
- 设备（root@oneplus-pjz110，保留数据、不启动 App、未跑 E2E）：
  - 安装前状态：portal `versionCode=21 versionName=1.0 lastUpdateTime=2026-12-15 12:32:38`；module `versionCode=1 versionName=1.0.0 lastUpdateTime=2026-12-14 13:14:28`；ps：`com.heytap.mcs` PID 10718（system）、`com.wintersold1er.dshportal` PID 26205（`do_freezer_trap` 系统冻结态，非本会话启动）
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v22.apk`、`/data/local/tmp/coloros-hook-v2.apk`；手机端 sha256 核验与本地一致；`pm install -r` 两包均输出 `Success`
  - 安装后核验：portal `versionCode=22 versionName=1.0 lastUpdateTime=2026-12-16 17:49:17`（已更新）；module `versionCode=2 versionName=1.0.0 lastUpdateTime=2026-12-16 17:49:17`（已更新）
  - 清理：`rm -f` 两个临时 APK 并 `ls` 确认不存在（`/data/local/tmp` 仅剩安装前即有的 `dsh-portal-v13.apk`，2026-12-03，非本轮文件未触碰）
  - 只读检查：`cmd package resolve-activity --brief com.wintersold1er.dshportal` → `com.wintersold1er.dshportal/.MainActivity` ✓
  - 设备状态：未 `am start`、未跑 E2E、未改系统设置、未强杀 `com.heytap.mcs`（PID 10718 仍运行）、未重启手机。⚠️ 新模块 LSPosed 代码需**重启手机（或至少重启 `com.heytap.mcs` 进程）后才生效**，此步骤留给用户
- **审查记录**：
  - reviewer 首轮审查 **REJECT**，4 项：MEDIUM-1/LOW-1 文档矛盾（隐私说明/兼容矩阵与实际实现不一致）；MEDIUM-2 ColorOS 模块 extras 写入路径（NotificationExtraFields/Dispatcher buildNotification）零测试覆盖；MEDIUM-3 `DshNotificationListener` posted/removed identity 测试断言恒真、无鉴别力。
  - fix-module 修复：extras 构造抽为纯 helper `NotificationExtraFields`（`build(apiLevel,meta)` + `applyTo` 类型安全路由），新增 12 项 JVM 测试（149 全绿）。
  - fix-portal 修复：posted/removed 共用共享 extras 解析层（`NotificationExtrasParser` snapshot/parse/identity），identity 测试改为真实鉴别（区分同/异通知）；文档隐私说明与兼容矩阵修正。
  - reviewer-2 复审结论 **APPROVE**：4 项缺陷全部真实修复，无硬编码、无糊弄测试、无新回归。

## v22 补充（2026-12-16）
> - 投递侧可见 subText 的 cwd 项改为**工作区名称**：web profile forward-events 脚本由 cwd 计算 workspace = basename（去掉末尾 `/` 取最后一段，根目录 `/` 回退 `/`），subText 格式改为 `第 {turn} 轮 · {reason} · {workspace}`（缺失项省略、全空不发 subText 的行为不变）；完整 cwd 仍原样保留在隐藏 extra `dsh.meta`（协议 schema 不变）。
> - 本轮仅改本机 web profile 脚本、dsh-event-hooks 文档示例（docs/DETAIL.md）与测试断言、dsh-portal 文档（docs/NOTIFICATIONS.md 及本条）；App 源码、ColorOS 模块、APK 均未改动，无需重建、无需重装手机；profile 改动靠 HMR 热加载，未重启 DSH。

## 模块版本号口径调整（2026-12-17）
> - 应用户要求（模块版本号 0 开头），ColorOS 模块（`coloros-notification-hook`）版本名口径调整：`versionName 1.0.0 → 0.1.0`，`versionCode 2` 不变（Android 要求单调递增，未升 3）；仅改 `app/build.gradle.kts` 一行，源码/测试/协议不动。
> - 模块强制重编（`testDebugUnitTest --rerun-tasks assembleDebug`：45 tasks 全部执行，tests=149 failures=0 errors=0 skipped=0）并手机 `pm install -r` 重装（安装后 dumpsys：versionCode=2 / versionName=0.1.0，lastUpdateTime=2026-12-17 10:30:36）；portal App 未重建、未重装。上文 v22 及更早记录中的模块 `versionName 1.0.0` 为当时安装事实，作为历史记录保留不改。

## v23 记录（2026-12-17 10:52 CST）✅ 硬件返回键 DSH 插件桥接 + 主题化退出确认弹窗

> **说明**：v23 为「硬件返回键 DSH 插件桥接 + 主题化退出确认弹窗」版本，`versionCode 22→23`（仅 `android/app/build.gradle` 第 85 行；`versionName` 保持 `1.0`）。本轮功能改动（`src/lib/backBridge.ts`、`src/screens/BrowseScreen.tsx` 及对应单测）由 worker-portal / worker-fix 完成并经 reviewer 只读审查（APPROVE，无 HIGH/MEDIUM）；本成员（worker-release）仅负责 versionCode bump、README/BUILD-NOTES 文档更新、全量测试、构建与真机安装。依赖 DSH 侧独立插件 `dsh-back-bridge`（已安装到本机 web profile 并经 Playwright 浏览器实机验证，见 /tmp/dsh-verify；本仓库仅对接契约，不改插件仓库 /home/csy/Code/Github/dsh-back-bridge）。
> - **契约**：DSH 页面暴露 `window.__DSH_BACK_BRIDGE__.handleBack(): boolean`（同步返回严格 `true` 表示已关闭一层弹层）；App 硬件返回键经 `injectJavaScript` 注入 ES5 脚本调用之，结果经 `ReactNativeWebView.postMessage` 回传 `{type:'dsh-portal-back-result', requestId, handled}`；App 按 `requestId` 匹配单一在途请求（连按去重），超时 250ms、桥缺失、`handled=false`、注入失败或异常时走回退——WebView 有历史则 `goBack()`，否则弹自定义退出确认弹窗。
> - **UI**：移除旧 `Alert.alert` 退出确认，改为随 App 主题配色的自定义 `Modal`（`testID` `exit-dialog` / `exit-cancel`「继续浏览」/ `exit-confirm`「返回连接页」，标题「返回连接页？」）；弹窗显示时硬件返回只关弹窗。
> - **主题口径**：`src/lib/theme.ts` `buildThemeForceScript` 为单向强制注入（不 `postMessage`）；`parseThemeMessage`/`resolveChromeScheme` 仅存于 theme.ts 与测试，运行时无消费方；README 第 12 行旧「主题桥（顶栏/状态栏）上报」口径已按当前实现最小修正。

- 版本：`versionCode 23`（由 22 改），`versionName` 保持 `1.0`
- 测试（全部真实运行，2026-12-17）：
  - `npx tsc --noEmit`：0 errors（exit 0）
  - `npx jest --silent`：**27 suites / 382 tests 全部 PASS**（exit 0，2.43s；较 v22 的 26/350 新增 `backBridge` 套件与 `BrowseScreen` 返回键/退出弹窗用例，含 worker-fix LOW 修复）
  - `npx eslint src/screens/BrowseScreen.tsx src/lib/backBridge.ts __tests__/BrowseScreen.test.tsx __tests__/lib/backBridge.test.ts --quiet`：exit 0，无告警
  - Kotlin JVM：`cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew testReleaseUnitTest --rerun`（`ANDROID_HOME=/opt/android-sdk`）：BUILD SUCCESSFUL in 2s（60 actionable tasks：6 executed / 54 up-to-date，`--rerun` 强制重跑）；汇总 `android/app/build/test-results/testReleaseUnitTest/*.xml`（18 个文件，mtime 10:48）：**tests=186 failures=0 errors=0 skipped=0**（本轮 Kotlin 无改动，与 v22 基线一致）
- 构建：`export ANDROID_HOME=/opt/android-sdk && cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew assembleRelease` → **BUILD SUCCESSFUL in 28s**（108 tasks：23 executed / 85 up-to-date）。注：10:48 首次 assembleRelease 先于 versionCode bump 落盘（产物 badging 仍 22），bump 后重跑本命令得到 23 的最终产物；构建期间仅有既有的 RN transform `NO_COLOR/FORCE_COLOR` node warning（v22 同款，非本轮引入）。
- 产物（`android/app/build/outputs/apk/release/app-release.apk`）：
  - 大小：15,954,101 bytes；sha256：`f94ceec77895e748becc1fd83a668fdda911b5d2bec1ee846171b2d3e7b40518`；mtime：2026-12-17 10:49:00 +0800
  - aapt2（build-tools 35.0.0）dump badging：`package: name='com.wintersold1er.dshportal' versionCode='23' versionName='1.0' compileSdkVersion='35'`，`targetSdkVersion:'34'`，uses-permission：`INTERNET` + `POST_NOTIFICATIONS` + `com.wintersold1er.dshportal.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`（v23 未新增权限），launchable-activity `.MainActivity`，application-label `DSH 门户`
  - apksigner verify --verbose：`Verified using v2 scheme (APK Signature Scheme v2): true`（v1/v3/v3.1/v4 均 false，debug keystore 签名，与既往版本一致）
  - JS bundle 核验：解包 APK `assets/index.android.bundle`（Hermes bytecode，magic `c61f bc03`；sha256 `568ffb466d75994ebb2a665eb1c5d93ab380d40dff2f6115e2c52c88ae107b23`）关键字符串实测命中：`__DSH_BACK_BRIDGE__`（UTF-8 ×1）、`dsh-portal-back-result`（UTF-8 ×1）、`handleBack`（UTF-8 ×1）、`继续浏览`（UTF-16LE ×1）、`返回连接页`（UTF-16LE ×2，弹窗标题+按钮）✓
- 设备（root@oneplus-pjz110，`pm install -r` 保留数据）：
  - 安装前状态：`versionCode=22 versionName=1.0 lastUpdateTime=2026-12-17 10:14:45`；ps 无 dshportal 进程
  - 安装：`scp` → `/data/local/tmp/dsh-portal-v23.apk`（手机端 sha256 与本地一致 `f94ceec7…`）→ `pm install -r` → `Success`（exit 0）
  - 安装后核验：`dumpsys package com.wintersold1er.dshportal` → `versionCode=23 minSdk=24 targetSdk=34`、`versionName=1.0`、`lastUpdateTime=2026-12-17 10:49:28`（已更新）
  - 清理：`rm -f /data/local/tmp/dsh-portal-v23.apk`（已确认不存在）
  - 启动验证：`am start -n com.wintersold1er.dshportal/.MainActivity` → ActivityRecord 存在且 `ResumedActivity` 为该 Activity（冷启动无崩溃记录）；未改系统设置、未触碰其他应用
- ⚠️ **真机返回键 E2E（测试 A/B）未执行——设备锁屏阻塞**：App 启动后设备处于锁屏（`dumpsys trust` `deviceLocked=1`、`dumpsys window` `isKeyguardShowing=true`，锁屏界面为指纹图标、无纯滑动解锁路径），uiautomator 无法 dump/交互，凭据未知且不应猜测（证据截图 /tmp/dsh-verify/v23-lock2.png，锁屏时间 10:50）。插件桥在 DSH 页面侧的行为已有浏览器实机验证（/tmp/dsh-verify，Playwright 对 127.0.0.1:3080）；App 侧桥接/弹窗逻辑有 382 项 Jest 用例覆盖；**真机整链路（硬件返回 → 插件消费弹层 / 自定义弹窗出现与取消）待用户解锁设备后补测**。复跑方式：用户指纹解锁并保持亮屏后，`am start -n com.wintersold1er.dshportal/.MainActivity` 进入浏览页 → 测试 A：无弹层时 `input keyevent 4`，断言出现 `exit-dialog`（「返回连接页？」「继续浏览」），再按 BACK/点「继续浏览」断言弹窗消失且仍在浏览页 → 测试 B：打开 DSH 真实弹层（菜单/图片预览）后按 BACK，断言弹层关闭、无退出弹窗、仍在浏览页（driver：`python3 tests/e2e/driver.py phone <dump|find|tap|keyevent>`）。设备收尾状态：App 前台（MainActivity resumed）、屏幕已按 POWER 键熄灭回锁屏（与接手时一致），未改任何设置。
