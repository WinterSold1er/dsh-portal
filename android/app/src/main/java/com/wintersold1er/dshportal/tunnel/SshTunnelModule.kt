package com.wintersold1er.dshportal.tunnel

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReactApplicationContext
import java.io.File
import java.util.concurrent.Executors

/**
 * React Native bridge for [SshTunnelCore].
 *
 * Module name is the fixed contract: "DSHTunnel".
 * Every method runs on a single IO thread and reports through its Promise —
 * the UI thread is never blocked. Status changes emit `DSHTunnelStatusChanged`
 * to JS subscribers via the global RCTDeviceEventEmitter channel.
 */
class SshTunnelModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "DSHTunnel"
        const val EVENT_STATUS_CHANGED = "DSHTunnelStatusChanged"
    }

    private val context = reactContext
    private val vault = SecureVault(reactContext)
    private val prefsStore = PrefsStore(reactContext)
    private val hostKeyStore = SharedPreferencesHostKeyStore(reactContext)
    private val sshDir = File(reactContext.filesDir, "ssh")
    private val nativeLibraryDir: String? = reactContext.applicationInfo?.nativeLibraryDir
    private val keyManager = OpenSshKeyManager(sshDir, nativeLibraryDir)
    private val core = SshTunnelCore(
        hostKeyStore = hostKeyStore,
        statusListener = { status ->
            // Status changes are posted to the UI thread before any JS receives them.
            context.runOnUiQueueThread { emitStatusChanged(status) }
        },
        sshDir = sshDir,
        nativeLibraryDir = nativeLibraryDir,
    )

    private val ioExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "DSHTunnel-io").apply { isDaemon = true }
    }

    // ---- native background stop (App is truly backgrounded) ----

    /**
     * Monotonic token capturing the current "pending background stop" episode.
     * A new start() bumps it, which cancels any background-stop task still queued
     * on the IO executor (the user's explicit start wins).
     */
    @Volatile
    private var backgroundStopEpoch = 0

    /**
     * Background-stop listener: invoked once per full-background episode by
     * [BackgroundGateRegistry] (registered from MainApplication.onCreate, before any
     * Activity can be observed STARTED). Captures the current epoch and posts a cheap task
     * to the IO executor, so a newer start() wins and a stale task is skipped.
     */
    private val backgroundStopListener: () -> Unit = {
        val epoch = backgroundStopEpoch
        ioExecutor.execute {
            if (epoch == backgroundStopEpoch) {
                stopActiveTunnelForLifecycleBackground()
            }
        }
    }

    /**
     * Stop the tunnel because the app was fully backgrounded (last Activity onStop).
     * Runs on the IO executor; reuses the existing stop flow so the status is emitted
     * exactly as when the user tapped stop() (Arguments.makeNativeMap payload).
     */
    private fun stopActiveTunnelForLifecycleBackground() {
        val state = core.getStatus().state
        if (state == SshTunnelState.CONNECTING || state == SshTunnelState.CONNECTED) {
            core.stop()
        }
    }

    override fun initialize() {
        // The gate itself is owned and registered by BackgroundGateRegistry (MainApplication.onCreate).
        // We only subscribe to its background notification here, and unsubscribe at invalidate()
        // to avoid leaking the listener.
        BackgroundGateRegistry.addBackgroundListener(backgroundStopListener)
        super.initialize()
    }

    override fun invalidate() {
        BackgroundGateRegistry.removeBackgroundListener(backgroundStopListener)
        super.invalidate()
    }

    /**
     * Emits the status payload as `DSHTunnelStatusChanged` over the global emitter.
     * Payload is a WritableNativeMap (converted via Arguments.makeNativeMap) so the
     * serializer on the JS side accepts it. Emitting must never crash the tunnel.
     */
    private fun emitStatusChanged(status: TunnelStatus) {
        try {
            context.emitDeviceEvent(
                EVENT_STATUS_CHANGED,
                Arguments.makeNativeMap(status.toMap()),
            )
        } catch (_: Throwable) {
            // Emitting events must never crash the tunnel.
        }
    }

    override fun getName(): String = NAME

    // ---- lifecycle / tunnel control ----

    @ReactMethod
    fun start(config: ReadableMap, promise: Promise) {
        // A new explicit start supersedes any pending background stop.
        backgroundStopEpoch++
        runOnIO(promise) {
            val cfg = parseConfig(config)
            val status = core.start(cfg)
            promise.resolve(Arguments.makeNativeMap(status.toMap()))
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        runOnIO(promise) {
            val status = core.stop()
            promise.resolve(Arguments.makeNativeMap(status.toMap()))
        }
    }

    @ReactMethod
    fun getStatus(promise: Promise) {
        runOnIO(promise) {
            promise.resolve(Arguments.makeNativeMap(core.getStatus().toMap()))
        }
    }

    // ---- host key management ----

    @ReactMethod
    fun probeHostKey(config: ReadableMap, promise: Promise) {
        runOnIO(promise) {
            val info = core.probeHostKey(
                sshHost = requiredString(config, "sshHost"),
                sshPort = optionalInt(config, "sshPort", 22),
                connectTimeoutMs = optionalInt(config, "connectTimeoutMs", TunnelConfig.DEFAULT_CONNECT_TIMEOUT_MS),
            )
            promise.resolve(
                Arguments.makeNativeMap(TunnelPayloads.probeHostKeyMap(info))
            )
        }
    }

    @ReactMethod
    fun trustHostKey(config: ReadableMap, promise: Promise) {
        runOnIO(promise) {
            core.trustHostKey(
                sshHost = requiredString(config, "sshHost"),
                sshPort = optionalInt(config, "sshPort", 22),
                algorithm = requiredString(config, "algorithm"),
                publicKeyBase64 = requiredString(config, "publicKeyBase64"),
            )
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun forgetHostKey(config: ReadableMap, promise: Promise) {
        runOnIO(promise) {
            core.forgetHostKey(
                sshHost = requiredString(config, "sshHost"),
                sshPort = optionalInt(config, "sshPort", 22),
            )
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun getTrustedHostKey(config: ReadableMap, promise: Promise) {
        runOnIO(promise) {
            val trusted = core.getTrustedHostKey(
                sshHost = requiredString(config, "sshHost"),
                sshPort = optionalInt(config, "sshPort", 22),
            )
            promise.resolve(
                if (trusted == null) null
                else Arguments.makeNativeMap(TunnelPayloads.trustedHostKeyMap(trusted))
            )
        }
    }

    // ---- non-secret state ----

    @ReactMethod
    fun saveState(json: String, promise: Promise) {
        runOnIO(promise) {
            prefsStore.saveState(json)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun loadState(promise: Promise) {
        runOnIO(promise) {
            promise.resolve(prefsStore.loadState())
        }
    }

    // ---- secrets ----

    @ReactMethod
    fun setSecret(key: String, value: String, promise: Promise) {
        runOnIO(promise) {
            vault.setSecret(key, value)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun getSecret(key: String, promise: Promise) {
        runOnIO(promise) {
            promise.resolve(vault.getSecret(key))
        }
    }

    @ReactMethod
    fun deleteSecret(key: String, promise: Promise) {
        runOnIO(promise) {
            vault.deleteSecret(key)
            promise.resolve(null)
        }
    }

    // ---- app-managed Ed25519 key & clipboard ----

    @ReactMethod
    fun ensureKey(promise: Promise) {
        runOnIO(promise) {
            val info = keyManager.ensureKey()
            promise.resolve(Arguments.makeNativeMap(info.toMap()))
        }
    }

    @ReactMethod
    fun getPublicKey(promise: Promise) {
        runOnIO(promise) {
            promise.resolve(keyManager.getPublicKey())
        }
    }

    @ReactMethod
    fun regenerateKey(promise: Promise) {
        runOnIO(promise) {
            val info = keyManager.regenerateKey()
            promise.resolve(Arguments.makeNativeMap(info.toMap()))
        }
    }

    @ReactMethod
    fun copyToClipboard(text: String, promise: Promise) {
        context.runOnUiQueueThread {
            try {
                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                if (clipboard == null) {
                    reject(
                        promise,
                        TunnelException(TunnelErrorCodes.INTERNAL, "ClipboardManager unavailable"),
                    )
                    return@runOnUiQueueThread
                }
                clipboard.setPrimaryClip(ClipData.newPlainText("dsh-portal", text))
                promise.resolve(null)
            } catch (t: Throwable) {
                reject(
                    promise,
                    TunnelException(
                        TunnelErrorCodes.INTERNAL,
                        t.message ?: "Failed to copy to clipboard",
                        t,
                    ),
                )
            }
        }
    }

    // ---- helpers ----

    private fun runOnIO(promise: Promise, block: () -> Unit) {
        ioExecutor.execute {
            try {
                block()
            } catch (t: Throwable) {
                val mapped = when {
                    t is TunnelException -> t
                    t is IllegalArgumentException -> TunnelException(
                        TunnelErrorCodes.INVALID_CONFIG,
                        t.message ?: "invalid argument",
                        t,
                    )
                    else -> TunnelErrorMapper.classify(t, emptyList())
                }
                reject(promise, mapped)
            }
        }
    }

    private fun reject(promise: Promise, error: TunnelException) {
        try {
            promise.reject(error.code, error.message)
        } catch (_: Throwable) {
            // promise may already be resolved/rejected — ignore.
        }
    }

    private fun requiredString(config: ReadableMap, key: String): String {
        val value = config.getString(key)?.trim()
        if (value.isNullOrEmpty()) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "$key is required")
        }
        return value
    }

    private fun optionalInt(config: ReadableMap, key: String, default: Int): Int {
        if (!config.hasKey(key) || config.isNull(key)) return default
        return try {
            config.getInt(key)
        } catch (_: Exception) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "$key must be an integer")
        }
    }

    private fun parseConfig(config: ReadableMap): TunnelConfig {
        val authTypeRaw = config.getString("authType")?.trim()?.lowercase()
            ?: throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "authType is required")
        val authType = AuthType.fromString(authTypeRaw)
            ?: throw TunnelException(
                TunnelErrorCodes.INVALID_CONFIG,
                "authType must be 'password' or 'key'",
            )
        val remotePort = try {
            if (!config.hasKey("remotePort") || config.isNull("remotePort")) {
                throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "remotePort is required")
            }
            config.getInt("remotePort")
        } catch (e: TunnelException) {
            throw e
        } catch (e: Exception) {
            throw TunnelException(TunnelErrorCodes.INVALID_CONFIG, "remotePort must be an integer")
        }
        return TunnelConfig(
            sshHost = requiredString(config, "sshHost"),
            sshPort = optionalInt(config, "sshPort", 22),
            sshUser = requiredString(config, "sshUser"),
            authType = authType,
            remoteHost = config.getString("remoteHost")?.trim()?.takeIf { it.isNotEmpty() } ?: "127.0.0.1",
            remotePort = remotePort,
            localPort = optionalInt(config, "localPort", 0),
            password = config.getString("password"),
            privateKey = config.getString("privateKey"),
            passphrase = config.getString("passphrase"),
            connectTimeoutMs = optionalInt(config, "connectTimeoutMs", TunnelConfig.DEFAULT_CONNECT_TIMEOUT_MS),
        )
    }
}
