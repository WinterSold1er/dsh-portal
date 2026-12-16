package com.wintersold1er.dshportal.tunnel

import java.security.MessageDigest

/**
 * Pure host-key handling: algorithm parsing and SHA256 fingerprint formatting.
 *
 * The "public key" is the SSH wire-format blob (uint32 length-prefixed algorithm name
 * + uint32 length-prefixed public key material). Fingerprint format follows OpenSSH:
 * `SHA256:<base64 (no padding) of sha256(raw blob)>`.
 */
object HostKeyInfos {

    /** Parses the algorithm name from the first length-prefixed string in the key blob. */
    fun parseAlgorithmFromPublicKeyBlob(blob: ByteArray): String {
        if (blob.size < 4) return "unknown"
        val len = readUint32(blob, 0)
        if (len <= 0 || len > blob.size - 4) return "unknown"
        return String(blob, 4, len, Charsets.UTF_8)
    }

    /** Standard base64 (with padding) of the raw blob. Used for persistence. */
    fun base64Of(blob: ByteArray): String = Base64Util.standard(blob)

    /** Base64 (without padding) of the raw blob. Used for compact fingerprint-like logging. */
    fun base64NoPad(blob: ByteArray): String = Base64Util.noPad(blob)

    /** OpenSSH-style fingerprint: `SHA256:<base64 no-pad of sha256(raw blob)>`. */
    fun fingerprintOf(blob: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(blob)
        return "SHA256:" + Base64Util.noPad(digest)
    }

    /** Fingerprint of a previously base64-encoded blob. */
    fun fingerprintOfBase64(base64: String): String = fingerprintOf(Base64Util.decode(base64))

    private fun readUint32(blob: ByteArray, offset: Int): Int =
        ((blob[offset].toInt() and 0xff) shl 24) or
            ((blob[offset + 1].toInt() and 0xff) shl 16) or
            ((blob[offset + 2].toInt() and 0xff) shl 8) or
            (blob[offset + 3].toInt() and 0xff)
}
