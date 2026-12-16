package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Structured protocol v1 parsing (docs/NOTIFICATIONS.md §3): the hidden
 * `dsh.meta` extra is the primary carrier; `android.subText` is plain
 * human-readable text with a legacy fallback for old JSON subText. Covers
 * the two doc examples on both carriers, version rules (never coerce
 * "1"/1.5 to 1), event requirements, malformed JSON, non-object JSON,
 * blank input, empty-optional omission, unknown-field tolerance,
 * wrong-typed optional fields, carrier priority (meta wins; invalid meta
 * never falls back), and the legacy plain-text rule (non-JSON subText is
 * no_subtext, not invalid_json).
 */
class StructuredDataParserTest {

    /** Primary carrier: the hidden meta extra. */
    private fun parseMeta(raw: String?) =
        StructuredDataParser.parse(metaRaw = raw, legacySubTextRaw = null)

    /** Legacy fallback: old deliverers putting protocol JSON in subText. */
    private fun parseLegacy(raw: String?) =
        StructuredDataParser.parse(metaRaw = null, legacySubTextRaw = raw)

    /** Runs [block] against both carriers for protocol-identical object JSON. */
    private fun onBothCarriers(raw: String, block: (StructuredDataParser.ParseResult) -> Unit) {
        block(parseMeta(raw))
        block(parseLegacy(raw))
    }

    private fun assertDegraded(result: StructuredDataParser.ParseResult, expectedReason: String) {
        assertNull("structured must be null for $expectedReason", result.structured)
        assertEquals(expectedReason, result.degradedReason)
    }

    private fun assertValid(result: StructuredDataParser.ParseResult) {
        assertNotNull("expected structured data", result.structured)
        assertNull("degradedReason must be null when structured is valid", result.degradedReason)
    }

    // ---- protocol v1 strictness (identical rules on meta and legacy carriers) ----

    @Test
    fun `doc example needs-input without turn or cwd`() {
        val raw =
            """{"v":1,"event":"needs-input","session":"session-03d544f7-1a51-46f0-a383-08200d278883","reason":"question","time":"2026-12-14T16:27:19.767Z"}"""
        onBothCarriers(raw) { result ->
            assertValid(result)
            val s = result.structured!!
            assertEquals(1, s.v)
            assertEquals("needs-input", s.event)
            assertEquals("session-03d544f7-1a51-46f0-a383-08200d278883", s.session)
            assertNull("needs-input example has no turn", s.turn)
            assertEquals("question", s.reason)
            assertEquals("2026-12-14T16:27:19.767Z", s.time)
            assertNull("needs-input example has no cwd", s.cwd)
        }
    }

    @Test
    fun `doc example turn-complete with numeric turn and cwd`() {
        val raw =
            """{"v":1,"event":"turn-complete","session":"session-03d544f7-1a51-46f0-a383-08200d278883","turn":3,"time":"2026-12-14T16:20:00.000Z","cwd":"/home/csy/Code/Github/coloros-notification-hook"}"""
        onBothCarriers(raw) { result ->
            assertValid(result)
            val s = result.structured!!
            assertEquals("turn-complete", s.event)
            assertEquals("3", s.turn) // int normalized to decimal string
            assertEquals("/home/csy/Code/Github/coloros-notification-hook", s.cwd)
            assertEquals("2026-12-14T16:20:00.000Z", s.time)
            assertNull("turn-complete example has no reason", s.reason)
        }
    }

    @Test
    fun `turn as raw string is kept`() {
        onBothCarriers("""{"v":1,"event":"e","turn":"abc-12"}""") { result ->
            assertValid(result)
            assertEquals("abc-12", result.structured!!.turn)
        }
    }

    @Test
    fun `turn zero variants`() {
        onBothCarriers("""{"v":1,"event":"e","turn":0}""") { result ->
            assertEquals("0", result.structured!!.turn)
        }
        onBothCarriers("""{"v":1,"event":"e","turn":"0"}""") { result ->
            assertEquals("0", result.structured!!.turn)
        }
    }

    @Test
    fun `version must be the number 1 - missing, other numbers, strings, booleans all unknown`() {
        onBothCarriers("""{"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":2,"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":0,"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":1.5,"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":"1","event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":true,"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
        onBothCarriers("""{"v":null,"event":"e"}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
    }

    @Test
    fun `version 1 as plain number and as 1-0 float both accepted`() {
        onBothCarriers("""{"v":1,"event":"e"}""") { assertValid(it) }
        onBothCarriers("""{"v":1.0,"event":"e"}""") { assertValid(it) }
    }

    @Test
    fun `event missing, empty, or wrong type is missing_event`() {
        onBothCarriers("""{"v":1}""") {
            assertDegraded(it, StructuredDataParser.REASON_MISSING_EVENT)
        }
        onBothCarriers("""{"v":1,"event":""}""") {
            assertDegraded(it, StructuredDataParser.REASON_MISSING_EVENT)
        }
        onBothCarriers("""{"v":1,"event":123}""") {
            assertDegraded(it, StructuredDataParser.REASON_MISSING_EVENT)
        }
        onBothCarriers("""{"v":1,"event":null}""") {
            assertDegraded(it, StructuredDataParser.REASON_MISSING_EVENT)
        }
        onBothCarriers("""{"v":1,"event":true}""") {
            assertDegraded(it, StructuredDataParser.REASON_MISSING_EVENT)
        }
    }

    @Test
    fun `unknown version takes precedence over missing event`() {
        onBothCarriers("""{"v":2}""") {
            assertDegraded(it, StructuredDataParser.REASON_UNKNOWN_VERSION)
        }
    }

    @Test
    fun `malformed JSON is invalid_json on the meta carrier`() {
        // Meta raw is authoritative: any non-blank text that fails JSON parsing
        // is invalid_json (the legacy '{' gate does not apply to meta).
        assertDegraded(parseMeta("not json at all"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("{"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("""{"v":1,"event":""""), StructuredDataParser.REASON_INVALID_JSON)
    }

    @Test
    fun `malformed object-looking legacy subText is invalid_json`() {
        // Legacy path: trimmed text starts with '{' but fails to parse.
        assertDegraded(parseLegacy("{"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseLegacy("""{"v":1,"event":""""), StructuredDataParser.REASON_INVALID_JSON)
    }

    @Test
    fun `non-object JSON values are invalid_json on the meta carrier`() {
        assertDegraded(parseMeta("[1,2,3]"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("\"just a string\""), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("null"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("123"), StructuredDataParser.REASON_INVALID_JSON)
        assertDegraded(parseMeta("true"), StructuredDataParser.REASON_INVALID_JSON)
    }

    @Test
    fun `null, empty and whitespace-only input is no_subtext on both carriers`() {
        for (blank in listOf(null, "", "   ", "\t\n ")) {
            assertDegraded(parseMeta(blank), StructuredDataParser.REASON_NO_SUBTEXT)
            assertDegraded(parseLegacy(blank), StructuredDataParser.REASON_NO_SUBTEXT)
        }
        // Both sources blank at once.
        assertDegraded(
            StructuredDataParser.parse("   ", "  "),
            StructuredDataParser.REASON_NO_SUBTEXT,
        )
    }

    @Test
    fun `empty optional strings are omitted, not kept as empty`() {
        onBothCarriers(
            """{"v":1,"event":"e","session":"","reason":"","time":"","cwd":"","turn":""}"""
        ) { result ->
            assertValid(result)
            val s = result.structured!!
            assertNull(s.session)
            assertNull(s.reason)
            assertNull(s.time)
            assertNull(s.cwd)
            assertNull(s.turn)
            // and the bridge map must not contain empty-string entries either
            val map = s.toMap()
            assertTrue("toMap keys: $map", map.keys == setOf("v", "event"))
        }
    }

    @Test
    fun `unknown extra fields are ignored`() {
        onBothCarriers(
            """{"v":1,"event":"e","futureField":"x","n":42,"obj":{"a":1}}"""
        ) { result ->
            assertValid(result)
            val map = result.structured!!.toMap()
            assertEquals(setOf("v", "event"), map.keys)
        }
    }

    @Test
    fun `wrong-typed optional fields are ignored`() {
        onBothCarriers(
            """{"v":1,"event":"e","session":123,"reason":true,"time":[],"cwd":{},"turn":false}"""
        ) { result ->
            assertValid(result)
            val s = result.structured!!
            assertNull(s.session)
            assertNull(s.reason)
            assertNull(s.time)
            assertNull(s.cwd)
            assertNull(s.turn)
        }
    }

    @Test
    fun `turn null or empty string is omitted`() {
        onBothCarriers("""{"v":1,"event":"e","turn":null}""") { result ->
            assertValid(result)
            assertNull(result.structured!!.turn)
        }
        onBothCarriers("""{"v":1,"event":"e","turn":""}""") { result ->
            assertValid(result)
            assertNull(result.structured!!.turn)
        }
    }

    // ---- carrier priority & legacy fallback (v22 contract) ----

    @Test
    fun `valid meta wins over a human-readable subText`() {
        val meta =
            """{"v":1,"event":"turn-complete","session":"session-03d544f7-1a51-46f0-a383-08200d278883","turn":3,"time":"2026-12-14T16:20:00.000Z","cwd":"/home/csy/work"}"""
        val result = StructuredDataParser.parse(meta, "第 3 轮 · completed · /home/csy/work")
        assertValid(result)
        val s = result.structured!!
        assertEquals("turn-complete", s.event)
        assertEquals("session-03d544f7-1a51-46f0-a383-08200d278883", s.session)
        assertEquals("3", s.turn)
        assertEquals("/home/csy/work", s.cwd)
    }

    @Test
    fun `invalid meta never falls back to a valid legacy subText`() {
        val legacyJson = """{"v":1,"event":"turn-complete","session":"session-x","turn":1}"""
        // Bad JSON in meta.
        assertDegraded(
            StructuredDataParser.parse("not json", legacyJson),
            StructuredDataParser.REASON_INVALID_JSON,
        )
        // Unknown version in meta.
        assertDegraded(
            StructuredDataParser.parse("""{"v":2,"event":"e"}""", legacyJson),
            StructuredDataParser.REASON_UNKNOWN_VERSION,
        )
        // Missing event in meta.
        assertDegraded(
            StructuredDataParser.parse("""{"v":1}""", legacyJson),
            StructuredDataParser.REASON_MISSING_EVENT,
        )
    }

    @Test
    fun `blank or missing meta falls back to a valid legacy JSON subText`() {
        val legacyJson =
            """{"v":1,"event":"turn-complete","session":"session-x","turn":2,"reason":"done"}"""
        for (meta in listOf(null, "", "   ", "\t\n ")) {
            val result = StructuredDataParser.parse(meta, legacyJson)
            assertValid(result)
            assertEquals("turn-complete", result.structured!!.event)
            assertEquals("2", result.structured!!.turn)
        }
        // Leading whitespace before the JSON object is tolerated on the legacy path.
        val spaced = StructuredDataParser.parse(null, "  $legacyJson")
        assertValid(spaced)
        assertEquals("turn-complete", spaced.structured!!.event)
    }

    @Test
    fun `plain human-readable subText without meta is no_subtext, not invalid_json`() {
        for (text in listOf(
            "第 3 轮 · completed",
            "第 3 轮 · completed · /home/csy/work",
            "回合完成",
            "[1,2,3]",
            "123",
            "true",
        )) {
            val result = parseLegacy(text)
            assertNull("structured must be null for plain text: $text", result.structured)
            assertEquals(
                "plain text must be no_subtext, not invalid_json",
                StructuredDataParser.REASON_NO_SUBTEXT,
                result.degradedReason,
            )
        }
    }
}
