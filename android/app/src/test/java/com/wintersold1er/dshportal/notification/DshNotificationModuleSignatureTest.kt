package com.wintersold1er.dshportal.notification

import com.facebook.react.bridge.Promise
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Regression test (mirrors SshTunnelModuleSignatureTest): every @ReactMethod
 * must end with a Promise parameter — React Native appends the Promise as the
 * FINAL argument, and a Promise anywhere else makes the bridge throw at startup.
 */
class DshNotificationModuleSignatureTest {

    @Test
    fun `every ReactMethod ends with a Promise parameter`() {
        val promiseType = Promise::class.java
        val methods = DshNotificationModule::class.java.methods.filter { m ->
            m.annotations.any { it is com.facebook.react.bridge.ReactMethod }
        }
        assertTrue("expected ReactMethod-annotated methods", methods.isNotEmpty())

        for (m in methods) {
            val params = m.parameterTypes
            assertTrue(
                "method ${m.name}: last parameter must be Promise (got ${params.toList()})",
                params.lastOrNull() == promiseType,
            )
            val promiseCount = params.count { it == promiseType }
            assertTrue(
                "method ${m.name}: Promise must appear exactly once",
                promiseCount == 1,
            )
        }
    }

    @Test
    fun `module exposes exactly the four contract methods`() {
        val names = DshNotificationModule::class.java.methods
            .filter { m -> m.annotations.any { it is com.facebook.react.bridge.ReactMethod } }
            .map { it.name }
            .toSet()
        assertEquals(
            setOf("isListenerGranted", "openListenerSettings", "getNotifications", "clearNotifications"),
            names,
        )
    }

    @Test
    fun `module name and event name follow the contract`() {
        assertEquals("DSHNotifications", DshNotificationModule.NAME)
        assertEquals("DSHNotificationPosted", DshNotificationModule.EVENT_NOTIFICATION_POSTED)
    }
}