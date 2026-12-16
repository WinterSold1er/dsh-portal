package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Blob construction/parsing/fingerprint behavior. */
class HostKeyInfosTest {

    private fun makeBlob(algorithm: String, tail: ByteArray = byteArrayOf(0x01, 0x02, 0x03)): ByteArray {
        val algoBytes = algorithm.toByteArray(Charsets.UTF_8)
        val blob = ByteArray(4 + algoBytes.size + tail.size)
        blob[0] = (algoBytes.size ushr 24).toByte()
        blob[1] = (algoBytes.size ushr 16).toByte()
        blob[2] = (algoBytes.size ushr 8).toByte()
        blob[3] = algoBytes.size.toByte()
        System.arraycopy(algoBytes, 0, blob, 4, algoBytes.size)
        System.arraycopy(tail, 0, blob, 4 + algoBytes.size, tail.size)
        return blob
    }

    @Test
    fun `parses ssh-rsa algorithm from blob`() {
        assertEquals("ssh-rsa", HostKeyInfos.parseAlgorithmFromPublicKeyBlob(makeBlob("ssh-rsa")))
    }

    @Test
    fun `parses ssh-ed25519 algorithm from blob`() {
        assertEquals(
            "ssh-ed25519",
            HostKeyInfos.parseAlgorithmFromPublicKeyBlob(makeBlob("ssh-ed25519")),
        )
    }

    @Test
    fun `parses ecdsa-sha2-nistp256 algorithm from blob`() {
        assertEquals(
            "ecdsa-sha2-nistp256",
            HostKeyInfos.parseAlgorithmFromPublicKeyBlob(makeBlob("ecdsa-sha2-nistp256")),
        )
    }

    @Test
    fun `parses unknown on empty blob`() {
        assertEquals("unknown", HostKeyInfos.parseAlgorithmFromPublicKeyBlob(ByteArray(0)))
    }

    @Test
    fun `parses unknown on truncated blob`() {
        // 4-byte length claims 20 bytes, but only 3 bytes follow.
        val blob = byteArrayOf(0, 0, 0, 20, 1, 2, 3)
        assertEquals("unknown", HostKeyInfos.parseAlgorithmFromPublicKeyBlob(blob))
    }

    @Test
    fun `base64Of round-trips through decode`() {
        val blob = makeBlob("ssh-rsa")
        assertEquals(
            blob.toList(),
            Base64Util.decode(HostKeyInfos.base64Of(blob)).toList(),
        )
    }

    @Test
    fun `fingerprint has OpenSSH SHA256 format`() {
        val fingerprint = HostKeyInfos.fingerprintOf(makeBlob("ssh-rsa"))
        assertTrue(fingerprint.startsWith("SHA256:"))
        val tail = fingerprint.removePrefix("SHA256:")
        assertTrue("=" !in tail)
        // Tail is base64 of a 32-byte SHA-256 digest: 32 bytes -> 43 chars (without padding).
        assertEquals(43, tail.length)
    }

    @Test
    fun `fingerprint is stable and differs for different keys`() {
        val fingerprint = HostKeyInfos.fingerprintOf(makeBlob("ssh-rsa"))
        assertEquals(fingerprint, HostKeyInfos.fingerprintOf(makeBlob("ssh-rsa")))

        val differentBlob = makeBlob("ssh-rsa", byteArrayOf(-0x56, -0x45, -0x34))
        assertNotEquals(fingerprint, HostKeyInfos.fingerprintOf(differentBlob))
    }

    @Test
    fun `fingerprintOfBase64 matches fingerprintOf of decoded bytes`() {
        val blob = makeBlob("ssh-ed25519")
        assertEquals(
            HostKeyInfos.fingerprintOf(blob),
            HostKeyInfos.fingerprintOfBase64(HostKeyInfos.base64Of(blob)),
        )
    }
}
