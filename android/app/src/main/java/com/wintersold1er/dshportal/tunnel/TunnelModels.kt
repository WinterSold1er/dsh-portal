package com.wintersold1er.dshportal.tunnel

/**
 * Pure data types shared by the SSH tunnel core and the React Native module.
 * No android.* imports here — this file is JVM-testable.
 */

/** Authenticated methods the tunnel supports. */
enum class AuthType {
    /** Password authentication. [password] required; [privateKey] not used. */
    PASSWORD,

    /** Private-key authentication. [privateKey] required (OpenSSH/PEM text); [passphrase] optional. */
    KEY;

    companion object {
        fun fromString(value: String?): AuthType? = when (value?.trim()?.lowercase()) {
            "password" -> PASSWORD
            "key", "privatekey", "private_key", "pem", "private-key" -> KEY
            else -> null
        }
    }
}

enum class SshTunnelState(val code: String) {
    IDLE("idle"),
    CONNECTING("connecting"),
    CONNECTED("connected"),
    ERROR("error");

    companion object {
        fun fromCode(code: String?): SshTunnelState? = values().firstOrNull { it.code == code }
    }
}

/** SSH tunnel configuration. Secrets ([password], [privateKey], [passphrase]) are never logged. */
data class TunnelConfig(
    val sshHost: String,
    val sshPort: Int,
    val sshUser: String,
    val authType: AuthType,
    val remotePort: Int,
    val remoteHost: String = "127.0.0.1",
    val localPort: Int = 0,
    val password: String? = null,
    val privateKey: String? = null,
    val passphrase: String? = null,
    val connectTimeoutMs: Int = DEFAULT_CONNECT_TIMEOUT_MS,
) {
    /** TOFU storage key — the exact same string for identical connections. */
    val storageKey: String
        get() = "$sshHost:$sshPort"

    override fun toString(): String =
        "TunnelConfig(sshHost=$sshHost, sshPort=$sshPort, sshUser=$sshUser, " +
            "authType=$authType, remoteHost=$remoteHost, remotePort=$remotePort, " +
            "localPort=$localPort, password=${redacted(password)}, " +
            "privateKey=${redacted(privateKey)}, passphrase=${redacted(passphrase)}, " +
            "connectTimeoutMs=$connectTimeoutMs)"

    private fun redacted(s: String?) = if (s == null) "null" else "<redacted>"

    companion object {
        const val DEFAULT_CONNECT_TIMEOUT_MS = 15000
        const val MAX_PORT = 65535
        const val MIN_PORT = 1
    }
}

/** Full status object surfaced to React Native as a plain map. Never carries secrets. */
data class TunnelStatus(
    val state: SshTunnelState = SshTunnelState.IDLE,
    val localPort: Int? = null,
    val sshHost: String = "",
    val sshPort: Int = 22,
    val remoteHost: String = "127.0.0.1",
    val remotePort: Int = 0,
    val hostKeyFingerprint: String? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
) {
    fun toMap(): Map<String, Any?> = linkedMapOf(
        "state" to state.code,
        "localPort" to localPort,
        "sshHost" to sshHost,
        "sshPort" to sshPort,
        "remoteHost" to remoteHost,
        "remotePort" to remotePort,
        "hostKeyFingerprint" to hostKeyFingerprint,
        "errorCode" to errorCode,
        "errorMessage" to errorMessage,
    )

    fun copyWithoutError(): TunnelStatus =
        copy(errorCode = null, errorMessage = null)
}
