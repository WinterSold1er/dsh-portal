package com.wintersold1er.dshportal.tunnel

import com.jcraft.jsch.ChannelDirectTCPIP
import com.jcraft.jsch.HostKey
import com.jcraft.jsch.HostKeyRepository
import com.jcraft.jsch.JSch
import com.jcraft.jsch.Session
import com.jcraft.jsch.UserInfo
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Parsed public key evidence from a probe (no authentication). */
data class HostKeyInfo(
    val algorithm: String,
    val fingerprintSha256: String,
    val publicKeyBase64: String,
)

/**
 * Pure SSH tunnel core: JSch connection + TOFU host-key verification + loopback port forwarding.
 * No android.* imports — JVM-testable.
 *
 * Events: [statusListener] is invoked (best-effort) on every status change.
 * A status update is only emitted when the underlying [TunnelStatus] actually changed.
 */
fun interface StatusListener {
    fun onStatusChanged(status: TunnelStatus)

    companion object {
        val NONE = StatusListener { _ -> }
    }
}

/** Loopback addresses allowed as remoteHost — per ARCHITECTURE.md §3.2. */
private val LOOPBACK_HOSTS = setOf("127.0.0.1", "::1", "localhost")

class SshTunnelCore(
    private val hostKeyStore: HostKeyStore = InMemoryHostKeyStore(),
    private val statusListener: StatusListener = StatusListener.NONE,
    private val sshDir: File? = null,
    private val nativeLibraryDir: String? = null,
    private val processStarter: ProcessStarter = SystemProcessStarter,
    private val isExecutable: (File) -> Boolean = { it.isFile && it.canExecute() },
    private val probeLoopbackPort: (Int, Int) -> Boolean = ::defaultProbeLoopbackPort,
) {
    private val lock = Any()
    private val keyManager: OpenSshKeyManager? = sshDir?.let {
        OpenSshKeyManager(it, nativeLibraryDir, processStarter, isExecutable)
    }

    @Volatile
    private var status = TunnelStatus()
    @Volatile
    private var currentConfig: TunnelConfig? = null
    @Volatile
    private var session: Session? = null
    private var listenerSocket: ServerSocket? = null
    @Volatile
    private var forwardingActive = false
    private var acceptThread: Thread? = null
    private val forwards = mutableListOf<ForwardConnection>()
    @Volatile
    private var openSshProcess: ManagedProcess? = null
    private var openSshMonitorThread: Thread? = null

    // ------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------

    fun getStatus(): TunnelStatus = synchronized(lock) { status }

    fun start(config: TunnelConfig): TunnelStatus {
        validateConfig(config)
        synchronized(lock) {
            // Idempotency: same config already connected -> reuse.
            if (forwardingActive && currentConfig == config) {
                return status
            }
            stopLocked(emit = false)

            currentConfig = config
            setStatusLocked(
                TunnelStatus(
                    state = SshTunnelState.CONNECTING,
                    sshHost = config.sshHost,
                    sshPort = config.sshPort,
                    remoteHost = config.remoteHost,
                    remotePort = config.remotePort,
                )
            )

            try {
                connectLocked(config)
                return status
            } catch (e: Throwable) {
                val tunnelError = TunnelErrorMapper.classify(e, secretsOf(config))
                stopLocked(emit = false)
                currentConfig = null
                setStatusLocked(
                    TunnelStatus(
                        state = SshTunnelState.ERROR,
                        localPort = null,
                        sshHost = config.sshHost,
                        sshPort = config.sshPort,
                        remoteHost = config.remoteHost,
                        remotePort = config.remotePort,
                        errorCode = tunnelError.code,
                        errorMessage = tunnelError.message,
                    )
                )
                throw tunnelError
            }
        }
    }

    fun stop(): TunnelStatus {
        synchronized(lock) {
            val hadWork = forwardingActive || session != null || listenerSocket != null || acceptThread != null
            stopLocked(emit = false)
            if (hadWork) {
                statusListenerSafely(status)
            }
            return status
        }
    }

    /** Reads the host public key without authenticating. Returns nothing sensitive. */
    fun probeHostKey(
        sshHost: String,
        sshPort: Int,
        connectTimeoutMs: Int = TunnelConfig.DEFAULT_CONNECT_TIMEOUT_MS,
    ): HostKeyInfo {
        validateProbeInput(sshHost, sshPort, connectTimeoutMs)
        val jsch = JSch()
        val repo = ProbeHostKeyRepository()
        val probeSession = jsch.getSession("probe", sshHost, sshPort)
        probeSession.setHostKeyRepository(repo)
        // No credentials are set; anonymous none-auth is expected to fail.
        try {
            probeSession.connect(connectTimeoutMs)
        } catch (_: Exception) {
            // Expected: anonymous auth failure after the host key was captured.
        } finally {
            try {
                probeSession.disconnect()
            } catch (_: Exception) {
            }
        }
        val keyBytes = repo.receivedKeyBytes
            ?: throw TunnelException(TunnelErrorCodes.SSH_UNREACHABLE, "SSH host unreachable")
        return HostKeyInfo(
            algorithm = repo.receivedAlgorithm ?: "unknown",
            fingerprintSha256 = HostKeyInfos.fingerprintOf(keyBytes),
            publicKeyBase64 = HostKeyInfos.base64Of(keyBytes),
        )
    }

    fun trustHostKey(
        sshHost: String,
        sshPort: Int,
        algorithm: String,
        publicKeyBase64: String,
    ) {
        val trusted = validateTrustInputs(sshHost, sshPort, algorithm, publicKeyBase64)
        hostKeyStore.save("${sshHost.trim()}:$sshPort", trusted)
    }

    fun forgetHostKey(sshHost: String, sshPort: Int) {
        val host = sshHost.trim()
        if (host.isEmpty() || sshPort !in 1..TunnelConfig.MAX_PORT) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "invalid host:port")
        }
        hostKeyStore.delete("$host:$sshPort")
    }

    fun getTrustedHostKey(sshHost: String, sshPort: Int): TrustedHostKey? {
        val host = sshHost.trim()
        if (host.isEmpty() || sshPort !in 1..TunnelConfig.MAX_PORT) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "invalid host:port")
        }
        return hostKeyStore.load("$host:$sshPort")
    }

    // ------------------------------------------------------------------
    // Connection
    // ------------------------------------------------------------------

    private fun shouldUseOpenSsh(config: TunnelConfig): Boolean =
        config.authType == AuthType.KEY && config.privateKey.isNullOrEmpty()

    private fun connectLocked(config: TunnelConfig) {
        if (shouldUseOpenSsh(config)) {
            connectOpenSshLocked(config)
        } else {
            connectJschLocked(config)
        }
    }

    private fun connectOpenSshLocked(config: TunnelConfig) {
        val dir = sshDir ?: throw TunnelException(
            TunnelErrorCodes.INVALID_CONFIG,
            "OPENSSH_UNAVAILABLE: sshDir is not configured",
        )
        val km = keyManager ?: throw TunnelException(
            TunnelErrorCodes.INVALID_CONFIG,
            "OPENSSH_UNAVAILABLE: sshDir is not configured",
        )
        val trusted = hostKeyStore.load(config.storageKey)
            ?: throw TunnelException(
                TunnelErrorCodes.HOST_KEY_UNKNOWN,
                "SSH host key is not trusted for this host; trust it first",
            )
        val fingerprint = trusted.fingerprintSha256()
        val keyInfo = km.ensureKey()

        OpenSsh.setOwnerOnlyDirPermissions(dir)
        val knownHostsFile = File(dir, OpenSsh.KNOWN_HOSTS_FILENAME)
        val knownHostsLine = OpenSsh.formatKnownHostsLine(
            host = config.sshHost,
            port = config.sshPort,
            algorithm = trusted.algorithm,
            publicKeyBase64 = trusted.publicKeyBase64,
        )
        knownHostsFile.writeText(knownHostsLine + "\n", Charsets.UTF_8)
        OpenSsh.setOwnerOnlyFilePermissions(knownHostsFile)

        val actualLocalPort = if (config.localPort == 0) {
            OpenSsh.allocateEphemeralPort()
        } else {
            config.localPort
        }

        val sshBinary = OpenSsh.requireSshBinary(nativeLibraryDir, isExecutable)
        val cmd = OpenSsh.buildTunnelCommand(
            sshPath = sshBinary,
            sshHost = config.sshHost,
            sshPort = config.sshPort,
            sshUser = config.sshUser,
            keyPath = keyInfo.keyPath,
            knownHostsPath = knownHostsFile.absolutePath,
            localPort = actualLocalPort,
            remoteHost = config.remoteHost,
            remotePort = config.remotePort,
            hostKeyAlgorithm = trusted.algorithm,
        )
        val proc = processStarter.start(cmd, OpenSsh.buildEnv(nativeLibraryDir))

        val stderrBuffer = StringBuilder()
        val stderrDone = CountDownLatch(1)
        Thread({
            try {
                proc.errorStream.bufferedReader(Charsets.UTF_8).use { reader ->
                    val buf = CharArray(512)
                    while (true) {
                        val n = reader.read(buf)
                        if (n < 0) break
                        synchronized(stderrBuffer) {
                            if (stderrBuffer.length < 4096) {
                                val take = minOf(n, 4096 - stderrBuffer.length)
                                stderrBuffer.append(buf, 0, take)
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                stderrDone.countDown()
            }
        }, "DSHTunnel-openssh-stderr").apply {
            isDaemon = true
            start()
        }

        Thread({
            try {
                proc.inputStream.use { stream ->
                    val skipBuf = ByteArray(1024)
                    while (stream.read(skipBuf) >= 0) {
                        // Drain stdout so ssh never blocks on a full pipe.
                    }
                }
            } catch (_: Exception) {
            }
        }, "DSHTunnel-openssh-stdout").apply {
            isDaemon = true
            start()
        }

        try {
            val deadline = System.currentTimeMillis() + config.connectTimeoutMs
            var ready = false
            while (System.currentTimeMillis() < deadline) {
                if (!proc.isAlive) {
                    stderrDone.await(200, TimeUnit.MILLISECONDS)
                    val err = synchronized(stderrBuffer) { stderrBuffer.toString() }
                    val code = try {
                        proc.exitValue()
                    } catch (_: Exception) {
                        -1
                    }
                    throw OpenSsh.classifyStderr(err, code, secretsOf(config))
                }
                val remaining = (deadline - System.currentTimeMillis()).toInt().coerceAtLeast(1)
                val probeTimeout = minOf(250, remaining)
                if (probeLoopbackPort(actualLocalPort, probeTimeout)) {
                    ready = true
                    break
                }
                val sleepMs = minOf(50L, (deadline - System.currentTimeMillis()).coerceAtLeast(1L))
                Thread.sleep(sleepMs)
            }

            if (!ready) {
                destroyProcessGracefully(proc)
                stderrDone.await(200, TimeUnit.MILLISECONDS)
                val err = synchronized(stderrBuffer) { stderrBuffer.toString() }
                if (err.isNotBlank()) {
                    throw OpenSsh.classifyStderr(err, -1, secretsOf(config))
                }
                throw TunnelException(
                    TunnelErrorCodes.SSH_UNREACHABLE,
                    "SSH host unreachable (timed out waiting for local forward 127.0.0.1:$actualLocalPort)",
                )
            }

            openSshProcess = proc
            forwardingActive = true
            openSshMonitorThread = Thread({
                val exitCode = try {
                    proc.waitFor()
                } catch (_: InterruptedException) {
                    return@Thread
                }
                stderrDone.await(200, TimeUnit.MILLISECONDS)
                val err = synchronized(stderrBuffer) { stderrBuffer.toString() }
                onOpenSshProcessExited(proc, config, fingerprint, exitCode, err)
            }, "DSHTunnel-openssh-watch").apply {
                isDaemon = true
                start()
            }

            setStatusLocked(
                TunnelStatus(
                    state = SshTunnelState.CONNECTED,
                    localPort = actualLocalPort,
                    sshHost = config.sshHost,
                    sshPort = config.sshPort,
                    remoteHost = config.remoteHost,
                    remotePort = config.remotePort,
                    hostKeyFingerprint = fingerprint,
                )
            )
        } catch (e: Throwable) {
            destroyProcessGracefully(proc)
            throw e
        }
    }

    private fun onOpenSshProcessExited(
        proc: ManagedProcess,
        config: TunnelConfig,
        fingerprint: String,
        exitCode: Int,
        stderr: String,
    ) {
        synchronized(lock) {
            if (openSshProcess !== proc || !forwardingActive) return
            forwardingActive = false
            openSshProcess = null
            openSshMonitorThread = null
            currentConfig = null
            val err = OpenSsh.classifyStderr(stderr, exitCode, secretsOf(config))
            setStatusLocked(
                TunnelStatus(
                    state = SshTunnelState.ERROR,
                    localPort = null,
                    sshHost = config.sshHost,
                    sshPort = config.sshPort,
                    remoteHost = config.remoteHost,
                    remotePort = config.remotePort,
                    hostKeyFingerprint = fingerprint,
                    errorCode = err.code,
                    errorMessage = err.message,
                )
            )
        }
    }

    private fun destroyProcessGracefully(proc: ManagedProcess) {
        try {
            proc.destroy()
            if (!proc.waitFor(2, TimeUnit.SECONDS)) {
                proc.destroyForcibly()
            }
        } catch (_: InterruptedException) {
            proc.destroyForcibly()
            Thread.currentThread().interrupt()
        } catch (_: Exception) {
            try {
                proc.destroyForcibly()
            } catch (_: Exception) {
            }
        }
    }

    private fun connectJschLocked(config: TunnelConfig) {
        val jsch = JSch()
        val repo = TofuHostKeyRepository(hostKeyStore, config.storageKey)
        val s = jsch.getSession(config.sshUser, config.sshHost, config.sshPort)
        s.setHostKeyRepository(repo)

        try {
            when (config.authType) {
                AuthType.PASSWORD -> s.setPassword(config.password ?: "")
                AuthType.KEY -> {
                    jsch.addIdentity(
                        "${config.sshUser}-key",
                        (config.privateKey ?: "").toByteArray(Charsets.UTF_8),
                        null,
                        config.passphrase?.toByteArray(Charsets.UTF_8),
                    )
                }
            }

            s.connect(config.connectTimeoutMs)

            val keyBytes = repo.receivedKeyBytes
                ?: throw TunnelException(
                    TunnelErrorCodes.INTERNAL,
                    "SSH host key was not captured",
                )
            val fingerprint = HostKeyInfos.fingerprintOf(keyBytes)

            val socket = openLoopbackSocket(config.localPort)

            session = s
            listenerSocket = socket
            forwardingActive = true

            acceptThread = Thread({
                acceptLoop(s, config)
            }).apply {
                isDaemon = true
                name = "DSHTunnel-accept"
                start()
            }

            setStatusLocked(
                TunnelStatus(
                    state = SshTunnelState.CONNECTED,
                    localPort = socket.localPort,
                    sshHost = config.sshHost,
                    sshPort = config.sshPort,
                    remoteHost = config.remoteHost,
                    remotePort = config.remotePort,
                    hostKeyFingerprint = fingerprint,
                )
            )
        } catch (e: Throwable) {
            try {
                s.disconnect()
            } catch (_: Exception) {
            }
            throw e
        }
    }

    private fun openLoopbackSocket(localPort: Int): ServerSocket {
        return try {
            ServerSocket(localPort, 50, InetAddress.getByName("127.0.0.1"))
        } catch (e: java.net.BindException) {
            throw TunnelException(
                TunnelErrorCodes.FORWARD_FAILED,
                "cannot bind 127.0.0.1:$localPort (already in use?)",
                e,
            )
        } catch (e: IOException) {
            throw TunnelException(TunnelErrorCodes.FORWARD_FAILED, "cannot bind 127.0.0.1:$localPort", e)
        }
    }

    private fun acceptLoop(session: Session, config: TunnelConfig) {
        while (true) {
            val socket = try {
                listenerSocket?.accept() ?: return
            } catch (_: Exception) {
                return  // Listener closed by stop()
            }
            if (!forwardingActive) {
                // stop() happened — close the late-arriving socket and exit.
                try { socket.close() } catch (_: Exception) {}
                return
            }
            if (!session.isConnected) {
                // Session is dead — do not accept further connections; escalate.
                try { socket.close() } catch (_: Exception) {}
                onSessionDead()
                return
            }
            handleInboundClientSocket(socket, config, session)
        }
    }

    private fun handleInboundClientSocket(socket: Socket, config: TunnelConfig, session: Session) {
        val forward = ForwardConnection(socket, config, session)
        synchronized(lock) {
            forwards.add(forward)
        }
        Thread({
            try {
                forward.run()
            } catch (_: Throwable) {
                // ForwardConnection reports internally; never propagate out.
            } finally {
                try { socket.close() } catch (_: Exception) {}
                synchronized(lock) {
                    forwards.remove(forward)
                }
                maybeEscalateSessionDeath(session)
            }
        }).apply {
            isDaemon = true
            name = "DSHTunnel-fwd-${socket.port}"
            start()
        }
    }

    private fun maybeEscalateSessionDeath(session: Session) {
        synchronized(lock) {
            if (forwardingActive && !session.isConnected) {
                onSessionDeadLocked()
            }
        }
    }

    private fun onSessionDead() {
        synchronized(lock) {
            if (!forwardingActive) return
            onSessionDeadLocked()
        }
    }

    private fun onSessionDeadLocked() {
        forwardingActive = false
        currentConfig = null
        try { listenerSocket?.close() } catch (_: Exception) {}
        listenerSocket = null
        val s = session
        session = null
        try { s?.disconnect() } catch (_: Exception) {}
        for (f in forwards.toList()) {
            f.closeQuietly()
        }
        forwards.clear()
        setStatusLocked(
            TunnelStatus(
                state = SshTunnelState.ERROR,
                localPort = null,
                sshHost = status.sshHost,
                sshPort = status.sshPort,
                remoteHost = status.remoteHost,
                remotePort = status.remotePort,
                errorCode = TunnelErrorCodes.FORWARD_FAILED,
                errorMessage = "SSH session terminated",
            )
        )
    }

    // ------------------------------------------------------------------
    // Cleanup
    // ------------------------------------------------------------------

    private fun stopLocked(emit: Boolean) {
        val proc = openSshProcess
        val hadWork = forwardingActive || session != null || listenerSocket != null || acceptThread != null || proc != null
        val wasNonIdle = hadWork || status.state != SshTunnelState.IDLE
        forwardingActive = false
        currentConfig = null
        openSshProcess = null
        openSshMonitorThread?.interrupt()
        openSshMonitorThread = null
        if (proc != null) {
            destroyProcessGracefully(proc)
        }
        try { listenerSocket?.close() } catch (_: Exception) {}
        listenerSocket = null
        acceptThread?.interrupt()
        acceptThread = null
        val s = session
        session = null
        try { s?.disconnect() } catch (_: Exception) {}
        synchronized(lock) {
            for (f in forwards.toList()) {
                f.closeQuietly()
            }
            forwards.clear()
        }
        if (wasNonIdle) {
            status = TunnelStatus(
                state = SshTunnelState.IDLE,
                localPort = null,
                sshHost = status.sshHost,
                sshPort = status.sshPort,
                remoteHost = status.remoteHost,
                remotePort = status.remotePort,
            )
            if (emit) {
                statusListenerSafely(status)
            }
        }
    }

    // ------------------------------------------------------------------
    // Status helpers
    // ------------------------------------------------------------------

    private fun setStatusLocked(newStatus: TunnelStatus) {
        val previous = status
        status = newStatus
        if (newStatus != previous) {
            statusListenerSafely(newStatus)
        }
    }

    private fun statusListenerSafely(newStatus: TunnelStatus) {
        try {
            statusListener.onStatusChanged(newStatus)
        } catch (_: Throwable) {
            // Never crash the tunnel because a listener failed.
        }
    }

    private fun secretsOf(config: TunnelConfig?): List<String> {
        if (config == null) return emptyList()
        return listOfNotNull(config.password, config.privateKey, config.passphrase)
            .filter { it.isNotEmpty() }
    }

    // ------------------------------------------------------------------
    // Validation
    // ------------------------------------------------------------------

    /**
     * Detects an Ed25519 private key in text form (OpenSSH-format private key, PEM-wrapped
     * or raw). JSch 0.2.20 cannot sign with Ed25519 on Android (no Java-15+ JCE multi-release
     * support), so an Ed25519 key is rejected at validation time rather than failing deep
     * inside the SSH handshake. Deliberately conservative: only keys whose payload contains
     * the ssh-ed25519 wire marker are rejected; RSA/ECDSA keys pass through.
     */
    private fun isUnsupportedEd25519Key(privateKeyText: String): Boolean {
        val trimmed = privateKeyText.trim()
        if (trimmed.contains("ssh-ed25519")) return true
        // PEM-wrapped content: the PEM body is base64 of the OpenSSH wire blob.
        if (trimmed.contains("-----BEGIN")) {
            val body = trimmed.lineSequence()
                .map { it.trim() }
                .filter { it.isNotEmpty() && !it.startsWith("-----") }
                .joinToString("")
            if (body.isNotEmpty()) {
                try {
                    val decoded = Base64Util.decode(body)
                    if (String(decoded, Charsets.UTF_8).contains("ssh-ed25519")) return true
                } catch (_: Exception) {
                    // Not decodable PEM — fall through to the raw scan.
                }
            }
        }
        return false
    }

    private fun validateConfig(config: TunnelConfig) {
        val problems = mutableListOf<String>()
        val host = config.sshHost.trim()
        val user = config.sshUser.trim()
        val remoteHost = config.remoteHost.trim()

        if (host.isEmpty()) problems.add("sshHost must not be blank")
        if (user.isEmpty()) problems.add("sshUser must not be blank")
        if (remoteHost.isEmpty()) {
            problems.add("remoteHost must not be blank")
        } else if (remoteHost.lowercase(Locale.ROOT) !in LOOPBACK_HOSTS) {
            // Loopback only — the tunnel forwards to a local service, never a remote one.
            problems.add("remoteHost must be a loopback address (127.0.0.1, ::1 or localhost)")
        }
        if (config.sshPort !in 1..TunnelConfig.MAX_PORT) {
            problems.add("sshPort ${config.sshPort} out of range (1..65535)")
        }
        if (config.remotePort !in 1..TunnelConfig.MAX_PORT) {
            problems.add("remotePort ${config.remotePort} out of range (1..65535)")
        }
        if (config.localPort !in 0..TunnelConfig.MAX_PORT) {
            problems.add("localPort ${config.localPort} out of range (0..65535)")
        }
        if (config.connectTimeoutMs <= 0) problems.add("connectTimeoutMs must be > 0")

        when (config.authType) {
            AuthType.PASSWORD -> {
                if (config.password.isNullOrEmpty()) problems.add("password is required for PASSWORD auth")
            }
            AuthType.KEY -> {
                if (config.privateKey.isNullOrEmpty()) {
                    // App-managed Ed25519 key requires OpenSSH backend.
                    if (sshDir == null || OpenSsh.findSshBinary(nativeLibraryDir, isExecutable) == null) {
                        problems.add(
                            "OPENSSH_UNAVAILABLE: OpenSSH binary not found; cannot use app-managed key",
                        )
                    }
                } else if (isUnsupportedEd25519Key(config.privateKey)) {
                    // JSch 0.2.20's Ed25519 signing is JCE-only (multi-release JAR, JDK 15+).
                    // Android has no multi-release-JAR classes — the Ed25519 identity is a
                    // hard failure, so reject it up front as INVALID_CONFIG instead of
                    // letting the failure surface as an opaque runtime error.
                    problems.add(
                        "Ed25519 private keys are not supported on Android; use an RSA or ECDSA key",
                    )
                }
            }
        }

        if (problems.isNotEmpty()) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, problems.joinToString("; "))
        }
    }

    private fun validateProbeInput(sshHost: String, sshPort: Int, connectTimeoutMs: Int) {
        val problems = mutableListOf<String>()
        if (sshHost.trim().isEmpty()) problems.add("sshHost must not be blank")
        if (sshPort !in 1..TunnelConfig.MAX_PORT) problems.add("sshPort $sshPort out of range (1..65535)")
        if (connectTimeoutMs <= 0) problems.add("connectTimeoutMs must be > 0")
        if (problems.isNotEmpty()) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, problems.joinToString("; "))
        }
    }

    private fun validateTrustInputs(
        sshHost: String,
        sshPort: Int,
        algorithm: String,
        publicKeyBase64: String,
    ): TrustedHostKey {
        val problems = mutableListOf<String>()
        val host = sshHost.trim()
        if (host.isEmpty()) problems.add("sshHost must not be blank")
        if (sshPort !in 1..TunnelConfig.MAX_PORT) problems.add("sshPort $sshPort out of range (1..65535)")
        if (algorithm.trim().isEmpty()) problems.add("algorithm must not be blank")
        if (publicKeyBase64.trim().isEmpty()) problems.add("publicKeyBase64 must not be blank")

        val blob: ByteArray = try {
            Base64Util.decode(publicKeyBase64.trim())
        } catch (e: IllegalArgumentException) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "publicKeyBase64 is not valid base64", e)
        }

        val parsedAlgorithm = HostKeyInfos.parseAlgorithmFromPublicKeyBlob(blob)
        if (parsedAlgorithm == "unknown") {
            problems.add("publicKeyBase64 is not a valid SSH public key blob")
        } else if (!parsedAlgorithm.equals(algorithm.trim(), ignoreCase = true)) {
            problems.add("algorithm '$algorithm' does not match the key blob ('$parsedAlgorithm')")
        }

        if (problems.isNotEmpty()) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, problems.joinToString("; "))
        }
        return TrustedHostKey(parsedAlgorithm, publicKeyBase64.trim())
    }

    // ------------------------------------------------------------------
    // Per-connection forwarding
    // ------------------------------------------------------------------

    private inner class ForwardConnection(
        private val client: Socket,
        private val config: TunnelConfig,
        private val expectedSession: Session,
    ) {
        private val closed = AtomicBoolean(false)

        fun run() {
            val channel = try {
                val c = expectedSession.openChannel("direct-tcpip") as ChannelDirectTCPIP
                c.setHost(config.remoteHost)
                c.setPort(config.remotePort)
                // Wire the receive stream BEFORE connect() — data arriving between
                // connect() and getInputStream() would otherwise be silently dropped.
                val receive = c.getInputStream()
                c.connect()
                Pair(c, receive)
            } catch (_: Exception) {
                // Per-connection failure: close the client socket quietly.
                closeQuietly()
                return
            }

            val channelObj = channel.first
            val channelIn = channel.second
            val channelOut = try {
                channelObj.getOutputStream()
            } catch (_: Exception) {
                closeQuietly()
                closeQuietly(channelObj)
                return
            }

            try {
                pumpBothDirections(channelObj, channelIn, channelOut)
            } finally {
                closeQuietly(channelObj)
            }

            // EOF/exception propagates both directions.
            closeQuietly()
            closeQuietly(channelObj)
        }


        private fun startPump(pumpName: String, done: AtomicBoolean, channel: ChannelDirectTCPIP, body: () -> Unit) {
            Thread({
                try {
                    body()
                } finally {
                    done.set(true)
                    closeQuietly(channel)
                    closeQuietly()
                }
            }).apply {
                isDaemon = true
                name = pumpName
                start()
            }
        }

        private fun pumpBothDirections(
            channel: ChannelDirectTCPIP,
            channelIn: InputStream,
            channelOut: OutputStream,
        ) {
            val clientIn = client.getInputStream()
            val clientOut = client.getOutputStream()

            val pumpADone = AtomicBoolean(false)
            val pumpBDone = AtomicBoolean(false)

            startPump("DSHTunnel-pump-c2t", pumpADone, channel) {
                pump(clientIn, channelOut)
            }

            startPump("DSHTunnel-pump-t2c", pumpBDone, channel) {
                pump(channelIn, clientOut)
            }

            // Wait for either direction to finish; the close above unblocks the other.
            val deadline = System.currentTimeMillis() + 60_000
            while ((pumpADone.get().not() || pumpBDone.get().not()) && System.currentTimeMillis() < deadline) {
                Thread.sleep(5)
            }
        }

        private fun pump(input: InputStream, output: OutputStream) {
            val buffer = ByteArray(16 * 1024)
            try {
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    output.write(buffer, 0, read)
                    output.flush()
                }
            } catch (_: Exception) {
                // Fall through to closing both sides.
            } finally {
                try {
                    output.flush()
                } catch (_: Exception) {
                }
                try {
                    input.close()
                } catch (_: Exception) {
                }
            }
        }

        fun closeQuietly() {
            if (closed.getAndSet(true)) return
            try {
                client.close()
            } catch (_: Exception) {
            }
        }

        private fun closeQuietly(channel: ChannelDirectTCPIP?) {
            try {
                channel?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    // Host-key repository
    // ------------------------------------------------------------------

    private inner class TofuHostKeyRepository(
        private val store: HostKeyStore,
        private val storageKey: String,
    ) : HostKeyRepository {
        @Volatile
        var receivedKeyBytes: ByteArray? = null
            private set
        @Volatile
        var receivedAlgorithm: String? = null
            private set

        override fun check(host: String?, key: ByteArray): Int {
            receivedKeyBytes = key
            receivedAlgorithm = HostKeyInfos.parseAlgorithmFromPublicKeyBlob(key)
            val trusted = store.load(storageKey) ?: return HostKeyRepository.NOT_INCLUDED
            val probeKey = HostKeyInfos.base64Of(key)
            if (trusted.algorithm.equals(receivedAlgorithm ?: "", ignoreCase = true) &&
                trusted.publicKeyBase64 == probeKey
            ) {
                return HostKeyRepository.OK
            }
            return HostKeyRepository.CHANGED
        }

        override fun add(hostkey: HostKey?, ui: UserInfo?) {
            throw UnsupportedOperationException("host key addition is not permitted; trust via trustHostKey()")
        }

        override fun remove(host: String?, type: String?) {
            throw UnsupportedOperationException("host key removal is not permitted; forget via forgetHostKey()")
        }

        override fun remove(host: String?, type: String?, key: ByteArray?) {
            throw UnsupportedOperationException("host key removal is not permitted; forget via forgetHostKey()")
        }

        override fun getKnownHostsRepositoryID(): String = "dsh-portal-tofu"

        override fun getHostKey(): Array<HostKey> = emptyArray()

        override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
    }

    private inner class ProbeHostKeyRepository : HostKeyRepository {
        @Volatile
        var receivedKeyBytes: ByteArray? = null
            private set
        @Volatile
        var receivedAlgorithm: String? = null
            private set

        override fun check(host: String?, key: ByteArray): Int {
            receivedKeyBytes = key
            receivedAlgorithm = HostKeyInfos.parseAlgorithmFromPublicKeyBlob(key)
            return HostKeyRepository.OK
        }

        override fun add(hostkey: HostKey?, ui: UserInfo?) {
            throw UnsupportedOperationException()
        }

        override fun remove(host: String?, type: String?) {
            throw UnsupportedOperationException()
        }

        override fun remove(host: String?, type: String?, key: ByteArray?) {
            throw UnsupportedOperationException()
        }

        override fun getKnownHostsRepositoryID(): String = "dsh-portal-probe"

        override fun getHostKey(): Array<HostKey> = emptyArray()

        override fun getHostKey(host: String?, type: String?): Array<HostKey> = emptyArray()
    }
}

internal fun defaultProbeLoopbackPort(port: Int, timeoutMs: Int): Boolean {
    return try {
        Socket().use { socket ->
            socket.connect(InetSocketAddress("127.0.0.1", port), timeoutMs.coerceAtLeast(1))
        }
        true
    } catch (_: IOException) {
        false
    }
}
