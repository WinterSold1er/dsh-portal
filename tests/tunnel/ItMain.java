package com.wintersold1er.dshportal.tunnel;

import java.net.HttpURLConnection;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Integration driver for the DSHTunnel core. Invoked by tests/tunnel/run-it.sh.
 *
 * argv: <sshUser> <privateKeyPath> <sshPort> <connectTimeoutMs> <targetHost> <targetPort>
 *
 * Prints probe/trust/start results and asserts:
 *  - probeHostKey returns algorithm + SHA256 fingerprint (no authentication)
 *  - start() connects KEY-auth and forwards to targetHost:targetPort
 *  - HTTP GET through the tunnel returns 401 (DSH login page)
 *  - stop() releases the local port (connection refused afterwards)
 *  - a corrupted pin triggers HOST_KEY_MISMATCH
 *  - a wrong password triggers AUTH_FAILED
 */
public class ItMain {

    private static void fail(String message) {
        System.err.println("FAIL: " + message);
        System.exit(1);
    }

    private static String describe(Throwable t) {
        if (t instanceof TunnelException) {
            return t.getClass().getSimpleName() + " code=" + ((TunnelException) t).getCode()
                    + ": " + t.getMessage();
        }
        return t.getClass().getName() + ": " + t.getMessage();
    }

    private static int httpGet(String url) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestMethod("GET");
            try {
                return conn.getResponseCode();
            } finally {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        } catch (Exception e) {
            return -1;
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 6) {
            fail("usage: ItMain <sshUser> <privateKeyPath> <sshPort> <connectTimeoutMs> <targetHost> <targetPort>");
            return;
        }
        String sshUser = args[0];
        String keyPath = args[1];
        int sshPort = Integer.parseInt(args[2]);
        int connectTimeoutMs = Integer.parseInt(args[3]);
        String targetHost = args[4];
        int targetPort = Integer.parseInt(args[5]);

        String keyText = new String(Files.readAllBytes(Path.of(keyPath)), StandardCharsets.UTF_8);

        // ---------- probe (no authentication) ----------
        SshTunnelCore probeCore = new SshTunnelCore(new InMemoryHostKeyStore(), (s) -> {});
        HostKeyInfo probe;
        try {
            probe = probeCore.probeHostKey("127.0.0.1", sshPort, connectTimeoutMs);
        } catch (Exception e) {
            fail("probeHostKey failed: " + describe(e));
            return;
        }
        System.out.println("PROBE algorithm=" + probe.getAlgorithm() + " fp=" + probe.getFingerprintSha256());
        if (probe.getAlgorithm() == null || probe.getAlgorithm().isBlank() || probe.getAlgorithm().equals("unknown")) {
            fail("probe returned unknown algorithm");
            return;
        }

        // ---------- TOFU trust ----------
        SshTunnelCore core = new SshTunnelCore(new InMemoryHostKeyStore(), (s) -> {});
        core.trustHostKey("127.0.0.1", sshPort, probe.getAlgorithm(), probe.getPublicKeyBase64());
        System.out.println("TOFU_TRUSTED algorithm=" + probe.getAlgorithm());

        // ---------- start (KEY auth) ----------
        TunnelConfig config = new TunnelConfig(
            "127.0.0.1", sshPort, sshUser, AuthType.KEY, targetPort,
            targetHost, 0, null, keyText, null, connectTimeoutMs
        );
        TunnelStatus status;
        try {
            status = core.start(config);
        } catch (Exception e) {
            fail("start failed: " + describe(e));
            return;
        }
        if (status.getLocalPort() == null || status.getLocalPort() <= 0) {
            fail("status.localPort is null/<=0 after start: " + status.getLocalPort());
            return;
        }
        int localPort = status.getLocalPort();
        System.out.println("CONNECTED localPort=" + localPort + " state=" + status.getState()
                + " fp=" + status.getHostKeyFingerprint());
        System.out.flush();
        if (status.getState() != SshTunnelState.CONNECTED) {
            fail("expected CONNECTED state, got " + status.getState());
            return;
        }

        // ---------- assert the listener is bound to 127.0.0.1 only ----------
        boolean listenerLoopOnly = false;
        String ssOut = "";
        try {
            Process p = new ProcessBuilder("ss", "-tln").start();
            ssOut = new String(p.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            p.waitFor();
            // ss renders the IPv4-mapped loopback as "[::ffff:127.0.0.1]:port" on dual-stack hosts.
            listenerLoopOnly = java.util.regex.Pattern
                    .compile("(?:127\\.0\\.0\\.1|\\[::ffff:127\\.0\\.0\\.1\\]):" + localPort + "([ \\t]|$)",
                            java.util.regex.Pattern.MULTILINE)
                    .matcher(ssOut).find();
        } catch (Exception e) {
            fail("could not query listening sockets: " + e);
            return;
        }
        if (!listenerLoopOnly) {
            fail("listener is not bound to 127.0.0.1:" + localPort);
            return;
        }
        System.out.println("LISTENER_LOOPBACK_ONLY port=" + localPort);

        // ---------- HTTP GET through the tunnel ----------
        int httpCode = httpGet("http://127.0.0.1:" + localPort + "/");
        System.out.println("HTTP status=" + httpCode);
        if (httpCode != 401) {
            fail("expected HTTP 401 through the tunnel, got " + httpCode);
            return;
        }

        // ---------- stop ----------
        TunnelStatus stopped = core.stop();
        System.out.println("STOPPED state=" + stopped.getState());
        if (stopped.getState() != SshTunnelState.IDLE) {
            fail("expected IDLE state after stop, got " + stopped.getState());
            return;
        }

        // ---------- port released after stop ----------
        boolean portReleased = false;
        try (Socket s = new Socket("127.0.0.1", localPort)) {
            // connected — NOT released
        } catch (Exception e) {
            portReleased = true;
        }
        if (!portReleased) {
            fail("localPort " + localPort + " is still accepting connections after stop");
            return;
        }
        System.out.println("PORT_RELEASED port=" + localPort);

        // ---------- wrong host-key pin -> HOST_KEY_MISMATCH ----------
        SshTunnelCore mismatchCore = new SshTunnelCore(new InMemoryHostKeyStore(), (s) -> {});
        byte[] blob = java.util.Base64.getDecoder().decode(probe.getPublicKeyBase64());
        for (int i = Math.max(0, blob.length - 16); i < blob.length; i++) {
            blob[i] = (byte) (blob[i] ^ 0x40);
        }
        String corrupted = java.util.Base64.getEncoder().encodeToString(blob);
        mismatchCore.trustHostKey("127.0.0.1", sshPort, probe.getAlgorithm(), corrupted);
        try {
            mismatchCore.start(config);
            fail("expected HOST_KEY_MISMATCH for corrupted pin");
            return;
        } catch (Exception e) {
            if (!(e instanceof TunnelException)) {
                fail("expected TunnelException, got " + describe(e));
                return;
            }
            if (!"HOST_KEY_MISMATCH".equals(((TunnelException) e).getCode())) {
                fail("expected HOST_KEY_MISMATCH, got code=" + ((TunnelException) e).getCode());
                return;
            }
            System.out.println("MISMATCH_DETECTED code=" + ((TunnelException) e).getCode());
        }

        // ---------- wrong password -> AUTH_FAILED ----------
        SshTunnelCore passwordCore = new SshTunnelCore(new InMemoryHostKeyStore(), (s) -> {});
        passwordCore.trustHostKey("127.0.0.1", sshPort, probe.getAlgorithm(), probe.getPublicKeyBase64());
        TunnelConfig pwConfig = new TunnelConfig(
            "127.0.0.1", sshPort, sshUser, AuthType.PASSWORD, targetPort,
            targetHost, 0, "definitely-wrong-password-12345", null, null, connectTimeoutMs
        );
        try {
            passwordCore.start(pwConfig);
            fail("expected AUTH_FAILED for wrong password");
            return;
        } catch (Exception e) {
            if (!(e instanceof TunnelException)) {
                fail("expected TunnelException, got " + describe(e));
                return;
            }
            if (!"AUTH_FAILED".equals(((TunnelException) e).getCode())) {
                fail("expected AUTH_FAILED, got code=" + ((TunnelException) e).getCode());
                return;
            }
            System.out.println("AUTH_FAILURE_DETECTED code=" + ((TunnelException) e).getCode());
        }

        System.out.println("OK");
        System.exit(0);
    }
}
