package com.wintersold1er.dshportal.notification

import android.content.Context
import android.content.SharedPreferences
import android.util.Log

/**
 * Persistent queue of DSH notification records: a single SharedPreferences file
 * holding one JSON-array string, newest first, capped at [MAX_RECORDS].
 *
 * All operations are synchronized so the listener worker thread and the RN
 * bridge can touch the store concurrently. Encoding/decoding lives in
 * [NotificationCodec] (pure, JVM-testable); corrupt stored data decodes to an
 * empty list instead of crashing.
 *
 * Robustness contract against a damaged prefs file: SharedPreferences'
 * getString throws ClassCastException when RECORDS_KEY holds a wrong-typed
 * value, so [decodeStored] catches any RuntimeException, drops the damaged
 * key (best effort) and recovers from an empty list — reads, adds and clears
 * all survive file corruption and never crash the caller. A genuine write
 * failure (not caused by corruption) is deliberately allowed to propagate so
 * the listener skips committing the dedup identity for that record and a
 * later re-delivery can retry persistence.
 */
class NotificationStore private constructor(private val prefs: SharedPreferences) {

    companion object {
        const val PREFS_NAME = "dsh_portal_notifications.v1"
        const val RECORDS_KEY = "records"
        const val MAX_RECORDS = 50
        private const val TAG = "DshNotifStore"

        @Volatile
        private var instance: NotificationStore? = null

        /** Process-wide singleton (listener service + RN module share one store). */
        fun shared(context: Context): NotificationStore =
            instance ?: synchronized(this) {
                instance ?: NotificationStore(
                    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
                ).also { instance = it }
            }
    }

    private val lock = Any()

    /**
     * Records [record] newest-first, replacing any stored row with the same id
     * (see [NotificationCodec.mergeNewest]), truncated to [MAX_RECORDS],
     * persisted. Corrupt stored data never throws (decodes to empty and the
     * damaged key is dropped); a genuine write failure propagates so the
     * caller knows persistence did not happen.
     */
    fun add(record: NotificationRecord) {
        synchronized(lock) {
            val merged = NotificationCodec.mergeNewest(record, decodeStored(), MAX_RECORDS)
            // The write path is not damaged by a corrupt file (corruption is
            // handled by the defensive read above); if putString/apply still
            // fails unexpectedly we let it propagate — the listener then skips
            // the dedup commit for this identity so a re-delivery retries.
            prefs.edit().putString(RECORDS_KEY, NotificationCodec.encode(merged)).apply()
        }
    }

    /** All stored records, newest first. Never throws (corrupt data → empty list). */
    fun getAll(): List<NotificationRecord> = synchronized(lock) { decodeStored() }

    /** Empties the persistent queue. remove/apply cannot be damaged by corrupt content. */
    fun clear() {
        synchronized(lock) {
            prefs.edit().remove(RECORDS_KEY).apply()
        }
    }

    /**
     * Defensive read of the stored JSON. getString throws ClassCastException
     * when the key holds a non-String value (damaged file); any RuntimeException
     * here recovers to an empty list after dropping the damaged key, so a corrupt
     * file can never crash read/add/clear.
     */
    private fun decodeStored(): List<NotificationRecord> {
        val raw = try {
            prefs.getString(RECORDS_KEY, null)
        } catch (t: RuntimeException) {
            Log.w(TAG, "stored records unreadable (${t.javaClass.simpleName}); recovering from empty list")
            try {
                prefs.edit().remove(RECORDS_KEY).apply() // drop the damaged key so later adds start clean
            } catch (inner: RuntimeException) {
                // Best effort: even if the key cannot be dropped now, decoding
                // empty keeps every operation alive; the next add overwrites it.
                Log.w(TAG, "could not drop damaged key (${inner.javaClass.simpleName})")
            }
            return emptyList()
        }
        return NotificationCodec.decode(raw)
    }
}