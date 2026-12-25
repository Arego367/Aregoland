package eu.aregoland.app.day

import org.json.JSONObject

/**
 * What a shared task or list has to send, and to whom (card 5 5.41, 4477rb) —
 * the web's `aregoland-send-task-*` events. A message comes with its fields
 * as card 5 builds it; my name in it goes only where it may
 * ([eu.aregoland.app.live.LineSelf]). My own devices are not among the
 * recipients: they get the change over the account's sync.
 */
interface TaskSend {
    /** `task_invite`: the task as it stands now, to its members and viewers — new ones and those who have it. */
    fun invite(msg: JSONObject, to: List<String>)

    /** The pictures [ids] the task [taskId] carries, after its invitation (4477vh, `storeAndSendTaskPhotos`). */
    fun photos(taskId: String, ids: List<String>, to: List<String>)

    /** `task_list_invite`: the list with its entries, the same way. */
    fun inviteList(msg: JSONObject, to: List<String>)

    /** `task_status_update`: my own state on a task (a call-off with it), to the other members and its creator. */
    fun status(msg: JSONObject, to: List<String>)

    /** `task_list_item_status`: my own state on an entry of a shared list. */
    fun itemStatus(msg: JSONObject, to: List<String>)

    /** `task_approval_report`: my done on a task its creator confirms (5.60, 4477rc), to the other members and the creator. */
    fun report(msg: JSONObject, to: List<String>)

    /** `task_approval_decision`: as its creator I confirmed or declined a done, to its members. */
    fun decision(msg: JSONObject, to: List<String>)

    /** `family_reward`: the family [award] of a confirmed done (11.24, 4477xd), to the child and its other guardians. */
    fun reward(award: JSONObject, to: List<String>)

    /** A 1:1 message [text] to [peer] ([name] = as I see them) that stands with the task or list (id, title) in our chat (5.51): why I declined a report (4477wx), a comment on a shared list (4477vq). False when it could not be stored. */
    fun discussion(peer: String, name: String, text: String, task: Pair<String, String>): Boolean

    /** `task_invite_revoke`: my task is deleted, or [to] are no longer in it. */
    fun revoke(msg: JSONObject, to: List<String>)

    /** `task_list_invite_revoke`: the same for my list. */
    fun revokeList(msg: JSONObject, to: List<String>)

    /** `task_invite_decline`: I left somebody else's task. */
    fun leave(msg: JSONObject, to: List<String>)

    /** How far everything sent for each of [things] is (0.1.68, 4477vi); one nothing was sent for is missing. */
    fun states(things: List<Shared>): List<TaskSending>

    /** „Erneut senden" at [of]: what ended goes again; returned is who gets it anew, as it stands now. */
    fun resend(of: Shared): List<String>

    /** Keeps the snapshot of what was deleted here until its withdrawal is over there (2076); before [revoke] or [revokeList]. */
    fun noteEcho(echo: JSONObject)

    /** The snapshots still to show (`echoes`, each with `state` and `endedTargets`) and `nextChangeAt`; null = none. */
    fun echoes(): JSONObject?
}
