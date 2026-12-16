package com.wintersold1er.dshportal.tunnel

import com.jcraft.jsch.JSchException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ConnectException
import java.net.UnknownHostException
import java.net.SocketTimeoutException

class TunnelErrorsTest {

    @Test
    fun `UnknownHostKey exception maps to HOST_KEY_UNKNOWN`() {
        val error = IllegalArgumentException() // fallback type: message-based branch
        val result = TunnelErrorMapper.classify(
            JSchException("UnknownHostKey: server is not known"),
        )
        assertEquals(TunnelErrorCodes.HOST_KEY_UNKNOWN, result.code)
        assertTrue(result.message!!.isNotBlank())
    }

    @Test
    fun `HostKey has been changed maps to HOST_KEY_MISMATCH`() {
        val result = TunnelErrorMapper.classify(
            JSchException("HostKey has been changed: dsa"),
        )
        assertEquals(TunnelErrorCodes.HOST_KEY_MISMATCH, result.code)
    }

    @Test
    fun `auth fail maps to AUTH_FAILED`() {
        val result = TunnelErrorMapper.classify(
            JSchException("Auth fail for methods 'password'"),
        )
        assertEquals(TunnelErrorCodes.AUTH_FAILED, result.code)
    }

    @Test
    fun `ConnectException maps to SSH_UNREACHABLE`() {
        val result = TunnelErrorMapper.classify(ConnectException("Connection refused"))
        assertEquals(TunnelErrorCodes.SSH_UNREACHABLE, result.code)
    }

    @Test
    fun `UnknownHostException maps to SSH_UNREACHABLE`() {
        val result = TunnelErrorMapper.classify(UnknownHostException("nonexistent.example.invalid"))
        assertEquals(TunnelErrorCodes.SSH_UNREACHABLE, result.code)
    }

    @Test
    fun `SocketTimeoutException maps to SSH_UNREACHABLE`() {
        val result = TunnelErrorMapper.classify(SocketTimeoutException("timed out"))
        assertEquals(TunnelErrorCodes.SSH_UNREACHABLE, result.code)
    }

    @Test
    fun `session is down maps to FORWARD_FAILED`() {
        val result = TunnelErrorMapper.classify(Exception("session is down"))
        assertEquals(TunnelErrorCodes.FORWARD_FAILED, result.code)
    }

    @Test
    fun `unknown exception maps to INTERNAL`() {
        val result = TunnelErrorMapper.classify(RuntimeException("something bizarre"))
        assertEquals(TunnelErrorCodes.INTERNAL, result.code)
        assertTrue(result.message!!.isNotBlank())
    }

    @Test
    fun `TunnelException passes through unchanged`() {
        val original = TunnelException(TunnelErrorCodes.HOST_KEY_MISMATCH, "pin mismatch")
        val result = TunnelErrorMapper.classify(original)
        assertEquals(TunnelErrorCodes.HOST_KEY_MISMATCH, result.code)
        assertEquals("pin mismatch", result.message)
    }

    @Test
    fun `secrets are scrubbed from already-classified messages`() {
        val leaked = "Connecting to host secret-value-123 failed"
        val original = TunnelException(TunnelErrorCodes.SSH_UNREACHABLE, leaked)
        val result = TunnelErrorMapper.classify(original, listOf("secret-value-123"))
        assertFalse(result.message!!.contains("secret-value-123"))
    }

    @Test
    fun `secrets are scrubbed from raw-derived messages`() {
        val result = TunnelErrorMapper.classify(
            RuntimeException("failed to connect using password hunter2"),
            listOf("hunter2"),
        )
        assertFalse(result.message!!.contains("hunter2"))
    }

    @Test
    fun `cause chain is walked until a match`() {
        val inner = RuntimeException("session is down")
        val outer = IllegalStateException("outer wrapper", inner)
        val result = TunnelErrorMapper.classify(outer)
        assertEquals(TunnelErrorCodes.FORWARD_FAILED, result.code)
    }

    @Test
    fun `empty message falls back to exception class`() {
        val result = TunnelErrorMapper.classify(IllegalStateException())
        assertTrue(result.message!!.isNotBlank())
    }
}
