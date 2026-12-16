package com.wintersold1er.dshportal.tunnel;

import java.io.File;
import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;

/**
 * JVM integration test driver for the OpenSSH backend (Ed25519 key + ssh subprocess).
 * Invoked by tests/tunnel/run-openssh-it.sh.
 */
public final class OpenSshItMain {
    public static void main(String[] args) throws Exception {
        if (args.length < 7) {
            System.err.println(
                "usage: OpenSshItMain <sshUser> <sshDir> <nativeLibDir> <sshPort> <timeoutMs> <remoteHost> <remotePort>"
            );
            System.exit(2);
        }
        String sshUser = args[0];
        File sshDir = new File(args[1]);
        String nativeLibDir = args[2];
        int sshPort = Integer.parseInt(args[3]);
        int timeoutMs = Integer.parseInt(args[4]);
        String remoteHost = args[5];
        int remotePort = Integer.parseInt(args[6]);

        InMemoryHostKeyStore store = new InMemoryHostKeyStore();
        SshTunnelCore core = new SshTunnelCore(
            store,
            s -> {},
            sshDir,
            nativeLibDir,
            SystemProcessStarter.INSTANCE,
            f -> f.isFile() && f.canExecute(),
            SshTunnelCoreKt::defaultProbeLoopbackPort
        );

        // 1. Probe host key (TOFU)
        HostKeyInfo probed = core.probeHostKey("127.0.0.1", sshPort, timeoutMs);
        System.out.println("[openssh-it] probed host key: " + probed.getAlgorithm() + " " + probed.getFingerprintSha256());

        // 2. Trust host key
        core.trustHostKey("127.0.0.1", sshPort, probed.getAlgorithm(), probed.getPublicKeyBase64());

        // 3. Start OpenSSH tunnel with app-managed Ed25519 key (privateKey == null)
        TunnelConfig cfg = new TunnelConfig(
            "127.0.0.1",
            sshPort,
            sshUser,
            AuthType.KEY,
            remotePort,
            remoteHost,
            0,
            null,
            null,
            null,
            timeoutMs
        );
        TunnelStatus status = core.start(cfg);
        if (status.getState() != SshTunnelState.CONNECTED || status.getLocalPort() == null) {
            throw new AssertionError("expected CONNECTED, got " + status);
        }
        int localPort = status.getLocalPort();
        System.out.println("[openssh-it] connected on 127.0.0.1:" + localPort);

        // 4. Verify forwarded traffic reaches target port
        HttpURLConnection conn = (HttpURLConnection) new URL("http://127.0.0.1:" + localPort + "/").openConnection();
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(3000);
        int code = conn.getResponseCode();
        conn.disconnect();
        System.out.println("[openssh-it] HTTP GET / via OpenSSH tunnel -> " + code);
        if (code <= 0) {
            throw new AssertionError("unexpected HTTP status: " + code);
        }

        // 5. Stop and verify port released
        TunnelStatus stopped = core.stop();
        if (stopped.getState() != SshTunnelState.IDLE) {
            throw new AssertionError("expected IDLE after stop, got " + stopped);
        }
        Thread.sleep(150);
        try (Socket s = new Socket("127.0.0.1", localPort)) {
            throw new AssertionError("expected localPort " + localPort + " to be released after stop()");
        } catch (java.io.IOException expected) {
            System.out.println("[openssh-it] port " + localPort + " released");
        }

        // 6. Corrupted pin -> HOST_KEY_MISMATCH
        // Valid SSH wire-format ed25519 blob (32 zero bytes) that does not match sshd's key
        core.trustHostKey(
            "127.0.0.1",
            sshPort,
            "ssh-ed25519",
            "AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        );
        try {
            core.start(cfg);
            throw new AssertionError("expected HOST_KEY_MISMATCH");
        } catch (Exception rawEx) {
            if (!(rawEx instanceof TunnelException)) {
                throw rawEx;
            }
            TunnelException ex = (TunnelException) rawEx;
            if (!TunnelErrorCodes.HOST_KEY_MISMATCH.equals(ex.getCode())) {
                throw new AssertionError("expected HOST_KEY_MISMATCH, got " + ex.getCode() + ": " + ex.getMessage());
            }
            System.out.println("[openssh-it] corrupted pin -> HOST_KEY_MISMATCH OK");
        }
    }
}
