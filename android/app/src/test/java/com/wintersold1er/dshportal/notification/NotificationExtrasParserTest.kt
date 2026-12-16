package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The shared extras snapshot/parse/identity path both NLS callbacks go
 * through (docs/NOTIFICATIONS.md §6): posted and removed must derive the
 * SAME dedup identity from the same extras, including when the removed side
 * forgets nothing (the exact regression §6 warns about).
 *
 * Every expectation here is a HARD-CODED literal — no assertion re-derives
 * its expected value by calling the same production function twice, so the
 * suite cannot pass tautologically. Fake "extras" are plain maps behind a
 * `(String) -> CharSequence?` lookup, mirroring what
 * DshNotificationListener hands in from a real Bundle.
 */
class NotificationExtrasParserTest {

    /** Fake notification extras: fixed key → raw String map, mimicking a Bundle. */
    private fun fakeExtras(vararg pairs: Pair<String, String>): (String) -> CharSequence? {
        val map = pairs.toMap()
        return { key: String -> map[key] }
    }

    // Protocol v1 JSON with every optional field (field order per docs §3.1).
    private val fullJson =
        """{"v":1,"event":"turn-complete","session":"session-x","turn":3,"reason":"completed","time":"2026-12-16T09:00:00.000Z","cwd":"/home/csy/work"}"""

    private val key = "0|com.wintersold1er.dshportal|9|dsh_events"
    private val postTime = 1700000000000L
    private val title = "DSH · 回合完成"
    private val text = "/home/csy/work · 第 3 轮"

    // Hard-coded identity literals — NEVER rebuilt from production code.
    // Structured shape: key \u0001 session \u0001 turn \u0001 event \u0001 time
    private val structuredIdentity =
        "0|com.wintersold1er.dshportal|9|dsh_events\u0001session-x\u00013\u0001turn-complete\u00012026-12-16T09:00:00.000Z"
    // Degraded shape: key \u0001 postTime \u0001 title \u0001 text
    private val degradedIdentity =
        "0|com.wintersold1er.dshportal|9|dsh_events\u00011700000000000\u0001DSH · 回合完成\u0001/home/csy/work · 第 3 轮"

    // ---- meta-only carrier (current deliverer) ----

    @Test
    fun `meta-only snapshot reads dsh meta verbatim and leaves subText null`() {
        val snap = NotificationExtrasParser.snapshot(fakeExtras("dsh.meta" to fullJson))
        assertEquals(fullJson, snap.metaRaw)
        assertNull("no android.subText in these extras", snap.subTextRaw)

        val result = NotificationExtrasParser.parse(snap)
        assertNotNull("meta-only must parse to structured data", result.structured)
        assertNull(result.degradedReason)
        val s = result.structured!!
        assertEquals(1, s.v)
        assertEquals("turn-complete", s.event)
        assertEquals("session-x", s.session)
        assertEquals("3", s.turn)
        assertEquals("completed", s.reason)
        assertEquals("2026-12-16T09:00:00.000Z", s.time)
        assertEquals("/home/csy/work", s.cwd)
    }

    @Test
    fun `meta-only identity equals the hard-coded structured literal`() {
        val snap = NotificationExtrasParser.snapshot(fakeExtras("dsh.meta" to fullJson))
        assertEquals(
            structuredIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- legacy carrier (old hook / old module) ----

    @Test
    fun `legacy json snapshot has null metaRaw and parses from subText`() {
        val snap = NotificationExtrasParser.snapshot(fakeExtras("android.subText" to fullJson))
        assertNull("no dsh.meta in these extras", snap.metaRaw)
        assertEquals(fullJson, snap.subTextRaw)

        val s = NotificationExtrasParser.parse(snap).structured
        assertNotNull("legacy JSON must parse to structured data", s)
        assertEquals("turn-complete", s!!.event)
        assertEquals("session-x", s.session)
        assertEquals("3", s.turn)
        assertEquals("completed", s.reason)
        assertEquals("2026-12-16T09:00:00.000Z", s.time)
        assertEquals("/home/csy/work", s.cwd)
    }

    @Test
    fun `legacy json and meta-only carriers produce the same hard-coded identity`() {
        // Old deliverer (JSON in visible subText) vs current deliverer (hidden
        // meta extra), identical protocol content ⇒ identical dedup identity.
        // This is the posted/removed same-source guarantee across carriers.
        val metaSnap = NotificationExtrasParser.snapshot(fakeExtras("dsh.meta" to fullJson))
        val legacySnap = NotificationExtrasParser.snapshot(fakeExtras("android.subText" to fullJson))
        assertEquals(
            structuredIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, metaSnap),
        )
        assertEquals(
            structuredIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, legacySnap),
        )
    }

    // ---- meta authority: invalid meta never falls back ----

    @Test
    fun `invalid meta never falls back to a valid legacy subText`() {
        val snap = NotificationExtrasParser.snapshot(
            fakeExtras("dsh.meta" to "not-json", "android.subText" to fullJson),
        )
        assertEquals("not-json", snap.metaRaw)
        assertEquals(fullJson, snap.subTextRaw)

        val result = NotificationExtrasParser.parse(snap)
        assertNull("meta is authoritative: structured must stay null", result.structured)
        assertEquals("invalid_json", result.degradedReason)
        // Identity degrades to the key/postTime/title/text literal.
        assertEquals(
            degradedIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- plain human-readable subText is NOT a parse failure ----

    @Test
    fun `plain human-readable subText without meta is no_subtext not invalid_json`() {
        val snap = NotificationExtrasParser.snapshot(
            fakeExtras("android.subText" to "第 3 轮 · completed · /home/csy/work"),
        )
        assertNull(snap.metaRaw)

        val result = NotificationExtrasParser.parse(snap)
        assertNull(result.structured)
        assertEquals("no_subtext", result.degradedReason)
        assertEquals(
            degradedIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- blank meta falls back to legacy (snapshot stays lossless) ----

    @Test
    fun `blank meta falls back to a valid legacy json subText`() {
        val snap = NotificationExtrasParser.snapshot(
            fakeExtras("dsh.meta" to "   ", "android.subText" to fullJson),
        )
        assertEquals("   ", snap.metaRaw) // snapshot layer is lossless: blanks stay blank

        val result = NotificationExtrasParser.parse(snap)
        assertNotNull("parser treats blank meta as missing and uses the legacy JSON", result.structured)
        assertNull(result.degradedReason)
        assertEquals("session-x", result.structured!!.session)
        assertEquals(
            structuredIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- nothing in extras at all ----

    @Test
    fun `lookup returning null for every key yields a null snapshot and degraded identity`() {
        val lookup: (String) -> CharSequence? = { null }
        val snap = NotificationExtrasParser.snapshot(lookup)
        assertNull(snap.metaRaw)
        assertNull(snap.subTextRaw)

        val result = NotificationExtrasParser.parse(snap)
        assertNull(result.structured)
        assertEquals("no_subtext", result.degradedReason)
        assertEquals(
            degradedIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- both carriers present: snapshot reads each verbatim; meta wins ----

    @Test
    fun `snapshot reads both carrier keys losslessly when both are present`() {
        val readable = "第 3 轮 · completed · /home/csy/work"
        val snap = NotificationExtrasParser.snapshot(
            fakeExtras("dsh.meta" to fullJson, "android.subText" to readable),
        )
        assertEquals(fullJson, snap.metaRaw)
        assertEquals(readable, snap.subTextRaw)
        // §3.6: meta is authoritative, the readable subText is ignored.
        assertEquals(
            structuredIdentity,
            NotificationExtrasParser.identity(key, postTime, title, text, snap),
        )
    }

    // ---- the actual posted/removed regression §6 warns about ----

    @Test
    fun `posted and removed snapshots of the same notification yield identical identity`() {
        // AUTO_CANCEL: the removal callback carries the same extras as the
        // original post. Two independent fake bundles parsed through the
        // shared path must both land on the same hard-coded literal — a
        // removed side that skips the meta read would degrade here.
        val postedSnap = NotificationExtrasParser.snapshot(fakeExtras("dsh.meta" to fullJson))
        val removedSnap = NotificationExtrasParser.snapshot(fakeExtras("dsh.meta" to fullJson))
        assertEquals(
            structuredIdentity,
            NotificationIdentity.identity(
                key, postTime, title, text,
                NotificationExtrasParser.parse(postedSnap).structured,
            ),
        )
        assertEquals(
            structuredIdentity,
            NotificationIdentity.identity(
                key, postTime, title, text,
                NotificationExtrasParser.parse(removedSnap).structured,
            ),
        )
    }
}
