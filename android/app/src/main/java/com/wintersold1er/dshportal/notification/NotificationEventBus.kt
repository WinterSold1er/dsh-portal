package com.wintersold1er.dshportal.notification

import java.util.concurrent.CopyOnWriteArrayList

/**
 * Process-wide bus connecting the notification listener (producer) to the RN
 * module (consumer). The module registers in `initialize()` and unregisters in
 * `invalidate()`. Persistence happens independently in [NotificationStore] —
 * the bus only forwards to an optionally-attached RN instance, and a throwing
 * listener must never break the delivery pipeline.
 */
object NotificationEventBus {

    private val listeners = CopyOnWriteArrayList<(NotificationRecord) -> Unit>()

    fun addListener(listener: (NotificationRecord) -> Unit) {
        listeners.add(listener)
    }

    fun removeListener(listener: (NotificationRecord) -> Unit) {
        listeners.remove(listener)
    }

    fun emit(record: NotificationRecord) {
        for (listener in listeners) {
            try {
                listener(record)
            } catch (_: Throwable) {
                // A failing consumer must never crash the listener pipeline.
            }
        }
    }
}