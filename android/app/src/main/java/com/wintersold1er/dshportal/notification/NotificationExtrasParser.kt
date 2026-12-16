package com.wintersold1er.dshportal.notification

/**
 * Shared extras read/parse layer for the posted/removed NLS callbacks
 * (docs/NOTIFICATIONS.md §6). BOTH callbacks must derive their dedup
 * identity through this exact path, or an AUTO_CANCEL removal will never
 * match its posted counterpart and dedup silently breaks.
 *
 * Pure JVM — no Android framework types: the listener hands in a plain
 * `(String) -> CharSequence?` lookup over its notification extras bundle,
 * so the whole path is unit-testable on the JVM. Main-thread usage stays
 * cheap: [snapshot] only reads two Strings; JSON parsing happens later via
 * [parse] on the worker thread.
 */
object NotificationExtrasParser {

    /**
     * Legacy carrier of the protocol v1 JSON (old hook / old module put the
     * compact JSON into the visible subText). Mirrors the framework constant
     * `android.app.Notification.EXTRA_SUB_TEXT`; kept as a local literal so
     * this package stays free of Android framework types. Cross-repo
     * contract with the deliverers — do not change it casually.
     */
    const val LEGACY_SUBTEXT_KEY = "android.subText"

    /**
     * Lossless raw-string snapshot of the two protocol carriers. Nulls stay
     * null and blanks stay blank (nothing is defaulted, trimmed, or
     * validated here): whether a blank meta falls back to the legacy
     * subText is [StructuredDataParser]'s job, not this layer's.
     */
    data class Snapshot(val metaRaw: String?, val subTextRaw: String?)

    /** Reads exactly the two carrier keys from [lookup]; never touches other keys. */
    fun snapshot(lookup: (String) -> CharSequence?): Snapshot = Snapshot(
        metaRaw = lookup(NotificationTarget.META_EXTRA_KEY)?.toString(),
        subTextRaw = lookup(LEGACY_SUBTEXT_KEY)?.toString(),
    )

    /** Parses the snapshot with the shared §3.6 priority rules (worker thread only). */
    fun parse(snapshot: Snapshot): StructuredDataParser.ParseResult =
        StructuredDataParser.parse(snapshot.metaRaw, snapshot.subTextRaw)

    /**
     * The dedup identity a posted/removed callback derives from [snapshot]:
     * parse via the shared path, then [NotificationIdentity.identity].
     * Posted and removed both going through [parse] (and this helper) makes
     * their identities identical by construction — that is the whole point.
     */
    fun identity(
        key: String,
        postTime: Long,
        title: String?,
        text: String?,
        snapshot: Snapshot,
    ): String = NotificationIdentity.identity(
        key = key,
        postTime = postTime,
        title = title,
        text = text,
        structured = parse(snapshot).structured,
    )
}
