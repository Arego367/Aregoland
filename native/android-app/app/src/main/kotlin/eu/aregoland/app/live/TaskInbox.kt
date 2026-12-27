package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.day.FamilyPoints
import eu.aregoland.app.day.ReceivedTasks
import eu.aregoland.app.day.TaskAnswers
import eu.aregoland.app.day.TaskSend
import eu.aregoland.app.day.member
import eu.aregoland.app.day.provenOn
import eu.aregoland.app.people.HeldShares
import eu.aregoland.app.people.ShareGate
import eu.aregoland.app.people.ShareNotices
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * The packets of shared tasks and lists in (4477up; card 0 App Module.md
 * 0.135, card 5 5.41) — the web's `onTask*` (`use-p2p-handlers.ts`). What a
 * packet may do is the core's ([ReceivedTasks]); here stands the order around
 * it: the sender proven on the line, the consent gate for something new
 * ([ShareGate], „Mit dir geteilt"), the write, the notice, the receipt.
 *
 * `yes` once it lies here or waits for my yes; `never` when a resend would
 * end the same way (two different ids, declined before, deleted here — its
 * deletion note holds it off); `not-yet` for everything that can still
 * change: a sender not proven yet, a task not here yet. Then the sender
 * keeps it.
 *
 * A withdrawal only marks the task or list; „Behalten" and „Löschen" stand
 * on its card (`ui/day/AlltagAnswerPart.kt`). A family point of another
 * guardian (11.24, 4477xd) comes in here too ([FamilyPoints]). The notices of a member's done, put off or reported task are
 * system notices (cover 4480).
 */
class TaskInbox(
    private val core: AppCore,
    private val notices: ShareNotices,
    send: TaskSend,
    me: () -> String?,
) : PacketTaker {
    private val shares = ShareGate(core, me, notices::waiting)
    private val answers = TaskAnswers(core, send)
    private val tasks = ReceivedTasks(core, answers::toViewers) { kind, id, line, origin -> shares.withdraw(kind, id, line, origin, core.provenOn(line)) }

    private val points = FamilyPoints(core, tasks.store)

    override fun take(handler: String, room: String, peer: String?, packet: JSONObject): String? {
        val type = TYPES[handler] ?: return null
        return try {
            when (type) {
                "task_invite" -> task(room, peer, packet)
                "task_list_invite" -> list(room, peer, packet)
                "family_reward" -> reward(room, peer, packet)
                else -> change(type, room, peer, packet)
            }
        } catch (t: Exception) {
            Log.w(TAG, "${room.takeLast(8)} $type not taken, receipt withheld", t)
            "not-yet"
        }
    }

    /** `onTaskInvite`: a new task, a list's new entry, or the newer state of one that is here. */
    private fun task(room: String, peer: String?, p: JSONObject): String {
        if (!sender(p, peer)) return notYet(room, "task: sender not proven on this line")
        if (!tasks.consistent(p)) return never(room, "task: malformed")
        val task = p.getJSONObject("task")
        val id = task.getString("id")
        val before = tasks.store.task(id)
        keepGroup(task, before)
        gate(ReceivedTasks.TASK, id, task, room, peer, p)?.let { return it }
        tasks.take("task_invite", p, peer)
        if (tasks.store.task(id) == null) return never(room, "task: deleted here before")
        val entry = !(task.member("listId") as? String).isNullOrEmpty()
        if (before == null) notices.filed(if (entry) ShareNotices.LIST_ENTRY else ShareNotices.TASK, peer.orEmpty())
        return filed(room, "task")
    }

    /** `onTaskListInvite`: the list comes with its entries as one packet. */
    private fun list(room: String, peer: String?, p: JSONObject): String {
        if (!sender(p, peer)) return notYet(room, "list: sender not proven on this line")
        val list = p.optJSONObject("list") ?: return never(room, "list: malformed")
        val id = p.member("listId") as? String ?: return never(room, "list: malformed")
        val absent = tasks.store.list(id) == null
        gate(ReceivedTasks.LIST, id, list, room, peer, p)?.let { return it }
        tasks.take("task_list_invite", p, peer)
        if (tasks.store.list(id) == null) return never(room, "list: deleted here before")
        if (absent) notices.filed(ShareNotices.LIST, peer.orEmpty())
        return filed(room, "list")
    }

    /** A state, a withdrawal, a leave, a report or a decision on something that is here. */
    private fun change(type: String, room: String, peer: String?, p: JSONObject): String {
        // 7128: its task still waits for „Annehmen" — kept and taken right after it; before, a „done" was acknowledged and lost.
        val task = p.member("taskId") as? String
        if (type in ANSWERS && task != null && tasks.store.task(task) == null) {
            val key = listOf(type, peer, task, p.member("deviceId") ?: p.member("memberDeviceId"), p.member("date"), p.member("cancel") != null).joinToString("|")
            if (HeldShares.keep(core, task, p.member("listId") as? String, key) { tasks.take(type, p, peer) }) return notYet(room, "$type: its task waits for my yes")
        }
        val done = tasks.take(type, p, peer)
        val ok = if (type == "task_invite_decline") tasks.leaveFiled(done) else done != false
        return if (ok) filed(room, type) else notYet(room, "$type: sender not proven or nothing here to change ($done)")
    }

    /** `onFamilyReward`: only a guardian of the child gives it a point, and only in the own name. */
    private fun reward(room: String, peer: String?, p: JSONObject): String {
        var why = ""
        return when (points.take(p, peer) { why = it }) {
            "yes" -> filed(room, "family point")
            "never" -> never(room, "family point: $why")
            else -> notYet(room, "family point: $why")
        }
    }

    private fun sender(p: JSONObject, peer: String?): Boolean = core.provenOn(peer)(p.member("senderDeviceId") as? String ?: "")

    /** The consent gate (864): null = take it now, else the packet's verdict. */
    private fun gate(kind: String, id: String, what: JSONObject, room: String, peer: String?, p: JSONObject): String? {
        // The web's payload: a waiting share is taken later as if it came then.
        val payload = JSONObject().put("msg", p).put("peerId", peer).put("asDeviceId", core.myDeviceId())
        val share = JSONObject().put("kind", kind).put("objectId", id).put("fromDeviceId", p.optString("senderDeviceId"))
            .put("peerId", peer).put("title", what.member("title") as? String ?: "")
        return when (shares.gate(share, payload, tasks.known(kind, payload), core.provenOn(peer))) {
            "apply" -> null
            "held" -> filed(room, "$kind (waits for my yes)")
            "full" -> notYet(room, "$kind: too much waits for my yes already")
            else -> never(room, "$kind: declined before or not taken from this sender")
        }
    }

    /**
     * `receivedGroupId`: a group's id stays only where the group is known.
     * Native has no groups yet, so it goes — unless the stored task already
     * carries it, which a device of mine with the group decided.
     */
    private fun keepGroup(task: JSONObject, before: JSONObject?) {
        if (before?.member("groupId") == null || before.member("groupId") != task.member("groupId")) task.remove("groupId")
    }

    private fun filed(room: String, what: String): String {
        Log.i(TAG, "${room.takeLast(8)} $what filed")
        return "yes"
    }

    private fun notYet(room: String, why: String): String {
        Log.i(TAG, "${room.takeLast(8)} $why, receipt withheld")
        return "not-yet"
    }

    private fun never(room: String, why: String): String {
        Log.i(TAG, "${room.takeLast(8)} $why, never filed")
        return "never"
    }

    private companion object {
        const val TAG = "TaskInbox"
        /** What a member says about a task; a withdrawal ends the waiting share itself. */
        val ANSWERS = setOf("task_status_update", "task_list_item_status", "task_invite_decline", "task_approval_report", "task_approval_decision")
        /** The packet table's handlers (card 0 `packetrx`) and the packet each takes. */
        val TYPES = mapOf(
            "taskInviteCb" to "task_invite",
            "taskStatusUpdateCb" to "task_status_update",
            "taskListInviteCb" to "task_list_invite",
            "taskListItemStatusCb" to "task_list_item_status",
            "taskListInviteRevokeCb" to "task_list_invite_revoke",
            "taskInviteRevokeCb" to "task_invite_revoke",
            "taskInviteDeclineCb" to "task_invite_decline",
            "taskApprovalReportCb" to "task_approval_report",
            "taskApprovalDecisionCb" to "task_approval_decision",
            "familyRewardCb" to "family_reward",
        )
    }
}
