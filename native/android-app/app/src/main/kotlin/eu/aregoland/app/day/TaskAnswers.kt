package eu.aregoland.app.day

import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * The person's own tap on a task (4477uq, card 5 5.37, 5.41) — the web's
 * `useTaskCardActions`. What it does on an own and on a shared task, and who
 * has to hear of it, is one action of card 5 (`answer`, core `own_answer.rs`);
 * here stands only who speaks, under which name, and the way out ([send]).
 *
 * A done that goes through the approval has no way out here yet (4477rc); its
 * buttons do not stand ([DayTasks.acts]).
 */
internal class TaskAnswers(private val core: AppCore, private val send: TaskSend?) {
    private val names = NameFacts(core)

    /** The tasks part, with what the people of a deleted task or list have to hear. */
    val store = TaskStore(core, ::left, ::listLeft)

    /** `tick`, `putOff` (until the day [until]), `callOff` or `reopen` on a task, a sub-task, an entry or an occurrence. */
    fun answer(what: String, id: String, until: String? = null) {
        val me = core.myDeviceId()
        val said = store.act(
            "answer",
            JSONObject().put("what", what).put("id", id).put("until", until ?: undefMark()).put("myDeviceId", me ?: undefMark())
                .put("name", ownName()).put("own", JSONArray(store.ownIds(me))).put("at", isoNow()),
        ) as? JSONObject ?: return
        val task = said.member("task") as? JSONObject ?: return
        val packets = said.optJSONArray("send") ?: return
        if (me == null || send == null) return
        for (i in 0 until packets.length()) {
            val p = packets.optJSONObject(i) ?: continue
            val msg = p.optJSONObject("msg") ?: continue
            val to = ids(p.optJSONArray("to"))
            when (p.optString("way")) {
                "status" -> send.status(mine("task_status_update", msg, me), to)
                "itemStatus" -> send.itemStatus(mine("task_list_item_status", msg, me), to)
                // „Verschieben" of a „Muss bis …" by its creator is an edit for everybody.
                "invite" -> invite(task, me, to)
            }
        }
    }

    private fun invite(task: JSONObject, me: String, to: List<String>) {
        send?.invite(
            JSONObject().put("_t", "task_invite").put("taskId", task.optString("id")).put("senderDeviceId", me).put("senderName", ownName())
                .put("task", task).put("members", task.member("invitedMembers") as? JSONArray ?: JSONArray()),
            to,
        )
    }

    /**
     * What the list page saves (4477vg, core `own_list.rs` `saveList`): a new
     * list ([id] null) or a stored one with its [people] (id and the name they
     * are sent with, without me); [withMe] = I take part (5.66), [viewers] =
     * who else of its group sees it (4115t), null = as stored. Its people
     * get the list, who was taken out the withdrawal ([listLeft]). The list's
     * id, null when nothing was written.
     */
    fun saveList(id: String?, title: String, people: List<Pair<String, String>>, withMe: Boolean, viewers: List<String>?): String? {
        val me = core.myDeviceId()
        val said = asked(
            "saveList",
            mine().put("id", id ?: undefMark()).put("title", title).put("includeSelf", withMe).put("viewers", viewers?.let { JSONArray(it) } ?: undefMark())
                .put("members", JSONArray(people.map { (p, name) -> JSONObject().put("deviceId", p).put("name", name) })),
        )
        val list = said?.member("list") as? JSONObject ?: return null
        val to = ids(said.optJSONArray("to"))
        if (me != null && to.isNotEmpty()) {
            send?.inviteList(
                JSONObject().put("_t", "task_list_invite").put("listId", list.optString("id")).put("senderDeviceId", me).put("senderName", ownName()).put("list", list),
                to,
            )
        }
        return list.optString("id")
    }

    /** „+ Eintrag" (core `addEntry`): the entry takes its list's people, and they get it; the entry's id. */
    fun addEntry(list: String, title: String): String? = told(asked("addEntry", mine().put("listId", list).put("title", title)))

    /**
     * What the task page saves (4477sw, core `own_task.rs` `saveTask`): a new
     * task ([id] null) or a stored one with the page's fields [patch], its
     * [people] (id and the name they are sent with, without me; null = as
     * stored) and those of its list; [withMe] = I do it too (5.66), null = as
     * it was, else as in the list; [viewers] = who else of its group sees it,
     * null = as stored, else as its list's. They get the task, who was taken
     * out the withdrawal. The task's id, null when nothing was written.
     */
    fun saveTask(id: String?, patch: JSONObject, people: List<Pair<String, String>>?, withMe: Boolean?, viewers: List<String>?): String? {
        val args = mine().put("id", id ?: undefMark()).put("patch", patch)
        if (people != null) args.put("members", JSONArray(people.map { (p, name) -> JSONObject().put("deviceId", p).put("name", name) }))
        if (withMe != null) args.put("includeSelf", withMe)
        if (viewers != null) args.put("viewers", JSONArray(viewers))
        return told(asked("saveTask", args))
    }

    /** Sends what the core said of a task just written; its id. */
    private fun told(said: JSONObject?): String? {
        val task = said?.member("task") as? JSONObject ?: return null
        val id = task.optString("id")
        val me = core.myDeviceId() ?: return id
        val to = ids(said.optJSONArray("to"))
        if (to.isNotEmpty()) {
            invite(task, me, to)
            val photos = task.member("photos") as? JSONArray
            val held = (0 until (photos?.length() ?: 0)).mapNotNull { photos?.optJSONObject(it)?.member("attachmentId") as? String }
            if (held.isNotEmpty()) send?.photos(id, held, to)
        }
        val out = ids(said.optJSONArray("removed"))
        if (out.isNotEmpty()) {
            send?.revoke(
                JSONObject().put("_t", "task_invite_revoke").put("taskId", id).put("senderDeviceId", said.member("owner") as? String ?: me)
                    .put("origin", "removed").put("deletedAt", isoNow()),
                out,
            )
        }
        return id
    }

    /** Who acts, as `own_list.rs` and `own_task.rs` read it. */
    private fun mine(): JSONObject {
        val me = core.myDeviceId()
        return JSONObject().put("myDeviceId", me ?: undefMark()).put("name", ownName()).put("own", JSONArray(store.ownIds(me)))
    }

    /** One action that may make something: the core asks for the new id first. */
    private fun asked(q: String, args: JSONObject): JSONObject? {
        val first = store.act(q, args) as? JSONObject
        return if (first?.optBoolean("needId") == true) store.act(q, args.put("newId", java.util.UUID.randomUUID().toString())) as? JSONObject else first
    }

    /**
     * `dispatchInviteRemovalMessages`: a deleted task goes to its people —
     * somebody else's is left (`task_invite_decline`), my own is withdrawn as
     * the id its copies hold (`task_invite_revoke`).
     */
    private fun left(task: JSONObject) {
        val me = core.myDeviceId() ?: return
        val plan = core.askDay("taskinvites", "removal", JSONObject().put("task", task).put("me", me).put("own", JSONArray(store.ownIds(me)))) as? JSONObject
            ?: return
        val to = ids(plan.optJSONArray("recipients"))
        when (plan.optString("way")) {
            "decline" -> send?.leave(
                JSONObject().put("_t", "task_invite_decline").put("taskId", task.optString("id")).put("deviceId", plan.member("deviceId") as? String ?: me)
                    .put("name", plan.member("name") as? String ?: ownName()).put("updatedAt", isoNow()),
                to,
            )
            "revoke" -> send?.revoke(withdrawal("task_invite_revoke", plan, me, "deleted").put("taskId", task.optString("id")), to)
        }
    }

    /** `dispatchListRevokeMessages`: only its creator withdraws a list; [e] = the core's `listRevoke`. */
    private fun listLeft(e: JSONObject) {
        val me = core.myDeviceId() ?: return
        val list = e.optJSONObject("list") ?: return
        val origin = e.optString("origin")
        val plan = core.askDay(
            "taskinvites", "listRevoke",
            JSONObject().put("list", list).put("origin", origin).put("ids", e.optJSONArray("ids") ?: JSONArray()).put("me", me).put("own", JSONArray(store.ownIds(me))),
        ) as? JSONObject
        if (plan?.optString("way") != "revoke") return
        send?.revokeList(withdrawal("task_list_invite_revoke", plan, me, origin).put("listId", list.optString("id")), ids(plan.optJSONArray("recipients")))
    }

    private fun withdrawal(type: String, plan: JSONObject, me: String, origin: String): JSONObject =
        JSONObject().put("_t", type).put("senderDeviceId", plan.member("senderDeviceId") as? String ?: me).put("origin", origin).put("deletedAt", isoNow())

    private fun mine(type: String, msg: JSONObject, me: String): JSONObject =
        JSONObject(msg.toString()).put("_t", type).put("deviceId", me).put("name", ownName())

    /** `ownShareableName()`: "" when none. */
    private fun ownName(): String = names.names("ownShareable", JSONObject(), "") as? String ?: ""

    private fun ids(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }
}
