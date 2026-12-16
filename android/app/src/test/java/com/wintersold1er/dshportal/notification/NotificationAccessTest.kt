package com.wintersold1er.dshportal.notification

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Matcher for Settings.Secure "enabled_notification_listeners": exact package
 * match, full/abbreviated component forms, multi-component lists, and
 * null/empty/malformed handling.
 */
class NotificationAccessTest {

    @Test
    fun `full component form matches`() {
        assertTrue(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal/com.wintersold1er.dshportal.DshNotificationListener",
            )
        )
    }

    @Test
    fun `abbreviated dot-class form matches`() {
        assertTrue(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal/.DshNotificationListener",
            )
        )
    }

    @Test
    fun `simple class name form matches`() {
        assertTrue(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal/DshNotificationListener",
            )
        )
    }

    @Test
    fun `multi-component list matches when our component is present`() {
        assertTrue(
            NotificationAccess.isListenerGranted(
                "com.other.app/.OtherListener:" +
                    "com.wintersold1er.dshportal/.DshNotificationListener:" +
                    "com.yet.another/.Listener",
            )
        )
        assertTrue(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal/.DshNotificationListener:com.other.app/.OtherListener",
            )
        )
    }

    @Test
    fun `similar package names must not match - exact equality only`() {
        assertFalse(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportalX/com.wintersold1er.dshportal.DshNotificationListener",
            )
        )
        assertFalse(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal2/.DshNotificationListener",
            )
        )
        assertFalse(
            NotificationAccess.isListenerGranted(
                "xcom.wintersold1er.dshportal/.DshNotificationListener",
            )
        )
        assertFalse(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshprotal/.DshNotificationListener", // typo
            )
        )
    }

    @Test
    fun `our package with a different class does not match`() {
        assertFalse(
            NotificationAccess.isListenerGranted(
                "com.wintersold1er.dshportal/com.wintersold1er.dshportal.OtherService",
            )
        )
        assertFalse(
            NotificationAccess.isListenerGranted("com.wintersold1er.dshportal/.MainActivity"),
        )
    }

    @Test
    fun `null empty and whitespace input is not granted`() {
        assertFalse(NotificationAccess.isListenerGranted(null))
        assertFalse(NotificationAccess.isListenerGranted(""))
        assertFalse(NotificationAccess.isListenerGranted("   "))
    }

    @Test
    fun `malformed entries without a separator never match`() {
        assertFalse(NotificationAccess.isListenerGranted("com.wintersold1er.dshportal"))
        assertFalse(NotificationAccess.isListenerGranted("/.DshNotificationListener"))
        assertFalse(NotificationAccess.isListenerGranted("nocolonhere"))
        assertFalse(NotificationAccess.isListenerGranted(":"))
    }

    @Test
    fun `list without our component is not granted`() {
        assertFalse(
            NotificationAccess.isListenerGranted("com.other.app/.OtherListener:com.yet/.Listener"),
        )
    }
}