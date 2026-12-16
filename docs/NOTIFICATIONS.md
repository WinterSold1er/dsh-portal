# DSH 门户 — 通知读取开发文档

面向本 App 开发者：说明「以 DSH 门户身份投递的通知」是怎么来的、里面有什么、App 怎么读到它。
架构契约见 `docs/ARCHITECTURE.md`，构建见 `docs/BUILD-NOTES.md`。

## 1. 结论速览

- 通知**不是**推送进来的：完整链路为 `DSH hook → POST 服务器 127.0.0.1:18765（event-hooks-studio relay，跑在服务器侧）→ WebSocket（ws://<服务器>:18765/ws）→ 手机 com.heytap.mcs 进程内的 coloroshook 模块（LSPosed，作为 WS 客户端外连 relay）→ 调用 INotificationManager.enqueueNotificationWithTag(targetPkg, "android", …)，以本 App 的包名/uid（dshportal）直接塞进系统通知栏`。
- **载体划分（v22 起）**：通知的可见字段全部人类可读——标题/正文/人类可读副标题（`android.subText`，自由文本，可省略；当前 web profile 按 `第 {turn} 轮 · {reason} · {workspace}` 组装，其中 workspace 是 cwd 的工作区名称（basename），**完整 cwd 路径不进可见副标题**，time 与 session 也不进可见字段，隐私边界见 §6）；机器可读的结构化协议 v1（v/event/session/turn/reason/time/cwd，schema 不变）由 payload 字段 `meta` 承载，ColorOS LSPosed 模块把它写入通知自定义 extra `dsh.meta`（String，**系统不显示**）；App NLS 优先读 `dsh.meta`，并保留旧版 subText JSON 的 legacy 回退（见 §3.6）。
- 因此 **App 进程不会被拉起，收不到任何 Intent / extra**。点通知的行为取决于 payload 里有没有 `clickUrl`：有 `clickUrl` 时系统以 ACTION_VIEW 深链启动 App——当前 web profile 的 forward-events 脚本对带合法 session（匹配 `^[A-Za-z0-9._:-]{1,200}$`）的事件会**自动生成** `dshportal://session/<sessionId>` 深链，点击通知直达对应会话（见 §4.4）；无 `clickUrl` 时回落到 launcher intent 启动 `.MainActivity`（无 payload）。
- App 想拿到通知内容，唯一标准途径是 **`NotificationListenerService`（通知使用权）**：在 `onNotificationPosted` 里按包名 + 通道过滤后读 `extras`。
- **NotificationListenerService 已实现**（v20 起）：`android/app/src/main/java/com/wintersold1er/dshportal/DshNotificationListener.kt` + `notification/` 下的 DSHNotifications RN 模块（`DshNotificationPackage` / `DshNotificationModule`），Manifest 已注册（§4.1）。但通知使用权仍需用户手动去系统设置里授权，App 无法自动授予。

## 2. 通知携带的信息

投递方 `buildNotification()`（coloros-notification-hook 仓库
`app/src/main/java/io/github/wintersold1er/coloroshook/hook/ColorOsNotificationDispatcher.kt`）设置的内容与 extras 映射：

| Builder 调用 | extras 键 | 内容 |
|---|---|---|
| `setContentTitle(title)` | `android.title` | `DSH · ` + 中文事件名（见 §3.4） |
| `setContentText(content)` | `android.text` | 摘要正文（见 §3.4） |
| `BigTextStyle().bigText(content)` | `android.bigText` | 与正文相同的完整字符串（通知栏里正文可能被截断，bigText/extras 里是完整的） |
| `setSubText(subText)`（仅非空时设置） | `android.subText` | **人类可读副标题**（自由文本，可选，如「第 3 轮 · completed · work」——cwd 部分只显示工作区名称（basename），完整路径仅在 `dsh.meta`；旧版投递时曾是紧凑 JSON 协议，App 保留 legacy 回退，见 §3.6） |
| 模块 `extras.putString("dsh.meta", meta)`（payload `meta` 字段；非 Builder 调用） | `dsh.meta` | **结构化协议 v1** 紧凑 JSON（String；系统不显示；App NLS 读取，见 §3） |
| —（系统填充） | `android.appInfo` | 目标 App 的 ApplicationInfo |

其他属性：

| 项 | 值 |
|---|---|
| 通道 id | `dsh_events`（脚本默认；不存在时模块以目标包身份创建） |
| 通道名 | `DSH 事件` |
| importance | turn-complete 默认 3，needs-input / needs-approval 默认 4（模块最终 clamp 到 1..4）；注意实际只在通道首次创建时生效（通道已存在不会改） |
| smallIcon | 目标 App（即本 App）的图标 |
| `setWhen` / `setShowWhen(true)` | `System.currentTimeMillis()`，即**投递时刻（手机本地时间）**，不是服务器时间，也不是事件发生时间；事件时间要看协议 `meta.time` |
| `setAutoCancel(true)` | 用户点掉/滑掉即消失 |
| 点击行为 | `clickUrl` 非空时，模块以 `Intent(ACTION_VIEW, Uri.parse(clickUrl))`（+`FLAG_ACTIVITY_NEW_TASK`）作为通知点击 PendingIntent；当前 web profile 的 forward-events 脚本对带合法 session（匹配 `^[A-Za-z0-9._:-]{1,200}$`）的事件**自动生成** `dshportal://session/<url-encoded sessionId>`（显式 `DSH_NOTIFY_CLICK_URL` 优先，见 §4.4）；无 `clickUrl`（无 session / session 不合法且未显式配置）时回落到打开 `launchPackage`（缺省 = `targetPackage`）的 launcher intent，即本 App 的 `.MainActivity`，无任何 payload |

## 3. 结构化协议 v1（`meta` / `dsh.meta`）

> 载体迁移（v22 起）：本协议原先塞在 `android.subText` 里（通知栏显示一堆 JSON，不可读）。
> 现在协议 JSON 本身不变（schema 不变），改由 payload 字段 `meta` 承载，ColorOS LSPosed
> 模块将其写入通知自定义 extra `dsh.meta`（隐藏、系统不显示）；`android.subText` 改为
> 人类可读副标题（可省略）。App 端优先解析 `dsh.meta`，并对旧版 subText JSON 保留
> legacy 回退（§3.6）。system 通知的点击跳转仍由 `clickUrl` 深链负责（§4.4，不变）。

### 3.1 字段表

协议是一个**紧凑 JSON 字符串**（无多余空格分隔符、UTF-8 原文不转义），由本机 profile 层
（`~/.dsh/profiles/<profile>/cordis.patch.yml`）的 `forward-events` 脚本生成并放入 payload
字段 `meta`（模块写入 `dsh.meta` extra）；字段契约与
dsh-event-hooks 仓库 `docs/DETAIL.md` 的「Payload field contract」一致：

| 字段 | 来源 | 类型 / 规则 |
|---|---|---|
| `v` | — | int，协议版本，恒为 `1` |
| `event` | `DSH_EVENT` | **必填**，如 `turn-complete` / `needs-input` / `needs-approval` |
| `session` | `DSH_SESSION_ID` | 原样字符串，如 `session-03d544f7-1a51-46f0-a383-08200d278883`；空则省略 |
| `turn` | `DSH_TURN` | 纯 ASCII 数字时为 int，否则为原始字符串；空则省略 |
| `reason` | `DSH_REASON` | 字符串；空则省略 |
| `time` | `DSH_TIME` | ISO-8601；DSH 侧用 `new Date().toISOString()` 生成，**恒为 UTC `...Z` 形态**（如 `2026-12-14T16:27:19.767Z`）；空则省略 |
| `cwd` | `DSH_SESSION_CWD` | 服务器侧工作目录**完整路径**（原样保留；可见 subText 只显示其工作区名称，见 §2/§6）；空则省略 |

### 3.2 空值省略与类型规则

- **空值字段直接省略**（绝不发空串）：接收方以「key 是否存在」判断字段有没有提供，不要用空串判断。
- `turn` 的类型是确定性规则：值为纯 ASCII 数字时为 int，否则为原始字符串（hook 脚本实现：`int(turn) if turn.isascii() and turn.isdigit() else turn`）；解析时两种类型仍都要接住。
- 扩展方式：加新 key 或 bump `v`。只读已知 key 的接收方不受影响；遇到未知 `v` 应降级（见 §4 代码）。

### 3.3 示例（needs-input 的 JSON 是 pjz110 上 dumpsys 抓到的原文；turn-complete 的 JSON 是按脚本规则构造的示例，时间为 UTC）

一条完整投递（payload 视角）：`subText` 是人类可读副标题（可选，cwd 只显示工作区名称），`meta` 是协议 JSON（`cwd` 保留完整路径）。subText 里出现 `completed`（来自 `DSH_REASON`）时，meta 必带同值 `"reason"`（同一批 `DSH_*` 环境变量派生，字段顺序 v/event/session/turn/reason/time/cwd）：

```json
{"subText":"第 3 轮 · completed · coloros-notification-hook","meta":"{\"v\":1,\"event\":\"turn-complete\",\"session\":\"session-03d544f7-1a51-46f0-a383-08200d278883\",\"turn\":3,\"reason\":\"completed\",\"time\":\"2026-12-14T16:20:00.000Z\",\"cwd\":\"/home/csy/Code/Github/coloros-notification-hook\"}"}
```

needs-input 形态的 meta（无 turn、无 cwd）：

```json
{"v":1,"event":"needs-input","session":"session-03d544f7-1a51-46f0-a383-08200d278883","reason":"question","time":"2026-12-14T16:27:19.767Z"}
```

turn-complete 形态的 meta（按脚本规则构造的示例；此例 `DSH_REASON` 为空，`reason` 按 §3.2 省略——与上一条示例的区别只在有无 reason，时间为 UTC）：

```json
{"v":1,"event":"turn-complete","session":"session-03d544f7-1a51-46f0-a383-08200d278883","turn":3,"time":"2026-12-14T16:20:00.000Z","cwd":"/home/csy/Code/Github/coloros-notification-hook"}
```

### 3.4 标题 / 正文的实际内容规则（读脚本所得）

- 标题 = `DSH · ` + 中文事件名：`turn-complete` → 回合完成，`needs-input` → 需要输入，`needs-approval` → 需要审批；未知事件用事件名原文，空事件兜底为 `事件`。
- 正文 = `DSH_SUMMARY` → 空则 `cwd + " · 第 N 轮"`（无 cwd 但有 turn 时用 `第 N 轮`）→ 再空则事件名 → 最后兜底 `DSH 事件`。
- 所以**结构化信息一律以 `meta`（`dsh.meta` extra）为准**，title/正文/人类可读 subText 只是人读摘要，可能截断、可能缺字段。

### 3.5 解析伪代码

```text
meta = extras["dsh.meta"]                 // 模块写入；可能为 null（旧模块/异常投递）
if meta 非空白:                           // 权威载体：只信 meta，绝不回退 subText
    obj = JSON.parse(meta)                // 失败/非对象 → invalid_json
    if obj["v"] != 1: 降级 unknown_version（字符串 "1"/1.5/布尔都不算 1）
    event = obj["event"]                  // 必填非空 String，否则 missing_event
else:                                     // legacy 回退：旧投递侧把协议 JSON 放 subText
    subText = extras["android.subText"]   // 现在是人类可读副标题（可选）
    if subText trim 后不以 "{" 开头: 视为人类可读文本 → 无结构化数据（no_subtext，不是 invalid_json）
    else: 按同一协议 v1 规则严格解析（错误映射同上）
其余字段（session/turn/reason/time/cwd）按 key 存在性读取
turn 可能是 int 也可能是 string，统一转字符串处理
```

### 3.6 解析优先级与 legacy 回退（App 端 `StructuredDataParser`）

优先级（App v22+）：

1. `dsh.meta` extra **非空白** → 以它为准按 §3.1–§3.5 严格解析；**meta 存在但非法（invalid_json / unknown_version / missing_event）直接降级，绝不回退 subText**。
2. `dsh.meta` 缺失/空白 → legacy 回退：`android.subText` null/空白 → 无结构化数据（`no_subtext`）；trim 后不以 `{` 开头 → 视为**人类可读文本**（`no_subtext`，**不是** invalid_json）；以 `{` 开头 → 按同一协议 v1 规则解析。
3. 降级原因词表固定不变（`no_subtext` / `invalid_json` / `unknown_version` / `missing_event`），是与 JS 侧和持久化共享的契约。

兼容矩阵（三个独立变量：hook 投递侧 × ColorOS 模块 × App 版本；「新 hook」= 人类可读 subText + payload `meta`，「旧 hook」= subText 紧凑 JSON 且无 `meta`）：

| hook 投递侧 | ColorOS 模块 | App 版本 | 结果 |
|---|---|---|---|
| 新 | 新（写 `dsh.meta` extra） | v22+ | `dsh.meta` 正常，structured 来自 meta；可见副标题人类可读；最佳体验 |
| 新 | 旧（不写 meta extra，丢弃 payload `meta`） | v22+ | 旧模块丢弃 `meta`，通知只有人类可读 subText → App 降级 `no_subtext`（无 structured，不崩溃；clickUrl 深链仍有效） |
| 新 | 旧（不写 meta extra） | 旧 App（≤v21，只解析 subText） | 旧 App 把人类可读 subText 当 JSON 解析 → `invalid_json` 降级（系统通知里本来就没有 JSON，但结构化元信息丢失；升级 App 后只有**新投递**的通知才有 meta，旧通知找不回） |
| 旧 | 新 | v22+ | 旧 hook subText=协议 JSON、无 `dsh.meta` → App v22+ legacy 回退正常解析，structured 不丢；系统通知栏仍显示 JSON，直到投递侧更新 |
| 旧 | 旧 | v22+ | 同上：legacy 回退正常解析（系统通知栏显示 JSON） |
| 旧 | 旧 | 旧 App（≤v21） | 原有行为（旧契约：subText JSON 由旧 App 解析，正常） |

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
        /** 模块写入的自定义 extra，承载结构化协议 v1（§3）；系统不显示。 */
        private const val META_EXTRA_KEY = "dsh.meta"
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
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()  // 人类可读副标题（可选），legacy 回退载体
        val meta = extras.getCharSequence(META_EXTRA_KEY)?.toString()                  // 结构化协议 v1 JSON，可能为 null（旧模块）

        // 2) 去重口径：按 sbn.key + 结构化解析出的业务字段（session/turn/event/time）去重；
        //    postTime / id 仅作排序与区分同包多条的辅助
        val key = sbn.key
        val postTime = sbn.postTime
        val id = sbn.id

        // 3) 结构化解析（§3.6 优先级）：meta 权威；meta 缺失时回退 legacy JSON subText
        val obj = parseStructured(meta, subText)
        Log.d(TAG, "posted key=$key id=$id postTime=$postTime " +
            "event=${obj?.optString("event") ?: "(no-meta)"}")

        // 消费端接入点：把结果投递给 App 内消费方（如 RN 模块 / 本地队列）。
        // 注意：AUTO_CANCEL 的通知被点掉后 onNotificationRemoved 会再来一次，
        // 去重口径同 posted（sbn.key + 业务字段 session/turn/event/time）——
        // removed 回调必须同样读取并解析 `dsh.meta`，否则身份不一致导致去重失效。
    }

    /** §3.6：meta 非空白 → 只解析 meta（非法即降级，绝不回退）；meta 缺失 → legacy 回退。 */
    private fun parseStructured(meta: String?, subText: String?): JSONObject? {
        if (!meta.isNullOrBlank()) return parseProtocol(meta)
        val trimmed = subText?.trim()
        if (trimmed.isNullOrEmpty() || !trimmed.startsWith("{")) return null  // 人类可读文本 → 无结构化数据
        return parseProtocol(trimmed)
    }

    /** 严格解析协议 v1（§3.1–§3.5）；非法返回 null（调用方降级为纯文本）。 */
    private fun parseProtocol(raw: String): JSONObject? {
        return try {
            val obj = JSONObject(raw)
            val v = obj.opt("v")
            if (v !is Number || v.toDouble() != 1.0) {
                Log.w(TAG, "unknown protocol version: $v")
                return null   // 未知版本 → 降级，只信 title/text
            }
            val event = obj.opt("event")
            if (event !is String || event.isEmpty()) {
                Log.w(TAG, "missing required field 'event'")
                return null
            }
            obj
        } catch (t: Throwable) {
            Log.w(TAG, "meta/subText is not valid JSON: ${t.message}")
            null
        }
    }
}
```

要点：

- 过滤条件两个都要：`packageName` 相同的通知可能来自别的通道，`channelId == "dsh_events"` 再收窄一层。
- `onNotificationPosted` 对**同一 id 的重复投递会再次回调**（通知被更新/重发时），消费端按 `sbn.key` + 业务字段（session/turn/event/time）去重。
- `onNotificationPosted` / `onNotificationRemoved` 由框架用主线程 Handler 派发，**回调在主线程**：解析、IO、RN 桥调用要自己切到后台线程，不要阻塞主线程。
- `onNotificationRemoved` 必须与 posted 同样读取并解析 `dsh.meta`：AUTO_CANCEL 移除与 posted 用同一结构化身份去重，只在一侧读 meta 会导致身份不一致、去重失效。

### 4.4 点击通知跳转对话（deep link）

**规范深链**：`dshportal://session/<sessionId>`，其中 `<sessionId>` 做 URL 编码
（投递侧用 `urllib.parse.quote(session_id, safe='')`；DSH 会话 id 形如
`session-<uuid>`，编码后为原样 ASCII）。App 的 `AndroidManifest.xml` 在
`.MainActivity` 上声明该 scheme 的 intent-filter（`android.intent.action.VIEW` /
`DEFAULT` / `BROWSABLE`）。

**投递侧（web profile）**：`~/.dsh/profiles/web/cordis.patch.yml` 的
forward-events 脚本按以下优先级决定 `clickUrl`：

1. 显式 `DSH_NOTIFY_CLICK_URL` 环境变量非空 → 原样使用（覆盖自动深链）；
2. 未显式配置且 `DSH_SESSION_ID` 非空**且匹配 `^[A-Za-z0-9._:-]{1,200}$`**（与 App 侧
   `src/lib/sessionDeepLink.ts` 的 `SESSION_ID_PATTERN` 一致，脚本用
   `re.fullmatch(r'[A-Za-z0-9._:-]{1,200}', session_id)` 校验）→ 自动生成
   `dshportal://session/<encoded sessionId>`；
3. 其余情况（无 session、session 不合法（含空格/非 ASCII/超长等）、且未显式配置）→
   不发 `clickUrl`，点通知回落到 launcher intent 打开 App——不合法的 session 生成的
   深链会被 App 静默忽略，投递侧直接不生成，避免「点了没反应」的假象。

**App 接收与导航**：MainActivity 通过 RN `Linking` 接收——冷启动用
`getInitialURL()`，App 已运行收深链用 `url` 事件。DSH Web 客户端本身没有
URL 路由，选中会话持久化在 WebView localStorage key `dsh.sessions.current`
（JSON `{"sessionId":"<id>"}`，来源 DSH 源码
`packages/client/ui-workspace/src/client/navigation.ts` 的 persist 配置）。
因此 App 的跳转实现为：在 WebView 内容加载前预注入脚本设置该 key，页面加载
后再注入兜底脚本点击侧边栏会话行 `[data-row-key="session:<id>"]`；App 内通知
横幅/历史卡片的「打开对话」也走同一跳转路径。

**未连接时**：深链目标记为 pending，连接完成后自动打开目标会话；不强制自动连接。

**安全校验**：sessionId 仅允许匹配 `^[A-Za-z0-9._:-]{1,200}$`，App 侧不匹配则忽略，
投递侧生成自动 `clickUrl` 前用同一规则校验（见上方优先级第 2 条）；
注入脚本时对值做 JSON 转义；不读取/转发通知以外的其他内容。

**已知边界（未实测项）**：

- 不改变 §6 所述限制：needs-input 的用户选择结果不会随通知送达。
- 真机点击跳转（含 ColorOS）**尚未实测**，本轮未跑 E2E；App 侧接收与注入实现
  已完成并有单元测试覆盖（Linking 冷启动/事件接收、预注入 + select 兜底脚本），
  真机跳转效果以实测为准。
- ColorOS 上仍依赖通知使用权（§5.4）与 LSPosed 模块对 `clickUrl` 的支持。

**验证方法**（安装支持深链的 APK 后；App 无深链专用日志，以下为不依赖 logcat 的观察法，真机均未实测）：

```bash
# 直接发深链（冷启动或已运行时均可）
adb shell am start -W -a android.intent.action.VIEW -d 'dshportal://session/<sessionId>'
# 或按 §5.2 触发一条带 session 的真实通知后直接点击通知栏条目
# 确认 intent-filter 可解析（只读检查，不启动 App）：
adb shell cmd package resolve-activity -a android.intent.action.VIEW -d 'dshportal://session/x' --brief
# App 打开后人工观察：侧边栏是否选中对应会话行（高亮 / aria-selected），
# 未连接时先出现 pending 提示、连接后自动打开目标会话。
# 注意：生产代码没有深链接收/WebView 导航的专用日志，不要依赖 adb logcat 断言深链行为。
```

预期：App 打开后 WebView 定位到对应会话。以上命令本轮未执行，勿声称已验证。

## 5. 验证方法（可执行）

### 5.1 先看通知系统里到底有什么（不依赖 App）

```bash
adb shell dumpsys notification --noredact | grep -A20 'DSH · '
```

能看到 `extras` 里的 `android.title` / `android.text` / `android.subText`（人类可读副标题）/ `dsh.meta`（结构化协议 JSON，若投递侧带 `meta`）原文，确认投递链路正常。

### 5.2 手动触发一条测试通知（在服务器上执行）

必须带 `channelId` / `channelName`：不传时模块会回落到默认通道 `coloros_hook_push`，
而 §4.3 的 listener 只放行 `channelId == "dsh_events"`，§5.3 的断言就永远不会出现
（DSH hook 脚本默认发 `dsh_events`，只有手工 curl 需要补）。

```bash
curl -sS -X POST http://127.0.0.1:18765/send \
  -H 'Content-Type: application/json' \
  -d '{"title":"DSH · 测试","content":"hello","subText":"第 3 轮 · completed","meta":"{\"v\":1,\"event\":\"turn-complete\",\"session\":\"session-test\",\"turn\":3,\"reason\":\"completed\"}","targetPackage":"com.wintersold1er.dshportal","channelId":"dsh_events","channelName":"DSH 事件"}'
```

测 legacy 回退时省略 `meta`、把协议 JSON 放进 `subText`（即旧版投递形态），新 App 应仍能解析出 structured。

### 5.3 在 App 侧观察回调

Service 已实现（§4.3 的 `DshNotificationListener`，TAG `DshNls`）；用户在系统设置授予通知使用权后：

```bash
adb logcat -s DshNls
```

触发 5.2 后应看到 listener 的 `posted`/处理日志行（含 `event=turn-complete`，仅打印事件名与 session 前缀，见 §6 隐私约束）。

### 5.4 ColorOS 专项检查（未实测项，必须人工确认）

**NLS 回调在 ColorOS 17 / 该机型上尚未实测**（实现已完成），不能声称已支持。按以下步骤验证：

1. 系统设置 → 通知与状态栏 → 通知使用权（或搜索「通知使用权」），确认 `DSH 门户` 已勾选；
2. 杀掉 App 进程后触发一条测试通知，确认 `onNotificationPosted` 仍会回调（NLS 由系统进程拉起绑定，不要求 App 前台）；
3. 长时间静置后再触发，检查 ColorOS 省电策略是否回收了通知使用权（回到设置里看勾选是否还在）；
4. 若回调收不到而 5.1 的 dumpsys 能看到通知，问题在 NLS 绑定/权限层，不在投递链路。

## 6. 边界与坑

- **AUTO_CANCEL**：通知被点掉/滑掉即从通知栏消失，但 `onNotificationPosted` 已经回调过，内容不会丢；随后会收到一次 `onNotificationRemoved`，去重口径同 posted（`sbn.key` + 业务字段 session/turn/event/time）——removed 侧必须同样读取并解析 `dsh.meta`，否则 posted/removed 的结构化身份不一致，去重失效。
- **更新/重复投递**：同一 id 再次 enqueue 会再次触发 `onNotificationPosted`，不代表有新事件；按 `sbn.key` + 业务字段（session/turn/event/time）去重。
- **ColorOS 限制**：通知使用权可能被系统省电/自启动策略回收；模块所在进程（`com.heytap.mcs`）被重启后通道仍存在，但投递依赖模块 hook 存活，链路问题先用 §5.1 的 dumpsys 定位。
- **隐私**：可见性边界要记准——**session id 只存在于隐藏 extra `dsh.meta`，不进可见副标题**；可见 subText 中 **cwd 只显示工作区名称（basename）**（当前 web profile 格式 `第 {turn} 轮 · {reason} · {workspace}`，见 §2/§3.3），**完整 cwd 仅在隐藏 extra `dsh.meta`（及 App 元信息）中**；但注意**正文兜底**：`DSH_SUMMARY` 为空时正文仍以完整 cwd 拼接（§3.4），通知栏此时仍会显示完整路径。`dsh.meta` 里同样含 cwd 与 session，内容敏感。日志约束：不要把 meta 全文打进 logcat、不要上传到任何远端；日志里最多打 `event` 与 `session` 前缀；可见 subText 同样不要原样打日志（含工作区名称与 turn/reason；正文兜底时可能含完整 cwd）。
- **权限范围**：通知使用权一旦授予，本 App 的 listener 能看到**所有 App** 的通知。必须在回调第一行就按 `packageName` + `channelId` 过滤，绝不缓存/转发非本包数据。
- **legacy 说明**：旧投递侧可能仍把协议 JSON 放 `android.subText` 且不写 `dsh.meta`——App（v22+）按 §3.6 legacy 回退正常解析；无 meta 且 subText 是人类可读文本时得 `no_subtext` 属正常降级，不是脏数据。
- **人类可读 subText 显示截断**：通知栏 UI 里副标题会被系统截断显示，但 `extras` 里是完整字符串；`dsh.meta` 为隐藏 extra，与渲染无关，`extras` 里内容完整。
- **点击行为**：当前 web profile 脚本对带合法 session（匹配 `^[A-Za-z0-9._:-]{1,200}$`）的事件自动生成 `dshportal://session/<sessionId>` 深链（显式 `DSH_NOTIFY_CLICK_URL` 优先），点通知直达对应会话（见 §4.4）；无 session / session 不合法且未显式配置时不发 `clickUrl`，点通知只打开 App 主页（launcher intent，不带数据）。用户对 needs-input 的**选择结果不会**随通知送达——App 想知道结果只能走服务器侧通道（如现有的 WebView/SSH 链路），不要指望通知。

## 7. 附录：职责边界

一句话：**写通知的是服务器侧 DSH 的 event-hooks 脚本（POST 到 event-hooks-studio relay `127.0.0.1:18765`，payload 含人类可读 `subText` 与结构化协议 `meta`）+ relay 的 WebSocket 转发（`ws://<服务器>:18765/ws`）+ 手机上的 LSPosed 模块（coloros-notification-hook，作为 WS 客户端外连 relay，把 payload `meta` 写入通知自定义 extra `dsh.meta`）；本 App 只通过 NotificationListenerService 只读消费（读人类可读 subText 与隐藏 extra `dsh.meta` 的结构化协议 v1，带旧版 subText JSON legacy 回退），不参与投递、不弹自己的通知。**
