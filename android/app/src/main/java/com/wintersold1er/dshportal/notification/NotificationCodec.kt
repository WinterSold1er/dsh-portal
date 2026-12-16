package com.wintersold1er.dshportal.notification

import org.json.JSONArray
import org.json.JSONObject

/**
 * Pure encode/decode of the persisted notification queue (JSON array string).
 * Kept free of Android dependencies so it is unit-testable on the JVM.
 *
 * Decode is deliberately tolerant: corrupt text, non-array JSON, or malformed
 * elements never throw — they degrade to an empty list / dropped element so a
 * damaged prefs file can never crash the app.
 */
object NotificationCodec {

    /** Keeps the newest [max] records (list is newest-first). Pure — JVM-testable. */
    fun cap(records: List<NotificationRecord>, max: Int): List<NotificationRecord> {
        require(max > 0) { "max must be positive" }
        return if (records.size > max) records.subList(0, max).toList() else records
    }

    /**
     * Merges [record] into [existing] (newest-first) and caps to [max]. Pure —
     * JVM-testable; used by [NotificationStore.add] so the merge/dedup rules
     * are unit-testable without SharedPreferences.
     *
     * Id dedup: the in-memory dedup table is process-scoped and resets on
     * restart, so a re-delivered identity (e.g. the same notification updated
     * after a process restart) must NOT append a duplicate row. Every stored
     * row with the same [NotificationRecord.id] is dropped (files written
     * before id-dedup existed may already contain duplicates) and the incoming
     * record takes the FIRST matching row's slot — the event keeps its
     * chronological position instead of jumping above newer records. A brand
     * new record is prepended (newest first).
     */
    fun mergeNewest(
        record: NotificationRecord,
        existing: List<NotificationRecord>,
        max: Int,
    ): List<NotificationRecord> {
        require(max > 0) { "max must be positive" }
        val firstMatch = existing.indexOfFirst { it.id == record.id }
        val merged = ArrayList<NotificationRecord>(existing.size + 1)
        for ((index, r) in existing.withIndex()) {
            if (firstMatch >= 0 && index == firstMatch) {
                merged.add(record) // refreshed record occupies the event's original slot
            }
            if (r.id != record.id) merged.add(r) // keep non-matching rows; drop all matches
        }
        if (firstMatch < 0) merged.add(0, record) // brand-new record: newest first
        return cap(merged, max)
    }

    fun encode(records: List<NotificationRecord>): String {
        val array = JSONArray()
        for (record in records) {
            array.put(record.toJson())
        }
        return array.toString()
    }

    fun decode(json: String?): List<NotificationRecord> {
        if (json.isNullOrBlank()) return emptyList()
        val array = try {
            JSONArray(json)
        } catch (t: Throwable) {
            return emptyList()
        }
        val out = ArrayList<NotificationRecord>(array.length())
        for (i in 0 until array.length()) {
            val element = try {
                array.opt(i)
            } catch (t: Throwable) {
                continue
            }
            if (element !is JSONObject) continue
            val record = try {
                NotificationRecord.fromJson(element)
            } catch (t: Throwable) {
                null
            }
            if (record != null) out.add(record)
        }
        return out
    }
}