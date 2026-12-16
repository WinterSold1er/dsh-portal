package com.wintersold1er.dshportal.tunnel

import java.util.concurrent.ConcurrentHashMap

/** A trusted host key pinned by the user. */
data class TrustedHostKey(
    val algorithm: String,
    val publicKeyBase64: String,
) {
    /** Human-readable OpenSSH-style fingerprint derived from the pinned key. */
    fun fingerprintSha256(): String = HostKeyInfos.fingerprintOfBase64(publicKeyBase64)
}

/**
 * Storage abstraction for pinned host keys, keyed by `host:port`.
 * Implemented by SharedPreferencesHostKeyStore (Android) and InMemoryHostKeyStore (tests).
 */
interface HostKeyStore {
    fun load(storageKey: String): TrustedHostKey?
    fun save(storageKey: String, value: TrustedHostKey)
    fun delete(storageKey: String)
}

/** Thread-safe in-memory store, used by JVM tests and the core when no Android store is given. */
class InMemoryHostKeyStore : HostKeyStore {
    private val map = ConcurrentHashMap<String, TrustedHostKey>()

    override fun load(storageKey: String): TrustedHostKey? = map[storageKey]

    override fun save(storageKey: String, value: TrustedHostKey) {
        map[storageKey] = value
    }

    override fun delete(storageKey: String) {
        map.remove(storageKey)
    }

    fun size(): Int = map.size
}
