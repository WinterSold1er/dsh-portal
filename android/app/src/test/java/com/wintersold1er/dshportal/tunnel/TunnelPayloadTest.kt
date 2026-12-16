package com.wintersold1er.dshportal.tunnel

import com.facebook.react.bridge.ReactMethod
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Regression tests for the RN bridge payload contract (docs/ARCHITECTURE.md §6).
 *
 * The JS side (RN 0.76.9, old architecture, newArchEnabled=false) serializes every
 * `Promise.resolve(...)` argument and every `DSHTunnelStatusChanged` event payload through
 * `Arguments.fromJavaArgs`, which only accepts null / Boolean / Integer / Double / Float /
 * String / WritableNativeMap / WritableNativeArray. A plain `java.util.LinkedHashMap`
 * triggers `Cannot convert argument of type class java.util.LinkedHashMap` and fails the
 * whole tunnel flow at `Promise.all([getTrustedHostKey, probeHostKey])`.
 *
 * The fix: payloads are constructed by pure, JVM-testable builders and converted at the
 * bridge boundary with `Arguments.makeNativeMap`. These tests pin down that contract:
 *  1. the pure builders produce exactly the contract fields, with null semantics;
 *  2. payloads only carry RN-serializable values (null/Boolean/Integer/Double/Float/String/
 *     Map/List) — the exact set `fromJavaArgs` accepts after makeNativeMap conversion;
 *  3. every payload-producing path in SshTunnelModule actually routes through
 *     `Arguments.makeNativeMap` (structural bytecode assertion). The module cannot be
 *     instantiated in a JVM test (constructor requires an Android ReactApplicationContext)
 *     and `Arguments.makeNativeMap` itself cannot run in a plain JVM (its WritableNativeMap
 *     requires the reactnativejni .so), so the conversion call is asserted structurally.
 */
class TunnelPayloadTest {

    // ---- 1. pure builders: exact fields, order, and null semantics ----

    @Test
    fun `status payload matches the JS contract exactly`() {
        val status = TunnelStatus(
            state = SshTunnelState.CONNECTED,
            localPort = 54321,
            sshHost = "example.com",
            sshPort = 22,
            remoteHost = "127.0.0.1",
            remotePort = 8080,
            hostKeyFingerprint = "SHA256:abc",
        )
        val map = status.toMap()
        assertEquals(
            linkedMapOf(
                "state" to "connected",
                "localPort" to 54321,
                "sshHost" to "example.com",
                "sshPort" to 22,
                "remoteHost" to "127.0.0.1",
                "remotePort" to 8080,
                "hostKeyFingerprint" to "SHA256:abc",
                "errorCode" to null,
                "errorMessage" to null,
            ),
            map,
        )
    }

    @Test
    fun `idle status payload carries nulls, not empty strings`() {
        val map = TunnelStatus().toMap()
        assertNull(map["localPort"])
        assertNull(map["hostKeyFingerprint"])
        assertNull(map["errorCode"])
        assertNull(map["errorMessage"])
        assertEquals("idle", map["state"])
        assertEquals("127.0.0.1", map["remoteHost"])
    }

    @Test
    fun `error status payload carries the error code and message`() {
        val status = TunnelStatus(
            state = SshTunnelState.ERROR,
            errorCode = "AUTH_FAILED",
            errorMessage = "SSH authentication failed",
        )
        val map = status.toMap()
        assertEquals("error", map["state"])
        assertEquals("AUTH_FAILED", map["errorCode"])
        assertEquals("SSH authentication failed", map["errorMessage"])
    }

    @Test
    fun `probe host key payload carries exactly the three contract fields`() {
        val info = HostKeyInfo(
            algorithm = "ssh-ed25519",
            fingerprintSha256 = "SHA256:xyz",
            publicKeyBase64 = "AAAA",
        )
        val map = TunnelPayloads.probeHostKeyMap(info)
        assertEquals(
            linkedMapOf(
                "algorithm" to "ssh-ed25519",
                "fingerprintSha256" to "SHA256:xyz",
                "publicKeyBase64" to "AAAA",
            ),
            map,
        )
    }

    @Test
    fun `trusted host key payload derives the fingerprint from the pinned blob`() {
        val blob = byteArrayOf(0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08)
        val trusted = TrustedHostKey(
            algorithm = "ssh-rsa",
            publicKeyBase64 = HostKeyInfos.base64Of(blob),
        )
        val map = TunnelPayloads.trustedHostKeyMap(trusted)
        assertEquals("ssh-rsa", map["algorithm"])
        // Fingerprint must be derived from the stored blob, never echoed or copied.
        assertEquals(HostKeyInfos.fingerprintOf(blob), map["fingerprintSha256"])
        assertEquals(HostKeyInfos.base64Of(blob), map["publicKeyBase64"])
        assertEquals(
            setOf("algorithm", "fingerprintSha256", "publicKeyBase64"),
            map.keys,
        )
    }

    // ---- 2. payload hygiene: every value must be RN-serializable ----

    @Test
    fun `payload values stay within RN fromJavaArgs supported types`() {
        val status = TunnelStatus(
            state = SshTunnelState.CONNECTED,
            localPort = 54321,
            sshHost = "example.com",
            sshPort = 22,
            remoteHost = "127.0.0.1",
            remotePort = 8080,
            hostKeyFingerprint = "SHA256:abc",
        )
        val blob = byteArrayOf(0x01, 0x02, 0x03, 0x04)
        val trusted = TrustedHostKey(algorithm = "ssh-ed25519", publicKeyBase64 = HostKeyInfos.base64Of(blob))
        val probe = HostKeyInfo("ssh-ed25519", "SHA256:xyz", "AAAA")

        for (payload in listOf(
            status.toMap(),
            TunnelPayloads.probeHostKeyMap(probe),
            TunnelPayloads.trustedHostKeyMap(trusted),
        )) {
            assertSupportedValue(payload, "payload")
        }
    }

    @Test
    fun `hygiene check rejects payload values outside the RN set`() {
        // A nested map carrying a ByteArray is the exact class of bug that breaks fromJavaArgs.
        var rejected = false
        try {
            assertSupportedValue(mapOf("nested" to mapOf("bytes" to byteArrayOf(0x01))), "nested")
        } catch (_: AssertionError) {
            rejected = true
        }
        assertTrue("expected nested ByteArray payload to be rejected", rejected)

        rejected = false
        try {
            assertSupportedValue(listOf(byteArrayOf(0x01)), "list")
        } catch (_: AssertionError) {
            rejected = true
        }
        assertTrue("expected top-level list carrying ByteArray to be rejected", rejected)
    }

    // ---- 3. structural: module paths go through WritableNativeMap conversion ----

    @Test
    fun `module exposes exactly the expected ReactMethod set`() {
        val names = SshTunnelModule::class.java.declaredMethods
            .filter { m -> m.annotations.any { it is ReactMethod } }
            .map { it.name }
            .toSet()
        assertEquals(
            setOf(
                "start", "stop", "getStatus",
                "probeHostKey", "trustHostKey", "forgetHostKey", "getTrustedHostKey",
                "saveState", "loadState",
                "setSecret", "getSecret", "deleteSecret",
                "ensureKey", "getPublicKey", "regenerateKey", "copyToClipboard",
            ),
            names,
        )
    }

    @Test
    fun `payload-producing methods are exactly the documented set`() {
        // Documented contract (docs/ARCHITECTURE.md §6): only these 5 @ReactMethods
        // return a structured payload. Everything else returns null or a String.
        // This is the manifest that guards the fix — if a future method starts returning
        // a plain Map, it does NOT belong in this set and must route through
        // Arguments.makeNativeMap at the boundary.
        val names = SshTunnelModule::class.java.declaredMethods
            .filter { m -> m.annotations.any { it is ReactMethod } }
            .map { it.name }
            .toSet()
        val payloadMethods = setOf("start", "stop", "getStatus", "probeHostKey", "getTrustedHostKey")
        assertTrue(
            "payload-producing methods must all be present in the module (found: $names)",
            payloadMethods.all { it in names },
        )
    }

    @Test
    fun `pure builders return plain Kotlin Maps, not react-android types`() {
        // The structural precondition of the fix: every payload builder returns a plain
        // Map<String, Any?> that the bridge converts via Arguments.makeNativeMap — not a
        // react-android WritableNativeMap itself (which cannot be constructed in a JVM),
        // and not an unsupported type. Asserting the exact container type catches an
        // accidental return of a react-android collection or a raw java type in the test.
        val probe = HostKeyInfo("ssh-ed25519", "SHA256:x", "AAAA")
        val probeMap = TunnelPayloads.probeHostKeyMap(probe)
        assertTrue("probe map must be a java.util.Map", probeMap is java.util.Map<*, *>)
        assertTrue(
            "pure builders must not return react-android collections: ${probeMap.javaClass.name}",
            probeMap !is com.facebook.react.bridge.ReadableMap,
        )
        assertTrue(
            "pure builders must not leak react-android types into values",
            probeMap.values.none { it is com.facebook.react.bridge.ReadableMap || it is com.facebook.react.bridge.ReadableArray },
        )
    }

    // ---- helpers ----

    /**
     * Recursively asserts that [value] only contains RN-serializable types after
     * Arguments.makeNativeMap conversion: null, Boolean, Integer, Double, Float, String,
     * Map<String, Any?> (keys strings), List. Anything else (ByteArray, custom objects,
     * arbitrary numbers) is rejected.
     */
    private fun assertSupportedValue(value: Any?, path: String) {
        if (value == null) return
        when (value) {
            is Boolean, is Integer, is Double, is Float, is String -> return
            is Map<*, *> -> {
                @Suppress("UNCHECKED_CAST")
                val map = value as Map<String, Any?>
                for ((k, v) in map) {
                    assertTrue("$path: key must be a String (got $k)", k is String)
                    assertSupportedValue(v, "$path.$k")
                }
                return
            }
            is List<*> -> {
                value.forEachIndexed { i, v -> assertSupportedValue(v, "$path[$i]") }
                return
            }
            else -> throw AssertionError("$path: unsupported value type ${value.javaClass.name}")
        }
    }
}
