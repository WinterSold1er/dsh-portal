package com.wintersold1er.dshportal.notification

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * Registers the DSHNotifications native module.
 * MainApplication.kt (scaffold) adds this package — see docs/NOTIFICATIONS.md.
 */
class DshNotificationPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(DshNotificationModule(reactContext))
    }

    @Suppress("UNCHECKED_CAST")
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}