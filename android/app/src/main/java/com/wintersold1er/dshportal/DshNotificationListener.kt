package com.wintersold1er.dshportal

import android.app.Notification
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import com.wintersold1er.dshportal.notification.DedupTable
import com.wintersold1er.dshportal.notification.NotificationExtrasParser
import com.wintersold1er.dshportal.notification.NotificationEventBus
import com.wintersold1er.dshportal.notification.NotificationIdentity
import com.wintersold1er.dshportal.notification.NotificationRecord
import com.wintersold1er.dshportal.notification.NotificationStore
import com.wintersold1er.dshportal.notification.NotificationTarget
import com.wintersold1er.dshportal.notification.StructuredData
import java.util.concurrent.Executors

/**
 * NotificationListenerService that reads DSH-event notifications delivered as
 * THIS app (docs/NOTIFICATIONS.md). A granted listener sees every app's
 * notifications, so the very first thing both callbacks do is the strict
 * package + API-level + channel filter; anything else is dropped immediately
 * and never cached, logged, or forwarded.
 *
 * The structured protocol v1 arrives in the hidden module-written extra
 * [NotificationTarget.META_EXTRA_KEY] ("dsh.meta"); the visible subText is
 * plain human-readable text now (turn/reason/cwd, docs/NOTIFICATIONS.md
 * §2/§3.3 — session is NOT part of it) and only serves as a legacy JSON
 * fallback. Both callbacks extract their extras through the SAME
 * [NotificationExtrasParser] snapshot path, so a posted notification and
 * its AUTO_CANCEL removal always derive the same dedup identity.
 *
 * Callbacks arrive on the main thread: we only filter and cheaply extract the
 * extras there, then hand off to a single daemon worker thread that does JSON
 * parsing, dedup, persistence, and event dispatch. Persistence is independent
 * of React Native — the RN event is best-effort via [NotificationEventBus].
 */
class DshNotificationListener : NotificationListenerService() {

    companion object {
        private const val TAG = "DshNls"

        /** Single background worker: all parsing/persistence/emit happens here. */
        private val worker = Executors.newSingleThreadExecutor { r ->
            Thread(r, "DshNls-worker").apply { isDaemon = true }
        }

        /** Posted/removed share one bounded LRU identity table (process-wide). */
        private val dedup = DedupTable()
    }

    // ---- posted ----

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        try {
            if (sbn == null) return
            // Strict filter FIRST — never touch anything non-target.
            if (sbn.packageName != NotificationTarget.TARGET_PACKAGE) return
            if (Build.VERSION.SDK_INT < NotificationTarget.MIN_SDK_FOR_CHANNEL) return
            val channelId = sbn.notification?.channelId
            if (!NotificationTarget.isTarget(sbn.packageName, Build.VERSION.SDK_INT, channelId)) return

            // Cheap extraction on the main thread only (no parsing, no IO).
            val extras = sbn.notification?.extras
            val key = sbn.key
            val postTime = sbn.postTime
            val notificationId = sbn.id
            val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
            val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            val bigText = extras?.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
            // One shared snapshot read of the two protocol carriers (hidden
            // "dsh.meta" + legacy visible subText): cheap String reads on the
            // main thread, no parsing here. posted and removed use the exact
            // same extraction, so their identities are identical by
            // construction (docs/NOTIFICATIONS.md §6).
            val snapshot = NotificationExtrasParser.snapshot { k -> extras?.getCharSequence(k) }
            val receivedAt = System.currentTimeMillis()

            worker.execute {
                handlePosted(key, postTime, notificationId, title, text, bigText, snapshot, receivedAt)
            }
        } catch (t: Throwable) {
            // The service must never crash on a malformed callback.
            Log.w(TAG, "onNotificationPosted failed: " + t.javaClass.simpleName)
        }
    }

    private fun handlePosted(
        key: String,
        postTime: Long,
        notificationId: Int,
        title: String?,
        text: String?,
        bigText: String?,
        snapshot: NotificationExtrasParser.Snapshot,
        receivedAt: Long,
    ) {
        try {
            val parsed = NotificationExtrasParser.parse(snapshot)
            val structured = parsed.structured
            val identity = NotificationIdentity.identity(key, postTime, title, text, structured)

            // Duplicate delivery of the same event (re-enqueue / update): drop.
            // READ-ONLY check here — the identity is committed to the dedup
            // table only AFTER successful persistence (below), so a persistence
            // failure can never permanently suppress a retry of this event.
            if (dedup.isSeen(identity)) {
                logMeta(structured, "posted duplicate suppressed")
                return
            }

            val record = NotificationRecord(
                id = identity,
                key = key,
                packageName = NotificationTarget.TARGET_PACKAGE,
                channelId = NotificationTarget.CHANNEL_ID,
                notificationId = notificationId,
                postTime = postTime,
                receivedAt = receivedAt,
                title = title,
                text = text,
                bigText = bigText,
                structured = structured,
                degradedReason = parsed.degradedReason,
            )

            // Persist FIRST (works even with no RN instance running), then
            // commit the dedup identity, then notify. Ordering rationale:
            //  - NotificationStore.add is corruption-defensive (a damaged prefs
            //    value recovers to an empty list) and replaces same-id records,
            //    so re-delivery after a process restart cannot duplicate rows;
            //  - committing the identity only AFTER add() returns means a
            //    persistence exception leaves the identity UNMARKED — the
            //    outer catch logs it, the worker survives, and a later
            //    re-delivery is processed again (no event lost, no permanent
            //    suppression);
            //  - the single worker thread serializes posted/removed handling,
            //    so the isSeen-check → add → mark sequence cannot interleave
            //    with a duplicate delivery or a removal callback.
            NotificationStore.shared(applicationContext).add(record)
            dedup.markIfNew(identity)
            logMeta(structured, "posted")
            NotificationEventBus.emit(record)
        } catch (t: Throwable) {
            Log.w(TAG, "posted handling failed: " + t.javaClass.simpleName)
        }
    }

    // ---- removed ----

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        try {
            if (sbn == null) return
            // Same strict filter as posted.
            if (sbn.packageName != NotificationTarget.TARGET_PACKAGE) return
            if (Build.VERSION.SDK_INT < NotificationTarget.MIN_SDK_FOR_CHANNEL) return
            val channelId = sbn.notification?.channelId
            if (!NotificationTarget.isTarget(sbn.packageName, Build.VERSION.SDK_INT, channelId)) return

            val extras = sbn.notification?.extras
            val key = sbn.key
            val postTime = sbn.postTime
            val title = extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
            val text = extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()
            // Same shared snapshot path as posted: an AUTO_CANCEL removal must
            // derive the SAME identity as the original post, or dedup never
            // matches (docs/NOTIFICATIONS.md §6).
            val snapshot = NotificationExtrasParser.snapshot { k -> extras?.getCharSequence(k) }

            worker.execute {
                handleRemoved(key, postTime, title, text, snapshot)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "onNotificationRemoved failed: " + t.javaClass.simpleName)
        }
    }

    /**
     * Removal only participates in dedup: AUTO_CANCEL means the same identity as
     * the earlier posted callback. We must NOT create a record, NOT emit a
     * posted event, and NOT delete stored records. An unseen removed identity
     * (no matching posted) is ignored entirely.
     */
    private fun handleRemoved(
        key: String,
        postTime: Long,
        title: String?,
        text: String?,
        snapshot: NotificationExtrasParser.Snapshot,
    ) {
        try {
            val parsed = NotificationExtrasParser.parse(snapshot)
            val identity = NotificationIdentity.identity(key, postTime, title, text, parsed.structured)
            if (dedup.isSeen(identity)) {
                logMeta(parsed.structured, "removed known notification (dedup)")
            } else {
                Log.d(TAG, "removed without prior posted; ignoring")
            }
            // No store write, no event emit — by design.
        } catch (t: Throwable) {
            Log.w(TAG, "removed handling failed: " + t.javaClass.simpleName)
        }
    }

    // ---- privacy-safe logging ----

    /**
     * Logs ONLY the event name and (when it has the standard shape) the first
     * 17 chars of the session id — "session-" (8) + 9 chars, i.e. the first
     * UUID group of `session-<uuid>` such as "session-03d544f7-"; shorter
     * non-standard ids are logged without the session. Never the full
     * session, title, text, human-readable subText, the raw meta extra, or
     * cwd (docs/NOTIFICATIONS.md §6).
     */
    private fun logMeta(structured: StructuredData?, message: String) {
        val event = structured?.event ?: "(no structured data)"
        val prefix = structured?.session?.let { s ->
            if (s.startsWith("session-") && s.length >= 17) s.substring(0, 17) else null
        }
        if (prefix != null) {
            Log.d(TAG, "$message event=$event session=$prefix")
        } else {
            Log.d(TAG, "$message event=$event")
        }
    }
}
