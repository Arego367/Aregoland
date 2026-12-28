package eu.aregoland.app.day

import eu.aregoland.app.people.ChatView
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/*
 * The small chat at the foot of a shared list (card 5 5.51, the web's
 * `MiniChat`, cover 4477vq). With exactly one other person on the list its
 * comments are messages of the 1:1 chat with that person, tagged with the
 * list; nothing of it is stored a second time. With more there is only the
 * hint, with nobody else nothing.
 */

/** One comment; [author] empty = me, without a name of my own. */
data class ListComment(val id: String, val text: String, val mine: Boolean, val author: String, val clock: String)

/** [peer] = the one other person, null with several; [count] of all comments, [last] the newest of them, from an older one on when the way led to it. */
data class ListChat(val peer: String?, val name: String, val count: Int, val last: List<ListComment>)

class ListChats internal constructor(private val core: AppCore, private val day: DayView, private val tasks: DayTasks, private val send: TaskSend?) {
    /**
     * The chats of [lists] by list id; each person's history is read once.
     * [from] is the comment a pill in the chat led to (4477ye): an older one
     * than the newest is shown with everything after it.
     */
    fun of(lists: List<JSONObject>, own: Collection<String>, from: String? = null): Map<String, ListChat> {
        val histories = HashMap<String, List<ChatView.Message>>()
        val chat = ChatView(core, { core.myDeviceId() })
        val out = HashMap<String, ListChat>()
        for (list in lists) {
            val id = list.optString("id")
            val others = others(list, own)
            if (others.size > 1) out[id] = ListChat(null, "", 0, emptyList())
            val (peer, name) = others.entries.singleOrNull() ?: continue
            val said = histories.getOrPut(peer) { runCatching { chat.read(peer).messages }.getOrDefault(emptyList()) }.filter { it.taskId == id }
            out[id] = ListChat(peer, name, said.size, shownOf(said, from).map { ListComment(it.id, it.text, it.mine, if (it.mine) day.ownKnown().orEmpty() else name, it.clock) })
        }
        return out
    }

    private fun shownOf(said: List<ChatView.Message>, from: String?): List<ChatView.Message> {
        val at = if (from == null) -1 else said.indexOfFirst { it.id == from }
        return if (at < 0) said.takeLast(SHOWN) else said.drop(minOf(at, maxOf(0, said.size - SHOWN)))
    }

    /** Writes [text] into the 1:1 chat of the list [id]; false when it could not be stored, thrown when there is no room for it and its way out. Waits for the way out — off the main thread. */
    fun comment(id: String, text: String): Boolean {
        core.needRoom()
        val list = tasks.records(tasks.ask("lists", JSONObject()) as? JSONArray).firstOrNull { it.optString("id") == id } ?: return false
        val (peer, name) = others(list, tasks.ownIds(core.myDeviceId())).entries.singleOrNull() ?: return false
        return send?.discussion(peer, name, text, id to (list.member("title") as? String).orEmpty()) == true
    }

    /** Who else is on it by id, with the name shown: the members, and its creator even without a part in it. */
    private fun others(list: JSONObject, own: Collection<String>): Map<String, String> {
        val wire = LinkedHashMap<String, String?>()
        tasks.records(list.member("invitedMembers") as? JSONArray).forEach { wire.getOrPut(it.optString("deviceId")) { it.member("name") as? String } }
        (list.member("invitedBy") as? String)?.let { if (it !in wire) wire[it] = null }
        return wire.filterKeys { it.isNotEmpty() && it !in own }.mapValues { (id, name) -> tasks.memberName(id, name, own) }
    }

    private companion object {
        /** The newest comments below a list. */
        const val SHOWN = 3
    }
}
