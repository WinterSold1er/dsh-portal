package com.wintersold1er.dshportal.tunnel

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * Registers the DSHTunnel native module.
 * The scaffold (MainApplication.kt) adds this package to the app — see docs/ARCHITECTURE.md §6.
 */
class SshTunnelPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(SshTunnelModule(reactContext))
    }

    @Suppress("UNCHECKED_CAST")
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}
