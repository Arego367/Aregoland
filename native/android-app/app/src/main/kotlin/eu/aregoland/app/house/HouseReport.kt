package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.people.ReportSend
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The report of a house and its public page (card 0.1.104, card 6 6.15
 * „Native", cover 4478eo). The order — the page fetched from the node, kept
 * and signed, to the founder through the node, to us — and every rule in it
 * are the core's ([AppCore.houseReportOpen], [AppCore.houseReportSend]); here
 * the window's words are carried in and the answer out.
 *
 * All three calls block: off the main thread.
 */
class HouseReport(private val core: AppCore, private val session: OwnSession, private val line: HouseLine, private val kept: KeptReports, private val version: String) {
    /** What the window shows; [raw] is handed back to the core as it is. */
    class Open internal constructor(
        internal val raw: String,
        val house: String,
        val alId: String?,
        /** The node that served the page; null without a page. */
        val host: String?,
        /** The reported part's title; null = the whole house. */
        val part: String?,
        val quote: String,
        /** The founder can be reached through the house's node. */
        val toFounder: Boolean,
        val reasons: List<String>,
        val noteMax: Int,
        val nameMax: Int,
        /** What was said when it was kept; empty for a new report. */
        val said: Said,
        /** Kept already: it is not kept twice. */
        val again: Boolean,
    )

    data class Said(val reasons: Set<String> = emptySet(), val note: String = "", val name: String = "", val goodFaith: Boolean = false)

    sealed interface Sent {
        /** It went to [founder] and/or [us]; to neither = it was only kept. */
        data class Ok(val founder: Boolean, val us: Boolean, val kept: Boolean) : Sent
        /** [reason]: `save`, `page-limit`, `rate-limited`, `no-session`, `offline`, … */
        data class Refused(val reason: String) : Sent
    }

    /** „Melden" on a found house. */
    fun open(row: HouseSearch.Row): Open? = told("open") { read(core.houseReportOpen(row.id, row.name, row.alId, row.page?.first)) }

    /** „Jetzt senden …" on the kept report [id]; null when it is none of a page. */
    fun again(id: String): Open? = told("again") { core.houseReportAgain(id, line.side)?.let(::read) }

    /**
     * Keeps it where asked and sends it. [id] names the copy and [requestId]
     * the message to us; both stay while the same report is tried again.
     */
    fun send(open: Open, said: Said, founder: Boolean, us: Boolean, keep: Boolean, id: String, requestId: String, locale: String): Sent {
        val words = JSONObject()
            .put("reasons", JSONArray(said.reasons.toList())).put("note", said.note).put("name", said.name).put("goodFaith", said.goodFaith)
            .put("toFounder", founder).put("toUs", us).put("keep", keep)
            .put("id", id).put("requestId", requestId).put("locale", locale)
            .put("system", ReportSend.SYSTEM).put("version", version)
        val line = session.ensure()
        val done = (if (line == null) null else told("send") { JSONObject(core.houseReportSend(open.raw, words.toString(), line, this.line.side)) })
            ?: return Sent.Refused(if (line == null) "no-session" else "offline")
        // The copy carries its signature; our confirmation follows by itself.
        (done.opt("kept").orNull() as? String)?.let {
            kept.changed()
            kept.ensureProof(it)
        }
        if (!done.optBoolean("ok")) return Sent.Refused(done.optString("reason", "offline"))
        return Sent.Ok(done.optBoolean("founder"), done.optBoolean("us"), done.opt("kept").orNull() != null)
    }

    private fun read(text: String): Open {
        val o = JSONObject(text)
        val house = o.getJSONObject("house")
        val target = o.getJSONObject("target")
        val fields = o.optJSONObject("fields")
        return Open(
            raw = text,
            house = house.optString("name"),
            alId = house.opt("alHId").orNull() as? String,
            host = o.optJSONObject("snapshot")?.optString("host"),
            part = if (target.optString("kind") == "house") null else (target.opt("title").orNull() ?: target.opt("id").orNull())?.toString().orEmpty(),
            quote = o.optString("quote"),
            toFounder = o.optBoolean("fromNode"),
            reasons = words(o.optJSONArray("reasons")),
            noteMax = o.optInt("noteMax"),
            nameMax = o.optInt("nameMax"),
            said = if (fields == null) Said() else Said(words(fields.optJSONArray("reasons")).toSet(), fields.optString("note"), fields.optString("name"), fields.optBoolean("goodFaith")),
            again = o.opt("keptId").orNull() != null,
        )
    }

    private fun words(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).map { a!!.optString(it) }

    private fun <T> told(what: String, ask: () -> T): T? = try {
        ask()
    } catch (e: Exception) {
        Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
        null
    }

    private companion object {
        const val TAG = "HouseReport"
    }
}
