package com.wintersold1er.dshportal.tunnel

/**
 * Pure payload construction for the React Native bridge.
 *
 * Everything here is JVM-testable (no android.* / react-android types) and returns plain
 * `Map<String, Any?>` values. The module (SshTunnelModule) converts them with
 * `Arguments.makeNativeMap(map)` at the bridge boundary, which recursively turns nested
 * Maps/Lists into WritableNativeMap/WritableNativeArray and putNull()s null values —
 * exactly what `Arguments.fromJavaArgs` accepts on the JS side.
 *
 * Contract (docs/ARCHITECTURE.md §6):
 *  - HostKeyInfo payload: `{ algorithm, fingerprintSha256, publicKeyBase64 }`
 *  - TunnelStatus payload: `{ state, localPort, sshHost, sshPort, remoteHost, remotePort,
 *    hostKeyFingerprint, errorCode, errorMessage }` (localPort/hostKeyFingerprint/errorCode/
 *    errorMessage may be null)
 */
object TunnelPayloads {

    /** Builds the `HostKeyInfo` payload shared by probeHostKey and getTrustedHostKey. */
    fun probeHostKeyMap(info: HostKeyInfo): Map<String, Any?> = linkedMapOf(
        "algorithm" to info.algorithm,
        "fingerprintSha256" to info.fingerprintSha256,
        "publicKeyBase64" to info.publicKeyBase64,
    )

    /**
     * Builds the `HostKeyInfo` payload for a previously trusted key.
     * The fingerprint is derived from the pinned blob, never stored.
     */
    fun trustedHostKeyMap(trusted: TrustedHostKey): Map<String, Any?> = linkedMapOf(
        "algorithm" to trusted.algorithm,
        "fingerprintSha256" to trusted.fingerprintSha256(),
        "publicKeyBase64" to trusted.publicKeyBase64,
    )
}
