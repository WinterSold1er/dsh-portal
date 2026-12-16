package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Storage encode/decode: round-trip, capacity truncation, corrupt-data recovery,
 * and malformed-element filtering. Pure JVM tests (org.json from testImplementation).
 */
class NotificationCodecTest {

    private fun record(
        index: Int,
        structured: StructuredData? = null,
        degraded: String? = null,
        title: String? = "DSH · 事件",
        text: String? = "正文 $index",
    ) = NotificationRecord(
        id = "id-$index${NotificationIdentity.SEPARATOR}x",
        key = "0|com.wintersold1er.dshportal|$index|dsh_events",
        packageName = "com.wintersold1er.dshportal",
        channelId = "dsh_events",
        notificationId = index,
        postTime = 1700000000000L + index,
        receivedAt = 1700000001000L + index,
        title = title,
        text = text,
        bigText = if (index % 2 == 0) "big $index" else null,
        structured = structured,
        degradedReason = degraded,
    )

    @Test
    fun `round trip preserves all fields including nulls and control chars`() {
        val structured = StructuredData(
            v = 1,
            event = "needs-input",
            session = "session-03d544f7",
            reason = "question",
            time = "2026-12-14T16:27:19.767Z",
        )
        val records = listOf(
            record(1, structured = structured),
            record(2, degraded = StructuredDataParser.REASON_NO_SUBTEXT, title = null, text = null),
            record(3, degraded = StructuredDataParser.REASON_INVALID_JSON),
        )
        val decoded = NotificationCodec.decode(NotificationCodec.encode(records))
        assertEquals(records, decoded)
        // the identity separator (U+0001) survives JSON encoding
        assertEquals(records[0].id, decoded[0].id)
    }

    @Test
    fun `cap keeps the newest max records`() {
        val records = (0 until 60).map { record(it) } // newest-first list
        val capped = NotificationCodec.cap(records, NotificationStore.MAX_RECORDS)
        assertEquals(50, capped.size)
        assertEquals(records[0], capped[0])
        assertEquals(records[49], capped[49])
        // and the capped list survives a round trip
        assertEquals(capped, NotificationCodec.decode(NotificationCodec.encode(capped)))
    }

    @Test
    fun `cap is a no-op when within limit`() {
        val records = (0 until 10).map { record(it) }
        assertEquals(records, NotificationCodec.cap(records, 50))
    }

    // ---- mergeNewest: store.add 的纯合并/去重逻辑（进程重启后同 id 重投递不重复落盘） ----

    @Test
    fun `mergeNewest prepends a brand-new record keeping newest-first order`() {
        val existing = listOf(record(2), record(1)) // newest-first: 2 before 1
        val merged = NotificationCodec.mergeNewest(record(3), existing, 50)
        assertEquals(listOf(3, 2, 1), merged.map { it.notificationId })
        assertEquals(3, merged.size)
    }

    @Test
    fun `mergeNewest replaces a same-id record in place without duplicating`() {
        // 进程重启后内存去重表清空，同身份通知重投递：不得追加重复行，
        // 替换后的记录保持该事件的原始槽位（不跳到更新记录之前）。
        val existing = listOf(record(2), record(1))
        val refreshed = record(1, text = "正文 1（更新）")
        val merged = NotificationCodec.mergeNewest(refreshed, existing, 50)
        assertEquals(listOf(2, 1), merged.map { it.notificationId }) // 2 keeps its newer-first slot
        assertEquals("正文 1（更新）", merged[1].text)               // content refreshed
        assertEquals(2, merged.size)
    }

    @Test
    fun `mergeNewest drops every pre-existing duplicate row with the same id`() {
        // 旧版本（无 id 去重）写入的文件可能已含重复行：合并时全部清除。
        val duplicate = record(1)
        val existing = listOf(record(3), duplicate, record(2), duplicate.copy(text = "dup"))
        val merged = NotificationCodec.mergeNewest(record(1, text = "fresh"), existing, 50)
        assertEquals(listOf(3, 1, 2), merged.map { it.notificationId })
        assertEquals("fresh", merged[1].text)
        assertEquals(1, merged.count { it.id == duplicate.id })
    }

    @Test
    fun `mergeNewest caps the merged list to max`() {
        val existing = (0 until 50).map { record(it) } // newest-first, full
        val merged = NotificationCodec.mergeNewest(record(50), existing, 50)
        assertEquals(50, merged.size)
        assertEquals(50, merged[0].notificationId) // newest delivered record first
        assertEquals(48, merged[49].notificationId) // oldest record (49) evicted by the cap
        assertTrue(merged.any { it.notificationId == 0 })
    }

    @Test
    fun `decode recovers empty list from corrupt or non-array data`() {
        assertTrue(NotificationCodec.decode(null).isEmpty())
        assertTrue(NotificationCodec.decode("").isEmpty())
        assertTrue(NotificationCodec.decode("   ").isEmpty())
        assertTrue(NotificationCodec.decode("garbage").isEmpty())
        assertTrue(NotificationCodec.decode("[1,2").isEmpty())
        assertTrue(NotificationCodec.decode("{\"records\":[]}").isEmpty()) // object, not array
        assertTrue(NotificationCodec.decode("null").isEmpty())
        assertTrue(NotificationCodec.decode("\"text\"").isEmpty())
        assertTrue(NotificationCodec.decode("[]").isEmpty())
    }

    @Test
    fun `decode drops malformed elements but keeps valid ones in order`() {
        val validA = record(1)
        val validB = record(2)
        val json = org.json.JSONArray()
            .put(validA.toJson())
            .put(org.json.JSONObject().put("id", "only-id"))          // missing core fields
            .put("a string element")                                   // not an object
            .put(org.json.JSONObject.NULL)                             // null element
            .put(org.json.JSONObject().put("id", 42).put("key", "k"))  // id wrong type
            .put(org.json.JSONObject().put("id", "x").put("key", "k")
                .put("packageName", "p").put("channelId", "c")
                .put("notificationId", 1).put("postTime", "not-a-number") // wrong type
            )
            .put(validB.toJson())
        val decoded = NotificationCodec.decode(json.toString())
        assertEquals(listOf(validA, validB), decoded)
    }

    @Test
    fun `decode tolerates wrong-typed optional fields by nulling them`() {
        val element = org.json.JSONObject()
            .put("id", "id-1")
            .put("key", "0|pkg|1|ch")
            .put("packageName", "com.wintersold1er.dshportal")
            .put("channelId", "dsh_events")
            .put("notificationId", 7)
            .put("postTime", 1700000000000L)
            .put("receivedAt", 1700000001000L)
            .put("title", 123) // wrong type -> null, element still kept
            .put("structured", org.json.JSONObject().put("v", 9).put("event", "x")) // bad version -> null structured
        val decoded = NotificationCodec.decode(org.json.JSONArray().put(element).toString())
        assertEquals(1, decoded.size)
        assertEquals(null, decoded[0].title)
        assertEquals(null, decoded[0].structured)
    }
}
