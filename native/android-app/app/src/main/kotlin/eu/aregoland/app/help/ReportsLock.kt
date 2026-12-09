package eu.aregoland.app.help

import android.os.SystemClock
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The lock in front of „Weitere Anliegen" (card 0.1.104, the web's
 * ReportsGate and reports-pin.ts; cover 6097e/m). With an app lock it is that
 * lock's PIN (card 0 part `appLock`, `verifyPin` with its brake); without one
 * the PIN of this place's own when one was switched on under „Einstellungen
 * fürs Melden" (card 0 `reports` `pinStands` / `pinVerify` / `pinSet` /
 * `pinClear` — only its PBKDF2 check value is kept, sealed in the profile
 * store, never the digits); without either the place opens at once — no PIN
 * is ever asked for a first time here (Aras Q280).
 *
 * [verify] and [setPin] block (PBKDF2): call them off the main thread.
 */
class ReportsLock(private val core: AppCore) {
    enum class Mode { APP, PIN, OPEN }

    /** What the place asks for now. */
    fun mode(): Mode = when {
        appLockActive() -> Mode.APP
        pinStands() -> Mode.PIN
        else -> Mode.OPEN
    }

    /** Whether [pin] opens the place (with an app lock a wrong one counts towards its brake). */
    fun verify(pin: String): Boolean = runCatching {
        when (mode()) {
            Mode.APP -> {
                val action = JSONObject().put("op", "verifyPin").put("pin", pin).put("mono", SystemClock.elapsedRealtime().toDouble())
                val done = JSONTokener(core.act(CARD_APP, JSONObject().put("appLock", action).toString())).nextValue() as? JSONObject
                done?.optBoolean("ret") == true
            }
            Mode.PIN -> core.ask(CARD_APP, "reports", JSONObject().put("q", "pinVerify").put("pin", pin)) == true
            Mode.OPEN -> true
        }
    }.getOrDefault(false)

    /** Whether the device has an app lock (then the place asks that one, and its own PIN switch stands on, untappable). */
    fun appLockActive(): Boolean =
        runCatching { core.ask(CARD_APP, "appLock", JSONObject().put("q", "active")) == true }.getOrDefault(false)

    /** Whether a PIN of this place's own stands. */
    fun pinStands(): Boolean =
        runCatching { core.ask(CARD_APP, "reports", JSONObject().put("q", "pinStands")) == true }.getOrDefault(false)

    /** A new PIN (six digits or more); whether it was kept. */
    fun setPin(pin: String): Boolean = reportsAct(JSONObject().put("op", "pinSet").put("pin", pin))

    /** „PIN für „Weitere Anliegen"" switched off: the PIN goes. */
    fun clearPin(): Boolean = reportsAct(JSONObject().put("op", "pinClear"))

    /** A new PIN's form (the core's `is_valid_pin`, as `isValidReportsPin`: at least six digits). */
    fun validPin(pin: String): Boolean =
        runCatching { core.ask(CARD_APP, "appLock", JSONObject().put("q", "pinFormat").put("pin", pin)) == true }.getOrDefault(false)

    private fun reportsAct(action: JSONObject): Boolean = runCatching {
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("reports", action).toString())).nextValue() as? JSONObject
        done?.optBoolean("ret") == true
    }.getOrDefault(false)
}
