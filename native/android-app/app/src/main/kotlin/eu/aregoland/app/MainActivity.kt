package eu.aregoland.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.FirstRunState
import eu.aregoland.app.account.OwnAccount
import eu.aregoland.app.account.OwnLevel
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.CoreSession
import eu.aregoland.app.dashboard.DashboardTiles
import eu.aregoland.app.system.HardwareKeyStore
import eu.aregoland.app.ui.onboarding.FirstRun
import eu.aregoland.app.ui.onboarding.LevelStep
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine
import eu.aregoland.app.system.RootDetector
import eu.aregoland.app.ui.dashboard.AppHome
import eu.aregoland.app.ui.start.StartScreen
import eu.aregoland.app.ui.theme.AregolandTheme

/**
 * The one activity (card 0 App Module.md 0.135).
 *
 * A rooted phone runs Aregoland only in the browser (RootDetector, the Tauri
 * app's rule): a short notice, app.aregoland.eu in the browser, the activity
 * ends — before the core is opened, so nothing of the account is read there.
 * Otherwise the core opens (CoreSession, 4076b) under the start screen
 * (4076c); once it is open, the first run (card 2 2.4.13a, cover 4476ar)
 * stands until the onboarding marker is kept, then the start page (card 3,
 * cover 4477g) with the places it opens.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (RootDetector.rooted) {
            leaveForBrowser()
            return
        }
        CoreSession.start(this)
        enableEdgeToEdge()
        setContent {
            AregolandTheme {
                StartScreen(
                    state = CoreSession.state,
                    onRetry = { CoreSession.retry(this) },
                    onWipe = { CoreSession.wipe(this) },
                ) {
                    (CoreSession.state as? CoreHost.CoreStart.Open)?.let { AppEntry(it.core, CoreSession.world(this)) }
                }
            }
        }
    }

    /**
     * The first run while the onboarding marker is not kept (read once when the
     * core is open), then the start page (AppHome). Door A and the level step talk to the
     * world's server through the core's line, signed by the hardware key.
     */
    @Composable
    private fun AppEntry(core: AppCore, world: CoreHost.World) {
        val firstRun = remember(core) { FirstRunState(core) }
        var done by remember(core) { mutableStateOf(firstRun.onboardingDone()) }
        if (done) {
            AppHome(remember(core) { DashboardTiles(core) })
            return
        }
        val keys = remember(core) { DeviceKeys(core, world, HardwareKeyStore) }
        val line = remember(core) { ServerLine.open(world.server) }
        FirstRun(
            state = firstRun,
            createAccount = { OwnAccount(core, keys, line).create("") },
            onComplete = { done = true },
        ) { onDone ->
            LevelStep(remember(core) { OwnLevel(core, keys, line) }, onDone)
        }
    }

    private fun leaveForBrowser() {
        Log.w("aregoland-start", "root detected — the native app ends, the browser opens")
        try {
            Toast.makeText(applicationContext, R.string.nativeApp__rootedBrowserOnly, Toast.LENGTH_LONG).show()
        } catch (_: Throwable) {
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BROWSER_ADDRESS)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (t: Throwable) {
            Log.w("aregoland-start", "browser fallback failed", t)
        }
        finish()
    }

    private companion object {
        const val BROWSER_ADDRESS = "https://app.aregoland.eu"
    }
}
