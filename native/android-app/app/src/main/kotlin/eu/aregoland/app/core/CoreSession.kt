package eu.aregoland.app.core

import android.content.Context
import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import eu.aregoland.app.R
import eu.aregoland.app.help.LoadTimes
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

    private var opening = false

    /** The world this build opens (debug: test, store build: real). */
    fun world(app: Context): CoreHost.World = when (val w = app.getString(R.string.aregoland_core_world)) {
        CoreHost.World.REAL.wire -> CoreHost.World.REAL
        CoreHost.World.TEST.wire -> CoreHost.World.TEST
        else -> error("aregoland_core_world is \"$w\"")
    }

    private fun root(app: Context) = File(app.filesDir, "core")

    /** Opens the profile once per process (a new activity after a rotation finds it done); [retry] opens again. */
    fun start(context: Context) {
        synchronized(this) {
            if (opening || state != null) return
            opening = true
        }
        val app = context.applicationContext
        val world = world(app)
        Thread({
            val result = CoreHost.open(root(app), world, FIRST_PROFILE, SealKeyVault.androidKeyStore())
            // The speed probe's start point `core` (6097ay): the core stands open.
            if (result is CoreHost.CoreStart.Open) LoadTimes.mark("core")
            when (result) {
                is CoreHost.CoreStart.Open -> Log.i(TAG, "open world=${world.wire} created=${result.created} cards=${result.core.cards().joinToString(",")}")
                is CoreHost.CoreStart.KeyGone -> Log.w(TAG, "key gone, store left untouched: ${result.detail}")
                is CoreHost.CoreStart.Failed -> Log.w(TAG, "open failed: ${result.detail}")
            }
            synchronized(this) { opening = false }
            state = result
        }, "core-open").start()
    }

    /** „Erneut versuchen" on the start's problem screen: the cover again, then a new open. */
    fun retry(context: Context) {
        if (state is CoreHost.CoreStart.Open) return
        state = null
        start(context)
    }

    /** „Daten auf diesem Gerät löschen" (after its confirmation): false when a file stayed. */
    fun wipe(context: Context): Boolean {
        if (state is CoreHost.CoreStart.Open) return false
        val app = context.applicationContext
        val gone = CoreHost.wipe(root(app), world(app), FIRST_PROFILE)
        Log.w(TAG, "wipe of profile $FIRST_PROFILE by the person: ${if (gone) "done" else "a file stayed"}")
        if (gone) retry(app)
        return gone
    }
}
