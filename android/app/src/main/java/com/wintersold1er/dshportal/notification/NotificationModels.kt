package com.wintersold1er.dshportal.notification

import org.json.JSONObject

/**
 * Structured payload of protocol v1 (docs/NOTIFICATIONS.md §3), carried by
 * the hidden `dsh.meta` notification extra (legacy deliverers: compact JSON
 * in `android.subText`).
 *
 * Optional fields (session/turn/reason/time/cwd) are only present when the sender
 * provided a non-empty value; empty/missing keys are normalized to null.
 * `turn` arrives as a JSON int for pure-ASCII-digit values or as a raw string
 * otherwise; it is always normalized to a decimal String here.
 */
data class StructuredData(
    val v: Int,
    val event: String,
    val session: String? = null,
    val turn: String? = null,
    val reason: String? = null,
    val time: String? = null,
    val cwd: String? = null,
) {
    /** RN bridge map: numbers are Doubles so WritableMap never truncates longs. */
    fun toMap(): Map<String, Any?> {
        val map = LinkedHashMap<String, Any?>()
        map["v"] = v.toDouble()
        map["event"] = event
        if (!session.isNullOrEmpty()) map["session"] = session
        if (!turn.isNullOrEmpty()) map["turn"] = turn
        if (!reason.isNullOrEmpty()) map["reason"] = reason
        if (!time.isNullOrEmpty()) map["time"] = time
        if (!cwd.isNullOrEmpty()) map["cwd"] = cwd
        return map
    }

    /** Storage encoding. Optional null fields are omitted (never written as empty strings). */
    fun toJson(): JSONObject {
        val obj = JSONObject()
        obj.put("v", v)
        obj.put("event", event)
        session?.let { obj.put("session", it) }
        turn?.let { obj.put("turn", it) }
        reason?.let { obj.put("reason", it) }
        time?.let { obj.put("time", it) }
        cwd?.let { obj.put("cwd", it) }
        return obj
    }

    companion object {
        /**
         * Parses an already-decoded JSON object (e.g. loaded from storage).
         * Mirrors the protocol v1 rules; returns null when the object is
         * malformed (unknown version or missing/invalid event).
         */
        fun fromJson(obj: JSONObject): StructuredData? {
            val v = obj.opt("v")
            if (v !is Number || v.toDouble() != 1.0) return null
            val event = obj.opt("event")
            if (event !is String || event.isEmpty()) return null
            return StructuredData(
                v = 1,
                event = event,
                session = nonEmptyString(obj, "session"),
                turn = turnAsString(obj),
                reason = nonEmptyString(obj, "reason"),
                time = nonEmptyString(obj, "time"),
                cwd = nonEmptyString(obj, "cwd"),
            )
        }

        internal fun nonEmptyString(obj: JSONObject, key: String): String? {
            val value = obj.opt(key)
            return if (value is String && value.isNotEmpty()) value else null
        }

        /** turn is a JSON int for digit-only values, a raw string otherwise; both map to String. */
        internal fun turnAsString(obj: JSONObject): String? {
            val value = obj.opt("turn")
            if (value is String && value.isNotEmpty()) return value
            if (value is Number) return value.toString()
            return null
        }
    }
}

/**
 * One queued DSH notification record. Field set is the fixed contract shared
 * with the JS side (see docs/NOTIFICATIONS.md and the bridge contract):
 *
 * id, key, packageName, channelId, notificationId, postTime, receivedAt,
 * title|null, text|null, bigText|null, structured|null, degradedReason|null
 */
data class NotificationRecord(
    val id: String,
    val key: String,
    val packageName: String,
    val channelId: String,
    val notificationId: Int,
    val postTime: Long,
    val receivedAt: Long,
    val title: String?,
    val text: String?,
    val bigText: String?,
    val structured: StructuredData?,
    val degradedReason: String?,
) {
    /** RN bridge map. Numbers are Doubles (JS `number`); nulls stay null. */
    fun toMap(): Map<String, Any?> = mapOf(
        "id" to id,
        "key" to key,
        "packageName" to packageName,
        "channelId" to channelId,
        "notificationId" to notificationId.toDouble(),
        "postTime" to postTime.toDouble(),
        "receivedAt" to receivedAt.toDouble(),
        "title" to title,
        "text" to text,
        "bigText" to bigText,
        "structured" to structured?.toMap(),
        "degradedReason" to degradedReason,
    )

    /** Storage encoding. */
    fun toJson(): JSONObject {
        val obj = JSONObject()
        obj.put("id", id)
        obj.put("key", key)
        obj.put("packageName", packageName)
        obj.put("channelId", channelId)
        obj.put("notificationId", notificationId.toLong())
        obj.put("postTime", postTime)
        obj.put("receivedAt", receivedAt)
        title?.let { obj.put("title", it) }
        text?.let { obj.put("text", it) }
        bigText?.let { obj.put("bigText", it) }
        structured?.let { obj.put("structured", it.toJson()) }
        degradedReason?.let { obj.put("degradedReason", it) }
        return obj
    }

    companion object {
        /**
         * Rebuilds a record from stored JSON. Core fields (id/key/packageName/
         * channelId/notificationId/postTime/receivedAt) must be present and of
         * the right type, otherwise the element is rejected (null) so the codec
         * can drop it. Optional fields tolerate wrong types by falling back to null.
         */
        fun fromJson(obj: JSONObject): NotificationRecord? {
            val id = obj.opt("id") as? String ?: return null
            if (id.isEmpty()) return null
            val key = obj.opt("key") as? String ?: return null
            if (key.isEmpty()) return null
            val packageName = obj.opt("packageName") as? String ?: return null
            val channelId = obj.opt("channelId") as? String ?: return null
            val notificationId = (obj.opt("notificationId") as? Number)?.toInt() ?: return null
            val postTime = (obj.opt("postTime") as? Number)?.toLong() ?: return null
            val receivedAt = (obj.opt("receivedAt") as? Number)?.toLong() ?: return null
            val title = obj.opt("title") as? String
            val text = obj.opt("text") as? String
            val bigText = obj.opt("bigText") as? String
            val degradedReason = obj.opt("degradedReason") as? String
            val structured = (obj.opt("structured") as? JSONObject)?.let { StructuredData.fromJson(it) }
            return NotificationRecord(
                id = id,
                key = key,
                packageName = packageName,
                channelId = channelId,
                notificationId = notificationId,
                postTime = postTime,
                receivedAt = receivedAt,
                title = title,
                text = text,
                bigText = bigText,
                structured = structured,
                degradedReason = degradedReason,
            )
        }
    }
}
