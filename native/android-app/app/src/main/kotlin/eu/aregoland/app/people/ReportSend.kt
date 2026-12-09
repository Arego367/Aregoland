package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Sends one report about a person to us (card 4 4.140, „Melden" on the
 * contact detail; cover 4477bi) — the web's `postReport` (report-send.ts)
 * for a report without chosen messages. The core decides everything (card 0
 * part `reports`): the reasons the server knows (`limits`), the note's
 * check and the body (`send`/`post`), how the server's answer reads
 * (`send`/`answer`, `sendResult`). This class only carries the body over the
 * session line ([call], the route `support-report`) and hands the result back.
 *
 * A report carries no media here: the native chat view (4477u) brings the
 * messages to choose; until then [send] sends the reasons and the note.
 * Blocking: off the main thread.
 */
class ReportSend(
    private val core: AppCore,
    /**
     * One call of a session route: route, body as JSON [name, value] pairs,
     * support request id (`x-support-request`) → the answer; throws
     * [CoreFault] or an I/O error.
     */
    private val call: (String, String, String) -> ServerAnswer,
    private val version: String = "",
) {
    /** „Gerät und App-Stand" as a kept copy names it: „Android · <version>" (the web's edition line). */
    val device: String get() = listOf(SYSTEM, version).filter { it.isNotEmpty() }.joinToString(" · ")

    /** What a send came to: `ok` with the ticket, or the reason (the web's `SupportSendFailure`, `too-long`, `too-large`). */
    sealed interface Result {
        data class Sent(val ticket: String?) : Result
        data class Refused(val reason: String) : Result
    }

    /** The reasons of the report window, in the server's order (the core's `REPORT_REASONS`). */
    fun reasons(): List<String> {
        val list = limits()?.optJSONArray("reportReasons") ?: return emptyList()
        return (0 until list.length()).map { list.getString(it) }
    }

    /** How long the note may be (the server's `report-intake.js` limit, from the core). */
    fun noteMax(): Int = limits()?.optInt("reportNoteMax") ?: 0

    /**
     * Sends the report on the person [deviceId] called [name] with the
     * chosen [reasons] (in [reasons]' order) and the [note]. [requestId]
     * names this one report (`x-support-request`, 6095): the caller keeps
     * the same id while it sends the same report again, so a retry after a
     * timeout gets the ticket that already stands instead of a second one.
     */
    fun send(deviceId: String, name: String, reasons: List<String>, note: String, locale: String, now: Long, requestId: String): Result {
        val input = JSONObject()
            .put("target", JSONObject().put("kind", "person").put("name", name).put("deviceId", deviceId))
            .put("reasons", JSONArray(reasons))
            .put("note", note)
            .put("locale", locale)
            .put("proof", JSONObject.NULL)
            .put("page", JSONObject.NULL)
            .put("items", JSONArray())
            .put("edition", JSONObject().put("system", SYSTEM).put("version", version))
            .put("git", "")
            .put("now", now)
        val plan = sendAsk("post", input) as? JSONObject ?: return Result.Refused("unavailable")
        plan.optString("refuse").takeIf { it.isNotEmpty() }?.let { return Result.Refused(it) }
        val whole = plan.optString("whole").takeIf { it.isNotEmpty() } ?: return Result.Refused("unavailable")
        // The session line takes the body as [name, value] pairs (core `ffi_session` `pairs`).
        val read0 = runCatching { JSONObject(whole) }.getOrNull() ?: return Result.Refused("unavailable")
        val body = JSONArray().apply { for (k in read0.keys()) put(JSONArray().put(k).put(read0.get(k))) }.toString()
        val answer = try {
            call(ROUTE, body, requestId)
        } catch (f: CoreFault.Refused) {
            return Result.Refused(if (f.message?.contains("session") == true || f.message?.contains("sign") == true) "no-session" else "unavailable")
        } catch (_: Throwable) {
            return Result.Refused("offline")
        }
        val read = runCatching { JSONTokener(answer.body).nextValue() as? JSONObject }.getOrNull() ?: JSONObject()
        val status = answer.status.toInt()
        val asked = JSONObject().put("status", status).put("error", read.opt("error") ?: JSONObject.NULL)
        if (sendAsk("answer", asked) == "too-large") return Result.Refused("too-large")
        val rest = JSONObject()
        for (k in listOf("error", "ticket", "issue")) read.opt(k)?.let { rest.put(k, it) }
        read.opt("attachmentsMissing")?.let { rest.put("missing", it) }
        val result = core.ask(CARD_APP, "reports", JSONObject().put("q", "sendResult").put("status", status).put("rest", rest.toString())) as? JSONObject
            ?: return Result.Refused("unavailable")
        if (!result.optBoolean("ok")) return Result.Refused(result.optString("reason", "unavailable"))
        val ticket = result.opt("ticket").orNull() as? String
        if (ticket != null) recordTicket(ticket, name, result.opt("issue").orNull())
        return Result.Sent(ticket)
    }

    /**
     * Keeps the sent report's ticket on this device (the web's
     * `recordReportTicket`, report-send.ts): our answer to it finds the
     * report under Hilfe › Weitere Anliegen (6097e).
     */
    private fun recordTicket(ticket: String, name: String, issue: Any?) {
        val action = JSONObject().put("op", "ticketReport").put("ticket", ticket)
            .put("name", JSONObject.quote(name)).put("issue", if (issue == null) "null" else issue.toString())
        runCatching { core.act(CARD_APP, JSONObject().put("reports", action).toString()) }
    }

    private fun limits(): JSONObject? = core.ask(CARD_APP, "reports", JSONObject().put("q", "limits")).orNull() as? JSONObject

    private fun sendAsk(op: String, input: JSONObject): Any? =
        core.ask(CARD_APP, "reports", JSONObject().put("q", "send").put("op", op).put("input", input.toString())).orNull()

    companion object {
        /** The core's route for a report (Session: the token names the sender). */
        const val ROUTE = "support-report"

        /** What the report names as the system it came from. */
        const val SYSTEM = "Android"
    }
}
