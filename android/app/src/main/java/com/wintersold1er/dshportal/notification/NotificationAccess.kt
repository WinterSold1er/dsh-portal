package com.wintersold1er.dshportal.notification

/**
 * Pure matcher for Settings.Secure "enabled_notification_listeners"
 * (docs/NOTIFICATIONS.md §4.2). The flat string is a ':'-separated list of
 * flattened components, e.g.
 * `com.other.app/.OtherListener:com.wintersold1er.dshportal/.DshNotificationListener`.
 *
 * The package part must match EXACTLY (no substring/contains matching, so
 * `com.wintersold1er.dshportalX` or `com.wintersold1er.dshportal2` never match),
 * and the component must be our listener class in either form:
 * `pkg/full.Class` or the abbreviated `pkg/.Class`.
 */
object NotificationAccess {

    const val LISTENER_PACKAGE = "com.wintersold1er.dshportal"
    const val LISTENER_CLASS = "com.wintersold1er.dshportal.DshNotificationListener"

    fun isListenerGranted(flat: String?): Boolean {
        if (flat.isNullOrBlank()) return false
        return flat.split(':').any { entry -> isOurListenerEntry(entry) }
    }

    private fun isOurListenerEntry(entry: String): Boolean {
        val slash = entry.indexOf('/')
        if (slash <= 0) return false // no '/' or empty package: malformed, ignore
        val pkg = entry.substring(0, slash)
        if (pkg != LISTENER_PACKAGE) return false
        val cls = entry.substring(slash + 1)
        val normalized = when {
            cls.startsWith(".") -> LISTENER_PACKAGE + cls // "pkg/.Class" shorthand
            cls == "DshNotificationListener" -> LISTENER_CLASS
            else -> cls
        }
        return normalized == LISTENER_CLASS
    }
}