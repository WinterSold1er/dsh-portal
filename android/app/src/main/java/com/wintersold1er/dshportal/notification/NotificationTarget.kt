package com.wintersold1er.dshportal.notification

/**
 * Strict target filter applied as the FIRST check of every NLS callback
 * (docs/NOTIFICATIONS.md §4.3/§6): a granted notification listener sees every
 * app's notifications, so anything not exactly this package + this channel must
 * be dropped immediately — never cached, logged, or forwarded.
 *
 * `channelId` is an API-26 field while the app's minSdk is 24, hence the SDK gate.
 */
object NotificationTarget {

    const val TARGET_PACKAGE = "com.wintersold1er.dshportal"
    const val CHANNEL_ID = "dsh_events"
    const val MIN_SDK_FOR_CHANNEL = 26

    /**
     * Hidden custom notification extra written by the ColorOS LSPosed module,
     * carrying the structured protocol v1 JSON (docs/NOTIFICATIONS.md §2/§3).
     * The system never displays it; the NLS reads it on the main thread and
     * hands it to the worker for parsing. The key string is a cross-repo
     * contract with the module — do not change it casually.
     */
    const val META_EXTRA_KEY = "dsh.meta"

    fun isTarget(packageName: String?, sdkInt: Int, channelId: String?): Boolean =
        packageName == TARGET_PACKAGE &&
            sdkInt >= MIN_SDK_FOR_CHANNEL &&
            channelId == CHANNEL_ID
}
