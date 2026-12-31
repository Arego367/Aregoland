package eu.aregoland.app.help

import android.text.format.DateFormat
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.Calendar
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The support requests of this device and their answers (card 2 2.3.9,
 * „Meine Anliegen"; cover 6097c) — the web's `support-tickets.ts`. The list,
 * its writers and every rule over it are the core's (card 0 part `reports`,
 * `core/src/cards/app/reports/tickets.rs`); this class only carries the
 * network calls over the session line ([call]: route, body as JSON
 * [name, value] pairs, the `x-support-request` id where the route reads one)
 * and tells the screens that the list changed.
 *
 * The answer is fetched with the device's own session (`support-answers`),
 * stored, then confirmed (`support-answers-ack`) — stored first, so a lost
 * receipt costs a second fetch, never the answer. The server deletes what was
 * confirmed: the answer stands on the device that fetched it first. The same
 * reply names the requests finished without an answer; the core marks them done.
 *
 * A new request (`support-message`, 6097d) carries the text, the app's
 * version and system and the interface language; files and the diagnostics
 * recording join with the native diagnostics (6097g). A follow-up
 * (`support-followup`) goes into the same request, onto its issue.
 *
 * [fetchAnswers], [close], [send] and [followup] block: call them off the
 * main thread.
 */
class SupportTickets(
    private val core: AppCore,
    /** One session call: route, body as [name, value] pairs, the request id or null → the answer. */
    private val call: (String, JSONArray, String?) -> ServerAnswer,
    private val version: String = "",
) {
    data class Answer(val text: String, val video: String?, val answeredAt: Long, val sectionFile: String?, val sectionHeading: String?, val byPerson: Boolean)

    data class Followup(val text: String, val sentAt: Long, val answer: Answer?)

    /** One request as the core keeps it; [raw] is the record the core's questions take back. */
    data class Ticket(
        val id: String,
        /** null when it was asked on another device of the same person. */
        val text: String?,
        val sentAt: Long,
        val files: List<String>,
        val diag: Boolean,
        val filesMissing: Int,
        val unread: Boolean,
        val doneAt: Long?,
        val issue: Long?,
        val answer: Answer?,
        val followups: List<Followup>,
        val raw: String,
    )

    enum class Status { WAITING, ANSWERED, DONE }

    /** What a send came to: the request's ticket, or the reason (the web's `SupportSendFailure`). */
    sealed interface Sent {
        data class Ok(val ticket: String) : Sent
        data class Refused(val reason: String) : Sent
    }

    /** Why a close was refused (the web's `SupportSendFailure`, card 2.3.9 „The refusals"). */
    sealed interface Closed {
        data object Ok : Closed
        data class Refused(val reason: String) : Closed
    }

    private val listeners = CopyOnWriteArrayList<() -> Unit>()

    /** Calls [onChange] after every change of the list made here; returns the unsubscribe. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        listeners += onChange
        return { listeners -= onChange }
    }

    private fun changed() = listeners.forEach { runCatching { it() } }

    /** The requests the list shows (removed ones and reports left out), newest first (`newestFirst`). */
    fun list(): List<Ticket> = parseList(ask(JSONObject().put("q", "tickets"))).sortedByDescending { it.sentAt }

    /** Our answer to the sent report [ticket], read from now on; null while there is none. */
    fun reportAnswer(ticket: String): String? {
        val t = parseList(ask(JSONObject().put("q", "reportTickets"))).firstOrNull { it.id == ticket } ?: return null
        if (t.unread) markRead(ticket)
        return t.answer?.text
    }

    fun status(t: Ticket): Status = when (ask(JSONObject().put("q", "status").put("ticket", t.raw))) {
        "done" -> Status.DONE
        "answered" -> Status.ANSWERED
        else -> Status.WAITING
    }

    /** The newest answer: the first one, or a follow-up's. */
    fun latest(t: Ticket): Answer? = (jsonText(ask(JSONObject().put("q", "latest").put("ticket", t.raw))) as? JSONObject)?.let(::answer)

    /** Since when it waits: a waiting follow-up's sending, or its own; null on a broken record. */
    fun waitingSince(t: Ticket): Long? = (jsonText(ask(JSONObject().put("q", "waitingSince").put("ticket", t.raw))) as? Number)?.toLong()

    /** The title: the first line, as written; null when it was asked elsewhere. */
    fun title(t: Ticket): String? {
        val input = JSONObject().put("text", t.text ?: JSONObject.NULL).toString()
        return jsonText(ask(JSONObject().put("q", "send").put("op", "ticketTitle").put("input", input))) as? String
    }

    /** How many of [list] carry an answer not shown yet. */
    fun unread(list: List<Ticket>): Int {
        val arr = JSONArray().apply { list.forEach { put(JSONObject(it.raw)) } }
        return (ask(JSONObject().put("q", "unread").put("list", arr.toString())) as? Number)?.toInt() ?: 0
    }

    /** The thread was shown: its answer counts as read. */
    fun markRead(id: String) = act(JSONObject().put("op", "ticketRead").put("ticket", id))

    /** „Aus der Liste entfernen": hidden, and a late answer stays out too. */
    fun hide(id: String) = act(JSONObject().put("op", "ticketHide").put("ticket", id))

    /**
     * „Ja, erledigt" / „Anliegen schließen" (3303o): its issue is closed on the
     * server first (`support-done`), then the request here; a request without
     * an issue is closed here only. A refusal keeps it open.
     */
    fun close(t: Ticket): Closed {
        t.issue?.let { issue ->
            val body = JSONArray().put(JSONArray().put("ticket").put(t.id)).put(JSONArray().put("issue").put(issue))
            val answer = try {
                call(ROUTE_DONE, body, null)
            } catch (f: CoreFault.Refused) {
                return Closed.Refused(if (f.message?.contains("session") == true || f.message?.contains("sign") == true) "no-session" else "unavailable")
            } catch (_: Throwable) {
                return Closed.Refused("offline")
            }
            // The server's `error` crosses as JSON text, as the web's `JSON.stringify(error)`.
            val error = runCatching { (JSONTokener(answer.body).nextValue() as? JSONObject)?.opt("error").orNull() }.getOrNull()
            val errorText = when (error) {
                null -> JSONObject.NULL
                is String -> JSONObject.quote(error)
                else -> error.toString()
            }
            val asked = JSONObject().put("q", "doneResult").put("status", answer.status.toInt()).put("error", errorText)
            val r = ask(asked) as? JSONObject ?: return Closed.Refused("unavailable")
            if (!r.optBoolean("ok")) return Closed.Refused(r.optString("reason", "unavailable"))
        }
        act(JSONObject().put("op", "ticketDone").put("ticket", t.id))
        return Closed.Ok
    }

    /**
     * Fetches the waiting answers, stores them, confirms them; the requests
     * whose answer is new. A failed fetch changes nothing and is tried again
     * at the next opening.
     */
    @Synchronized
    fun fetchAnswers(): List<String> {
        val answer = try {
            call(ROUTE_ANSWERS, JSONArray(), null)
        } catch (_: Throwable) {
            return emptyList()
        }
        if (answer.status.toInt() !in 200..299) return emptyList()
        val done = act(JSONObject().put("op", "answers").put("raw", answer.body)) as? JSONObject ?: return emptyList()
        val tickets = done.optJSONArray("tickets") ?: JSONArray()
        if (tickets.length() == 0) return emptyList()
        runCatching { call(ROUTE_ACK, JSONArray().put(JSONArray().put("tickets").put(tickets)), null) }
        val neu = done.optJSONArray("neu") ?: JSONArray()
        return (0 until neu.length()).map { neu.getString(it) }
    }

    /** How long a message may be (the server's limit, from the core). */
    fun textMax(): Int = (ask(JSONObject().put("q", "limits")) as? JSONObject)?.optInt("supportTextMax") ?: 0

    /** Is the text past the limit once trimmed (the core's check, asked as one types)? */
    fun tooLong(text: String): Boolean =
        ask(JSONObject().put("q", "send").put("op", "supportText").put("input", JSONObject().put("text", text).toString())) == true

    /**
     * Sends a new request (`sendSupportMessage`). [requestId] names this one
     * message: the caller keeps it while the same text is sent again, so a
     * retry after a timeout gets the ticket that already stands. A sent
     * request is recorded here at once; an older server without a ticket gives
     * it an id of its own (`local-<id>`), no answer can reach it.
     */
    fun send(text: String, locale: String, requestId: String): Sent {
        val message = text.trim()
        if (tooLong(message)) return Sent.Refused("too-long")
        val ed = jsonText(
            ask(JSONObject().put("q", "send").put("op", "edition").put("input", JSONObject()
                .put("edition", JSONObject().put("system", SYSTEM).put("version", version)).put("git", "").toString())),
        ) as? JSONObject ?: JSONObject()
        val body = JSONArray()
            .put(JSONArray().put("text").put(message))
            .put(JSONArray().put("version").put(ed.optString("version")))
            .put(JSONArray().put("platform").put(ed.optString("platform")))
            .put(JSONArray().put("locale").put(locale))
        val r = result(ROUTE_MESSAGE, body, requestId)
        if (!r.optBoolean("ok")) return Sent.Refused(r.optString("reason", "unavailable"))
        val ticket = (r.opt("ticket").orNull() as? String) ?: "local-$requestId"
        val opts = JSONObject()
            .put("files", JSONArray())
            .put("diag", false)
            .put("filesMissing", r.optInt("filesMissing"))
            .put("issue", r.opt("issue") ?: JSONObject.NULL)
        act(JSONObject().put("op", "ticketRecord").put("ticket", ticket).put("text", JSONObject.quote(message)).put("opts", opts.toString()))
        return Sent.Ok(ticket)
    }

    /**
     * „Nein, nachfragen" (3295n): the follow-up goes into the SAME request, a
     * comment on its issue; the request waits again. Same [requestId] on a
     * retry: the server writes one comment.
     */
    fun followup(t: Ticket, text: String, requestId: String): Sent {
        val message = text.trim()
        val issue = t.issue ?: return Sent.Refused("followup-gone")
        if (tooLong(message)) return Sent.Refused("too-long")
        val body = JSONArray()
            .put(JSONArray().put("ticket").put(t.id))
            .put(JSONArray().put("issue").put(issue))
            .put(JSONArray().put("text").put(message))
        val r = result(ROUTE_FOLLOWUP, body, requestId)
        if (!r.optBoolean("ok")) return Sent.Refused(r.optString("reason", "unavailable"))
        act(JSONObject().put("op", "ticketFollowup").put("ticket", t.id).put("text", JSONObject.quote(message)))
        return Sent.Ok(t.id)
    }

    /**
     * „Hast du gefunden, was du suchst?" (6097ao; the web's bedienung-found.ts,
     * route `support-found`): sent only on a tap. What travels: the chapter (a
     * manual file name) when there is one, the search word (at most
     * [FOUND_QUERY_MAX] characters) when the chapter was reached from a
     * search, and the answer. No AL-ID, no device data; the server keeps only
     * a count per day, chapter, word and answer. Like the support message it
     * goes to our own server, to no person. True when the server took it.
     */
    fun found(chapter: String?, query: String?, found: Boolean): Boolean {
        val word = query?.trim()?.take(FOUND_QUERY_MAX)?.ifEmpty { null }
        if (chapter == null && word == null) return false
        val body = JSONArray()
            .put(JSONArray().put("chapter").put(chapter ?: JSONObject.NULL))
            .put(JSONArray().put("query").put(word ?: JSONObject.NULL))
            .put(JSONArray().put("found").put(found))
        return runCatching { call(ROUTE_FOUND, body, null).status.toInt() in 200..299 }.getOrDefault(false)
    }

    /** One send over the session and how its answer reads (card 0 `sendResult`); the call's own failure as the web names it. */
    private fun result(route: String, body: JSONArray, requestId: String): JSONObject {
        val answer = try {
            call(route, body, requestId)
        } catch (f: CoreFault.Refused) {
            val reason = if (f.message?.contains("session") == true || f.message?.contains("sign") == true) "no-session" else "unavailable"
            return JSONObject().put("ok", false).put("reason", reason)
        } catch (_: Throwable) {
            return JSONObject().put("ok", false).put("reason", "offline")
        }
        val read = runCatching { JSONTokener(answer.body).nextValue() as? JSONObject }.getOrNull() ?: JSONObject()
        val rest = JSONObject()
        for (k in listOf("error", "ticket", "issue")) read.opt(k)?.let { rest.put(k, it) }
        read.opt("attachmentsMissing")?.let { rest.put("missing", it) }
        return ask(JSONObject().put("q", "sendResult").put("status", answer.status.toInt()).put("rest", rest.toString())) as? JSONObject
            ?: JSONObject().put("ok", false).put("reason", "unavailable")
    }

    /** One reports question of card 0. */
    private fun ask(q: JSONObject): Any? = core.ask(CARD_APP, "reports", q).orNull()

    /** One reports action; its `ret`, and the screens told when the core says the list changed. */
    private fun act(a: JSONObject): Any? {
        val done = JSONTokener(core.act(CARD_APP, JSONObject().put("reports", a).toString())).nextValue() as? JSONObject
        if (done?.optBoolean("event") == true) changed()
        return done?.opt("ret").orNull()
    }

    companion object {
        const val ROUTE_ANSWERS = "support-answers"
        const val ROUTE_ACK = "support-answers-ack"
        const val ROUTE_DONE = "support-done"
        const val ROUTE_MESSAGE = "support-message"
        const val ROUTE_FOLLOWUP = "support-followup"
        const val ROUTE_FOUND = "support-found"

        /** The most characters of a search word the server keeps (`FOUND_QUERY_MAX` in support-intake.js). */
        const val FOUND_QUERY_MAX = 80

        /** What a request names as the system it came from. */
        const val SYSTEM = "Android"

        /** A value the core hands back as JSON text, read; anything else as it is. */
        internal fun jsonText(v: Any?): Any? = if (v is String) runCatching { JSONTokener(v).nextValue() }.getOrNull().orNull() else v

        internal fun parseList(v: Any?): List<Ticket> {
            val arr = jsonText(v) as? JSONArray ?: return emptyList()
            return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let(::ticket) }
        }

        internal fun ticket(o: JSONObject): Ticket {
            val files = o.optJSONArray("files")
            val followups = o.optJSONArray("followups")
            return Ticket(
                id = o.optString("ticket"),
                text = o.opt("text").orNull() as? String,
                sentAt = o.optLong("sentAt"),
                files = files?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty(),
                diag = o.optBoolean("diag"),
                filesMissing = o.optInt("filesMissing"),
                unread = o.optBoolean("unread"),
                doneAt = (o.opt("doneAt").orNull() as? Number)?.toLong(),
                issue = (o.opt("issue").orNull() as? Number)?.toLong(),
                answer = o.optJSONObject("answer")?.let(::answer),
                followups = followups?.let { a ->
                    (0 until a.length()).mapNotNull { i ->
                        a.optJSONObject(i)?.let { f -> Followup(f.optString("text"), f.optLong("sentAt"), f.optJSONObject("answer")?.let(::answer)) }
                    }
                }.orEmpty(),
                raw = o.toString(),
            )
        }

        internal fun answer(o: JSONObject): Answer {
            val section = o.optJSONObject("section")
            return Answer(
                text = o.optString("text"),
                video = o.opt("video").orNull() as? String,
                answeredAt = o.optLong("answeredAt"),
                sectionFile = section?.opt("file").orNull() as? String,
                sectionHeading = section?.opt("heading").orNull() as? String,
                byPerson = o.optString("by") == "person",
            )
        }

        /**
         * When something happened, as the thread and the list say it (`supportWhen`,
         * 0.1.84): [today] filled with the time today, else day, month and time in
         * the app's language.
         */
        fun whenText(ms: Long, locale: Locale, today: (String) -> String, now: Long = System.currentTimeMillis()): String {
            val time = DateFormat.format(DateFormat.getBestDateTimePattern(locale, "jjmm"), ms).toString()
            val a = Calendar.getInstance().apply { timeInMillis = ms }
            val b = Calendar.getInstance().apply { timeInMillis = now }
            if (a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)) return today(time)
            return DateFormat.format(DateFormat.getBestDateTimePattern(locale, "ddMM"), ms).toString() + " " + time
        }
    }
}
