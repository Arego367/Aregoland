package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** My own shared task, or [list]: its stored [id] and the device ids of its [members]. */
data class Shared(val list: Boolean, val id: String, val members: List<String>) {
    /** `TaskObject`: how the ledger names it. */
    internal val kind: String get() = if (list) "task-list" else "task"
}

/**
 * How far everything sent for [of] is (0.1.68): [state] `in-delivery`,
 * `delivered` or `not-delivered`; [change] = every member has had the first
 * invitation, so it speaks of a change. [resends] = „Erneut senden" has
 * something to send. [nextChangeAt] = when the clock alone changes it.
 */
data class TaskSending(val of: Shared, val state: String, val change: Boolean, val resends: Boolean, val nextChangeAt: Long?) {
    val failed: Boolean get() = state == "not-delivered"
}

/** The Nachklang of my task or [list] (2076): deleted here, its withdrawal is not over there yet; [failed] = its trying ended. */
data class WithdrawnLine(val list: Boolean, val id: String, val title: String, val color: String?, val failed: Boolean, val resends: Boolean)

/** The Nachklang lines of a day: the tasks that stand in „Aufgaben", those in a list (by its id), the lists. */
data class DayWithdrawn(val free: List<WithdrawnLine>, val inLists: Map<String, List<WithdrawnLine>>, val lists: List<WithdrawnLine>, val nextChangeAt: Long?)

/**
 * What its creator sees of a shared task or list on its way (4477vi, card 5
 * 5.41, card 0 0.1.68) — the web's `TaskRowSendingState`, `TaskSendingLine`
 * and `WithdrawnRows.tsx`. Whose sendings are mine to follow is card 5's
 * (`sends`), the fold and the snapshots card 0's; [TaskAnswers] sends again.
 */
class TaskSigns internal constructor(private val core: AppCore, private val answers: TaskAnswers, private val send: TaskSend?) {
    private val store = answers.store

    /** Of a task's card facts: it, when its sendings are mine to follow. */
    internal fun ofFacts(facts: JSONObject?): Shared? = shared(facts?.member("sends"), false)

    /** The same of the stored list [list]. */
    internal fun ofList(list: JSONObject): Shared? = shared(store.ask("sends", whose(list)), true)

    /** How far each of [things] is; one nothing was sent for is missing. */
    internal fun states(things: List<Shared>): Map<Shared, TaskSending> =
        if (things.isEmpty()) emptyMap() else send?.states(things).orEmpty().associateBy { it.of }

    /** The line on the page of my stored task or [list]: it speaks of what was sent, so also once nobody is left in it. */
    fun onPage(list: Boolean, id: String): TaskSending? {
        val item = (if (list) store.list(id) else store.task(id)) ?: return null
        if (store.ask("locked", whose(item)) == true) return null
        val members = item.member("invitedMembers") as? JSONArray
        val ids = (0 until (members?.length() ?: 0)).mapNotNull { members?.optJSONObject(it)?.member("deviceId") as? String }
        return states(listOf(Shared(list, id, ids))).values.firstOrNull()
    }

    /** „Erneut senden" at it: exactly what ended, to those still in it. */
    fun resend(of: Shared) = answers.resend(of)

    /** The Nachklang lines of [date]; [lists] = the ids of the stored lists: a task whose list is gone stands with the free ones. */
    fun withdrawn(date: String, lists: Collection<String>, today: String = DayView.today()): DayWithdrawn {
        val said = send?.echoes() ?: return DayWithdrawn(emptyList(), emptyMap(), emptyList(), null)
        val (gone, tasks) = echoes(said).filter { it.optString("object") != "event" }.partition { it.optString("object") == "task-list" }
        val live = JSONArray(lists)
        return DayWithdrawn(
            free = tasks.filter {
                core.ask(CARD_APP, "echo", JSONObject().put("q", "stands").put("echo", it.toString()).put("day", date).put("today", today).put("live", live)) == true
            }.map(::line),
            inLists = tasks.filter { it.optString("listId") in lists }.groupBy({ it.optString("listId") }, ::line),
            lists = gone.filter { it.optString("id") !in lists }.map(::line),
            nextChangeAt = (said.member("nextChangeAt") as? Number)?.toLong(),
        )
    }

    /** „Erneut senden" there: the withdrawal as it went out, to those it did not reach. */
    fun resendWithdrawal(w: WithdrawnLine) {
        val out = send ?: return
        val echo = out.echoes()?.let(::echoes)?.firstOrNull { it.optString("object") == (if (w.list) "task-list" else "task") && it.optString("id") == w.id } ?: return
        val msg = echo.optJSONObject("msg") ?: return
        val to = ended(echo)
        if (to.isNotEmpty()) if (w.list) out.revokeList(msg, to) else out.revoke(msg, to)
    }

    private fun line(e: JSONObject) = WithdrawnLine(
        list = e.optString("object") == "task-list",
        id = e.optString("id"),
        title = e.optString("title"),
        color = e.member("color") as? String,
        failed = e.optString("state") == "not-delivered",
        resends = ended(e).isNotEmpty(),
    )

    private fun echoes(said: JSONObject): List<JSONObject> = said.optJSONArray("echoes").let { a -> (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) } }

    private fun ended(e: JSONObject): List<String> = texts(e.optJSONArray("endedTargets"))

    private fun shared(sends: Any?, list: Boolean): Shared? = (sends as? JSONObject)?.let { Shared(list, it.optString("id"), texts(it.optJSONArray("members"))) }

    private fun whose(item: JSONObject): JSONObject {
        val me = core.myDeviceId()
        return JSONObject().put("item", item).put("myDeviceId", me ?: undefMark()).put("own", JSONArray(store.ownIds(me)))
    }

    private fun texts(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }
}
