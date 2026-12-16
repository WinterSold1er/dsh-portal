package com.wintersold1er.dshportal.notification

import android.content.Intent
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray

/**
 * React Native bridge for DSH portal notifications.
 *
 * Module name is the fixed contract: "DSHNotifications" (NativeModules.DSHNotifications).
 * New DSH notifications are pushed to JS as `DSHNotificationPosted` device events
 * (payload = the notification record map); everything else is promise-based.
 *
 * Every @ReactMethod takes a Promise as its FINAL argument and resolves/rejects
 * exactly once. Native values are always built with Arguments.makeNativeMap /
 * Arguments.createArray — never raw Map/List instances.
 */
class DshNotificationModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "DSHNotifications"
        const val EVENT_NOTIFICATION_POSTED = "DSHNotificationPosted"
    }

    private val context = reactContext
    private val store = NotificationStore.shared(reactContext)

    /**
     * Bus consumer: forwards a newly stored record to JS. Persistence already
     * happened in the listener worker, so this path is best-effort — it is only
     * attempted when an active RN instance exists, and any failure is swallowed
     * (the record stays in the persistent queue for getNotifications()).
     */
    private val busListener: (NotificationRecord) -> Unit = { record ->
        try {
            if (context.hasActiveReactInstance()) {
                context.runOnUiQueueThread { emitPosted(record) }
            }
        } catch (_: Throwable) {
            // Never let event forwarding crash anything.
        }
    }

    override fun initialize() {
        NotificationEventBus.addListener(busListener)
        super.initialize()
    }

    override fun invalidate() {
        NotificationEventBus.removeListener(busListener)
        super.invalidate()
    }

    private fun emitPosted(record: NotificationRecord) {
        try {
            context.emitDeviceEvent(
                EVENT_NOTIFICATION_POSTED,
                Arguments.makeNativeMap(record.toMap()),
            )
        } catch (_: Throwable) {
            // Emitting events must never crash the app.
        }
    }

    override fun getName(): String = NAME

    // ---- bridge methods ----

    /**
     * Whether the user granted notification-listener access to this app.
     * The settings key is a literal string: Settings.Secure's matching constant
     * is @hide in AOSP and not part of the public SDK.
     */
    @ReactMethod
    fun isListenerGranted(promise: Promise) {
        try {
            val flat = Settings.Secure.getString(
                context.contentResolver,
                "enabled_notification_listeners",
            )
            promise.resolve(NotificationAccess.isListenerGranted(flat))
        } catch (t: Throwable) {
            promise.reject(
                "LISTENER_CHECK_FAILED",
                "检查通知使用权失败: ${t.message ?: t.javaClass.simpleName}",
            )
        }
    }

    /** Opens the system notification-listener settings page (user grants manually). */
    @ReactMethod
    fun openListenerSettings(promise: Promise) {
        try {
            // Application context requires FLAG_ACTIVITY_NEW_TASK (Android 10+).
            val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.applicationContext.startActivity(intent)
            promise.resolve(null)
        } catch (t: Throwable) {
            promise.reject(
                "OPEN_LISTENER_SETTINGS_FAILED",
                "无法打开通知使用权设置: ${t.message ?: t.javaClass.simpleName}",
            )
        }
    }

    /** The locally persisted queue, newest first (max 50 records). */
    @ReactMethod
    fun getNotifications(promise: Promise) {
        try {
            val array: WritableArray = Arguments.createArray()
            for (record in store.getAll()) {
                array.pushMap(Arguments.makeNativeMap(record.toMap()))
            }
            promise.resolve(array)
        } catch (t: Throwable) {
            promise.reject(
                "GET_NOTIFICATIONS_FAILED",
                "读取通知队列失败: ${t.message ?: t.javaClass.simpleName}",
            )
        }
    }

    /** Empties the locally persisted queue. */
    @ReactMethod
    fun clearNotifications(promise: Promise) {
        try {
            store.clear()
            promise.resolve(null)
        } catch (t: Throwable) {
            promise.reject(
                "CLEAR_NOTIFICATIONS_FAILED",
                "清空通知队列失败: ${t.message ?: t.javaClass.simpleName}",
            )
        }
    }
}