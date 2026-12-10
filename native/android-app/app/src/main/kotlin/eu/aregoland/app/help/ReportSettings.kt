package eu.aregoland.app.help

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * „Einstellungen fürs Melden" (card 0.1.104, the web's report-settings.ts;
 * cover 6097m): what a quick report takes along. Loading and saving run in
 * the core (card 0 part `reports`, `settings` / `settingsSave`), on this
 * device. Since 6137 a report is always kept and never sent, so only
 * „Nachrichten davor mitspeichern" has a switch; `keepCopy` stays in the
 * core's record unread. The PIN for „Meine Meldungen" is [ReportsLock].
 */
class ReportSettings(private val core: AppCore) {
    data class Values(val keepCopy: Boolean, val sendEarlier: Boolean)

    /** The settings as stored; both off while nothing can be read (the web's `REPORT_SETTINGS_WHILE_LOADING`). */
    fun load(): Values = runCatching {
        val v = core.ask(CARD_APP, "reports", JSONObject().put("q", "settings")) as JSONObject
        Values(v.optBoolean("keepCopy"), v.optBoolean("sendEarlier"))
    }.getOrDefault(Values(keepCopy = false, sendEarlier = false))

    /** Saves the ones given; whether the store took it (a refusal leaves the switch as it was). */
    fun save(keepCopy: Boolean? = null, sendEarlier: Boolean? = null): Boolean = runCatching {
        val patch = JSONObject()
        keepCopy?.let { patch.put("keepCopy", it) }
        sendEarlier?.let { patch.put("sendEarlier", it) }
        val action = JSONObject().put("op", "settingsSave").put("patch", patch.toString())
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("reports", action).toString())).nextValue() as? JSONObject
        done?.optBoolean("ret") == true
    }.getOrDefault(false)
}
