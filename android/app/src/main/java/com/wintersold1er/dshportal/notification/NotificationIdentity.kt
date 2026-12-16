package com.wintersold1er.dshportal.notification

/**
 * Dedup identity for a posted/removed notification pair (docs/NOTIFICATIONS.md §6).
 *
 * The same identity must be produced by `onNotificationPosted` and the matching
 * `onNotificationRemoved` (AUTO_CANCEL), so pure functions only — unit-testable.
 *
 *  - structured valid: key \u0001 session \u0001 turn \u0001 event \u0001 time
 *  - degraded/none:    key \u0001 postTime \u0001 title \u0001 text
 */
object NotificationIdentity {

    const val SEPARATOR = "\u0001"

    fun identity(
        key: String,
        postTime: Long,
        title: String?,
        text: String?,
        structured: StructuredData? = null,
    ): String {
        return if (structured != null) {
            listOf(
                key,
                structured.session ?: "",
                structured.turn ?: "",
                structured.event,
                structured.time ?: "",
            ).joinToString(SEPARATOR)
        } else {
            listOf(
                key,
                postTime.toString(),
                title ?: "",
                text ?: "",
            ).joinToString(SEPARATOR)
        }
    }
}

/**
 * Bounded, thread-safe LRU set of seen identities, shared by posted and removed
 * callbacks. Backed by an access-ordered LinkedHashMap; evicts the least recently
 * used entry once the capacity is exceeded, so memory stays bounded (256 entries
 * by default) even if the delivery pipeline misbehaves.
 */
class DedupTable(private val capacity: Int = 256) {

    init {
        require(capacity > 0) { "capacity must be positive" }
    }

    private val seen = object : LinkedHashMap<String, Boolean>(16, 0.75f, true) {}

    /** Returns true when [id] was new (and is now recorded); false when already seen. */
    @Synchronized
    fun markIfNew(id: String): Boolean {
        // get() (not containsKey) refreshes the access order for LRU eviction.
        if (seen.get(id) != null) return false
        seen[id] = true
        if (seen.size > capacity) {
            val oldest = seen.keys.iterator()
            if (oldest.hasNext()) {
                oldest.next()
                oldest.remove()
            }
        }
        return true
    }

    /** Read-only check (used by onNotificationRemoved): does not insert anything. */
    @Synchronized
    fun isSeen(id: String): Boolean = seen.get(id) != null

    @Synchronized
    fun size(): Int = seen.size
}