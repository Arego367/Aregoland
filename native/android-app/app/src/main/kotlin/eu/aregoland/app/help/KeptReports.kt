package eu.aregoland.app.help

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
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
 * and app state, when it was saved, and — once sent — its ticket. The native
 * report carries no chosen messages yet (4477u), so a kept report holds none.
 *
 * WHERE: the core keeps the records (card 0 part `reports`, `keptSave`,
 * `keptSent`, `keptDelete`, `keptList`, `keptGet` over the part `saved`) in
 * the sealed profile store under `aregoland_kept_reports` (stays: device).
 * Nothing of it travels; „Löschen" removes the record and the whole store goes
 * with the account. This class only draws the id and tells the screens that
 * the list changed. WHO OPENS IT: the lock in front of „Weitere Anliegen"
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
    )

    private val listeners = CopyOnWriteArrayList<() -> Unit>()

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

    /** The kept report [id] went to us now with [ticket]. */
    fun markSent(id: String, ticket: String?): Boolean =
        act(JSONObject().put("op", "keptSent").put("id", id).apply { if (ticket != null) put("ticket", ticket) }) == true

    /** „Löschen": the kept report [id] is gone from this device. */
    fun delete(id: String): Boolean = act(JSONObject().put("op", "keptDelete").put("id", id)) == true

    private fun act(a: JSONObject): Any? = runCatching {
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("reports", a).toString())).nextValue() as? JSONObject
        if (done?.optBoolean("event") == true) listeners.forEach { runCatching { it() } }
        done?.opt("ret").orNull()
    }.getOrNull()

    private fun kept(o: JSONObject?): Kept? {
        o ?: return null
        val target = o.optJSONObject("target") ?: JSONObject()
        val reporter = o.optJSONObject("reporter") ?: JSONObject()
        val reasons = o.optJSONArray("reasons")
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
            reporterAlId = reporter.opt("alId").orNull() as? String,
            device = o.optString("device"),
        )
    }
}
