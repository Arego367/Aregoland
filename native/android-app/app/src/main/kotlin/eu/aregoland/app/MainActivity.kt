package eu.aregoland.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import eu.aregoland.app.core.CoreSession
import eu.aregoland.app.system.RootDetector
import eu.aregoland.app.ui.gallery.Gallery
import eu.aregoland.app.ui.start.StartScreen
import eu.aregoland.app.ui.theme.AregolandTheme

/**
 * The one activity (card 0 App Module.md 0.135).
 *
 * A rooted phone runs Aregoland only in the browser (RootDetector, the Tauri
 * app's rule): a short notice, app.aregoland.eu in the browser, the activity
 * ends — before the core is opened, so nothing of the account is read there.
 * Otherwise the core opens (CoreSession, 4076b) under the start screen
 * (4076c); once it is open, the app shows the building-block gallery until the
 * sign-in (4076d) and the dashboard (4076e) are built on the core.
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
                    Gallery()
                }
            }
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
