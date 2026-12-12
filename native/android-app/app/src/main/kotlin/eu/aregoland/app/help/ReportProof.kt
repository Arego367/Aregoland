package eu.aregoland.app.help

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.OwnSession
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * „Echtheit" of a kept report on the native app (card 0.1.104, 3375bk; cover
 * 6238 — the web's `ensureSavedReportProof` in saved-reports.ts). The core
 * builds the fingerprint of what is kept (`keptProofAsk`), this device signs
 * it with its own key and keeps the signature on the report (`keptProof`),
 * then asks us to confirm it (`support-report-proof`) and keeps our answer
 * (`keptConfirm`).
 *
 * WHAT LEAVES THE DEVICE: only the fingerprint (SHA-256 over the canonical
 * form, nothing of the content can be read back from it), signed, over the
 * signed-in session — privacy statement S11P4d. We keep it with the AL-ID
 * and the time until the account is deleted. A confirmation that does not
 * reach us is asked again when the report is opened.
 *
 * Runs on one thread of its own, one report at a time; a report already
 * being proved is not started twice.
 */
class ReportProof(
    private val kept: KeptReports,
    private val keys: DeviceKeys,
    private val session: OwnSession,
) {
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "report-proof").apply { isDaemon = true } }
    private val running = ConcurrentHashMap.newKeySet<String>()

    /** Proves the kept report [id] off the main thread (sign when unsigned, then confirm when unconfirmed). */
    fun later(id: String) {
        if (!running.add(id)) return
        worker.execute {
            try {
                runCatching { prove(id) }
            } finally {
                running.remove(id)
            }
        }
    }

    private fun prove(id: String) {
        val identity = keys.current() ?: return
        var need = kept.proofNeed(id, identity.deviceId)
        if (need is KeptReports.ProofNeed.Sign) {
            val signature = keys.signer(identity).sign(need.sign) ?: return
            if (!kept.keepProof(id, need.fingerprint, identity.deviceId, signature)) return
            need = kept.proofNeed(id, identity.deviceId)
        }
        if (need !is KeptReports.ProofNeed.Confirm) return
        val body = JSONArray().put(JSONArray().put("fingerprint").put(need.fingerprint))
        val answer = session.call(ROUTE, emptyList(), "[]", body.toString(), identity.publicKeyJwk)
        if (answer.status.toInt() !in 200..299) return
        val j = JSONObject(answer.body)
        val at = j.opt("confirmedAt") as? Number ?: return
        val alId = j.opt("alId") as? String ?: return
        kept.keepConfirmation(id, need.fingerprint, at.toLong(), alId)
    }

    private companion object {
        /** The core's route table: `POST /support/report-proof`, session and signature (the core signs it). */
        const val ROUTE = "support-report-proof"
    }
}
