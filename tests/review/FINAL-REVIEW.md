# DSH Portal — 最终审查报告（reviewer-3，对抗式静态审查 + 真实命令验证）

审查结论：**VERDICT: APPROVE**（不阻塞）。代码基本正确、测试真实有效、发现的问题均非阻塞级。

## 已执行真实验证（输出已粘贴，非自报）

### 1. `npx tsc --noEmit`
```
exit=0   （npm 提示 npx 运行 npm run 'tsc' --noEmit，无任何 TS 错误）
```

### 2. `npx jest`
```
PASS __tests__/App.test.tsx
PASS __tests__/ConnectionScreen.test.tsx
PASS __tests__/BrowseScreen.test.tsx
PASS __tests__/lib/connect.test.ts
PASS __tests__/lib/url.test.ts
PASS __tests__/state/storage.test.ts
PASS __tests__/native/tunnel.test.ts
PASS __tests__/state/secrets.test.ts
PASS __tests__/lib/errors.test.ts
PASS __tests__/state/types.test.ts

Test Suites: 10 passed, 10 total
Tests:       112 passed, 112 total
Time:        1.435 s
```

### 3. `export ANDROID_HOME=/opt/android-sdk && (cd android && flock /tmp/dsh-portal-gradle.lock ./gradlew testDebugUnitTest)`
```
> Task :app:testDebugUnitTest
BUILD SUCCESSFUL in 2s
58 actionable tasks: 19 executed, 39 up-to-date
```
68 个 JVM 测试全部通过（xml 测试结果：Base64UtilTest=10、HostKeyInfosTest=9、SshTunnelCoreTest=29、SshTunnelModuleSignatureTest=1、TunnelConfigTest=6、TunnelErrorsTest=13；failures=0 errors=0）。

### 4. 版本/签名/权限事实核查（aapt 输出）
```
package: name='com.wintersold1er.dshportal' versionCode='3' versionName='1.0'
sdkVersion:'24'  targetSdkVersion:'34'
uses-permission: name='android.permission.INTERNET'
```

## 静态审查要点（逐项核对契约，只读证据）

- **@ReactMethod Promise 最后**：所有 `@ReactMethod`（start/stop/getStatus/probeHostKey/trustHostKey/forgetHostKey/getTrustedHostKey/saveState/loadState/setSecret/getSecret/deleteSecret）的 Promise 参数均在末位；反射回归测试 `SshTunnelModuleSignatureTest` 通过（且已在 Gradle 中真实执行，非空断言）。✅
- **TOFU**（`src/lib/connect.ts` + `SshTunnelCore.kt` + `PrefsStore.java`）：首次连接 → getTrustedHostKey/probeHostKey 并行 → 未信任弹窗 → `trustHostKey` 落盘；指纹匹配 → 直接 start；不匹配 → 弹窗 → `forgetHostKey` + `trustHostKey`；不存在静默接受（未信任时 start 前必须显式确认）。Kotlin 侧 `TofuHostKeyRepository.check`（`SshTunnelCore.kt:675`）校验算法+base64 字节，未信任返回 `NOT_INCLUDED`，不匹配返回 `CHANGED` → `JSchChangedHostKeyException` → 映射为 `HOST_KEY_MISMATCH`；未知键返回 `NOT_INCLUDED` → `JSchUnknownHostKeyException` → `HOST_KEY_UNKNOWN`。✅
- **secrets 存储**：AndroidKeyStore AES-256-GCM、随机 IV（`SecureVault.kt:63-69`）、仅存 `base64(iv+ciphertext)` 至 SharedPreferences、密钥不可导出（`getOrCreateKey` 别名固定）；失败返回 null/空并由 JS `loadSecrets` 降级为警告而非崩溃。✅（`SecureVault.getSecret` 对解密失败抛异常 → JS 兜底告警，OK）
- **端口转发**：`ServerSocket(localPort, 50, 127.0.0.1)`（`openLoopbackSocket`，仅 loopback）；`direct-tcpip` 通道；每连接线程双向泵；EOF 双向关闭；stop 幂等（`hadWork` 守卫）、关 listener/forwards/session、`stopLocked` 幂等（`AtomicBoolean closed` + 可重入的已关资源）；daemon 线程。`remoteHost` 硬性非 loopback 拒绝（`LOOPBACK_HOSTS` 白名单，`SshTunnelCore.kt:450`）。✅
- **WebView**（`BrowseScreen.tsx`）：`allowFileAccess={false}`、`allowUniversalAccessFromFileURLs={false}`、`thirdPartyCookiesEnabled={false}`、`setSupportMultipleWindows={false}`、`javaScriptCanOpenWindowsAutomatically={false}`；同源导航放行、异源 `Linking.openURL` + 拦截；`onHttpError` 非阻断（401/403/5xx 原样显示 + 轻量提示条）；`onError` 仅对主文档失败处理（按当前 URL 比对，子资源失败 `preventDefault` 忽略）；`onRenderProcessGone`/`onLoadEnd` 崩溃恢复；白名单兜底。lib 内 `onLoadingError` 明确：`event.isDefaultPrevented()` 返回时跳过内置 ERROR 渲染——实现正确利用了该机制。✅
- **AppState 后台停止**（`App.tsx:135-154`）：`background`/`inactive` + browse+tunnel+connected → 1500ms 定时器后 `stopTunnel`；回到 foreground 时清定时器并出现「隧道已断开，点击重连」提示（`foregroundPromptVisible`）。✅
- **错误码映射**：JS `KNOWN_ERROR_CODES` 与原生 `TunnelErrorCodes.ALL` 逐字一致（HOST_KEY_UNKNOWN / HOST_KEY_MISMATCH / AUTH_FAILED / SSH_UNREACHABLE / FORWARD_FAILED / INVALID_CONFIG / CANCELLED / INTERNAL）；`normalizeError` 对已知 code 只取基准中文消息 + 原生详情括注；未知 code/String/Error/null 均降级 INTERNAL。✅
- **JS↔Native 契约字段逐项一致**：方法名（probeHostKey/trustHostKey/forgetHostKey/getTrustedHostKey/start/stop/getStatus/saveState/loadState/setSecret/getSecret/deleteSecret）、事件名（`DSHTunnelStatusChanged`）、`TunnelStatus.toMap()` 字段（state/localPort/sshHost/sshPort/remoteHost/remotePort/hostKeyFingerprint/errorCode/errorMessage）与 JS `TunnelStatus` 一致；状态枚举（idle/connecting/connected/error）与 `SshTunnelState` 一致。✅
- **E2E 证据诚实度**：`tests/e2e/REPORT.md` 明确标注「初稿阶段 1 完成；阶段 2 在新 APK 就绪后补全」，**未**把 v3 隧道模式或真机验收写成 PASS；evidence/ 下 v3 smoke logcat（MainActivity 启动、无 FATAL）、v3-direct-browse.png/xml/connect.png/state.xml 等均为真实文件。`tests/e2e/.env` 含真实测试密码但被 .gitignore 排除且未被 `git ls-files` 跟踪。✅
- **硬编码检查**：src/ 与 android/src/main 无为测试而写的特判/魔法常量；仅 `android/app/build.gradle:105` 有一条明确的 `TODO(test-only)`（release 用 debug keystore 签名，文档化，仅测试用）。`src/lib/connect.ts` 固定 `remoteHost: DEFAULT_REMOTE_HOST` 符合契约 §3.2（远程主机固定 loopback，纯向后兼容保留 state 字段），且有测试守护（`connect.test.ts` 第 346 行）。✅
- **测试有效性**：Jest 用真实渲染（react-test-renderer）+ 真实状态读写；原生层 mock 仅限原生模块本身（`jest.mock('react-native')`）；Kotlin 用 `SshTunnelCore` 真实对象验证校验逻辑（非整包 mock）；反射签名测试真实执行。⚠️ 仅发现 1 处弱断言：`errors.test.ts:13` 的 `expect(msg).toBeTruthy()`（仅作兜底，不构成虚假测试）。
- **签名/权限**：INTERNET only；`allowBackup=false`；`usesCleartextTraffic=true`（需要 http DSH 服务，全局开放但 loopback 优先，无 networkSecurityConfig 也是常见做法）。✅

## 非阻塞建议（不需强制修改，按优先级排序）

1. **stop() 不可中断进行中的 start**：全部 @ReactMethod 在单线程 `ioExecutor` 上执行，`stop()` 在进行中的连接（默认 15s 超时）排队完成后才生效；契约存在 `CANCELLED` 错误码但未接线。建议：给连接加 `AtomicBoolean cancelled` 标记 + `runOnIO` 在 await 前检查（或改用每条任务独立线程）。
2. **AppState `inactive` 同样触发停止**：`AppState 'inactive'` 在通知栏下拉/分屏聚焦时同样进入 1.5s 定时器；契约语义是「app 进入 background >1.5s 停止」。建议只在 `background` 触发。
3. **`saveSecrets` remember 路径把未填的空串写入 Keystore**：`src/state/secrets.ts` 中 remember=true 时对每个 key 调 setSecret（空字符串也存）。将空串改为跳过或 deleteSecret。
4. **secrets 先于 TOFU 确认落盘**：`connect.ts` 在 probe/TOFU 弹窗之前已 `saveSecrets`，用户取消时已写入 Keystore。建议移到 `ok` 分支后写（或保持现行以避免 TOFU 重复弹窗并记录为已知取舍）。
5. **`onDestroy` 未关闭 ioExecutor**：单 Activity + 守护线程，进程退出时自然回收；如将来加 Activity/服务建议显式 shutdown。
6. **release APK 用 debug keystore 签名**（`android/app/build.gradle:105`，`TODO(test-only)` 标记）：测试期可接受；生产构建须生成专用 keystore。
7. **coverage 缺口**：AppState 后台停止逻辑无自动化测试（手工证据尚可）；`BrowseScreen` 的 `onError`/`preventDefault` 仅经事件对象模拟测试；`ConnectionScreen.test.tsx` 仅覆盖 2 项 UI 细节。强烈建议补 AppState 测试，其余可接受。
8. **弱断言**：`errors.test.ts:13` `toBeTruthy()` 无意义强度，可改为断言具体中文消息。

## 与任务 E2E 的边界
本轮按 lead 指令只做静态审查 + tsc + jest + Gradle 单测，未安装/操作 redroid/真机（设备端验证由 e2e 负责）。E2E REPORT 已诚实标注阶段 2 未完成，本报告不把它当作 PASS 证据。

## 取证限制
- Vectr MCP 工具未返回（unknown tool），已按回退规则改用 glob/grep/read 完成取证。
- 未做设备端安装/运行；APK 已用 aapt 核实（versionCode=3，INTERNET only）。
