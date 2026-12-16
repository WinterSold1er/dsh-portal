package com.wintersold1er.dshportal.tunnel

import com.jcraft.jsch.JSchException

/** Fixed error codes surfaced to React Native. Do not extend without updating the contract. */
object TunnelErrorCodes {
    const val INVALID_CONFIG = "INVALID_CONFIG"
    const val HOST_KEY_UNKNOWN = "HOST_KEY_UNKNOWN"
    const val HOST_KEY_MISMATCH = "HOST_KEY_MISMATCH"
    const val AUTH_FAILED = "AUTH_FAILED"
    const val SSH_UNREACHABLE = "SSH_UNREACHABLE"
    const val FORWARD_FAILED = "FORWARD_FAILED"
    const val CANCELLED = "CANCELLED"
    const val INTERNAL = "INTERNAL"

    val ALL = listOf(
        INVALID_CONFIG, HOST_KEY_UNKNOWN, HOST_KEY_MISMATCH, AUTH_FAILED,
        SSH_UNREACHABLE, FORWARD_FAILED, CANCELLED, INTERNAL,
    )
}

/**
 * Tunnel error with a fixed [code]. The [message] is human-readable and — by construction —
 * never contains secrets. Use [classify] to translate raw JSch/OS exceptions.
 */
class TunnelException(
    val code: String,
    message: String,
    cause: Throwable? = null,
) : Exception(message, cause)

/** Error mapping: JSch/OS exceptions → fixed tunnel error codes. Secrets are never included. */
object TunnelErrorMapper {

    /**
     * Maps a raw throwable to a [TunnelException] with a fixed code.
     * Idempotent — already-mapped tunnel exceptions pass through unchanged.
     */
    fun classify(error: Throwable, secrets: List<String> = emptyList()): TunnelException {
        if (error is TunnelException) return scrub(error, secrets)

        var current: Throwable? = error
        val seen = HashSet<Throwable>()
        while (current != null && seen.add(current)) {
            val msg = current.message ?: ""
            val type = current.javaClass.name
            val code = when {
                type == "com.jcraft.jsch.JSchUnknownHostKeyException" ||
                    msg.contains("UnknownHostKey", ignoreCase = true) -> TunnelErrorCodes.HOST_KEY_UNKNOWN

                type == "com.jcraft.jsch.JSchChangedHostKeyException" ||
                    msg.contains("HostKey has been changed", ignoreCase = true) ||
                    msg.contains("changed host key", ignoreCase = true) -> TunnelErrorCodes.HOST_KEY_MISMATCH

                type == "com.jcraft.jsch.JSchAuthCancelException" ||
                    msg.contains("Auth fail", ignoreCase = true) ||
                    msg.contains("Auth cancel", ignoreCase = true) -> TunnelErrorCodes.AUTH_FAILED

                type == "java.net.UnknownHostException" ||
                    type == "java.net.ConnectException" ||
                    type == "java.net.SocketTimeoutException" ||
                    type == "java.net.SocketException" ||
                    msg.contains("socket is not established", ignoreCase = true) ||
                    msg.contains("UnknownHostException", ignoreCase = true) ||
                    msg.contains("ConnectException", ignoreCase = true) ||
                    msg.contains("Connection refused", ignoreCase = true) ||
                    msg.contains("timed out", ignoreCase = true) ||
                    msg.contains("connect timed out", ignoreCase = true) -> TunnelErrorCodes.SSH_UNREACHABLE

                msg.contains("session is down", ignoreCase = true) ||
                    msg.contains("channel is broken", ignoreCase = true) ||
                    msg.contains("direct-tcpip", ignoreCase = true) -> TunnelErrorCodes.FORWARD_FAILED

                else -> null
            }
            if (code != null) {
                val human = humanMessageFor(code, current)
                return scrub(TunnelException(code, human, current), secrets)
            }
            current = current.cause
        }

        // Unrecognized — internal, with a sanitized message.
        return scrub(
            TunnelException(TunnelErrorCodes.INTERNAL, "Internal error: ${shortMessage(error)}", error),
            secrets,
        )
    }

    private fun humanMessageFor(code: String, error: Throwable): String = when (code) {
        TunnelErrorCodes.HOST_KEY_UNKNOWN -> "SSH host key is not trusted for this host; trust it first"
        TunnelErrorCodes.HOST_KEY_MISMATCH -> "SSH host key changed; possible man-in-the-middle attack"
        TunnelErrorCodes.AUTH_FAILED -> "SSH authentication failed"
        TunnelErrorCodes.SSH_UNREACHABLE -> "SSH host unreachable"
        TunnelErrorCodes.FORWARD_FAILED -> "Port forwarding failed: ${shortMessage(error)}"
        else -> shortMessage(error)
    }

    private fun shortMessage(error: Throwable): String {
        val message = error.message ?: error.javaClass.simpleName
        return message.replace('\n', ' ').take(200)
    }

    /** Removes any configured secret values from the message text. */
    internal fun scrub(error: TunnelException, secrets: List<String>): TunnelException {
        if (secrets.isEmpty()) return error
        var msg = error.message ?: ""
        for (secret in secrets) {
            if (secret.isNotEmpty() && msg.contains(secret)) {
                msg = msg.replace(secret, "<redacted>")
            }
        }
        return if (msg == error.message) error else TunnelException(error.code, msg, error.cause)
    }

    /** A human-readable description of the raw cause, truncated and flattened. */
    internal fun rawDescription(error: Throwable): String = shortMessage(error)
}
