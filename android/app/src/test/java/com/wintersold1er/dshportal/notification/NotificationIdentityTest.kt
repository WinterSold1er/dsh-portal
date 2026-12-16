package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Dedup identity (shared by posted/removed) and the bounded thread-safe LRU table.
 */
class NotificationIdentityTest {

    private val sep = NotificationIdentity.SEPARATOR

    private fun structured(
        session: String? = null,
        turn: String? = null,
        event: String = "turn-complete",
        time: String? = null,
    ) = StructuredData(v = 1, event = event, session = session, turn = turn, time = time)

    @Test
    fun `structured identity format is key session turn event time joined by u0001`() {
        val id = NotificationIdentity.identity(
            key = "0|com.wintersold1er.dshportal|12345|dsh_events",
            postTime = 999L,
            title = "ignored",
            text = "ignored",
            structured = structured(session = "session-abc", turn = "3", time = "2026-12-14T16:20:00.000Z"),
        )
        assertEquals(
            "0|com.wintersold1er.dshportal|12345|dsh_events" + sep +
                "session-abc" + sep + "3" + sep + "turn-complete" + sep + "2026-12-14T16:20:00.000Z",
            id,
        )
    }

    @Test
    fun `structured identity ignores postTime title and text`() {
        val a = NotificationIdentity.identity("k", 1L, "titleA", "textA", structured(session = "s"))
        val b = NotificationIdentity.identity("k", 2L, "titleB", "textB", structured(session = "s"))
        assertEquals(a, b)
    }

    @Test
    fun `structured identity differs when session turn event or time differ`() {
        val base = NotificationIdentity.identity("k", 1L, null, null, structured(session = "s", turn = "1", event = "e", time = "t"))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, null, null, structured(session = "s2", turn = "1", event = "e", time = "t")))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, null, null, structured(session = "s", turn = "2", event = "e", time = "t")))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, null, null, structured(session = "s", turn = "1", event = "e2", time = "t")))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, null, null, structured(session = "s", turn = "1", event = "e", time = "t2")))
        assertNotEquals(base, NotificationIdentity.identity("k2", 1L, null, null, structured(session = "s", turn = "1", event = "e", time = "t")))
    }

    @Test
    fun `degraded identity format is key postTime title text`() {
        val id = NotificationIdentity.identity("0|pkg|1|ch", 1700000000000L, "DSH · 事件", "正文")
        assertEquals("0|pkg|1|ch" + sep + "1700000000000" + sep + "DSH · 事件" + sep + "正文", id)
    }

    @Test
    fun `degraded identity differs when any component differs`() {
        val base = NotificationIdentity.identity("k", 1L, "t", "x")
        assertNotEquals(base, NotificationIdentity.identity("k2", 1L, "t", "x"))
        assertNotEquals(base, NotificationIdentity.identity("k", 2L, "t", "x"))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, "t2", "x"))
        assertNotEquals(base, NotificationIdentity.identity("k", 1L, "t", "x2"))
        // null title/text behave as empty strings
        assertEquals(NotificationIdentity.identity("k", 1L, null, null), NotificationIdentity.identity("k", 1L, "", ""))
    }

    @Test
    fun `dedup table suppresses repeat and passes new ids`() {
        val table = DedupTable()
        assertTrue(table.markIfNew("a"))
        assertFalse("second time must be suppressed", table.markIfNew("a"))
        assertTrue(table.markIfNew("b"))
        assertEquals(2, table.size())
    }

    @Test
    fun `dedup table is bounded - never grows past capacity`() {
        val table = DedupTable(capacity = 8)
        for (i in 0 until 100) {
            table.markIfNew("id-$i")
        }
        assertTrue("size must stay bounded, was ${table.size()}", table.size() <= 8)
    }

    @Test
    fun `dedup table evicts least-recently-used entry`() {
        val table = DedupTable(capacity = 3)
        assertTrue(table.markIfNew("a"))
        assertTrue(table.markIfNew("b"))
        assertTrue(table.markIfNew("c"))
        // Touch "a" so "b" becomes the least recently used.
        assertFalse(table.markIfNew("a"))
        assertTrue(table.markIfNew("d")) // evicts "b"
        assertTrue("a was refreshed", table.isSeen("a"))
        assertFalse("b was the LRU entry", table.isSeen("b"))
        assertTrue(table.isSeen("c"))
        assertTrue(table.isSeen("d"))
        assertEquals(3, table.size())
    }

    @Test
    fun `isSeen never inserts - removed of unseen identity leaves table untouched`() {
        val table = DedupTable()
        table.markIfNew("posted-1")
        // A removed callback with an identity that was never posted:
        assertFalse(table.isSeen("never-seen"))
        assertEquals("isSeen must not mutate the table", 1, table.size())
        assertFalse(table.isSeen("never-seen-2"))
        assertEquals(1, table.size())
    }

    @Test
    fun `posted then removed with same identity is recognized and adds nothing`() {
        val table = DedupTable()
        // The identity is checked against a HARD-CODED literal, not re-derived
        // by calling identity() twice (that would be tautological). The
        // posted/removed same-source guarantee for the real extras path is
        // covered by NotificationExtrasParserTest.
        val postedId = NotificationIdentity.identity(
            "0|pkg|9|ch", 5L, "ti", "te",
            structured(session = "s", turn = "7", event = "turn-complete", time = "t"),
        )
        assertEquals("0|pkg|9|ch\u0001s\u00017\u0001turn-complete\u0001t", postedId)
        assertTrue(table.markIfNew(postedId))
        // removed: recognize-only semantics with the same identity literal
        assertTrue(table.isSeen("0|pkg|9|ch\u0001s\u00017\u0001turn-complete\u0001t"))
        assertEquals(1, table.size())
    }
}