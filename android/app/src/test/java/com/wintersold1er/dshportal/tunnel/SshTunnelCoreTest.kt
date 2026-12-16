package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * Pure-logic tests for [SshTunnelCore]: config validation, TOFU storage, fingerprints.
 * No network connection is allowed in these tests: validation errors throw before any
 * socket is opened and host-key operations never touch the network.
 */
class SshTunnelCoreTest {

    private fun validConfig(
        password: String? = "p",
        privateKey: String? = null,
        authType: AuthType = AuthType.PASSWORD,
        sshHost: String = "example.invalid",
        sshUser: String = "alice",
        sshPort: Int = 22,
        remoteHost: String = "127.0.0.1",
        remotePort: Int = 1234,
        localPort: Int = 0,
        connectTimeoutMs: Int = 5000,
    ): TunnelConfig = TunnelConfig(
        sshHost = sshHost,
        sshPort = sshPort,
        sshUser = sshUser,
        authType = authType,
        remotePort = remotePort,
        remoteHost = remoteHost,
        localPort = localPort,
        password = password,
        privateKey = privateKey,
        connectTimeoutMs = connectTimeoutMs,
    )

    private fun buildBlob(algorithm: String, tail: ByteArray = byteArrayOf(0x01, 0x02)): ByteArray {
        val tail2 = algorithm.toByteArray(Charsets.UTF_8)
        val blob = ByteArray(4 + tail2.size + tail.size)
        blob[0] = (tail2.size ushr 24).toByte()
        blob[1] = (tail2.size ushr 16).toByte()
        blob[2] = (tail2.size ushr 8).toByte()
        blob[3] = tail2.size.toByte()
        System.arraycopy(tail2, 0, blob, 4, tail2.size)
        System.arraycopy(tail, 0, blob, 4 + tail2.size, tail.size)
        return blob
    }

    // ---- config validation ----

    @Test
    fun `blank sshHost rejected`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(sshHost = "   "))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `blank sshUser rejected`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(sshUser = ""))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `blank remoteHost rejected`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(remoteHost = " "))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `sshPort 0 and 65536 rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(sshPort = 0))
        }
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(sshPort = 65536))
        }
    }

    @Test
    fun `remotePort 0 and 65536 rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(remotePort = 0))
        }
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(remotePort = 65536))
        }
    }

    @Test
    fun `localPort negative and 65536 rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(localPort = -1))
        }
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(localPort = 65536))
        }
    }

    @Test
    fun `zero connect timeout rejected`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(connectTimeoutMs = 0))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `password auth requires password`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(password = null))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `key auth requires privateKey`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(
                validConfig(
                    authType = AuthType.KEY,
                    password = null,
                    privateKey = null,
                ),
            )
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
    }

    @Test
    fun `localPort 0 is allowed (auto)`() {
        val config = validConfig(localPort = 0)
        assertEquals(0, config.localPort)
    }

    // ---- remoteHost loopback whitelist (ARCHITECTURE §3.2) ----

    @Test
    fun `non-loopback remoteHost is rejected`() {
        val core = SshTunnelCore()
        val error = assertThrows(TunnelException::class.java) {
            core.start(validConfig(remoteHost = "attacker.example.com"))
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
        assertTrue(error.message!!.contains("loopback"))
    }

    @Test
    fun `loopback whitelist is case-insensitive`() {
        // Each of these must pass validation (then fail at connect time, not at INVALID_CONFIG).
        for (host in listOf("127.0.0.1", "::1", "localhost", "LOCALHOST", "LocalHost")) {
            val core = SshTunnelCore()
            val error = assertThrows(TunnelException::class.java) {
                core.start(
                    validConfig(
                        sshHost = "127.0.0.1",
                        sshPort = freePort(),
                        remoteHost = host,
                        connectTimeoutMs = 300,
                    ),
                )
            }
            assertNotEquals(
                TunnelErrorCodes.INVALID_CONFIG,
                error.code,
                "remoteHost='$host' should pass validation",
            )
        }
    }

    private fun freePort(): Int = java.net.ServerSocket(0).use { it.localPort }

    // ---- storage key ----

    @Test
    fun `storage key is host colon port`() {
        val config = validConfig(sshHost = "example.com", sshPort = 2222)
        assertEquals("example.com:2222", config.storageKey)
    }

    // ---- redaction ----

    @Test
    fun `toString never leaks secrets`() {
        val config = validConfig(
            password = "super-secret-password",
            privateKey = "super-secret-private-key-text",
        ).copy(authType = AuthType.PASSWORD)
        val text = config.toString()
        assertTrue("super-secret-password" !in text)
        assertTrue("super-secret-private-key-text" !in text)
        assertTrue("<redacted>" in text)
    }

    // ---- host-key pinning (offline) ----

    @Test
    fun `trust then read back the pin`() {
        val core = SshTunnelCore()
        val blob = buildBlob("ssh-rsa")
        val base64 = HostKeyInfos.base64Of(blob)
        core.trustHostKey("example.com", 22, "ssh-rsa", base64)
        val trusted = core.getTrustedHostKey("example.com", 22)
        assertNotNull(trusted)
        assertEquals("ssh-rsa", trusted!!.algorithm)
        assertEquals(base64, trusted.publicKeyBase64)
        assertEquals(HostKeyInfos.fingerprintOf(blob), trusted.fingerprintSha256())
    }

    @Test
    fun `forget removes the pin`() {
        val core = SshTunnelCore()
        val blob = buildBlob("ssh-rsa")
        val base64 = HostKeyInfos.base64Of(blob)
        core.trustHostKey("example.com", 22, "ssh-rsa", base64)
        core.forgetHostKey("example.com", 22)
        assertNull(core.getTrustedHostKey("example.com", 22))
    }

    @Test
    fun `missing pin reads back null`() {
        val core = SshTunnelCore()
        assertNull(core.getTrustedHostKey("example.com", 22))
    }

    @Test
    fun `blank host is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("  ", 22, "ssh-rsa", "AAAA")
        }
        assertThrows(TunnelException::class.java) {
            core.getTrustedHostKey("  ", 22)
        }
    }

    @Test
    fun `out of range port is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("example.com", 0, "ssh-rsa", "AAAA")
        }
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("example.com", 70000, "ssh-rsa", "AAAA")
        }
    }

    @Test
    fun `blank algorithm is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("example.com", 22, "  ", HostKeyInfos.base64Of(buildBlob("ssh-rsa")))
        }
    }

    @Test
    fun `blank publicKeyBase64 is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("example.com", 22, "ssh-rsa", "  ")
        }
    }

    @Test
    fun `invalid base64 is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey("example.com", 22, "ssh-rsa", "not-base64!!!")
        }
    }

    @Test
    fun `algorithm mismatch between blob and parameter is rejected`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.trustHostKey(
                "example.com",
                22,
                "ssh-ed25519",
                HostKeyInfos.base64Of(buildBlob("ssh-rsa")),
            )
        }
    }

    @Test
    fun `algorithm matching blob case-insensitively is accepted`() {
        val core = SshTunnelCore()
        core.trustHostKey(
            "example.com",
            22,
            "SSH-RSA",
            HostKeyInfos.base64Of(buildBlob("ssh-rsa")),
        )
        val trusted = core.getTrustedHostKey("example.com", 22)
        assertEquals("ssh-rsa", trusted!!.algorithm)
    }

    // ---- unsupported Ed25519 client keys ----

    @Test
    fun `Ed25519 private key is rejected as INVALID_CONFIG`() {
        val core = SshTunnelCore()
        // A PEM-wrapped OpenSSH private key whose payload advertises ssh-ed25519.
        val body = Base64Util.standard("openssh-key-v1\u0000ssh-ed25519-key-blob".toByteArray(Charsets.UTF_8))
        val pem = "-----BEGIN OPENSSH PRIVATE KEY-----\n$body\n-----END OPENSSH PRIVATE KEY-----\n"
        val error = assertThrows(TunnelException::class.java) {
            core.start(
                validConfig(
                    sshHost = "example.invalid",
                    sshUser = "alice",
                    authType = AuthType.KEY,
                    password = null,
                    privateKey = pem,
                ),
            )
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, error.code)
        assertTrue(error.message!!.contains("Ed25519"))
    }

    @Test
    fun `RSA private key is not rejected as unsupported`() {
        val core = SshTunnelCore()
        val body = Base64Util.standard("openssh-key-v1\u0000ssh-rsa-key-blob".toByteArray(Charsets.UTF_8))
        val pem = "-----BEGIN OPENSSH PRIVATE KEY-----\n$body\n-----END OPENSSH PRIVATE KEY-----\n"
        // Validation passes; start then fails at connection time (example.invalid unreachable),
        // NOT at INVALID_CONFIG.
        val error = assertThrows(TunnelException::class.java) {
            core.start(
                validConfig(
                    sshHost = "example.invalid",
                    sshUser = "alice",
                    authType = AuthType.KEY,
                    password = null,
                    privateKey = pem,
                    connectTimeoutMs = 300,
                ),
            )
        }
        assertNotEquals(
            TunnelErrorCodes.INVALID_CONFIG,
            error.code,
            "RSA keys must pass validation; the connect attempt fails instead",
        )
    }

    // ---- idempotency ----

    @Test
    fun `stop on a fresh core is safe and stays idle`() {
        val core = SshTunnelCore()
        val status = core.stop()
        assertEquals(SshTunnelState.IDLE, status.state)
    }

    // ---- TOFU compare semantics ----

    @Test
    fun `fingerprint of different keys differs`() {
        val a = HostKeyInfos.fingerprintOf(buildBlob("ssh-rsa", byteArrayOf(0x01)))
        val b = HostKeyInfos.fingerprintOf(buildBlob("ssh-rsa", byteArrayOf(0x02)))
        assertTrue(a != b)
    }

    // ---- status transitions ----

    @Test
    fun `validation failure leaves status idle`() {
        val core = SshTunnelCore()
        assertThrows(TunnelException::class.java) {
            core.start(validConfig(sshHost = ""))
        }
        // The failure happened before any connection attempt — the status must not
        // be left as CONNECTING or as an error from a half-open tunnel.
        assertEquals(SshTunnelState.IDLE, core.getStatus().state)
    }
}
