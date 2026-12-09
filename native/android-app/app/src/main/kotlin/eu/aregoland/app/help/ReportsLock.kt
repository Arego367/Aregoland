package eu.aregoland.app.help

import android.os.SystemClock
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The lock in front of „Weitere Anliegen" (card 0.1.104, the web's
 * ReportsGate; cover 6097e). With an app lock it is that lock's PIN (card 0
 * part `appLock`, `verifyPin` with its brake); without one the place opens at
 * once — no PIN is ever asked for a first time here (Aras Q280). The PIN of
 * this place's own („PIN für „Weitere Anliegen"", the web's reports-pin.ts)
 * joins with the report settings (6097m).
 *
 * [verify] blocks (PBKDF2): call it off the main thread.
 */
class ReportsLock(private val core: AppCore) {
    enum class Mode { APP, OPEN }

    /** What the place asks for now. */
    fun mode(): Mode = if (appLockActive()) Mode.APP else Mode.OPEN

    /** Whether [pin] opens the place (a wrong one counts towards the app lock's brake). */
    fun verify(pin: String): Boolean = when (mode()) {
        Mode.APP -> runCatching {
            val action = JSONObject().put("op", "verifyPin").put("pin", pin).put("mono", SystemClock.elapsedRealtime().toDouble())
            val done = JSONTokener(core.act(CARD_APP, JSONObject().put("appLock", action).toString())).nextValue() as? JSONObject
            done?.optBoolean("ret") == true
        }.getOrDefault(false)
        Mode.OPEN -> true
    }

    private fun appLockActive(): Boolean =
        runCatching { core.ask(CARD_APP, "appLock", JSONObject().put("q", "active")) == true }.getOrDefault(false)
}
