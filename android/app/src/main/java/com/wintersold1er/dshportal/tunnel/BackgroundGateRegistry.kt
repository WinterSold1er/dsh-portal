package com.wintersold1er.dshportal.tunnel

import android.app.Activity
import android.app.Application
import android.os.Bundle
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Owns the single `Application.ActivityLifecycleCallbacks` registration for the SSH tunnel's
 * background stop, and fans a single "fully backgrounded" notification out to registered
 * listeners.
 *
 * Registered from `MainApplication.onCreate()` — before any Activity is observed STARTED — so
 * the cold-start first full-background transition (the first HOME after app launch) fires
 * exactly once, even if no start was observed in between. This is the fix for the lazy
 * module-registration bug (`SshTunnelModule.initialize()` ran after the first `onStart`, so
 * the first stop was never armed).
 *
 * Idempotent: calling [install] more than once is a no-op.
 *
 * Thread-safety:
 * - [install] / [addBackgroundListener] / [removeBackgroundListener] are guarded by [lock];
 * - listener dispatch iterates a snapshot of the [CopyOnWriteArrayList] and isolates each
 *   listener so one throwing listener cannot prevent the others or the caller.
 *
 * This class is deliberately thin Android glue (it cannot be instantiated on the JVM — it
 * touches `android.app.Application`). All count / zero-crossing / re-arm logic lives in the
 * pure, JVM-tested [BackgroundNotifier].
 */
object BackgroundGateRegistry {

    private val lock = Any()

    @Volatile
    private var installed = false

    @Volatile
    private var notifier: BackgroundNotifier? = null

    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    /**
     * Registers the single lifecycle callback. Safe to call more than once — the second call
     * is a no-op. Call from `Application.onCreate()` so the registration lands before any
     * `Activity.onStart` can be observed.
     */
    fun install(application: Application) {
        synchronized(lock) {
            if (installed) return
            val gate = BackgroundNotifier { notifyListeners() }
            val callback = object : Application.ActivityLifecycleCallbacks {
                override fun onActivityStarted(activity: Activity) {
                    gate.activityStarted()
                }

                override fun onActivityStopped(activity: Activity) {
                    gate.activityStopped()
                }

                override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}

                override fun onActivityDestroyed(activity: Activity) {}

                override fun onActivityPaused(activity: Activity) {}

                override fun onActivityResumed(activity: Activity) {}

                override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            }
            application.registerActivityLifecycleCallbacks(callback)
            notifier = gate
            installed = true
        }
    }

    /**
     * Registers [listener] for exactly-once-per-full-background-episode notification.
     * Re-adding the same listener is a no-op.
     */
    fun addBackgroundListener(listener: () -> Unit) {
        synchronized(lock) {
            if (!listeners.contains(listener)) listeners.add(listener)
        }
    }

    /** Removes [listener]. No-op if it is not registered. */
    fun removeBackgroundListener(listener: () -> Unit) {
        synchronized(lock) {
            listeners.remove(listener)
        }
    }

    /**
     * Invoked once per full-background episode by [BackgroundNotifier]. Posting is kept on the
     * calling (UI/lifecycle) thread; listeners must not block — e.g. the tunnel listener just
     * captures the epoch and posts a cheap task to the IO executor.
     */
    private fun notifyListeners() {
        for (listener in listeners) {
            try {
                listener()
            } catch (_: Throwable) {
                // A failing listener must never break the gate or the other listeners.
            }
        }
    }
}
