package eu.aregoland.app.help

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * The report sheet's copy for me (card 0.1.104, the web's ReportSheet
 * `keepOnDevice`; cover 6097p): whether „Für mich speichern" starts on (the
 * setting „Einstellungen fürs Melden"), whether a lock stands in front of the
 * kept reports (the line „Zum Öffnen fragt die App nach deiner PIN …"), and
 * the keeping itself — the reported person with their AL-ID, the reasons and
 * the note, my AL-ID and device id, „Gerät und App-Stand" ([device]).
 * WHERE it goes: [KeptReports] — sealed on this device only.
 */
class ReportKeep(
    private val core: AppCore,
    private val kept: KeptReports,
    private val settings: ReportSettings,
    private val lock: ReportsLock,
    /** „Android · <version>", as the report names its system. */
    private val device: String,
) {
    /** Whether „Für mich speichern" starts on (the setting, off when it cannot be read). */
    fun keepDefault(): Boolean = runCatching { settings.load().keepCopy }.getOrDefault(false)

    /** Whether opening „Weitere Anliegen" asks for a PIN or a fingerprint (the app lock or the reports PIN). */
    fun locked(): Boolean = runCatching { lock.mode() != ReportsLock.Mode.OPEN }.getOrDefault(false)

    /** Keeps the report on [deviceId] called [name] with [alId]; the kept id, null when it could not be kept. */
    fun keep(deviceId: String, name: String, alId: String?, reasons: List<String>, note: String): String? = runCatching {
        val reporterAlId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull() as? String
        val reporterDeviceId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceIdRaw")).orNull() as? String
        kept.save(deviceId, name, alId, reasons, note, reporterAlId, reporterDeviceId, device)?.id
    }.getOrNull()

    /** The kept report [id] went to us with [ticket]. */
    fun sent(id: String, ticket: String?) {
        runCatching { kept.markSent(id, ticket) }
    }
}
