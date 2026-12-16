package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Record -> RN bridge map shape (the field contract shared with JS).
 */
class NotificationRecordTest {

    private fun sample() = NotificationRecord(
        id = "id" + NotificationIdentity.SEPARATOR + "parts",
        key = "0|com.wintersold1er.dshportal|3|dsh_events",
        packageName = "com.wintersold1er.dshportal",
        channelId = "dsh_events",
        notificationId = 3,
        postTime = 1700000000000L,
        receivedAt = 1700000001000L,
        title = "DSH · 回合完成",
        text = "摘要",
        bigText = null,
        structured = StructuredData(v = 1, event = "turn-complete", session = "session-x", turn = "3"),
        degradedReason = null,
    )

    @Test
    fun `toMap has the exact contract field set`() {
        val map = sample().toMap()
        assertEquals(
            setOf(
                "id", "key", "packageName", "channelId", "notificationId",
                "postTime", "receivedAt", "title", "text", "bigText",
                "structured", "degradedReason",
            ),
            map.keys,
        )
    }

    @Test
    fun `numbers are Doubles so long timestamps are not truncated`() {
        val map = sample().toMap()
        assertEquals(3.0, map["notificationId"])
        assertEquals(1700000000000.0, map["postTime"])
        assertEquals(1700000001000.0, map["receivedAt"])
        assertTrue(map["postTime"] is Double)
    }

    @Test
    fun `null optionals stay null and structured is a nested map without empty fields`() {
        val map = sample().toMap()
        assertNull(map["bigText"])
        assertNull(map["degradedReason"])
        @Suppress("UNCHECKED_CAST")
        val structured = map["structured"] as Map<String, Any?>
        assertEquals(1.0, structured["v"])
        assertEquals("turn-complete", structured["event"])
        assertEquals("session-x", structured["session"])
        assertEquals("3", structured["turn"])
        assertFalse("empty optional must be omitted", structured.containsKey("reason"))
        assertFalse(structured.containsKey("time"))
        assertFalse(structured.containsKey("cwd"))
    }

    @Test
    fun `degraded record map carries degradedReason and null structured`() {
        val record = sample().copy(structured = null, degradedReason = StructuredDataParser.REASON_NO_SUBTEXT)
        val map = record.toMap()
        assertNull(map["structured"])
        assertEquals("no_subtext", map["degradedReason"])
    }
}
