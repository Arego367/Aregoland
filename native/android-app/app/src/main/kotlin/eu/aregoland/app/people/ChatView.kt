package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A 1:1 chat as the native app reads it (card 4 4.41, cover 4477ce) — every
 * answer the core's, nothing sent:
 *
 *  * the chat's room: the stored chat row's room (card 4 `chats` `list`,
 *    the web's `loadPersistedChats`), else the pair room of my device and the
 *    contact's (`pairing` `room`, the web's `handleStartChat`) — no chat row
 *    is written for reading;
 *  * the history: card 4 `history` `load` (`aregoland_msg_<room>`, newest
 *    last, the web's `loadHistory`);
 *  * opening it reads it (the web's `clearChatUnread` + `noteChatRead`): the
 *    unread count goes to 0 (`chats` `clear`), and when something new was
 *    read the core writes a read mark (`read` `mark`), noted for my own
 *    devices (card 2 `sync` `upsert`, pot `chat_read`).
 *
 * Not here: sending, receiving, the send state of an own message (the web
 * reads it from the send book, which the native app does not have yet —
 * where the device does not know, nothing shows, 0.1.68), media bytes.
 */
class ChatView(private val core: AppCore, private val me: () -> String?) {

    /** One message as the bubble shows it. */
    data class Message(
        val id: String,
        val text: String,
        val mine: Boolean,
        /** The message's clock text (`timestamp`, „HH:MM"). */
        val clock: String,
        /** `text`, `image`, `audio`, `file`, `call` or `task_discussion_marker`. */
        val kind: String,
        val edited: Boolean,
        /** A file's own name, when it has one. */
        val fileName: String?,
        /** The quoted message (sender's label, text), when it answers one. */
        val reply: Pair<String, String>?,
        /** The task a discussion marker names. */
        val taskTitle: String?,
    )

    /** What the chat shows; [roomId] null when no room can be named (no own device id yet). */
    data class Shown(val chatId: String, val roomId: String?, val messages: List<Message>)

    /** The chat with [id] (a contact's device id) and its history. */
    fun read(id: String): Shown {
        val room = room(id) ?: return Shown(id, null, emptyList())
        val text = core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "load").put("room", room)) as? String ?: "[]"
        val all = JSONArray(text)
        return Shown(id, room, (0 until all.length()).mapNotNull { all.optJSONObject(it) }.map(::message))
    }

    /** The room of the chat with [id]: its stored row's, else the pair room. */
    internal fun room(id: String): String? {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        for (i in 0 until rows.length()) {
            val r = rows.optJSONObject(i) ?: continue
            if (r.optString("id") == id) r.optString("roomId").ifEmpty { null }?.let { return it }
        }
        val mine = me() ?: return null
        return core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", id)) as? String
    }

    /**
     * The chat was opened and read: unread to 0, and a read mark for my own
     * devices when something new was read. [now] is the moment of reading.
     */
    fun markRead(id: String, now: Long) {
        act(CARD_PEOPLE, "chats", JSONObject().put("op", "clear").put("id", id))
        val answer = act(CARD_PEOPLE, "read", JSONObject().put("op", "mark").put("id", id).put("now", now)) as? JSONObject ?: return
        val markText = answer.opt("mark").orNull() as? String ?: return
        val mark = JSONTokener(markText).nextValue() as? JSONObject ?: return
        val origin = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
        act(
            CARD_ACCOUNT,
            "sync",
            JSONObject().put("op", "upsert").put("pot", POT_CHAT_READ).put("id", mark.optString("id")).put("stamp", mark.optString("updatedAt"))
                .put("hidden", false).put("vol", false).put("origin", origin).put("resend", false),
        )
    }

    private fun message(m: JSONObject): Message {
        val reply = m.optJSONObject("replyTo")?.let { it.optString("sender") to it.optString("text") }
        return Message(
            id = m.optString("id"),
            text = m.optString("text"),
            mine = m.optString("sender") == "me",
            clock = m.optString("timestamp"),
            kind = m.optString("type").ifEmpty { "text" },
            edited = m.optBoolean("isEdited"),
            fileName = (m.opt("fileName").orNull() as? String)?.ifEmpty { null },
            reply = reply,
            taskTitle = (m.opt("relatedTaskTitle").orNull() as? String)?.ifEmpty { null },
        )
    }

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    private companion object {
        const val POT_CHAT_READ = "chat_read"
    }
}
