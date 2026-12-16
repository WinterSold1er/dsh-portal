package com.wintersold1er.dshportal.tunnel

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Android Keystore-backed secret storage.
 *
 * A single non-exportable AES-256-GCM key (fixed alias) lives in the Keystore;
 * plaintext never leaves it and is never written to storage — only base64(iv + ciphertext)
 * is persisted in SharedPreferences.
 *
 * Secrets (passwords, private keys, passphrases) must never be logged — errors intentionally
 * carry only the secret key name and not the secret itself.
 */
class SecureVault(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        "dsh_portal_secure.v1",
        Context.MODE_PRIVATE,
    )

    private val secureRandom = SecureRandom()

    companion object {
        private const val ALIAS = "dsh_portal_secret_key.v1"
        private const val KEY_SIZE_BITS = 256
        private const val GCM_TAG_BITS = 128
        private const val IV_BYTES = 12
        private const val CIPHER = "AES/GCM/NoPadding"
        private const val PREFS_PREFIX = "secret."
    }

    private fun getOrCreateKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keyStore.getKey(ALIAS, null) as? SecretKey)?.let { return it }

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(KEY_SIZE_BITS)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    /** Encrypts [value] under the app key. Overwrites any existing value for [key]. */
    @Synchronized
    fun setSecret(key: String, value: String) {
        require(key.isNotBlank()) { "secret key must not be blank" }
        val iv = ByteArray(IV_BYTES)
        secureRandom.nextBytes(iv)
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        val cipherBytes = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        val payload = iv + cipherBytes
        prefs.edit().putString(PREFS_PREFIX + key, Base64.encodeToString(payload, Base64.NO_WRAP)).apply()
    }

    /** Returns the decrypted value, or null if [key] does not exist. */
    @Synchronized
    fun getSecret(key: String): String? {
        val payload = prefs.getString(PREFS_PREFIX + key, null) ?: return null
        val bytes = try {
            Base64.decode(payload, Base64.NO_WRAP)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (bytes.size < IV_BYTES + 1) return null
        val iv = bytes.copyOfRange(0, IV_BYTES)
        val cipherBytes = bytes.copyOfRange(IV_BYTES, bytes.size)
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
        val plaintext = cipher.doFinal(cipherBytes)
        return String(plaintext, Charsets.UTF_8)
    }

    /** Deletes the stored secret, returning true if it existed. Idempotent. */
    @Synchronized
    fun deleteSecret(key: String): Boolean {
        val existed = prefs.contains(PREFS_PREFIX + key)
        prefs.edit().remove(PREFS_PREFIX + key).apply()
        return existed
    }
}
