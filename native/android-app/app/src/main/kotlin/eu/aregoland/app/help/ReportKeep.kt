package eu.aregoland.app.help

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * The report sheet's keeping (card 0.1.104, the web's ReportSheet
 * `keepOnDevice`; covers 6097p, 6137): a report is only ever kept on this
 * device, never sent (Vision 1B.2B.3G). Whether a lock stands in front of the
 * kept reports (the line „Zum Öffnen fragt die App nach deiner PIN …"), and
 * the keeping itself — the reported person with their AL-ID, the reasons and
 * the note, my AL-ID and device id, „Gerät und App-Stand" ([device]).
 * WHERE it goes: [KeptReports] — sealed on this device only; of it only
 * the signed fingerprint goes to us ([ReportProof], 6238).
 */
class ReportKeep(
    private val core: AppCore,
    private val kept: KeptReports,
    private val lock: ReportsLock,
    /** „Android · <version>", as the report names its system. */
    private val device: String,
) {
    /** Whether opening „Meine Meldungen" asks for a PIN or a fingerprint (the app lock or the reports PIN). */
    fun locked(): Boolean = runCatching { lock.mode() != ReportsLock.Mode.OPEN }.getOrDefault(false)

    /** Keeps the report on [deviceId] called [name] with [alId]; the kept id, null when it could not be kept. */
    fun keep(deviceId: String, name: String, alId: String?, reasons: List<String>, note: String): String? = runCatching {
        val reporterAlId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull() as? String
        val reporterDeviceId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceIdRaw")).orNull() as? String
        kept.save(deviceId, name, alId, reasons, note, reporterAlId, reporterDeviceId, device)?.id
            ?.also { kept.ensureProof(it) }
    }.getOrNull()
}
