package com.wintersold1er.dshportal.tunnel

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermission
import java.util.concurrent.TimeUnit

/**
 * Metadata for the app-managed Ed25519 SSH keypair.
 * Pure data class — no android.* imports.
 */
data class AppSshKeyInfo(
    val publicKey: String,
    val fingerprintSha256: String,
    val algorithm: String,
    val keyPath: String,
) {
    fun toMap(): Map<String, Any?> = linkedMapOf(
        "publicKey" to publicKey,
        "fingerprintSha256" to fingerprintSha256,
        "algorithm" to algorithm,
        "keyPath" to keyPath,
    )
}

/**
 * Abstraction over an OS subprocess, allowing JVM unit tests to inject fake processes
 * without spawning real binaries.
 */
interface ManagedProcess {
    val isAlive: Boolean
    val errorStream: InputStream
    val inputStream: InputStream
    fun exitValue(): Int
    fun waitFor(): Int
    fun waitFor(timeout: Long, unit: TimeUnit): Boolean
    fun destroy()
    fun destroyForcibly()
}

fun interface ProcessStarter {
    fun start(command: List<String>, env: Map<String, String>): ManagedProcess
}

object SystemProcessStarter : ProcessStarter {
    override fun start(command: List<String>, env: Map<String, String>): ManagedProcess {
        val pb = ProcessBuilder(command)
        pb.environment().putAll(env)
        val process = pb.start()
        return object : ManagedProcess {
            override val isAlive: Boolean get() = process.isAlive
            override val errorStream: InputStream get() = process.errorStream
            override val inputStream: InputStream get() = process.inputStream
            override fun exitValue(): Int = process.exitValue()
            override fun waitFor(): Int = process.waitFor()
            override fun waitFor(timeout: Long, unit: TimeUnit): Boolean = process.waitFor(timeout, unit)
            override fun destroy() = process.destroy()
            override fun destroyForcibly() {
                process.destroyForcibly()
            }
        }
    }
}

/**
 * Pure-JVM helpers for the OpenSSH backend: binary discovery, command construction,
 * known_hosts formatting, stderr classification, and permission helpers.
 */
object OpenSsh {

    const val LD_LIBRARY_PATH_VALUE = "/system/usr/lib"
    val DEFAULT_ENV: Map<String, String> = mapOf("LD_LIBRARY_PATH" to LD_LIBRARY_PATH_VALUE)

    fun buildEnv(nativeLibraryDir: String?): Map<String, String> {
        val nativeDir = nativeLibraryDir?.trim()?.takeIf { it.isNotEmpty() }
        val ldLibraryPath = if (nativeDir != null) {
            "$nativeDir:$LD_LIBRARY_PATH_VALUE"
        } else {
            LD_LIBRARY_PATH_VALUE
        }
        return mapOf("LD_LIBRARY_PATH" to ldLibraryPath)
    }

    const val KEY_FILENAME = "id_ed25519"
    const val PUB_FILENAME = "id_ed25519.pub"
    const val KNOWN_HOSTS_FILENAME = "known_hosts"
    const val DEFAULT_KEY_COMMENT = "dsh-portal"
    const val MAX_STDERR_CHARS = 300

    private val SYSTEM_SSH_CANDIDATES = listOf(
        "/system/usr/libexec/ssh-core/ssh",
        "/system/bin/ssh",
    )

    private val SYSTEM_KEYGEN_CANDIDATES = listOf(
        "/system/usr/libexec/ssh-core/ssh-keygen",
        "/system/bin/ssh-keygen",
    )

    fun sshCandidates(nativeLibraryDir: String?): List<String> {
        val out = mutableListOf<String>()
        val nativeDir = nativeLibraryDir?.trim()?.takeIf { it.isNotEmpty() }
        if (nativeDir != null) {
            out.add(File(nativeDir, "libdshssh.so").absolutePath)
        }
        out.addAll(SYSTEM_SSH_CANDIDATES)
        return out
    }

    fun keygenCandidates(nativeLibraryDir: String?): List<String> {
        val out = mutableListOf<String>()
        val nativeDir = nativeLibraryDir?.trim()?.takeIf { it.isNotEmpty() }
        if (nativeDir != null) {
            out.add(File(nativeDir, "libdshssh-keygen.so").absolutePath)
        }
        out.addAll(SYSTEM_KEYGEN_CANDIDATES)
        return out
    }

    fun findSshBinary(
        nativeLibraryDir: String? = null,
        isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
    ): String? = sshCandidates(nativeLibraryDir).firstOrNull { isExecutable(File(it)) }

    fun findKeygenBinary(
        nativeLibraryDir: String? = null,
        isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
    ): String? = keygenCandidates(nativeLibraryDir).firstOrNull { isExecutable(File(it)) }

    fun requireSshBinary(
        nativeLibraryDir: String? = null,
        isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
    ): String = findSshBinary(nativeLibraryDir, isExecutable)
        ?: throw TunnelException(
            TunnelErrorCodes.INVALID_CONFIG,
            "OPENSSH_UNAVAILABLE: OpenSSH client binary not found (checked ${sshCandidates(nativeLibraryDir).joinToString(", ")})",
        )

    fun requireKeygenBinary(
        nativeLibraryDir: String? = null,
        isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
    ): String = findKeygenBinary(nativeLibraryDir, isExecutable)
        ?: throw TunnelException(
            TunnelErrorCodes.INVALID_CONFIG,
            "OPENSSH_UNAVAILABLE: ssh-keygen binary not found (checked ${keygenCandidates(nativeLibraryDir).joinToString(", ")})",
        )

    fun buildKeygenCommand(
        keygenPath: String,
        keyPath: String,
        comment: String = DEFAULT_KEY_COMMENT,
    ): List<String> = listOf(
        keygenPath,
        "-q",
        "-t", "ed25519",
        "-N", "",
        "-C", comment,
        "-f", keyPath,
    )

    fun buildFingerprintCommand(
        keygenPath: String,
        publicKeyPath: String,
    ): List<String> = listOf(
        keygenPath,
        "-lf", publicKeyPath,
    )

    /**
     * Parses `SHA256:...` from `ssh-keygen -lf` output, e.g.:
     * `256 SHA256:abcdef123456 dsh-portal (ED25519)`
     */
    fun parseFingerprint(output: String): String? {
        val tokens = output.trim().split(Regex("\\s+"))
        return tokens.firstOrNull { it.startsWith("SHA256:") }
    }

    /**
     * Formats a single OpenSSH `known_hosts` entry.
     * OpenSSH omits brackets/port for port 22 (`host`), and uses `[host]:port` for non-22 ports.
     */
    fun formatKnownHostsLine(
        host: String,
        port: Int,
        algorithm: String,
        publicKeyBase64: String,
    ): String {
        val cleanHost = host.trim().removePrefix("[").removeSuffix("]")
        val hostPart = if (port == 22) cleanHost else "[$cleanHost]:$port"
        return "$hostPart ${algorithm.trim()} ${publicKeyBase64.trim()}"
    }

    /**
     * Maps a pinned host-key algorithm to the OpenSSH `HostKeyAlgorithms` option value.
     *
     * The pin stores the exact algorithm of the trusted host public key. When the pin is an
     * Ed25519 or ECDSA key, OpenSSH must be told to negotiate exactly that key so the default
     * preference order (ed25519 first) cannot probe a different one that the pin does not
     * cover. A RSA pin must also admit the modern `rsa-sha2-*` signature types (the stored
     * public key blob is unchanged). Any other value is passed through as-is; an unsupported
     * value makes ssh fail fast, which the caller maps to a typed tunnel error.
     */
    fun hostKeyAlgorithmsFor(pinAlgorithm: String): String = when (pinAlgorithm.trim()) {
        "ecdsa-sha2-nistp256" -> "ecdsa-sha2-nistp256"
        "ssh-ed25519" -> "ssh-ed25519"
        "ssh-rsa" -> "rsa-sha2-512,rsa-sha2-256,ssh-rsa"
        else -> pinAlgorithm.trim()
    }

    fun buildTunnelCommand(
        sshPath: String,
        sshHost: String,
        sshPort: Int,
        sshUser: String,
        keyPath: String,
        knownHostsPath: String,
        localPort: Int,
        remoteHost: String,
        remotePort: Int,
        hostKeyAlgorithm: String,
    ): List<String> {
        val formattedRemote = if (remoteHost.contains(':')) "[$remoteHost]" else remoteHost
        return listOf(
            sshPath,
            "-N",
            "-p", sshPort.toString(),
            "-i", keyPath,
            "-o", "BatchMode=yes",
            "-o", "IdentitiesOnly=yes",
            "-o", "PreferredAuthentications=publickey",
            "-o", "StrictHostKeyChecking=yes",
            "-o", "UserKnownHostsFile=$knownHostsPath",
            "-o", "HostKeyAlgorithms=${hostKeyAlgorithmsFor(hostKeyAlgorithm)}",
            "-o", "ExitOnForwardFailure=yes",
            "-o", "ServerAliveInterval=15",
            "-o", "ServerAliveCountMax=3",
            "-L", "127.0.0.1:$localPort:$formattedRemote:$remotePort",
            "$sshUser@$sshHost",
        )
    }

    /**
     * Allocates an ephemeral loopback port when `localPort == 0`.
     * Note: there is an inherent TOCTOU race between closing this socket and ssh binding it,
     * which is acceptable on loopback for Android local forwarding.
     */
    fun allocateEphemeralPort(): Int {
        return try {
            ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        } catch (e: IOException) {
            throw TunnelException(
                TunnelErrorCodes.FORWARD_FAILED,
                "cannot allocate ephemeral local port: ${e.message ?: e.javaClass.simpleName}",
                e,
            )
        }
    }

    /**
     * Maps OpenSSH stderr output to a fixed [TunnelErrorCodes] exception.
     * Unknown failures map to [TunnelErrorCodes.INTERNAL] with stderr truncated to 300 chars and scrubbed.
     */
    fun classifyStderr(
        stderr: String,
        exitCode: Int = -1,
        secrets: List<String> = emptyList(),
    ): TunnelException {
        val scrubbed = scrubSecrets(stderr, secrets)
        val raw = when {
            scrubbed.contains("REMOTE HOST IDENTIFICATION HAS CHANGED", ignoreCase = true) ||
                scrubbed.contains("Host key verification failed", ignoreCase = true) ||
                scrubbed.contains("Offending", ignoreCase = true) && scrubbed.contains("key in", ignoreCase = true) ->
                TunnelException(
                    TunnelErrorCodes.HOST_KEY_MISMATCH,
                    "SSH host key changed; possible man-in-the-middle attack",
                )

            scrubbed.contains("Permission denied", ignoreCase = true) ||
                scrubbed.contains("Authentication failed", ignoreCase = true) ||
                scrubbed.contains("Too many authentication failures", ignoreCase = true) ->
                TunnelException(
                    TunnelErrorCodes.AUTH_FAILED,
                    "SSH authentication failed",
                )

            scrubbed.contains("Address already in use", ignoreCase = true) ||
                scrubbed.contains("Could not request local forwarding", ignoreCase = true) ||
                scrubbed.contains("channel_setup_fwd_listener", ignoreCase = true) ||
                scrubbed.contains("Cannot assign requested address", ignoreCase = true) ||
                scrubbed.contains("Port forwarding failed", ignoreCase = true) ->
                TunnelException(
                    TunnelErrorCodes.FORWARD_FAILED,
                    "Port forwarding failed: ${truncateAndFlatten(scrubbed, MAX_STDERR_CHARS)}",
                )

            scrubbed.contains("Connection refused", ignoreCase = true) ||
                scrubbed.contains("Connection timed out", ignoreCase = true) ||
                scrubbed.contains("Operation timed out", ignoreCase = true) ||
                scrubbed.contains("Network is unreachable", ignoreCase = true) ||
                scrubbed.contains("No route to host", ignoreCase = true) ||
                scrubbed.contains("Could not resolve hostname", ignoreCase = true) ||
                scrubbed.contains("Name or service not known", ignoreCase = true) ||
                scrubbed.contains("kex_exchange_identification", ignoreCase = true) ||
                scrubbed.contains("Connection reset by peer", ignoreCase = true) ->
                TunnelException(
                    TunnelErrorCodes.SSH_UNREACHABLE,
                    "SSH host unreachable",
                )

            else -> {
                val detail = truncateAndFlatten(scrubbed, MAX_STDERR_CHARS)
                val msg = if (detail.isNotEmpty()) {
                    "OpenSSH failed (exit=$exitCode): $detail"
                } else {
                    "OpenSSH exited with code $exitCode"
                }
                TunnelException(TunnelErrorCodes.INTERNAL, msg)
            }
        }
        return TunnelErrorMapper.scrub(raw, secrets)
    }

    internal fun scrubSecrets(text: String, secrets: List<String>): String {
        if (secrets.isEmpty() || text.isEmpty()) return text
        var result = text
        for (secret in secrets) {
            if (secret.isNotEmpty()) {
                result = result.replace(secret, "<redacted>")
            }
        }
        return result
    }

    internal fun truncateAndFlatten(text: String, maxChars: Int = MAX_STDERR_CHARS): String {
        val flat = text.replace(Regex("\\s+"), " ").trim()
        return if (flat.length <= maxChars) flat else flat.take(maxChars) + "..."
    }

    fun setOwnerOnlyDirPermissions(dir: File) {
        if (!dir.exists()) {
            dir.mkdirs()
        }
        try {
            Files.setPosixFilePermissions(
                dir.toPath(),
                setOf(
                    PosixFilePermission.OWNER_READ,
                    PosixFilePermission.OWNER_WRITE,
                    PosixFilePermission.OWNER_EXECUTE,
                ),
            )
        } catch (_: UnsupportedOperationException) {
            dir.setReadable(false, false)
            dir.setWritable(false, false)
            dir.setExecutable(false, false)
            dir.setReadable(true, true)
            dir.setWritable(true, true)
            dir.setExecutable(true, true)
        }
    }

    fun setOwnerOnlyFilePermissions(file: File) {
        try {
            Files.setPosixFilePermissions(
                file.toPath(),
                setOf(
                    PosixFilePermission.OWNER_READ,
                    PosixFilePermission.OWNER_WRITE,
                ),
            )
        } catch (_: UnsupportedOperationException) {
            file.setReadable(false, false)
            file.setWritable(false, false)
            file.setExecutable(false, false)
            file.setReadable(true, true)
            file.setWritable(true, true)
        }
    }
}

/**
 * Manages the app's Ed25519 keypair under `sshDir` (`filesDir/ssh/id_ed25519` + `.pub`).
 * Pure JVM — testable with temp directories and an injected [ProcessStarter].
 */
class OpenSshKeyManager(
    private val sshDir: File,
    private val nativeLibraryDir: String? = null,
    private val processStarter: ProcessStarter = SystemProcessStarter,
    private val isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
) {
    private val lock = Any()

    val privateKeyFile: File get() = File(sshDir, OpenSsh.KEY_FILENAME)
    val publicKeyFile: File get() = File(sshDir, OpenSsh.PUB_FILENAME)

    fun ensureKey(): AppSshKeyInfo = synchronized(lock) {
        OpenSsh.setOwnerOnlyDirPermissions(sshDir)
        val hasPair = privateKeyFile.isFile && privateKeyFile.length() > 0 &&
            publicKeyFile.isFile && publicKeyFile.length() > 0

        if (!hasPair) {
            // Remove any partial leftover so ssh-keygen -q does not hang on overwrite prompt.
            if (privateKeyFile.exists()) privateKeyFile.delete()
            if (publicKeyFile.exists()) publicKeyFile.delete()

            val keygen = OpenSsh.requireKeygenBinary(nativeLibraryDir, isExecutable)
            val cmd = OpenSsh.buildKeygenCommand(keygen, privateKeyFile.absolutePath)
            val proc = processStarter.start(cmd, OpenSsh.buildEnv(nativeLibraryDir))
            val stderr = proc.errorStream.bufferedReader(Charsets.UTF_8).readText()
            proc.inputStream.close()
            val exitCode = proc.waitFor()
            if (exitCode != 0) {
                if (privateKeyFile.exists()) privateKeyFile.delete()
                if (publicKeyFile.exists()) publicKeyFile.delete()
                throw OpenSsh.classifyStderr(stderr, exitCode)
            }
        }

        OpenSsh.setOwnerOnlyFilePermissions(privateKeyFile)
        val pubText = publicKeyFile.readText(Charsets.UTF_8).trim()
        if (pubText.isEmpty()) {
            throw TunnelException(TunnelErrorCodes.INTERNAL, "Generated SSH public key is empty")
        }

        val tokens = pubText.split(Regex("\\s+"))
        val algorithm = tokens.getOrNull(0)?.takeIf { it.isNotEmpty() } ?: "ssh-ed25519"
        val fingerprint = resolveFingerprint(tokens)

        AppSshKeyInfo(
            publicKey = pubText,
            fingerprintSha256 = fingerprint,
            algorithm = algorithm,
            keyPath = privateKeyFile.absolutePath,
        )
    }

    fun getPublicKey(): String? = synchronized(lock) {
        if (!privateKeyFile.isFile || privateKeyFile.length() == 0L) return null
        if (!publicKeyFile.isFile || publicKeyFile.length() == 0L) return null
        return publicKeyFile.readText(Charsets.UTF_8).trim().takeIf { it.isNotEmpty() }
    }

    fun regenerateKey(): AppSshKeyInfo = synchronized(lock) {
        if (privateKeyFile.exists()) privateKeyFile.delete()
        if (publicKeyFile.exists()) publicKeyFile.delete()
        ensureKey()
    }

    private fun resolveFingerprint(pubTokens: List<String>): String {
        val keygen = OpenSsh.findKeygenBinary(nativeLibraryDir, isExecutable)
        if (keygen != null) {
            try {
                val cmd = OpenSsh.buildFingerprintCommand(keygen, publicKeyFile.absolutePath)
                val proc = processStarter.start(cmd, OpenSsh.buildEnv(nativeLibraryDir))
                val stdout = proc.inputStream.bufferedReader(Charsets.UTF_8).readText()
                proc.errorStream.close()
                if (proc.waitFor() == 0) {
                    OpenSsh.parseFingerprint(stdout)?.let { return it }
                }
            } catch (_: Exception) {
                // Fall back to computing SHA-256 directly from the public key blob.
            }
        }
        val base64Blob = pubTokens.getOrNull(1)
        if (!base64Blob.isNullOrEmpty()) {
            return HostKeyInfos.fingerprintOfBase64(base64Blob)
        }
        throw TunnelException(TunnelErrorCodes.INTERNAL, "Unable to compute SSH key fingerprint")
    }
}
