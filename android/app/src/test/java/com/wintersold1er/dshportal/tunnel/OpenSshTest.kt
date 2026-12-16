package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermission
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class OpenSshTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    // ---- Binary discovery ----

    @Test
    fun `sshCandidates orders nativeLibraryDir then ssh-core then system bin`() {
        val candidates = OpenSsh.sshCandidates("/data/app/lib/arm64")
        assertEquals(
            listOf(
                "/data/app/lib/arm64/libdshssh.so",
                "/system/usr/libexec/ssh-core/ssh",
                "/system/bin/ssh",
            ),
            candidates,
        )
    }

    @Test
    fun `keygenCandidates orders nativeLibraryDir then ssh-core then system bin`() {
        val candidates = OpenSsh.keygenCandidates("/data/app/lib/arm64")
        assertEquals(
            listOf(
                "/data/app/lib/arm64/libdshssh-keygen.so",
                "/system/usr/libexec/ssh-core/ssh-keygen",
                "/system/bin/ssh-keygen",
            ),
            candidates,
        )
    }

    @Test
    fun `buildEnv prepends nativeLibraryDir before system usr lib`() {
        assertEquals(
            mapOf("LD_LIBRARY_PATH" to "/data/app/lib/arm64:/system/usr/lib"),
            OpenSsh.buildEnv("/data/app/lib/arm64"),
        )
        assertEquals(
            mapOf("LD_LIBRARY_PATH" to "/system/usr/lib"),
            OpenSsh.buildEnv(null),
        )
        assertEquals(
            mapOf("LD_LIBRARY_PATH" to "/system/usr/lib"),
            OpenSsh.buildEnv("  "),
        )
    }

    @Test
    fun `findSshBinary picks first executable candidate`() {
        val found = OpenSsh.findSshBinary("/native") { f ->
            f.path == "/system/usr/libexec/ssh-core/ssh" || f.path == "/system/bin/ssh"
        }
        assertEquals("/system/usr/libexec/ssh-core/ssh", found)
    }

    @Test
    fun `requireSshBinary throws INVALID_CONFIG with OPENSSH_UNAVAILABLE when missing`() {
        val ex = assertThrows(TunnelException::class.java) {
            OpenSsh.requireSshBinary("/native") { false }
        }
        assertEquals(TunnelErrorCodes.INVALID_CONFIG, ex.code)
        assertTrue(ex.message!!.contains("OPENSSH_UNAVAILABLE"))
    }

    // ---- Command construction & known_hosts ----

    @Test
    fun `buildKeygenCommand produces expected arguments`() {
        val cmd = OpenSsh.buildKeygenCommand(
            keygenPath = "/system/usr/libexec/ssh-core/ssh-keygen",
            keyPath = "/data/user/0/app/files/ssh/id_ed25519",
        )
        assertEquals(
            listOf(
                "/system/usr/libexec/ssh-core/ssh-keygen",
                "-q", "-t", "ed25519",
                "-N", "",
                "-C", "dsh-portal",
                "-f", "/data/user/0/app/files/ssh/id_ed25519",
            ),
            cmd,
        )
    }

    @Test
    fun `parseFingerprint extracts SHA256 token from ssh-keygen -lf output`() {
        val fp = OpenSsh.parseFingerprint("256 SHA256:abc123XYZ/+= dsh-portal (ED25519)\n")
        assertEquals("SHA256:abc123XYZ/+=", fp)
        assertNull(OpenSsh.parseFingerprint("invalid output"))
    }

    @Test
    fun `formatKnownHostsLine omits port for 22 and brackets host for non-22`() {
        assertEquals(
            "example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest",
            OpenSsh.formatKnownHostsLine("example.com", 22, "ssh-ed25519", "AAAAC3NzaC1lZDI1NTE5AAAAITest"),
        )
        assertEquals(
            "[::1]:2222 ssh-rsa AAAAB3NzaC1yc2E",
            OpenSsh.formatKnownHostsLine("[::1]", 2222, "ssh-rsa", "AAAAB3NzaC1yc2E"),
        )
    }

    @Test
    fun `buildTunnelCommand includes all required options and brackets ipv6 remoteHost`() {
        val cmd = OpenSsh.buildTunnelCommand(
            sshPath = "/system/usr/libexec/ssh-core/ssh",
            sshHost = "my.host",
            sshPort = 2222,
            sshUser = "alice",
            keyPath = "/files/ssh/id_ed25519",
            knownHostsPath = "/files/ssh/known_hosts",
            localPort = 13080,
            remoteHost = "::1",
            remotePort = 3080,
            hostKeyAlgorithm = "ssh-ed25519",
        )
        assertEquals(
            listOf(
                "/system/usr/libexec/ssh-core/ssh",
                "-N",
                "-p", "2222",
                "-i", "/files/ssh/id_ed25519",
                "-o", "BatchMode=yes",
                "-o", "IdentitiesOnly=yes",
                "-o", "PreferredAuthentications=publickey",
                "-o", "StrictHostKeyChecking=yes",
                "-o", "UserKnownHostsFile=/files/ssh/known_hosts",
                "-o", "HostKeyAlgorithms=ssh-ed25519",
                "-o", "ExitOnForwardFailure=yes",
                "-o", "ServerAliveInterval=15",
                "-o", "ServerAliveCountMax=3",
                "-L", "127.0.0.1:13080:[::1]:3080",
                "alice@my.host",
            ),
            cmd,
        )
    }

    @Test
    fun `hostKeyAlgorithmsFor maps pin algorithm to HostKeyAlgorithms option`() {
        assertEquals("ecdsa-sha2-nistp256", OpenSsh.hostKeyAlgorithmsFor("ecdsa-sha2-nistp256"))
        assertEquals("ssh-ed25519", OpenSsh.hostKeyAlgorithmsFor("ssh-ed25519"))
        assertEquals(
            "rsa-sha2-512,rsa-sha2-256,ssh-rsa",
            OpenSsh.hostKeyAlgorithmsFor("ssh-rsa"),
        )
        assertEquals("some-future-key-type", OpenSsh.hostKeyAlgorithmsFor("some-future-key-type"))
    }

    @Test
    fun `buildTunnelCommand embeds mapped HostKeyAlgorithms and passes unknown algorithm through`() {
        fun cmdFor(algorithm: String) = OpenSsh.buildTunnelCommand(
            sshPath = "/usr/bin/ssh",
            sshHost = "my.host",
            sshPort = 22,
            sshUser = "alice",
            keyPath = "/tmp/id_ed25519",
            knownHostsPath = "/tmp/known_hosts",
            localPort = 13080,
            remoteHost = "127.0.0.1",
            remotePort = 3080,
            hostKeyAlgorithm = algorithm,
        )

        val ecdsa = cmdFor("ecdsa-sha2-nistp256")
        assertTrue(ecdsa.contains("HostKeyAlgorithms=ecdsa-sha2-nistp256"))

        val ed25519 = cmdFor("ssh-ed25519")
        assertTrue(ed25519.contains("HostKeyAlgorithms=ssh-ed25519"))

        val rsa = cmdFor("ssh-rsa")
        assertTrue(rsa.contains("HostKeyAlgorithms=rsa-sha2-512,rsa-sha2-256,ssh-rsa"))

        val unknown = cmdFor("some-future-key-type")
        assertTrue(unknown.contains("HostKeyAlgorithms=some-future-key-type"))
    }

    // ---- Error mapping ----

    @Test
    fun `classifyStderr maps standard OpenSSH errors`() {
        assertEquals(
            TunnelErrorCodes.AUTH_FAILED,
            OpenSsh.classifyStderr("alice@host: Permission denied (publickey).").code,
        )
        assertEquals(
            TunnelErrorCodes.FORWARD_FAILED,
            OpenSsh.classifyStderr("bind [127.0.0.1]:3080: Address already in use\nchannel_setup_fwd_listener_tcpip: cannot listen to port: 3080").code,
        )
        assertEquals(
            TunnelErrorCodes.SSH_UNREACHABLE,
            OpenSsh.classifyStderr("ssh: connect to host 10.0.0.1 port 22: Connection refused").code,
        )
        assertEquals(
            TunnelErrorCodes.SSH_UNREACHABLE,
            OpenSsh.classifyStderr("ssh: connect to host 10.0.0.1 port 22: Connection timed out").code,
        )
        assertEquals(
            TunnelErrorCodes.HOST_KEY_MISMATCH,
            OpenSsh.classifyStderr("@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed.").code,
        )
    }

    @Test
    fun `classifyStderr truncates and scrubs secrets for INTERNAL`() {
        val secret = "super-secret-token-value"
        val longErr = "unexpected failure with $secret " + "x".repeat(500)
        val ex = OpenSsh.classifyStderr(longErr, exitCode = 255, secrets = listOf(secret))
        assertEquals(TunnelErrorCodes.INTERNAL, ex.code)
        assertFalse(ex.message!!.contains(secret))
        assertTrue(ex.message!!.contains("<redacted>"))
        // Prefix + 300 chars + "..."
        assertTrue(ex.message!!.length < 350)
    }

    // ---- Port allocation ----

    @Test
    fun `allocateEphemeralPort returns valid port`() {
        val port = OpenSsh.allocateEphemeralPort()
        assertTrue("expected valid port, got $port", port in 1..65535)
    }

    // ---- Key manager (temp dir + fake process starter) ----

    @Test
    fun `keyManager ensureKey getPublicKey regenerateKey lifecycle`() {
        val sshDir = File(tempFolder.root, "ssh")
        var keygenCalls = 0
        val starter = ProcessStarter { cmd, env ->
            assertEquals(OpenSsh.LD_LIBRARY_PATH_VALUE, env["LD_LIBRARY_PATH"])
            if (cmd.contains("-t")) {
                keygenCalls++
                val fIdx = cmd.indexOf("-f")
                val privFile = File(cmd[fIdx + 1])
                val pubFile = File("${privFile.absolutePath}.pub")
                privFile.writeText("-----BEGIN OPENSSH PRIVATE KEY-----\nfake-$keygenCalls\n")
                pubFile.writeText("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKey$keygenCalls dsh-portal\n")
                FakeManagedProcess(exitCode = 0)
            } else if (cmd.contains("-lf")) {
                FakeManagedProcess(
                    exitCode = 0,
                    stdoutText = "256 SHA256:FakeFingerprint$keygenCalls dsh-portal (ED25519)\n",
                )
            } else {
                FakeManagedProcess(exitCode = 1, stderrText = "unexpected cmd")
            }
        }
        val km = OpenSshKeyManager(
            sshDir = sshDir,
            processStarter = starter,
            isExecutable = { it.path == "/system/usr/libexec/ssh-core/ssh-keygen" },
        )

        assertNull(km.getPublicKey())

        val first = km.ensureKey()
        assertEquals(1, keygenCalls)
        assertEquals("ssh-ed25519", first.algorithm)
        assertEquals("SHA256:FakeFingerprint1", first.fingerprintSha256)
        assertTrue(first.publicKey.startsWith("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKey1"))
        assertEquals(File(sshDir, "id_ed25519").absolutePath, first.keyPath)

        // Permissions: dir 0700, private key 0600
        assertEquals(
            setOf(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE,
                PosixFilePermission.OWNER_EXECUTE,
            ),
            Files.getPosixFilePermissions(sshDir.toPath()),
        )
        assertEquals(
            setOf(
                PosixFilePermission.OWNER_READ,
                PosixFilePermission.OWNER_WRITE,
            ),
            Files.getPosixFilePermissions(File(sshDir, "id_ed25519").toPath()),
        )

        // Second ensureKey reuses existing key
        val second = km.ensureKey()
        assertEquals(1, keygenCalls)
        assertEquals(first, second)
        assertEquals(first.publicKey, km.getPublicKey())

        // regenerateKey creates a new key
        val regen = km.regenerateKey()
        assertEquals(2, keygenCalls)
        assertEquals("SHA256:FakeFingerprint2", regen.fingerprintSha256)
        assertTrue(regen.publicKey.contains("FakeKey2"))
    }

    // ---- SshTunnelCore OpenSSH routing ----

    @Test
    fun `core OpenSSH key auth requires pinned host key`() {
        val sshDir = File(tempFolder.root, "ssh")
        val core = SshTunnelCore(
            hostKeyStore = InMemoryHostKeyStore(),
            sshDir = sshDir,
            processStarter = ProcessStarter { _, _ -> FakeManagedProcess(exitCode = 0) },
            isExecutable = { it.path == "/system/usr/libexec/ssh-core/ssh" },
        )
        val ex = assertThrows(TunnelException::class.java) {
            core.start(
                TunnelConfig(
                    sshHost = "10.0.0.2",
                    sshPort = 22,
                    sshUser = "alice",
                    authType = AuthType.KEY,
                    remotePort = 3080,
                ),
            )
        }
        assertEquals(TunnelErrorCodes.HOST_KEY_UNKNOWN, ex.code)
    }

    @Test
    fun `core OpenSSH connects, writes known_hosts, monitors exit, and stops idempotently`() {
        val sshDir = File(tempFolder.root, "ssh")
        val store = InMemoryHostKeyStore().apply {
            save("10.0.0.2:22", TrustedHostKey("ssh-ed25519", "AAAAC3NzaC1lZDI1NTE5AAAAIHostKey"))
        }
        val statuses = mutableListOf<TunnelStatus>()
        val errorStatusLatch = CountDownLatch(1)
        var runningProc: FakeManagedProcess? = null
        var capturedCmd: List<String>? = null
        var capturedEnv: Map<String, String>? = null

        val starter = ProcessStarter { cmd, env ->
            if (cmd.first().endsWith("ssh-keygen")) {
                if (cmd.contains("-t")) {
                    val priv = File(cmd[cmd.indexOf("-f") + 1])
                    priv.writeText("fake-priv")
                    File("${priv.absolutePath}.pub").writeText("ssh-ed25519 AAAAC3FakePub dsh-portal\n")
                    FakeManagedProcess(exitCode = 0)
                } else {
                    FakeManagedProcess(exitCode = 0, stdoutText = "256 SHA256:KeyFp dsh-portal (ED25519)\n")
                }
            } else {
                capturedCmd = cmd
                capturedEnv = env
                FakeManagedProcess(keepAlive = true).also { runningProc = it }
            }
        }

        val core = SshTunnelCore(
            hostKeyStore = store,
            statusListener = { s ->
                statuses.add(s)
                if (s.state == SshTunnelState.ERROR) errorStatusLatch.countDown()
            },
            sshDir = sshDir,
            processStarter = starter,
            isExecutable = {
                it.path == "/system/usr/libexec/ssh-core/ssh" ||
                    it.path == "/system/usr/libexec/ssh-core/ssh-keygen"
            },
            probeLoopbackPort = { _, _ -> true },
        )

        val status = core.start(
            TunnelConfig(
                sshHost = "10.0.0.2",
                sshPort = 22,
                sshUser = "alice",
                authType = AuthType.KEY,
                remotePort = 3080,
                localPort = 0,
            ),
        )
        assertEquals(SshTunnelState.CONNECTED, status.state)
        assertNotNull(status.localPort)
        assertTrue(status.localPort!! in 1..65535)
        assertEquals(OpenSsh.LD_LIBRARY_PATH_VALUE, capturedEnv?.get("LD_LIBRARY_PATH"))
        assertTrue(capturedCmd!!.contains("StrictHostKeyChecking=yes"))

        val knownHosts = File(sshDir, "known_hosts")
        assertTrue(knownHosts.isFile)
        assertEquals(
            "10.0.0.2 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHostKey",
            knownHosts.readText(Charsets.UTF_8).trim(),
        )

        // Simulate unexpected ssh process exit -> ERROR status emitted
        runningProc!!.finishWith(exitCode = 255, stderr = "Connection reset by peer")
        assertTrue("expected ERROR status from monitor thread", errorStatusLatch.await(3, TimeUnit.SECONDS))
        assertEquals(SshTunnelState.ERROR, core.getStatus().state)
        assertEquals(TunnelErrorCodes.SSH_UNREACHABLE, core.getStatus().errorCode)

        // stop() is idempotent
        val stopped = core.stop()
        assertEquals(SshTunnelState.IDLE, stopped.state)
        assertEquals(SshTunnelState.IDLE, core.stop().state)
    }

    @Test
    fun `core OpenSSH maps early exit Permission denied to AUTH_FAILED`() {
        val sshDir = File(tempFolder.root, "ssh")
        val store = InMemoryHostKeyStore().apply {
            save("10.0.0.2:22", TrustedHostKey("ssh-ed25519", "AAAAC3NzaC1lZDI1NTE5AAAAIHostKey"))
        }
        val starter = ProcessStarter { cmd, _ ->
            if (cmd.first().endsWith("ssh-keygen")) {
                if (cmd.contains("-t")) {
                    val priv = File(cmd[cmd.indexOf("-f") + 1])
                    priv.writeText("fake-priv")
                    File("${priv.absolutePath}.pub").writeText("ssh-ed25519 AAAAC3FakePub dsh-portal\n")
                    FakeManagedProcess(exitCode = 0)
                } else {
                    FakeManagedProcess(exitCode = 0, stdoutText = "256 SHA256:KeyFp dsh-portal (ED25519)\n")
                }
            } else {
                FakeManagedProcess(
                    exitCode = 255,
                    stderrText = "alice@10.0.0.2: Permission denied (publickey).\n",
                )
            }
        }

        val core = SshTunnelCore(
            hostKeyStore = store,
            sshDir = sshDir,
            processStarter = starter,
            isExecutable = {
                it.path == "/system/usr/libexec/ssh-core/ssh" ||
                    it.path == "/system/usr/libexec/ssh-core/ssh-keygen"
            },
            probeLoopbackPort = { _, _ -> false },
        )

        val ex = assertThrows(TunnelException::class.java) {
            core.start(
                TunnelConfig(
                    sshHost = "10.0.0.2",
                    sshPort = 22,
                    sshUser = "alice",
                    authType = AuthType.KEY,
                    remotePort = 3080,
                    connectTimeoutMs = 2000,
                ),
            )
        }
        assertEquals(TunnelErrorCodes.AUTH_FAILED, ex.code)
        assertEquals(SshTunnelState.ERROR, core.getStatus().state)
        assertEquals(TunnelErrorCodes.AUTH_FAILED, core.getStatus().errorCode)
    }
}

private class FakeManagedProcess(
    @Volatile private var exitCode: Int = 0,
    stdoutText: String = "",
    stderrText: String = "",
    private val keepAlive: Boolean = false,
) : ManagedProcess {
    private val doneLatch = CountDownLatch(if (keepAlive) 1 else 0)
    @Volatile
    private var alive: Boolean = keepAlive
    private val stderrStream = if (keepAlive) BlockingStringInputStream() else ByteArrayInputStream(stderrText.toByteArray(Charsets.UTF_8))
    private val stdoutStream = ByteArrayInputStream(stdoutText.toByteArray(Charsets.UTF_8))

    override val isAlive: Boolean get() = alive
    override val errorStream: InputStream get() = stderrStream
    override val inputStream: InputStream get() = stdoutStream

    override fun exitValue(): Int {
        if (alive) throw IllegalThreadStateException("process still alive")
        return exitCode
    }

    override fun waitFor(): Int {
        doneLatch.await()
        return exitCode
    }

    override fun waitFor(timeout: Long, unit: TimeUnit): Boolean {
        return doneLatch.await(timeout, unit)
    }

    override fun destroy() {
        finishWith(143, "")
    }

    override fun destroyForcibly() {
        finishWith(137, "")
    }

    fun finishWith(exitCode: Int, stderr: String) {
        this.exitCode = exitCode
        if (stderrStream is BlockingStringInputStream) {
            stderrStream.closeWith(stderr)
        }
        alive = false
        doneLatch.countDown()
    }
}

private class BlockingStringInputStream : InputStream() {
    private val lock = Object()
    private var data: ByteArray = ByteArray(0)
    private var pos = 0
    private var closed = false

    fun closeWith(text: String) {
        synchronized(lock) {
            data = text.toByteArray(Charsets.UTF_8)
            closed = true
            lock.notifyAll()
        }
    }

    override fun read(): Int {
        val b = ByteArray(1)
        val n = read(b, 0, 1)
        return if (n <= 0) -1 else (b[0].toInt() and 0xff)
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
        synchronized(lock) {
            while (pos >= data.size && !closed) {
                lock.wait()
            }
            if (pos >= data.size && closed) return -1
            val n = minOf(len, data.size - pos)
            System.arraycopy(data, pos, b, off, n)
            pos += n
            return n
        }
    }
}
