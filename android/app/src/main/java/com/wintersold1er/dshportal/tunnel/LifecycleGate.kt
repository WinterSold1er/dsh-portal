package com.wintersold1er.dshportal.tunnel

import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Pure (JVM-testable) lifecycle gate for the SSH tunnel's background stop.
 *
 * Counts Activities in the STARTED state and fires [onBackground] exactly once when the count
 * transitions to zero — i.e. the app actually went to the background (the last Activity was
 * STOPPED, not merely paused/inactive). A started activity again re-arms the gate, so the next
 * full-background transition fires again.
 *
 * Design rules:
 * - started → stopped: increments/decrements via [startedCount] (AtomicInteger).
 * - zero crossing: fires [onBackground] exactly once per episode (idempotent — a second
 *   stopped event at zero does not fire again).
 * - returning to foreground (activityStarted) re-arms the gate: the same episode must not
 *   fire a second time, and the next episode must be able to fire.
 * - a stopped event with no prior started activity does NOT fire: the app was never observed
 *   in the foreground, so no background transition is in progress.
 *
 * Not thread-safe by contract? — it IS synchronized: both public mutating methods are
 * @Synchronized, so concurrent increments/decrements (e.g. parallel ActivityLifecycleCallback
 * dispatches on the UI thread) stay consistent. onBackground is invoked under the same lock, so
 * callbacks must not re-enter this gate; the tunnel module only posts a cheap task to its IO
 * executor from the callback.
 */
class LifecycleGate(
    private val onBackground: () -> Unit,
) {
    /** Number of Activities seen in the STARTED state (current, net). */
    private val startedCount = AtomicInteger(0)

    /** Whether the gate has observed any activity going to STARTED state at all. */
    private val sawStarted = AtomicBoolean(false)

    /** Whether this background episode already fired (prevents double-fire). */
    private val alreadyFired = AtomicBoolean(false)

    /**
     * Marks the gate as installed in the application (called from Application.onCreate,
     * before any Activity has been observed STARTED). This is the cold-start first
     * observation: until it happens, a stop never fires (the gate does not know whether
     * the app was ever in the foreground). Once installed, the first full-background
     * transition fires exactly once, even if no start was observed in between.
     *
     * Idempotent: calling it more than once is a harmless no-op.
     */
    @Synchronized
    fun markInstalled() {
        sawStarted.set(true)
    }

    /** An Activity entered the STARTED state. Call on the UI/lifecycle thread. */
    @Synchronized
    fun activityStarted() {
        startedCount.incrementAndGet()
        sawStarted.set(true)
        // Re-arm: the app is (back) in the foreground. The next full-background transition
        // must fire again; the current episode must not fire twice.
        alreadyFired.set(false)
    }

    /**
     * An Activity entered the STOPPED state.
     * Returns true when this call woke the gate's background callback (count reached zero for
     * the first time in this episode).
     */
    @Synchronized
    fun activityStopped(): Boolean {
        if (startedCount.get() > 0) {
            startedCount.decrementAndGet()
        }
        if (startedCount.get() == 0 && sawStarted.get() && !alreadyFired.get()) {
            alreadyFired.set(true)
            onBackground()
            return true
        }
        return false
    }

    /** True while no activity is STARTED — the app is in the background. */
    fun isBackgrounded(): Boolean = startedCount.get() == 0

    /** Net number of ACTIVITIES observed started (diagnostic/testing). */
    fun startedCount(): Int = startedCount.get()
}
