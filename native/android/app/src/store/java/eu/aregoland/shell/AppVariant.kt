package eu.aregoland.shell

import android.app.Activity
import android.content.Context
import android.util.Log
import android.webkit.WebStorage
import android.webkit.WebView
import eu.aregoland.plugin.nativebridge.HardwareKeyStore
import eu.aregoland.plugin.nativebridge.PushTokenStore
import java.io.File

/**
 * The store app's variant (3653d, card 0.130; Aras 3653a: no test part on a
 * person's device). Its page is the embedded bundle, nothing else; it answers
 * no test command. The test app's twin is src/testapp/…/AppVariant.kt — the
 * same names, so the shell's main code never asks which one it is.
 */
object AppVariant {
    const val TEST_APP = false

    /** The one page origin the bridge answers. */
    const val PAGE_ORIGIN = BundleAssets.ORIGIN
    const val START_URL = BundleAssets.START_URL

    fun isPageOrigin(scheme: String?, host: String?, port: Int): Boolean =
        scheme == BundleAssets.SCHEME && host == BundleAssets.HOST && port == -1

    /** A host command only this variant has — none. */
    @Suppress("UNUSED_PARAMETER")
    fun hostCommand(cmd: String, call: Call): Boolean = false

    @Suppress("UNUSED_PARAMETER")
    fun onWebViewMade(activity: Activity, view: WebView) {}

    /**
     * What the switch „Testumgebung" (3461w, gone) left in this install goes,
     * once per start and a no-op once it is gone: the test world's file store
     * (it may hold the own-data copy), the world word, the test world's wake
     * key and Keystore keys (`testwelt-…`, 2952mh) and dev's page storage.
     */
    fun onStart(ctx: Context) {
        try {
            File(ctx.dataDir, "app-store-test").deleteRecursively()
            ctx.deleteSharedPreferences("aregoland_shell_world")
            PushTokenStore.forgetTestWorldKey(ctx)
            HardwareKeyStore.deleteWithPrefix("testwelt-")
            WebStorage.getInstance().deleteOrigin("https://dev.aregoland.eu")
        } catch (t: Throwable) {
            Log.w("AregoShell", "forgetting the test world failed", t)
        }
    }
}
