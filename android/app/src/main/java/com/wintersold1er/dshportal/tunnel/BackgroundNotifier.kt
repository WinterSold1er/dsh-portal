package com.wintersold1er.dshportal.tunnel

/**
 * Pure (JVM-testable) background-notification core backing [BackgroundGateRegistry].
 *
 * Wraps [LifecycleGate] with the cold-start semantics: the notifier is created in
 * Application.onCreate — before any Activity is observed STARTED — so its very first
 * observation is already "installed", and the first full-background transition fires exactly
 * once even if no start was observed in between.
 *
 * Division of labor:
 * - [BackgroundGateRegistry] (Android glue): owns the single
 *   `Application.ActivityLifecycleCallbacks` instance and the registered-listener list;
 *   translates Activity callbacks into [activityStarted]/[activityStopped] calls and
 *   fans the resulting single fire out to the listeners. This glue cannot be instantiated
 *   on the JVM, so it is deliberately left untested here.
 * - [BackgroundNotifier] (this class): owns the pure count / zero-crossing / re-arm logic.
 *   All single-fire and re-arm guarantees live here and are covered by the unit tests.
 *
 * The listener invoked by the gate runs on the UI/lifecycle thread; it must not block.
 */
class BackgroundNotifier(onBackground: () -> Unit) {

    private val gate = LifecycleGate(onBackground)

    init {
        // install happens in Application.onCreate, before any Activity.onStart:
        // the first observation is "installed", so the first stop fires once.
        gate.markInstalled()
    }

    /** An Activity entered the STARTED state. */
    @Synchronized
    fun activityStarted() = gate.activityStarted()

    /**
     * An Activity entered the STOPPED state.
     * Returns true when this call woke the background callback (count reached zero for the
     * first time in this episode).
     */
    @Synchronized
    fun activityStopped(): Boolean = gate.activityStopped()

    /** Net number of Activities observed STARTED (diagnostic/testing). */
    fun startedCount(): Int = gate.startedCount()

    /** True while no Activity is STARTED — the app is in the background. */
    fun isBackgrounded(): Boolean = gate.isBackgrounded()
}
