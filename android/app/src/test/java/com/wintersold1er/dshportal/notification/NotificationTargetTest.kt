package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The strict first-line filter of the NLS callbacks: package + API level + channel.
 */
class NotificationTargetTest {

    @Test
    fun `target package on modern SDK with dsh_events channel is accepted`() {
        assertTrue(NotificationTarget.isTarget("com.wintersold1er.dshportal", 34, "dsh_events"))
        assertTrue(NotificationTarget.isTarget("com.wintersold1er.dshportal", 26, "dsh_events"))
    }

    @Test
    fun `other packages are rejected even with the right channel`() {
        assertFalse(NotificationTarget.isTarget("com.other.app", 34, "dsh_events"))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportalX", 34, "dsh_events"))
        assertFalse(NotificationTarget.isTarget(null, 34, "dsh_events"))
    }

    @Test
    fun `sdk below 26 is rejected (channelId does not exist)`() {
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 25, "dsh_events"))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 24, "dsh_events"))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 21, null))
    }

    @Test
    fun `other channels are rejected even for the target package`() {
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 34, "misc"))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 34, "dsh_events "))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 34, null))
        assertFalse(NotificationTarget.isTarget("com.wintersold1er.dshportal", 34, ""))
    }

    @Test
    fun `meta extra key is the exact module contract string`() {
        // Cross-repo contract with the ColorOS LSPosed module — see
        // docs/NOTIFICATIONS.md §2/§3. A typo here silently loses all
        // structured data on real devices.
        assertEquals("dsh.meta", NotificationTarget.META_EXTRA_KEY)
    }
}
