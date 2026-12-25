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
 * Where the creator confirms (5.60) a tick only asks for the report; the page
 * „Erledigung melden" gives it as the act `report` (4477rc), its photo goes
 * after it. The creator's word on it goes the same way (`approve`, `reject`,
 * 4477wx), the reason as a message in the chat ([tell]).
 */
internal class TaskAnswers(private val core: AppCore, private val send: TaskSend?) {
    private val names = NameFacts(core)

    /** The tasks part, with what the people of a deleted task or list have to hear. */
    val store = TaskStore(core, ::left, ::listLeft, ::toViewers)

    /**
     * `tick`, `putOff` (until the day [until]), `callOff`, `reopen` or
     * `report` (with the proof [photo]) on a task, a sub-task, an entry or an
     * occurrence; `approve` or `reject` the waiting report of [member]. What the core did, by its word (`report` = nothing yet, the
     * report is asked first); null when it did not answer.
     */
    fun answer(what: String, id: String, until: String? = null, photo: TaskPhoto? = null, member: String? = null): String? {
        val me = core.myDeviceId()
        val said = store.act(
            "answer",
            JSONObject().put("what", what).put("id", id).put("until", until ?: undefMark()).put("myDeviceId", me ?: undefMark())
                .put("name", ownName()).put("own", JSONArray(store.ownIds(me))).put("at", isoNow())
                .put("photo", photo?.let { JSONObject().put("attachmentId", it.id).put("mime", it.mime) } ?: undefMark())
                .put("member", member ?: undefMark()),
        ) as? JSONObject ?: return null
        val state = said.member("state") as? String
        val task = said.member("task") as? JSONObject ?: return state
        val packets = said.optJSONArray("send") ?: return state
        if (me == null || send == null) return state
        for (i in 0 until packets.length()) {
            val p = packets.optJSONObject(i) ?: continue
            val msg = p.optJSONObject("msg") ?: continue
            val to = ids(p.optJSONArray("to"))
            when (p.optString("way")) {
                "status" -> send.status(mine("task_status_update", msg, me), to)
                "itemStatus" -> send.itemStatus(mine("task_list_item_status", msg, me), to)
                // „Verschieben" of a „Muss bis …" by its creator is an edit for everybody.
                "invite" -> invite(task, me, to)
                "report" -> {
                    send.report(mine("task_approval_report", msg, me), to)
                    if (photo != null) send.photos(msg.optString("taskId"), listOf(photo.id), to)
                }
                // The creator's word on a report, or the tick for the one who is up (Q1142).
                "decision" -> send.decision(
                    JSONObject(msg.toString()).put("_t", "task_approval_decision").put("senderDeviceId", task.member("invitedBy") as? String ?: me), to,
                )
            }
        }
        return state
    }

    /** The reason of a declined report, to [member] ([name] = the shared label) with the pill of [task]. */
    fun tell(member: String, name: String, text: String, task: JSONObject) {
        send?.discussion(member, name, text, task.optString("id") to (task.member("title") as? String).orEmpty())
    }

    /** The task as it stands now to its viewers, from me as its creator (6659l); its members do not know them. */
    fun toViewers(task: JSONObject, to: List<String>) {
        invite(task, task.member("invitedBy") as? String ?: return, to)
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
        if (me != null && to.isNotEmpty()) inviteList(list, me, to)
        return list.optString("id")
    }

    private fun inviteList(list: JSONObject, me: String, to: List<String>) {
        send?.inviteList(
            JSONObject().put("_t", "task_list_invite").put("listId", list.optString("id")).put("senderDeviceId", me).put("senderName", ownName()).put("list", list),
            to,
        )
    }

    /** „Erneut senden" at my shared task or list (0.1.68); whose order already left the queue gets it as it stands now. */
    fun resend(of: Shared) {
        val left = send?.resend(of).orEmpty()
        val me = core.myDeviceId() ?: return
        if (left.isEmpty()) return
        if (!of.list) {
            store.task(of.id)?.let { invite(it, me, left) }
            return
        }
        // A list goes with its entries.
        val all = store.ask("listsFull") as? JSONArray
        (0 until (all?.length() ?: 0)).mapNotNull { all?.optJSONObject(it) }.firstOrNull { it.optString("id") == of.id }?.let { inviteList(it, me, left) }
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
            "revoke" -> {
                val msg = withdrawal("task_invite_revoke", plan, me, "deleted").put("taskId", task.optString("id"))
                val at = plan.member("echo") as? JSONObject ?: JSONObject()
                val echo = snapshot("task", task, msg)
                for (k in listOf("listId", "dueDate", "recurring", "color")) at.member(k)?.let { echo.put(k, it) }
                send?.noteEcho(echo)
                send?.revoke(msg, to)
            }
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
        val msg = withdrawal("task_list_invite_revoke", plan, me, origin).put("listId", list.optString("id"))
        if (plan.optBoolean("echo")) send?.noteEcho(snapshot("task-list", list, msg))
        send?.revokeList(msg, ids(plan.optJSONArray("recipients")))
    }

    /** The snapshot of the Nachklang (2076): the title and the message that goes out, nothing about the others. */
    private fun snapshot(kind: String, of: JSONObject, msg: JSONObject): JSONObject =
        JSONObject().put("object", kind).put("id", of.optString("id")).put("title", of.member("title") as? String ?: "").put("at", System.currentTimeMillis()).put("msg", msg)

    private fun withdrawal(type: String, plan: JSONObject, me: String, origin: String): JSONObject =
        JSONObject().put("_t", type).put("senderDeviceId", plan.member("senderDeviceId") as? String ?: me).put("origin", origin).put("deletedAt", isoNow())

    private fun mine(type: String, msg: JSONObject, me: String): JSONObject =
        JSONObject(msg.toString()).put("_t", type).put("deviceId", me).put("name", ownName())

    /** `ownShareableName()`: "" when none. */
    private fun ownName(): String = names.names("ownShareable", JSONObject(), "") as? String ?: ""

    private fun ids(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }
}
