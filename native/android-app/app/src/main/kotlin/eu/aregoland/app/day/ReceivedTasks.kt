package eu.aregoland.app.day

import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * A packet of a shared task or list taken into the store (card 5 5.41,
 * 4477up) — the web's `receiveRaw` and `runTaskCall` (`task-invitations.ts`).
 * The core checks it (part `taskinvites` `handle`): the sender it claims
 * proven on the line, the approval guard, whose task it is. It answers at
 * once, names a share still waiting for „Annehmen" ([withdraw]) or the one
 * write of part `tasks`, which runs here with what only this device knows.
 */
internal class ReceivedTasks(
    private val core: AppCore,
    /** What a packet changed on my task, for its viewers ([TaskStore]). */
    viewers: (task: JSONObject, to: List<String>) -> Unit = { _, _ -> },
    private val withdraw: (kind: String, id: String, line: String?, origin: String?) -> Boolean = { _, _, _, _ -> false },
) {
    val store = TaskStore(core, viewers = viewers)

    /** The packet [msg] of [type] from the device [line]: false = not taken; a leave answers its outcome (5314). */
    fun take(type: String, msg: JSONObject, line: String?): Any {
        val clock = TaskClock(core.provenOn(line))
        val me = core.myDeviceId()
        repeat(MAX_ROUNDS) {
            val q = JSONObject().put("type", type).put("msg", msg).put("line", line ?: JSONObject.NULL).put("me", me ?: undefMark()).put("facts", clock.facts)
            val said = core.askDay(PART, "handle", q) as? JSONObject ?: throw IllegalStateException("$type: no answer")
            val need = said.optJSONArray("need")
            if (need != null) {
                clock.answer(need)
                return@repeat
            }
            if (said.has("ret")) return said.member("ret") ?: false
            val call = said.optJSONObject("call") ?: return held(said, line, msg)
            val done = write(call.optString("q"), call.optJSONObject("args") ?: JSONObject(), me, line) ?: false
            return when (said.optString("then")) {
                "true" -> true
                "ret" -> done
                // 2076bf: no such task here — its invitation may still wait, or never came (4477adi).
                else -> if (done != false) done else held(said, line, msg)
            }
        }
        throw IllegalStateException("$type: the core kept asking")
    }

    private fun held(said: JSONObject, line: String?, msg: JSONObject): Boolean {
        val h = said.optJSONObject("held") ?: return false
        return withdraw(h.optString("kind"), h.member("id") as? String ?: return false, line, msg.member("origin") as? String)
    }

    /** `runTaskCall`: the named write with my own devices, my name and the deletion notes, as each of them needs. */
    private fun write(q: String, args: JSONObject, me: String?, line: String?): Any? {
        val incoming = args.optJSONObject("incoming")
        val own = { JSONArray(store.ownIds(me)) }
        when (q) {
            "receivedInvite" -> args.put("myName", ownName()).put("own", own())
                .put("tomb", core.tombstonedAt(TaskStore.POT_TASK, incoming?.member("id") as? String ?: ""))
            "receivedListInvite" -> {
                val tombs = JSONObject()
                val items = incoming?.member("items") as? JSONArray
                for (i in 0 until (items?.length() ?: 0)) {
                    (items?.optJSONObject(i)?.member("id") as? String)?.let { tombs.put(it, core.tombstonedAt(TaskStore.POT_TASK, it)) }
                }
                args.put("myName", ownName()).put("own", own()).put("tombs", tombs)
                    .put("tomb", core.tombstonedAt(TaskStore.POT_LIST, incoming?.member("id") as? String ?: ""))
            }
            "remoteReport", "remoteDecision" -> args.put("own", own())
            "inviteDecline" -> args.put("own", own()).put("me", me ?: "")
                .put("tomb", core.tombstonedAt(TaskStore.POT_TASK, args.member("taskId") as? String ?: ""))
        }
        return store.received(q, args, core.provenOn(line))
    }

    /** Whether the envelope and the task name the same id (2944e). */
    fun consistent(msg: JSONObject): Boolean = core.askDay(PART, "consistent", JSONObject().put("msg", msg)) == true

    /** Whether the leave's [outcome] is an end state its receipt may confirm (5314). */
    fun leaveFiled(outcome: Any): Boolean {
        val said = if (outcome == false) "unproven" else if (outcome == true) "applied" else outcome
        return core.askDay(PART, "declineFiled", JSONObject().put("outcome", said)) == true
    }

    /**
     * Whether a waiting share is known here (`isKnown` of its handler), so it
     * needs no yes: the task is stored, or it is an entry of a list — and a
     * list — whose owner or member is on the line. The list's id alone proves
     * nothing (2944e).
     */
    fun known(kind: String, payload: JSONObject): Boolean {
        val msg = payload.optJSONObject("msg") ?: return false
        val line = payload.member("peerId") as? String
        if (kind != TASK) return listPeer(msg.member("listId") as? String, line)
        val task = msg.optJSONObject("task")
        return (task?.member("id") as? String)?.let(store::task) != null || listPeer(task?.member("listId") as? String, line)
    }

    /** `isListPeer`: the core names whose proof counts, the owner first. */
    private fun listPeer(listId: String?, line: String?): Boolean {
        val list = listId?.takeIf { it.isNotEmpty() }?.let(store::list) ?: return false
        val said = core.askDay(PART, "listPeerIds", JSONObject().put("list", list).put("peer", line ?: JSONObject.NULL)) as? JSONObject ?: return false
        val proven = core.provenOn(line)
        val ids = said.optJSONArray("ids")
        if ((0 until (ids?.length() ?: 0)).any { i -> (ids?.opt(i) as? String)?.let(proven) == true }) return true
        check(!said.optBoolean("broken")) { "a member of the list cannot be read" }
        return false
    }

    /** `apply` of a share's handler: the parked packet taken as if it came now; false when nothing of it could be taken. */
    fun apply(kind: String, payload: JSONObject): Boolean {
        val msg = payload.optJSONObject("msg") ?: return false
        return take(if (kind == TASK) "task_invite" else "task_list_invite", msg, payload.member("peerId") as? String) != false
    }

    /** `ownShareableName()`: "" when none. */
    private fun ownName(): String = NameFacts(core).names("ownShareable", JSONObject(), "") as? String ?: ""

    companion object {
        /** The two kinds of the consent queue (`ShareKind`). */
        const val TASK = "task"
        const val LIST = "task_list"
        private const val PART = "taskinvites"
        private const val MAX_ROUNDS = 40
    }
}
