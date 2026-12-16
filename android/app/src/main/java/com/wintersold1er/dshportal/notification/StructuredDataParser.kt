package com.wintersold1er.dshportal.notification

import org.json.JSONObject

/**
 * Parses the structured protocol v1 (docs/NOTIFICATIONS.md §3) into a
 * [StructuredData] or a degraded reason. Pure function — no Android
 * dependencies, unit-testable on the JVM with org.json:json.
 *
 * Carrier split (contract since v22): the protocol JSON normally arrives in
 * the hidden module-written extra [NotificationTarget.META_EXTRA_KEY]
 * ("dsh.meta"). The visible `android.subText` is plain human-readable text
 * now; a legacy deliverer (old hook / old module) may still put the compact
 * JSON there, so a blank meta falls back to it — but only when the trimmed
 * legacy text starts with '{' (anything else is treated as human-readable,
 * i.e. no structured data, not invalid_json). A non-blank meta is
 * authoritative: if it exists but is invalid the result degrades WITHOUT
 * falling back to the legacy subText.
 *
 * Degraded reasons (fixed vocabulary, shared with the JS side):
 *  - `no_subtext`      no structured data: both sources blank, or the legacy
 *                      subText is plain human-readable text
 *  - `invalid_json`    JSON parse failed or the value is not an object
 *  - `unknown_version` `v` missing / not a number / not 1 (never coerced from "1")
 *  - `missing_event`   `event` missing / not a string / empty
 *
 * When `structured` is non-null, `degradedReason` is null, and vice versa.
 * Callers must invoke this off the main thread (it parses JSON).
 */
object StructuredDataParser {

    const val REASON_NO_SUBTEXT = "no_subtext"
    const val REASON_INVALID_JSON = "invalid_json"
    const val REASON_UNKNOWN_VERSION = "unknown_version"
    const val REASON_MISSING_EVENT = "missing_event"

    data class ParseResult(
        val structured: StructuredData?,
        val degradedReason: String?,
    )

    fun parse(metaRaw: String?, legacySubTextRaw: String?): ParseResult {
        if (!metaRaw.isNullOrBlank()) {
            // The meta extra is authoritative — invalid meta never falls back.
            return parseProtocol(metaRaw)
        }
        val legacy = legacySubTextRaw?.trim()
        if (legacy.isNullOrEmpty() || !legacy.startsWith("{")) {
            // Blank, or plain human-readable subtitle: no structured data.
            return ParseResult(structured = null, degradedReason = REASON_NO_SUBTEXT)
        }
        return parseProtocol(legacy)
    }

    private fun parseProtocol(raw: String): ParseResult {
        val obj = try {
            JSONObject(raw)
        } catch (t: Throwable) {
            // Includes non-object JSON (arrays/strings/null literals): org.json
            // requires the text to begin with '{'.
            return ParseResult(structured = null, degradedReason = REASON_INVALID_JSON)
        }
        return parseObject(obj)
    }

    internal fun parseObject(obj: JSONObject): ParseResult {
        // `v` must be a JSON number equal to 1. optInt would happily coerce "1"
        // or 1.5 to 1, which the protocol forbids — check the raw value instead.
        val v = obj.opt("v")
        if (v !is Number || v.toDouble() != 1.0) {
            return ParseResult(structured = null, degradedReason = REASON_UNKNOWN_VERSION)
        }
        val event = obj.opt("event")
        if (event !is String || event.isEmpty()) {
            return ParseResult(structured = null, degradedReason = REASON_MISSING_EVENT)
        }
        val structured = StructuredData(
            v = 1,
            event = event,
            session = StructuredData.nonEmptyString(obj, "session"),
            turn = StructuredData.turnAsString(obj),
            reason = StructuredData.nonEmptyString(obj, "reason"),
            time = StructuredData.nonEmptyString(obj, "time"),
            cwd = StructuredData.nonEmptyString(obj, "cwd"),
        )
        return ParseResult(structured = structured, degradedReason = null)
    }
}
