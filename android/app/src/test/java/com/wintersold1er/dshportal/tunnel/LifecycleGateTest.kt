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
 * JVM tests for [LifecycleGate] — the pure lifecycle logic behind the native background stop.
 *
 * Scenarios covered: counting, zero-crossing fire, re-arming after return to foreground,
 * idempotent repeated zeroing, no fire from idle, multiple activities, concurrency.
 */
class LifecycleGateTest {

    private fun gate(fired: AtomicInteger, onAfter: (() -> Unit)? = null): LifecycleGate =
        LifecycleGate(onBackground = { fired.incrementAndGet(); onAfter?.invoke() })

    @Test
    fun `started and stopped increments and decrements the count`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        assertEquals(0, gate.startedCount())
        gate.activityStarted()
        assertEquals(1, gate.startedCount())
        gate.activityStarted()
        assertEquals(2, gate.startedCount())
        gate.activityStopped()
        assertEquals(1, gate.startedCount())
        gate.activityStopped()
        assertEquals(0, gate.startedCount())
    }

    @Test
    fun `zero crossing fires onBackground exactly once per episode`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.activityStarted()
        gate.activityStopped()

        assertEquals("fires on full background", 1, fired.get())
    }

    @Test
    fun `fresh gate does not fire on a stopped before any started`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        val returned = gate.activityStopped()

        assertFalse("no fire before any started", returned)
        assertEquals(0, fired.get())
        assertEquals(0, gate.startedCount())
    }

    @Test
    fun `markInstalled arms the gate before any start - first stop fires`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.markInstalled()

        assertTrue("first stop after install fires", gate.activityStopped())
        assertEquals(1, fired.get())
    }

    @Test
    fun `markInstalled is idempotent`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.markInstalled()
        gate.markInstalled()

        assertTrue(gate.activityStopped())
        assertEquals(1, fired.get())
        assertFalse("second stop in the same episode does not re-fire", gate.activityStopped())
        assertEquals(1, fired.get())
    }

    @Test
    fun `repeated zeroing is idempotent`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.activityStarted()
        gate.activityStopped()   // fires once
        gate.activityStopped()   // already at zero — no second fire
        gate.activityStopped()

        assertEquals("exactly one fire per episode", 1, fired.get())
    }

    @Test
    fun `starting again re-arms the gate and fires on the next full background`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.activityStarted()
        gate.activityStopped()
        assertEquals(1, fired.get())

        gate.activityStarted()   // user returns to foreground
        gate.activityStopped()   // goes back to background

        assertEquals("next full-background episode fires again", 2, fired.get())
    }

    @Test
    fun `multiple activities — fires only when the last one stops`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)

        gate.activityStarted()
        gate.activityStarted()
        gate.activityStopped()   // one activity remains — no fire
        assertEquals(0, fired.get())
        assertFalse("not backgrounded yet", gate.isBackgrounded())

        gate.activityStopped()   // last one stops — fires
        assertEquals(1, fired.get())
        assertTrue("backgrounded now", gate.isBackgrounded())
    }

    @Test
    fun `isBackgrounded reflects the net started count`() {
        val gate = gate(AtomicInteger(0))

        assertTrue(gate.isBackgrounded())
        gate.activityStarted()
        assertFalse(gate.isBackgrounded())
        gate.activityStopped()
        assertTrue(gate.isBackgrounded())
    }

    @Test
    fun `activityStopped reports whether it woke the background callback`() {
        val gate = gate(AtomicInteger(0))

        gate.activityStarted()
        assertTrue(gate.activityStopped())
        assertFalse(gate.activityStopped())

        gate.activityStarted()
        assertTrue(gate.activityStopped())
    }

    @Test
    fun `concurrent increments and decrements keep the count consistent and fire at least once`() {
        val fired = AtomicInteger(0)
        val gate = gate(fired)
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
                        gate.activityStarted()
                        gate.activityStopped()
                    }
                    gateEnd.countDown()
                }
            }
            gateStart.countDown()
            assertTrue("all threads finished", gateEnd.await(30, TimeUnit.SECONDS))
        } finally {
            pool.shutdownNow()
        }

        assertEquals("net count returns to zero after equal starts/stops", 0, gate.startedCount())
        assertTrue("at least one full-background episode fired", fired.get() >= 1)
    }
}
