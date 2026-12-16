package com.wintersold1er.dshportal.tunnel

import android.content.Context
import android.util.Base64

/**
 * Non-secret portal state storage (SharedPreferences only).
 * Never stores secrets — secrets live in [SecureVault].
 */
class PrefsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** Persists the serialized portal state as a single opaque string. */
    fun saveState(json: String) {
        prefs.edit().putString(KEY_STATE, json).apply()
    }

    /** Loads the serialized portal state, or null if never saved. */
    fun loadState(): String? = prefs.getString(KEY_STATE, null)

    companion object {
        const val PREFS_NAME = "dsh_portal_prefs.v1"
        const val KEY_STATE = "portal.state.v1"
    }
}

/**
 * SharedPreferences-backed host key pin store (`host:port` → `algorithm:publicKeyBase64`).
 * Lives alongside the secret store but holds non-secret evidence only.
 */
class SharedPreferencesHostKeyStore(context: Context) : HostKeyStore {
    private val prefs = context.applicationContext.getSharedPreferences(
        "dsh_portal_hostkeys.v1",
        Context.MODE_PRIVATE,
    )

    @Synchronized
    override fun load(storageKey: String): TrustedHostKey? {
        val raw = prefs.getString(storageKey, null) ?: return null
        val idx = raw.indexOf(':')
        if (idx <= 0 || idx == raw.length - 1) return null
        val algorithm = raw.substring(0, idx)
        val publicKeyBase64 = raw.substring(idx + 1)
        // Round-trip through decode/encode to harden against corrupted data.
        val blob = try {
            Base64.decode(publicKeyBase64, Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (blob.isEmpty()) return null
        return TrustedHostKey(algorithm, Base64.encodeToString(blob, Base64.NO_WRAP))
    }

    @Synchronized
    override fun save(storageKey: String, value: TrustedHostKey) {
        prefs.edit().putString(storageKey, "${value.algorithm}:${value.publicKeyBase64}").apply()
    }

    @Synchronized
    override fun delete(storageKey: String) {
        prefs.edit().remove(storageKey).apply()
    }
}

