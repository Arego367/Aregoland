package eu.aregoland.app.settings

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.RequestPolicy
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What the settings list asks before it shows a row (SettingsScreen.tsx,
 * cover 4477el), each the web's own question to the core:
 *
 *  * [moduleAllowed]: a module row stands where its tile's level is reached
 *    (`hasFskFor("tile:<id>")`); the Apple rule on Geld does not hold here;
 *  * [levelLine]: the grey line under „Altersstufe" — none when the level is
 *    verified; „von deinen Verwaltern" when a supervised child's level has no
 *    written origin and is not locked by its guardians (2958ep); else „nicht
 *    bestätigt";
 *  * [childLocked]: the Kontakte page's button is disabled for a locked child;
 *  * [requestsRow]: whether the Kontakte page shows „Kontakt-Anfragen von
 *    Unbekannten" (6515, the web's `strangerSwitchesShown`: not on a child
 *    account below 12 — the guardian decides there) and whether it acts
 *    (`hasFskFor("contact:accept-unknown")`); [requests] is the switch itself.
 */
class SettingsFacts(private val core: AppCore, val requests: RequestPolicy? = null) {
    private val own = OwnFacts(core)

    /** The grey line under „Altersstufe". */
    enum class LevelLine { NONE, PARENT, UNCONFIRMED }

    fun moduleAllowed(tile: String): Boolean = runCatching { hasFskFor("tile:$tile") }.getOrDefault(false)

    fun levelLine(): LevelLine = runCatching {
        val record = own.fsk("load").orNull() as? JSONObject
        when {
            record?.optBoolean("verified", false) == true -> LevelLine.NONE
            record?.opt("method").orNull() == null && guardians() > 0 && !guardianLocked(record) -> LevelLine.PARENT
            else -> LevelLine.UNCONFIRMED
        }
    }.getOrDefault(LevelLine.UNCONFIRMED)

    fun childLocked(): Boolean = runCatching { own.childLocked() }.getOrDefault(true)

    /** The requests row: null = not shown; else whether it acts. */
    fun requestsRow(): Boolean? = runCatching {
        if (requests == null) return@runCatching null
        val available = hasFskFor("contact:accept-unknown")
        if (own.childAccount() && !available) null else available
    }.getOrNull()

    /** `hasFskFor(feature)`. */
    private fun hasFskFor(feature: String): Boolean =
        core.ask(CARD_APP, "fsk", JSONObject().put("q", "has").put("feature", feature)).orNull() == true

    /** `getVerwalter().length`. */
    private fun guardians(): Int {
        val list = (own.identity("guardians").orNull() as? String)?.let(::JSONArray) ?: return 0
        return (0 until list.length()).count { list.opt(it).let { v -> v != null && v != JSONObject.NULL && v.toString().isNotEmpty() } }
    }

    /** `isGuardianFskLocked(record)`. */
    private fun guardianLocked(record: JSONObject?): Boolean =
        core.ask(CARD_APP, "fsk", JSONObject().put("q", "locked").put("current", record ?: JSONObject.NULL)) == true
}
