package com.wintersold1er.dshportal.tunnel

/**
 * Minimal RFC 4648 base64 helpers — hand-rolled so the core stays free of both
 * android.util.Base64 (forbidden in JVM tests) and java.util.Base64 (absent on Android API < 26).
 * Standard alphabet (`+/`), no URL-safe variant.
 */
object Base64Util {
    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

    fun encodeToString(data: ByteArray, pad: Boolean = true): String {
        if (data.isEmpty()) return ""
        val out = StringBuilder((data.size + 2) / 3 * 4)
        var i = 0
        while (i < data.size - 2) {
            val b0 = data[i].toInt() and 0xff
            val b1 = data[i + 1].toInt() and 0xff
            val b2 = data[i + 2].toInt() and 0xff
            out.append(ALPHABET[b0 ushr 2])
            out.append(ALPHABET[((b0 and 0x03) shl 4) or (b1 ushr 4)])
            out.append(ALPHABET[((b1 and 0x0f) shl 2) or (b2 ushr 6)])
            out.append(ALPHABET[b2 and 0x3f])
            i += 3
        }
        when (data.size - i) {
            1 -> {
                val b0 = data[i].toInt() and 0xff
                out.append(ALPHABET[b0 ushr 2])
                out.append(ALPHABET[(b0 and 0x03) shl 4])
                if (pad) out.append("==")
            }
            2 -> {
                val b0 = data[i].toInt() and 0xff
                val b1 = data[i + 1].toInt() and 0xff
                out.append(ALPHABET[b0 ushr 2])
                out.append(ALPHABET[((b0 and 0x03) shl 4) or (b1 ushr 4)])
                out.append(ALPHABET[(b1 and 0x0f) shl 2])
                if (pad) out.append("=")
            }
        }
        return out.toString()
    }

    /** Standard base64 string (with padding, like OpenSSH). */
    fun standard(data: ByteArray): String = encodeToString(data, pad = true)

    /** Base64 without padding (like the fingerprint tail). */
    fun noPad(data: ByteArray): String = encodeToString(data, pad = false)

    /** Decodes base64, ignoring whitespace. Throws IllegalArgumentException on invalid input. */
    fun decode(input: String): ByteArray {
        val clean = input.filter { !it.isWhitespace() }
        if (clean.isEmpty()) return ByteArray(0)
        val len = clean.length
        if (len % 4 != 0) throw IllegalArgumentException("base64 length is not a multiple of 4")

        val lookup = IntArray(128) { -1 }
        ALPHABET.forEachIndexed { index, ch -> lookup[ch.code] = index }

        // Trailing padding flags
        var padding = 0
        var cursor = len
        while (cursor > 0 && (clean[cursor - 1] == '=')) {
            padding++
            cursor--
        }
        if (padding > 2) throw IllegalArgumentException("invalid base64 padding")
        if (cursor < 0) throw IllegalArgumentException("invalid base64")
        val payloadLen = cursor

        val out = ByteArray(payloadLen / 4 * 3 + 2)
        var outIndex = 0
        var i = 0
        while (i < payloadLen) {
            val a = lookup[clean[i].code]
            val b = lookup[clean[i + 1].code]
            val c = if (i + 2 < payloadLen) lookup[clean[i + 2].code] else 0
            val d = if (i + 3 < payloadLen) lookup[clean[i + 3].code] else 0
            if (a < 0 || b < 0 || c < 0 || (i + 3 < payloadLen && d < 0)) {
                throw IllegalArgumentException("invalid base64 character")
            }
            val v = (a shl 18) or (b shl 12) or (c shl 6) or d
            out[outIndex++] = (v ushr 16).toByte()
            if (i + 2 < payloadLen) out[outIndex++] = (v ushr 8).toByte()
            if (i + 3 < payloadLen) out[outIndex++] = v.toByte()
            i += 4
        }
        return out.copyOf(outIndex)
    }
}
