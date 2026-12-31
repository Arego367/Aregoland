package eu.aregoland.app.help

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.house.HouseReport
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Saved reports of the native app — „Für mich speichern" / „Meldung
 * speichern" (card 0.1.104, the web's saved-reports.ts; cover 6097n). A report
 * kept on this device: who was reported, the reasons, the note, the device
 * and app state, when it was saved. A report about a person never goes to us
 * (6137, Vision 1B.2B.3G); a copy kept before 6137 may still name the ticket it
 * was sent with. A report of a house's page still can (4478eo, [HouseReport]):
 * it says whether it went. The native report carries no chosen messages yet (4477u), so a kept
 * report holds none.
 *
 * „Echtheit" (6238, the web's `ensureSavedReportProof`): only the report's
 * fingerprint leaves the device, signed — [ReportProof] does that.
 *
 * WHERE: the core keeps the records (card 0 part `reports`, `keptSave`,
 * `keptDelete`, `keptList`, `keptGet` over the part `saved`) in
 * the sealed profile store under `aregoland_kept_reports` (stays: device).
 * Nothing of it travels; „Löschen" removes the record and the whole store goes
 * with the account. This class only draws the id and tells the screens that
 * the list changed. WHO OPENS IT: the lock in front of „Meine Meldungen"
 * ([ReportsLock]) — this class does not ask.
 */
class KeptReports(private val core: AppCore) {
    data class Kept(
        val id: String,
        val savedAt: Long,
        /** null while it is not sent. */
        val sentAt: Long?,
        val ticket: String?,
        val name: String,
        val deviceId: String?,
        val alId: String?,
        val reasons: List<String>,
        val note: String,
        val reporterAlId: String?,
        /** „Gerät und App-Stand" the report was saved on. */
        val device: String,
        /** „Echtheit" (3375bk, 6238): null while this device did not sign it yet. */
        val proof: Proof? = null,
        /** The page of a house this report is about (4478eo); null for a person. */
        val page: Page? = null,
    )

    /** What a kept report of a house's page names (the web's `rep.page`); its reasons may name `copyright` too. */
    data class Page(
        /** The reported part; null = the whole house. */
        val part: String?,
        val address: String,
        /** Empty when the house had no page to be seen. */
        val host: String,
        /** Whether the node's signature over the page held; null = it carried none. */
        val signed: Boolean?,
        val quote: String,
    )

    /** The signed fingerprint and our confirmation (null while it did not reach us). */
    data class Proof(val fingerprint: String, val confirmedAt: Long?)

    /** What [ReportProof] has to do for a kept report (`keptProofAsk`). */
    sealed interface ProofNeed {
        /** Sign [sign] (the string over [fingerprint]) on this device. */
        class Sign(val fingerprint: String, val sign: String) : ProofNeed
        /** Ask us to confirm the signed [fingerprint]. */
        class Confirm(val fingerprint: String) : ProofNeed
        /** Nothing: confirmed, gone, or no fingerprint can be built here. */
        object None : ProofNeed
    }

    /** Set once by the app: takes the proof of a kept report in hand (sign, confirm) off the main thread. */
    @Volatile
    var prover: ((String) -> Unit)? = null

    /** Makes sure the kept report [id] carries its proof (after keeping, and when it is opened unconfirmed). */
    fun ensureProof(id: String) {
        prover?.let { p -> runCatching { p(id) } }
    }

    /** Set once by the app: sends a kept report of a house's page later („Jetzt senden …", 4478eo). */
    @Volatile
    var houses: HouseReport? = null

    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    /** The core changed the list by itself. */
    fun changed() = listeners.forEach { runCatching { it() } }

    /** Calls [onChange] after every change made here; returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        listeners += onChange
        return { listeners -= onChange }
    }

    /** The kept reports, newest first. */
    fun list(): List<Kept> = runCatching {
        val text = core.ask(CARD_APP, "reports", JSONObject().put("q", "keptList")) as String
        val arr = JSONArray(text)
        (0 until arr.length()).mapNotNull { kept(arr.optJSONObject(it)) }
    }.getOrDefault(emptyList())

    fun get(id: String): Kept? = runCatching {
        (core.ask(CARD_APP, "reports", JSONObject().put("q", "keptGet").put("id", id)).orNull() as? String)?.let { kept(JSONObject(it)) }
    }.getOrNull()

    /**
     * Keeps a report about the person [deviceId] called [name] (AL-ID [alId]
     * when known) with [reasons] and [note], by the reporter with [reporterAlId]
     * on [device] („<System> · <App-Version>"). Answers the kept record, null when
     * the store refused.
     */
    fun save(deviceId: String, name: String, alId: String?, reasons: List<String>, note: String, reporterAlId: String?, reporterDeviceId: String?, device: String): Kept? {
        val input = JSONObject()
            .put("id", UUID.randomUUID().toString())
            .put("target", JSONObject().put("kind", "person").put("name", name).put("deviceId", deviceId))
            .put("targetAlId", alId ?: JSONObject.NULL)
            .put("reasons", JSONArray(reasons))
            .put("note", note)
            .put("reporter", JSONObject().put("alId", reporterAlId ?: JSONObject.NULL).put("deviceId", reporterDeviceId ?: JSONObject.NULL))
            .put("device", device)
            .put("items", JSONArray())
        val ret = act(JSONObject().put("op", "keptSave").put("input", input.toString())) as? String ?: return null
        return runCatching { kept(JSONObject(ret)) }.getOrNull()
    }

    /** What the kept report [id] still needs for its proof, signed by [deviceId]. */
    fun proofNeed(id: String, deviceId: String): ProofNeed = runCatching {
        val text = core.ask(CARD_APP, "reports", JSONObject().put("q", "keptProofAsk").put("id", id).put("deviceId", deviceId)).orNull()
        val o = text as? JSONObject ?: (text as? String)?.let { JSONObject(it) } ?: return ProofNeed.None
        val proof = o.opt("proof").orNull() as? JSONObject
        when {
            proof != null -> if (proof.opt("confirmedAt").orNull() == null) ProofNeed.Confirm(proof.optString("fingerprint")) else ProofNeed.None
            else -> {
                val fp = o.opt("fingerprint").orNull() as? String
                val sign = o.opt("sign").orNull() as? String
                if (fp.isNullOrEmpty() || sign.isNullOrEmpty()) ProofNeed.None else ProofNeed.Sign(fp, sign)
            }
        }
    }.getOrDefault(ProofNeed.None)

    /** Keeps this device's signature over [fingerprint] on the kept report [id]; false when it is gone. */
    fun keepProof(id: String, fingerprint: String, deviceId: String, signature: String): Boolean {
        val signed = JSONObject().put("fingerprint", fingerprint).put("deviceId", deviceId).put("signature", signature)
        return act(JSONObject().put("op", "keptProof").put("id", id).put("signed", signed.toString())) != null
    }

    /** Keeps our confirmation ([confirmedAt], for [alId]) of the proof over [fingerprint] on the kept report [id]. */
    fun keepConfirmation(id: String, fingerprint: String, confirmedAt: Long, alId: String): Boolean {
        val c = JSONObject().put("confirmedAt", confirmedAt).put("alId", alId)
        return act(JSONObject().put("op", "keptConfirm").put("id", id).put("fingerprint", fingerprint).put("confirmation", c.toString())) != null
    }

    /** „Löschen": the kept report [id] is gone from this device. */
    fun delete(id: String): Boolean = act(JSONObject().put("op", "keptDelete").put("id", id)) == true

    private fun act(a: JSONObject): Any? = runCatching {
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("reports", a).toString())).nextValue() as? JSONObject
        if (done?.optBoolean("event") == true) changed()
        done?.opt("ret").orNull()
    }.getOrNull()

    private fun kept(o: JSONObject?): Kept? {
        o ?: return null
        val target = o.optJSONObject("target") ?: JSONObject()
        val reporter = o.optJSONObject("reporter") ?: JSONObject()
        val page = o.optJSONObject("page")
        val report = page?.optJSONObject("report")
        val reasons = (report ?: o).optJSONArray("reasons")
        return Kept(
            id = o.optString("id").takeIf { it.isNotEmpty() } ?: return null,
            savedAt = o.optLong("savedAt"),
            sentAt = (o.opt("sentAt").orNull() as? Number)?.toLong(),
            ticket = o.opt("ticket").orNull() as? String,
            name = target.optString("name"),
            deviceId = target.opt("deviceId").orNull() as? String,
            alId = target.opt("alId").orNull() as? String,
            reasons = (0 until (reasons?.length() ?: 0)).map { reasons!!.optString(it) },
            note = o.optString("note"),
            // 6506: a report kept before the native app knew its AL-ID names the one the server confirmed the proof for.
            reporterAlId = (reporter.opt("alId").orNull() as? String)?.ifEmpty { null }
                ?: (o.optJSONObject("proof")?.opt("confirmedAlId")?.orNull() as? String)?.ifEmpty { null },
            device = o.optString("device"),
            proof = o.optJSONObject("proof")?.let { p ->
                Proof(p.optString("fingerprint"), (p.opt("confirmedAt").orNull() as? Number)?.toLong())
            },
            page = if (page == null || report == null) null else pageOf(report, page.opt("nodeOk").orNull() as? Boolean),
        )
    }

    private fun pageOf(report: JSONObject, signed: Boolean?): Page {
        val target = report.optJSONObject("target") ?: JSONObject()
        val seen = report.optJSONObject("snapshot") ?: JSONObject()
        val id = target.opt("id").orNull() as? String
        return Page(
            part = if (target.optString("kind") == "house") null else (target.opt("title").orNull() as? String) ?: id.orEmpty(),
            address = seen.optString("url").let { if (it.isEmpty() || id.isNullOrEmpty()) it else "$it#$id" },
            host = seen.optString("host"),
            signed = signed,
            quote = runCatching { core.houseReportQuote(report.toString()) }.getOrDefault(""),
        )
    }
}
