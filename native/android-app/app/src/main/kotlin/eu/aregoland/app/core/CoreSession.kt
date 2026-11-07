package eu.aregoland.app.core

import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.R
import java.io.File

/**
 * The app's open core, one per process (card 0 App Module.md 0.135; cover 4076).
 * [start] opens the profile off the main thread; [state] is what the start
 * screen (cover 4076c) draws: null while opening, then a [CoreHost.CoreStart].
 *
 * One profile, id [FIRST_PROFILE], until the profiles move into the core
 * (cover 4455) and the sign-in (4076d) chooses among them. The world comes from
 * the build: debug builds go to the test devices and open the test world, a
 * store build the real one (resource `aregoland_core_world`, app/build.gradle.kts).
 */
object CoreSession {
    const val FIRST_PROFILE = "p0"
    private const val TAG = "aregoland-core"

    var state: CoreHost.CoreStart? by mutableStateOf(null)
        private set

    private var started = false

    fun start(context: Context) {
        synchronized(this) {
            if (started) return
            started = true
        }
        val app = context.applicationContext
        val world = when (val w = app.getString(R.string.aregoland_core_world)) {
            CoreHost.World.REAL.wire -> CoreHost.World.REAL
            CoreHost.World.TEST.wire -> CoreHost.World.TEST
            else -> error("aregoland_core_world is \"$w\"")
        }
        Thread({
            val result = CoreHost.open(File(app.filesDir, "core"), world, FIRST_PROFILE, SealKeyVault.androidKeyStore())
            when (result) {
                is CoreHost.CoreStart.Open -> Log.i(TAG, "open world=${world.wire} created=${result.created} cards=${result.core.cards().joinToString(",")}")
                is CoreHost.CoreStart.KeyGone -> Log.w(TAG, "key gone, store left untouched: ${result.detail}")
                is CoreHost.CoreStart.Failed -> Log.w(TAG, "open failed: ${result.detail}")
            }
            state = result
        }, "core-open").start()
    }
}
