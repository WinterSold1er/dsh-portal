# DSH 门户 — 通知读取开发文档

面向本 App 开发者：说明「以 DSH 门户身份投递的通知」是怎么来的、里面有什么、App 怎么读到它。
架构契约见 `docs/ARCHITECTURE.md`，构建见 `docs/BUILD-NOTES.md`。

## 1. 结论速览

- 通知**不是**推送进来的：完整链路为 `DSH hook → POST 服务器 127.0.0.1:18765（event-hooks-studio relay，跑在服务器侧）→ WebSocket（ws://<服务器>:18765/ws）→ 手机 com.heytap.mcs 进程内的 coloroshook 模块（LSPosed，作为 WS 客户端外连 relay）→ 调用 INotificationManager.enqueueNotificationWithTag(targetPkg, "android", …)，以本 App 的包名/uid（dshportal）直接塞进系统通知栏`。
- 因此 **App 进程不会被拉起，收不到任何 Intent / extra**；点通知只启动 `.MainActivity`（launcher intent，无 payload）。
- App 想拿到通知内容，唯一标准途径是 **`NotificationListenerService`（通知使用权）**：在 `onNotificationPosted` 里按包名 + 通道过滤后读 `extras`。
- **当前 App 里还没有 NotificationListenerService**（`android/app/src/main/` 下 grep 无匹配），这是一项需要新增的能力，且需要用户手动去系统设置里授权，App 无法自动授予。

## 2. 通知携带的信息

投递方 `buildNotification()`（coloros-notification-hook 仓库
`app/src/main/java/io/github/wintersold1er/coloroshook/hook/ColorOsNotificationDispatcher.kt`）设置的内容与 extras 映射：

| Builder 调用 | extras 键 | 内容 |
|---|---|---|
| `setContentTitle(title)` | `android.title` | `DSH · ` + 中文事件名（见 §3.4） |
| `setContentText(content)` | `android.text` | 摘要正文（见 §3.4） |
| `BigTextStyle().bigText(content)` | `android.bigText` | 与正文相同的完整字符串（通知栏里正文可能被截断，bigText/extras 里是完整的） |
| `setSubText(subText)`（仅非空时设置） | `android.subText` | **紧凑 JSON 协议 v1**（见 §3） |
| —（系统填充） | `android.appInfo` | 目标 App 的 ApplicationInfo |

其他属性：

| 项 | 值 |
|---|---|
| 通道 id | `dsh_events`（脚本默认；不存在时模块以目标包身份创建） |
| 通道名 | `DSH 事件` |
| importance | turn-complete 默认 3，needs-input / needs-approval 默认 4（模块最终 clamp 到 1..4）；注意实际只在通道首次创建时生效（通道已存在不会改） |
| smallIcon | 目标 App（即本 App）的图标 |
| `setWhen` / `setShowWhen(true)` | `System.currentTimeMillis()`，即**投递时刻（手机本地时间）**，不是服务器时间，也不是事件发生时间；事件时间要看 `subText.time` |
| `setAutoCancel(true)` | 用户点掉/滑掉即消失 |
| 点击行为 | 默认打开 `launchPackage`（缺省 = `targetPackage`）的 launcher intent，即本 App 的 `.MainActivity`，**无任何 payload**；仅当脚本显式给了 `clickUrl` 才会变成 ACTION_VIEW 深链（当前默认不发） |

## 3. subText JSON 协议 v1

### 3.1 字段表

subText 是一个**紧凑 JSON 字符串**（无多余空格分隔符、UTF-8 原文不转义），由本机 profile 层
（`~/.dsh/profiles/<profile>/cordis.patch.yml`）的 `forward-events` 脚本生成；字段契约与
dsh-event-hooks 仓库 `docs/DETAIL.md` 的「Payload field contract」一致：

| 字段 | 来源 | 类型 / 规则 |
|---|---|---|
| `v` | — | int，协议版本，恒为 `1` |
| `event` | `DSH_EVENT` | **必填**，如 `turn-complete` / `needs-input` / `needs-approval` |
| `session` | `DSH_SESSION_ID` | 原样字符串，如 `session-03d544f7-1a51-46f0-a383-08200d278883`；空则省略 |
| `turn` | `DSH_TURN` | 纯 ASCII 数字时为 int，否则为原始字符串；空则省略 |
| `reason` | `DSH_REASON` | 字符串；空则省略 |
| `time` | `DSH_TIME` | ISO-8601；DSH 侧用 `new Date().toISOString()` 生成，**恒为 UTC `...Z` 形态**（如 `2026-12-14T16:27:19.767Z`）；空则省略 |
| `cwd` | `DSH_SESSION_CWD` | 服务器侧工作目录路径；空则省略 |

### 3.2 空值省略与类型规则

- **空值字段直接省略**（绝不发空串）：接收方以「key 是否存在」判断字段有没有提供，不要用空串判断。
- `turn` 的类型是确定性规则：值为纯 ASCII 数字时为 int，否则为原始字符串（hook 脚本实现：`int(turn) if turn.isascii() and turn.isdigit() else turn`）；解析时两种类型仍都要接住。
- 扩展方式：加新 key 或 bump `v`。只读已知 key 的接收方不受影响；遇到未知 `v` 应降级（见 §4 代码）。

### 3.3 示例（needs-input 那条是 pjz110 上 dumpsys 抓到的原文；turn-complete 那条是按脚本规则构造的示例，时间为 UTC）

needs-input 形态（无 turn、无 cwd）：

```json
{"v":1,"event":"needs-input","session":"session-03d544f7-1a51-46f0-a383-08200d278883","reason":"question","time":"2026-12-14T16:27:19.767Z"}
```

turn-complete 形态（按脚本规则构造的示例，时间为 UTC）：

```json
{"v":1,"event":"turn-complete","session":"session-03d544f7-1a51-46f0-a383-08200d278883","turn":3,"time":"2026-12-14T16:20:00.000Z","cwd":"/home/csy/Code/Github/coloros-notification-hook"}
```

### 3.4 标题 / 正文的实际内容规则（读脚本所得）

- 标题 = `DSH · ` + 中文事件名：`turn-complete` → 回合完成，`needs-input` → 需要输入，`needs-approval` → 需要审批；未知事件用事件名原文，空事件兜底为 `事件`。
- 正文 = `DSH_SUMMARY` → 空则 `cwd + " · 第 N 轮"`（无 cwd 但有 turn 时用 `第 N 轮`）→ 再空则事件名 → 最后兜底 `DSH 事件`。
- 所以**结构化信息一律以 subText 为准**，title/content 只是人读摘要，可能截断、可能缺字段。

### 3.5 解析伪代码

```text
raw = extras["android.subText"]          // 可能为 null（旧版本/异常投递）
if raw 为空: 只用 title/text 展示，标记为「无结构化数据」
obj = JSON.parse(raw)                    // 失败 → 降级为纯文本，记一条 warn
if obj["v"] != 1: 降级（未知版本，别猜字段含义）
event = obj["event"]                     // 必填，缺失视为脏数据 → 降级
其余字段（session/turn/reason/time/cwd）按 key 存在性读取
turn 可能是 int 也可能是 string，统一转字符串处理
```

## 4. 接入步骤（可执行）

### 4.1 AndroidManifest

在 `android/app/src/main/AndroidManifest.xml` 的 `<application>` 内加：

```xml
<service
    android:name=".DshNotificationListener"
    android:exported="false"
    android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">
    <intent-filter>
        <action android:name="android.service.notification.NotificationListenerService" />
    </intent-filter>
</service>
```

`BIND_NOTIFICATION_LISTENER_SERVICE` 权限保证只有系统能绑定这个 service；`exported="false"` 即可。

### 4.2 运行时：检查与引导授权（不要假装能自动授权）

通知使用权只能由用户在系统设置里手动授予。App 侧只做两件事：检查是否已授予、没授予就引导跳转。

```kotlin
// com/wintersold1er/dshportal 下任意工具对象里
// 需要的 import：
//   import android.app.Activity
//   import android.content.Context
//   import android.content.Intent
//   import android.provider.Settings

fun isDshListenerGranted(context: Context): Boolean {
    val flat = Settings.Secure.getString(
        context.contentResolver, "enabled_notification_listeners") ?: return false
    return flat.split(":").any { it.contains("com.wintersold1er.dshportal") }
}

fun openNotificationListenerSettings(activity: Activity) {
    // 明确接收 Activity 上下文；若手里只有 applicationContext，
    // 必须给 Intent 加 Intent.FLAG_ACTIVITY_NEW_TASK，
    // 否则 Android 10+ 会抛 AndroidRuntimeException。
    activity.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
}
```

注意：ColorOS 上用户可能授予后又被系统回收（省电/自启动策略），App 应在前台可见时周期性复查 `isDshListenerGranted`，失效时提示用户重新授权。

### 4.3 Service 实现（最小可跑片段，Kotlin）

新建 `android/app/src/main/java/com/wintersold1er/dshportal/DshNotificationListener.kt`。
只依赖 framework 自带 API（`org.json` 是 Android 内置的，无需加依赖）：

```kotlin
package com.wintersold1er.dshportal

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.app.Notification
import android.os.Build
import android.util.Log
import org.json.JSONObject

class DshNotificationListener : NotificationListenerService() {

    companion object {
        private const val TAG = "DshNls"
        private const val TARGET_PKG = "com.wintersold1er.dshportal"
        private const val CHANNEL_ID = "dsh_events"
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        // 1) 严格过滤：通知使用权能看到所有 App 的通知，必须按包名+通道收窄
        if (sbn.packageName != TARGET_PKG) return
        // channelId 是 API 26+ 字段，而本 App minSdk=24：低于 26 直接跳过
        if (Build.VERSION.SDK_INT < 26) return
        if (sbn.notification.channelId != CHANNEL_ID) return

        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()   // 完整正文，通知栏显示可能被截断
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()  // 协议 v1 JSON，可能为 null

        // 2) 去重口径：按 sbn.key + subText 解析出的业务字段（session/turn/event/time）去重；
        //    postTime / id 仅作排序与区分同包多条的辅助
        val key = sbn.key
        val postTime = sbn.postTime
        val id = sbn.id

        // 3) 解析 subText：try/catch，未知版本降级为纯文本
        val meta = if (subText.isNullOrBlank()) null else parseSubText(subText)
        Log.d(TAG, "posted key=$key id=$id postTime=$postTime " +
            "event=${meta?.optString("event") ?: "(no-meta)"} title=$title")

        // 消费端接入点：把结果投递给 App 内消费方（如 RN 模块 / 本地队列）。
        // 注意：AUTO_CANCEL 的通知被点掉后 onNotificationRemoved 会再来一次，
        // 去重口径同 posted（sbn.key + 业务字段 session/turn/event/time）。
    }

    private fun parseSubText(raw: String): JSONObject? {
        return try {
            val obj = JSONObject(raw)
            if (obj.optInt("v", 0) != 1) {
                Log.w(TAG, "unknown subText protocol version: ${obj.optInt("v", 0)}")
                return null   // 未知版本 → 降级，只信 title/text
            }
            if (!obj.has("event")) {
                Log.w(TAG, "subText missing required field 'event'")
                return null
            }
            obj
        } catch (t: Throwable) {
            Log.w(TAG, "subText is not valid JSON: ${t.message}")
            null
        }
    }
}
```

要点：

- 过滤条件两个都要：`packageName` 相同的通知可能来自别的通道，`channelId == "dsh_events"` 再收窄一层。
- `onNotificationPosted` 对**同一 id 的重复投递会再次回调**（通知被更新/重发时），消费端按 `sbn.key` + 业务字段（session/turn/event/time）去重。
- `onNotificationPosted` / `onNotificationRemoved` 由框架用主线程 Handler 派发，**回调在主线程**：解析、IO、RN 桥调用要自己切到后台线程，不要阻塞主线程。

## 5. 验证方法（可执行）

### 5.1 先看通知系统里到底有什么（不依赖 App）

```bash
adb shell dumpsys notification --noredact | grep -A20 'DSH · '
```

能看到 `extras` 里的 `android.title` / `android.text` / `android.subText` 原文，确认投递链路正常。

### 5.2 手动触发一条测试通知（在服务器上执行）

必须带 `channelId` / `channelName`：不传时模块会回落到默认通道 `coloros_hook_push`，
而 §4.3 的 listener 只放行 `channelId == "dsh_events"`，§5.3 的断言就永远不会出现
（DSH hook 脚本默认发 `dsh_events`，只有手工 curl 需要补）。

```bash
curl -sS -X POST http://127.0.0.1:18765/send \
  -H 'Content-Type: application/json' \
  -d '{"title":"DSH · 测试","content":"hello","subText":"{\"v\":1,\"event\":\"turn-complete\",\"session\":\"session-test\",\"turn\":3}","targetPackage":"com.wintersold1er.dshportal","channelId":"dsh_events","channelName":"DSH 事件"}'
```

### 5.3 在 App 侧观察回调

接入 §4.3 的 Service 并授权后：

```bash
adb logcat -s DshNls
```

触发 5.2 后应看到一行 `posted key=... event=turn-complete ...`。

### 5.4 ColorOS 专项检查（未实测项，必须人工确认）

**NLS 回调在 ColorOS 17 / 该机型上尚未实测**，不能声称已支持。接入后按以下步骤验证：

1. 系统设置 → 通知与状态栏 → 通知使用权（或搜索「通知使用权」），确认 `DSH 门户` 已勾选；
2. 杀掉 App 进程后触发一条测试通知，确认 `onNotificationPosted` 仍会回调（NLS 由系统进程拉起绑定，不要求 App 前台）；
3. 长时间静置后再触发，检查 ColorOS 省电策略是否回收了通知使用权（回到设置里看勾选是否还在）；
4. 若回调收不到而 5.1 的 dumpsys 能看到通知，问题在 NLS 绑定/权限层，不在投递链路。

## 6. 边界与坑

- **AUTO_CANCEL**：通知被点掉/滑掉即从通知栏消失，但 `onNotificationPosted` 已经回调过，内容不会丢；随后会收到一次 `onNotificationRemoved`，去重口径同 posted（`sbn.key` + 业务字段 session/turn/event/time）。
- **更新/重复投递**：同一 id 再次 enqueue 会再次触发 `onNotificationPosted`，不代表有新事件；按 `sbn.key` + 业务字段（session/turn/event/time）去重。
- **ColorOS 限制**：通知使用权可能被系统省电/自启动策略回收；模块所在进程（`com.heytap.mcs`）被重启后通道仍存在，但投递依赖模块 hook 存活，链路问题先用 §5.1 的 dumpsys 定位。
- **隐私**：subText 里含**服务器侧 cwd 路径与会话 id**。不要把 subText 全文打进 logcat、不要上传到任何远端；日志里最多打 `event` 与 `session` 前缀。
- **权限范围**：通知使用权一旦授予，本 App 的 listener 能看到**所有 App** 的通知。必须在回调第一行就按 `packageName` + `channelId` 过滤，绝不缓存/转发非本包数据。
- **subText 显示截断**：通知栏 UI 里 subText 会被系统截断显示，但 `extras` 里是完整字符串，解析不受影响。
- **点击行为**：默认（未设 `DSH_NOTIFY_CLICK_URL` 时）点通知只打开 App 主页，不开深链、不带数据；设了 clickUrl 时会走 ACTION_VIEW 深链。用户对 needs-input 的**选择结果不会**随通知送达——App 想知道结果只能走服务器侧通道（如现有的 WebView/SSH 链路），不要指望通知。

## 7. 附录：职责边界

一句话：**写通知的是服务器侧 DSH 的 event-hooks 脚本（POST 到 event-hooks-studio relay `127.0.0.1:18765`）+ relay 的 WebSocket 转发（`ws://<服务器>:18765/ws`）+ 手机上的 LSPosed 模块（coloros-notification-hook，作为 WS 客户端外连 relay）；本 App 只通过 NotificationListenerService 只读消费，不参与投递、不弹自己的通知。**
