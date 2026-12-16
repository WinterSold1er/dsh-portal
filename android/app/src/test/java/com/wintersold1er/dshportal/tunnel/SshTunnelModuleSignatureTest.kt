package com.wintersold1er.dshportal.tunnel

import com.facebook.react.bridge.Promise
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Regression test: every @ReactMethod must end with a Promise parameter.
 *
 * React Native appends the Promise as the FINAL argument. A Promise in any other position
 * makes the bridge throw `AssertionError: Promise must be used as last parameter only`
 * (JavaMethodWrapper.buildArgumentExtractors) right at startup.
 */
class SshTunnelModuleSignatureTest {

    @Test
    fun `every ReactMethod ends with a Promise parameter`() {
        val promiseType = Promise::class.java
        val methods = SshTunnelModule::class.java.methods.filter { m ->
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
}
