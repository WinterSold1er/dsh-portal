package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Data-class invariants for the tunnel config. */
class TunnelConfigTest {

    @Test
    fun `default remoteHost and localPort are applied`() {
        val config = TunnelConfig(
            sshHost = "example.com",
            sshPort = 22,
            sshUser = "alice",
            authType = AuthType.PASSWORD,
            remotePort = 8080,
            password = "p",
        )
        assertEquals("127.0.0.1", config.remoteHost)
        assertEquals(0, config.localPort)
        assertEquals(TunnelConfig.DEFAULT_CONNECT_TIMEOUT_MS, config.connectTimeoutMs)
    }

    @Test
    fun `two configs with different secrets are not equal`() {
        val base = TunnelConfig(
            sshHost = "example.com",
            sshPort = 22,
            sshUser = "alice",
            authType = AuthType.PASSWORD,
            remotePort = 8080,
            password = "p1",
        )
        val different = base.copy(password = "p2")
        assertNotEquals(base, different)
    }

    @Test
    fun `two configs with same identity are equal`() {
        val one = TunnelConfig(
            sshHost = "example.com",
            sshPort = 22,
            sshUser = "alice",
            authType = AuthType.PASSWORD,
            remotePort = 8080,
            password = "p",
        )
        val two = one.copy(password = "p")
        assertEquals(one, two)
    }

    @Test
    fun `toString omits private key, password and passphrase`() {
        val config = TunnelConfig(
            sshHost = "example.com",
            sshPort = 22,
            sshUser = "alice",
            authType = AuthType.KEY,
            remotePort = 8080,
            privateKey = "never-print-this-private-key",
            passphrase = "never-print-this-passphrase",
        )
        val text = config.toString()
        org.junit.Assert.assertFalse("never-print-this-private-key" in text)
        org.junit.Assert.assertFalse("never-print-this-passphrase" in text)
        org.junit.Assert.assertTrue("<redacted>" in text)
    }

    @Test
    fun `auth type from string accepts common spellings`() {
        assertEquals(AuthType.PASSWORD, AuthType.fromString("password"))
        assertEquals(AuthType.KEY, AuthType.fromString("key"))
        assertEquals(AuthType.KEY, AuthType.fromString("privatekey"))
        assertEquals(AuthType.KEY, AuthType.fromString("private_key"))
        assertEquals(AuthType.KEY, AuthType.fromString("pem"))
        assertEquals(AuthType.KEY, AuthType.fromString("private-key"))
        assertNull(AuthType.fromString("unknown"))
        assertNull(AuthType.fromString(""))
    }

    @Test
    fun `status map includes lowercase state code`() {
        val status = TunnelStatus(state = SshTunnelState.ERROR, errorCode = "AUTH_FAILED")
        val map = status.toMap()
        assertEquals("error", map["state"])
        assertEquals("AUTH_FAILED", map["errorCode"])
        assertNull(map["localPort"])
    }
}
