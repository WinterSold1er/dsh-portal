package com.wintersold1er.dshportal.tunnel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * JVM tests for [BackgroundNotifier] — the pure background-notification core that
 * [BackgroundGateRegistry] wraps.
 *
 * Unlike a fresh [LifecycleGate] ("no fire before any start"), the notifier is created in
 * Application.onCreate — install already happened, before any Activity was observed STARTED —
 * so its first observation is "installed": the first full-background transition fires exactly
 * once even without a preceding start. That is the cold-start path this registration fix exists
 * for, and it is the scenario pinned here.
 */
class BackgroundNotifierTest {

    private fun notifier(fired: AtomicInteger, onAfter: (() -> Unit)? = null): BackgroundNotifier =
        BackgroundNotifier { fired.incrementAndGet(); onAfter?.invoke() }

    @Test
    fun `cold-start — install before any start - first stop fires exactly once`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        // install happened in onCreate; NO activity has been observed started yet
        assertTrue("first stop after install fires", notifier.activityStopped())
        assertEquals("exactly one fire", 1, fired.get())

        // repeated zeroing in the same episode is idempotent
        assertFalse("repeated stop in same episode does not re-fire", notifier.activityStopped())
        assertEquals(1, fired.get())
    }

    @Test
    fun `cold-start — install then start then stop fires exactly once`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        notifier.activityStarted()   // MainActivity onStart (after onCreate install)
        assertEquals(1, notifier.startedCount())
        assertTrue("first background transition fires", notifier.activityStopped())
        assertEquals(1, fired.get())
    }

    @Test
    fun `returning to foreground re-arms the gate`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        notifier.activityStarted()
        notifier.activityStopped()
        assertEquals("first episode fired once", 1, fired.get())

        notifier.activityStarted()   // back to foreground — re-arm
        notifier.activityStopped()
        assertEquals("second episode fires again", 2, fired.get())
    }

    @Test
    fun `multiple activities — fires only when the last one stops`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        notifier.activityStarted()
        notifier.activityStarted()
        assertFalse("first stop does not fire while one activity remains", notifier.activityStopped())
        assertEquals(0, fired.get())
        assertTrue("last stop fires", notifier.activityStopped())
        assertEquals(1, fired.get())
    }

    @Test
    fun `repeated zeroing is idempotent`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        notifier.activityStarted()
        notifier.activityStopped()   // fires once
        notifier.activityStopped()   // already at zero — no second fire
        notifier.activityStopped()

        assertEquals("exactly one fire per episode", 1, fired.get())
    }

    @Test
    fun `activityStopped reports whether it woke the background callback`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        assertTrue("first stop fires", notifier.activityStopped())
        assertFalse("second stop in the same episode does not fire", notifier.activityStopped())

        notifier.activityStarted()
        assertTrue("next episode fires", notifier.activityStopped())
        assertEquals(2, fired.get())
    }

    @Test
    fun `isBackgrounded reflects the net started count`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)

        // freshly installed: nothing observed started — treated as background=false? No:
        // net count is 0 until a start is observed, so isBackgrounded() reads true.
        assertTrue("net count is zero before any start", notifier.isBackgrounded())

        notifier.activityStarted()
        assertFalse("not backgrounded while a start is observed", notifier.isBackgrounded())

        notifier.activityStopped()
        assertTrue("backgrounded after the last stop", notifier.isBackgrounded())
    }

    @Test
    fun `concurrent increments and decrements keep the count consistent and fire at least once`() {
        val fired = AtomicInteger(0)
        val notifier = notifier(fired)
        val threads = 8
        val iterations = 500

        val pool = Executors.newFixedThreadPool(threads)
        val gateStart = CountDownLatch(1)
        val gateEnd = CountDownLatch(threads)
        try {
            repeat(threads) {
                pool.execute {
                    gateStart.await()
                    repeat(iterations) {
                        notifier.activityStarted()
                        notifier.activityStopped()
                    }
                    gateEnd.countDown()
                }
            }
            gateStart.countDown()
            assertTrue("all threads finished", gateEnd.await(30, TimeUnit.SECONDS))
        } finally {
            pool.shutdownNow()
        }

        assertEquals("net count returns to zero after equal starts/stops", 0, notifier.startedCount())
        assertTrue("at least one full-background episode fired", fired.get() >= 1)
    }
}
