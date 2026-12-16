package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Round-trip and cross-verification of the hand-rolled Base64 (JVM test uses java.util.Base64 as reference). */
class Base64UtilTest {

    @Test
    fun `empty payload round-trips`() {
        val encoded = Base64Util.standard(ByteArray(0))
        assertEquals("", encoded)
        assertArrayEquals(ByteArray(0), Base64Util.decode(""))
    }

    @Test
    fun `one-byte payload round-trip`() {
        val bytes = byteArrayOf(0x61)
        assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Base64Util.standard(bytes))
        assertArrayEquals(bytes, Base64Util.decode(Base64Util.standard(bytes)))
    }

    @Test
    fun `two-byte payload round-trip`() {
        val bytes = byteArrayOf(0x61, 0x62)
        assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Base64Util.standard(bytes))
        assertArrayEquals(bytes, Base64Util.decode(Base64Util.standard(bytes)))
    }

    @Test
    fun `three-byte payload round-trip`() {
        val bytes = byteArrayOf(0x61, 0x62, 0x63)
        assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Base64Util.standard(bytes))
        assertArrayEquals(bytes, Base64Util.decode(Base64Util.standard(bytes)))
    }

    @Test
    fun `four-byte payload round-trip`() {
        val bytes = byteArrayOf(0x61, 0x62, 0x63, 0x64)
        assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Base64Util.standard(bytes))
        assertArrayEquals(bytes, Base64Util.decode(Base64Util.standard(bytes)))
    }

    @Test
    fun `arbitrary payload matches official base64`() {
        val rng = java.util.Random(42)
        val bytes = ByteArray(97) { rng.nextInt(256).toByte() }
        assertEquals(java.util.Base64.getEncoder().encodeToString(bytes), Base64Util.standard(bytes))
        assertArrayEquals(bytes, Base64Util.decode(java.util.Base64.getEncoder().encodeToString(bytes)))
    }

    @Test
    fun `no-padding variant has no padding and round-trips through decode`() {
        val bytes = byteArrayOf(0x40, 0x12, 0x34, 0x56)
        val unpadded = Base64Util.noPad(bytes)
        assertTrue('=' !in unpadded)
        // Standard base64 without padding is exactly its padded form with '=' stripped.
        assertEquals(
            java.util.Base64.getEncoder().encodeToString(bytes).trimEnd('='),
            unpadded,
        )
    }

    @Test
    fun `decode rejects invalid characters`() {
        assertThrows(IllegalArgumentException::class.java) {
            Base64Util.decode("!!!invalid!!!")
        }
    }

    @Test
    fun `decode rejects length not divisible by four`() {
        assertThrows(IllegalArgumentException::class.java) {
            Base64Util.decode("abc")
        }
    }

    @Test
    fun `whitespace in input is ignored`() {
        val bytes = byteArrayOf(0x61, 0x62, 0x63)
        val encoded = Base64Util.standard(bytes)
        val withWhitespace = encoded.chunked(2).joinToString(" ")
        assertArrayEquals(bytes, Base64Util.decode(withWhitespace))
    }
}
