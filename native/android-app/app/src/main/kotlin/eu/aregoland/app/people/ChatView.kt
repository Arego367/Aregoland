package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.FileOutbox
import eu.aregoland.app.live.LineMedia
import eu.aregoland.app.live.allRead
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * A 1:1 chat as the native app reads and writes it (card 4 4.41/4.42, covers
 * 4477ce and 4477cf) — every answer the core's:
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
 *  * sending a text (the web's `handleSendMessage`, 4477cf): the own message
 *    into the history first (`history` `save`, status `sent`), the chat row's
 *    last message (`chats` `update`; a chat without a row gets one, as the
 *    web's `handleStartChat` writes it), then the line's delivery door
 *    ([sendText] = `LineOutbox.sendText`); when the door could not deliver
 *    at once the message is marked `pending` (`history` `status`), and only
 *    the receipt turns it to `delivered` (LineInbox, 802).
 *
 * A picture's or file's bytes (4477cx) come from the core's media store on
 * AppCore by the message's `mediaId` ([AppCore.mediaMeta],
 * [AppCore.mediaReadWindow]; card 0.133), else from the `fileData` the
 * message still carries itself (the web's `useMediaUrl`) — [bytes].
 *
 * The sign behind an own message's time (0.1.68, 6290, 4477fy): [signs] =
 * `LineOutbox.chatSigns`, folded by the core.
 *
 * Pictures and files go the same way (7428): [sendFile] with the medium
 * [ChatFiles] laid into the store.
 *
 * Not here: replies, editing, the draft kept over leaving.
 */
class ChatView(
    private val core: AppCore,
    private val me: () -> String?,
    /** `LineOutbox.sendText(contact, text, msgId, sentAt)`: the door's outcome, null when nothing could be tried. */
    private val sendText: ((String, String, String, Long) -> JSONObject?)? = null,
    /** `LineOutbox.chatSigns(room, msgId → sent at)`: the core's `srState` answer, null when no line stands. */
    private val signs: ((String, Map<String, Long>) -> JSONObject?)? = null,
    /** `FileOutbox.send(contact, file)`: the door's outcome, null when nothing could be tried. */
    private val sendFile: ((String, FileOutbox.Outgoing) -> JSONObject?)? = null,
    /** The word a picture's chat row shows (`chat.messageText.image`). */
    private val pictureWord: String = "",
    /** Tells the person that a picked file could not be read. */
    private val unread: () -> Unit = {},
) {

    /** Whether this chat can send at all (a line stands behind it). */
    val canSend: Boolean get() = sendText != null

    /** The one door for pictures and files into a chat (7428); null where none can go out. */
    val files: ChatFiles? by lazy { if (sendFile == null) null else ChatFiles(core, this, unread) }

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
        /** And its id: a task's or a shared list's (5.51). */
        val taskId: String? = null,
        /** Where its bytes lie in the media store, when they do. */
        val mediaId: String? = null,
        /** Its bytes inline (a data URL or bare base64), when they were not moved to the store. */
        val fileData: String? = null,
        /** A file's own type, when it says one. */
        val fileMime: String? = null,
        /** Its moment (`at`, ms), when it has one; the day bars are cut by it (4.124). */
        val at: Long? = null,
        /** 4477fy: the sign behind an own message's time — `not-delivered`, `sent`, `delivered`, `undeliverable` — or null. */
        val sign: String? = null,
    )

    /** What the chat shows; [roomId] null when no room can be named (no own device id yet). */
    data class Shown(val chatId: String, val roomId: String?, val messages: List<Message>)

    /** The chat with [id] (a contact's device id) and its history. */
    fun read(id: String): Shown {
        val room = room(id) ?: return Shown(id, null, emptyList())
        val text = core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "load").put("room", room)) as? String ?: "[]"
        val all = JSONArray(text)
        val messages = (0 until all.length()).mapNotNull { all.optJSONObject(it) }.map(::message)
        return Shown(id, room, withSigns(room, messages))
    }

    /** The web's `sendingSignOf`: not-delivered first, else the core's sign (no offline mark yet). */
    private fun withSigns(room: String, messages: List<Message>): List<Message> {
        val ask = signs ?: return messages
        val sent = LinkedHashMap<String, Long>()
        for (m in messages) if (m.mine && m.kind != "call" && m.kind != "task_discussion_marker") sent[m.id] = m.at ?: 0L
        if (sent.isEmpty()) return messages
        val answer = runCatching { ask(room, sent) }.getOrNull() ?: return messages
        val states = HashMap<String, String>()
        answer.optJSONArray("states")?.let { a -> for (i in 0 until a.length()) a.optJSONArray(i)?.let { states[it.optString(0)] = it.optString(1) } }
        val kinds = HashMap<String, String>()
        answer.optJSONArray("signs")?.let { a -> for (i in 0 until a.length()) a.optJSONArray(i)?.let { p -> p.optJSONObject(1)?.optString("kind")?.ifEmpty { null }?.let { kinds[p.optString(0)] = it } } }
        return messages.map { m ->
            val sign = if (states[m.id] == "not-delivered") "not-delivered" else kinds[m.id]
            if (sign == null) m else m.copy(sign = sign)
        }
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
        core.syncChanged(POT_CHAT_READ, mark.optString("id"), mark.optString("updatedAt"))
        if (answer.optBoolean("noneUnread")) core.allRead()
    }

    /** A message came into the chat while it is open and looked at: read as well. Nothing to do without one. */
    fun markArrived(id: String, now: Long) {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        if ((0 until rows.length()).any { i -> rows.optJSONObject(i)?.let { it.optString("id") == id && it.optInt("unreadCount") > 0 } == true }) markRead(id, now)
    }

    /**
     * Sends [text] to the contact [id] (named [name] for a new row) at [now]:
     * stored first, then handed to the line. Blocks for the door — call it
     * off the main thread. False when it could not even be stored. [task] =
     * the task (id, title) it speaks of: it stands with that task's pill
     * (5.51); [sendText] then has to name the same one.
     */
    fun send(id: String, name: String, text: String, now: Long, task: Pair<String, String>? = null): Boolean {
        if (text.isBlank()) return false
        val room = room(id) ?: return false
        val msgId = now.toString()
        val msg = JSONObject().put("id", msgId).put("text", text).put("sender", "me").put("timestamp", clock(now))
            .put("at", now).put("status", "sent").put("type", if (task == null) "text" else "task_discussion_marker")
        task?.let { (taskId, title) -> msg.put("relatedTaskId", taskId).put("relatedTaskTitle", title) }
        // The row's preview of a marker (`message-preview.ts`).
        if (!stored(id, name, room, msg, if (task == null) text else "📋 ${task.second}: $text", now)) return false
        settle(room, msgId, runCatching { sendText?.invoke(id, text, msgId, now) }.getOrNull())
        return true
    }

    /**
     * Sends a picture or file whose bytes lie in the media store (7428, the
     * web's `sendPickedFiles` for one file): its message first, then the
     * delivery door of files. Blocks for the door — call it off the main
     * thread. False when no message could be stored: then nothing names the bytes.
     */
    fun sendFile(id: String, name: String, file: ChatFiles.Stored, now: Long): Boolean {
        val door = sendFile ?: return false
        val room = room(id) ?: return false
        val msgId = now.toString()
        val picture = file.mime.startsWith("image/")
        val msg = JSONObject().put("id", msgId).put("text", file.name).put("sender", "me").put("timestamp", clock(now)).put("at", now)
            .put("status", "sent").put("type", if (picture) "image" else "file")
            .put("mediaId", file.mediaId).put("fileName", file.name).put("fileMime", file.mime)
        if (!stored(id, name, room, msg, if (picture) pictureWord.ifEmpty { file.name } else file.name, now)) return false
        settle(room, msgId, runCatching { door(id, FileOutbox.Outgoing(msgId, file.mediaId, file.name, file.mime, now)) }.getOrNull())
        return true
    }

    /** An own message into the history and [preview] into the chat's row; false when the history did not take it. */
    private fun stored(id: String, name: String, room: String, msg: JSONObject, preview: String, now: Long): Boolean {
        val msgId = msg.getString("id")
        // A text and a file sent at the same moment: neither may write over the other.
        val saved = synchronized(WRITING) {
            val history = JSONArray(core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "load").put("room", room)) as? String ?: "[]")
            val list = (0 until history.length()).map { history.get(it) }.toMutableList()
            if (list.none { (it as? JSONObject)?.optString("id") == msgId }) list.add(msg)
            act(CARD_PEOPLE, "history", JSONObject().put("op", "save").put("room", room).put("messages", JSONArray(list).toString()).put("mirror", true)) as? JSONObject
        }
        val held = saved?.optString("held")?.let { runCatching { JSONArray(it) }.getOrNull() }
        if (held == null || (0 until held.length()).none { held.optString(it) == msgId }) return false
        if (!hasRow(id)) newRow(id, name, room, now)
        chatsUpdate(id, preview, now)
        return true
    }

    /** What the door could not deliver at once waits (`pending`); only the receipt makes it `delivered`. */
    private fun settle(room: String, msgId: String, outcome: JSONObject?) {
        if (outcome != null && !outcome.optBoolean("delivered")) {
            act(CARD_PEOPLE, "history", JSONObject().put("op", "status").put("room", room).put("ids", JSONArray().put(msgId).toString()).put("status", "pending"))
        }
    }

    /** Whether the bytes of a picture or file message are on this device, of whatever size. */
    fun has(m: Message): Boolean = m.mediaId?.let { id -> runCatching { core.mediaMeta(id) != null }.getOrDefault(false) } ?: (m.fileData != null)

    /**
     * The bytes of a picture or file message: the medium from the store by
     * its `mediaId`, else its inline `fileData`; null when neither is on this
     * device (or the medium is larger than [max] bytes). Reads the store —
     * call it off the main thread.
     */
    fun bytes(m: Message, max: Long = MEDIA_MAX_BYTES): ByteArray? {
        m.mediaId?.let { id -> return runCatching { LineMedia(core).read(id, max) }.getOrNull() }
        val data = m.fileData ?: return null
        val raw = if (data.startsWith("data:")) data.substringAfter(',', "") else data
        if (raw.length / 4L * 3 > max) return null
        return runCatching { android.util.Base64.decode(raw, android.util.Base64.DEFAULT) }.getOrNull()
    }

    private fun hasRow(id: String): Boolean {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        return (0 until rows.length()).any { rows.optJSONObject(it)?.optString("id") == id }
    }

    /** `handleStartChat`'s row: the contact's chat, nothing in it yet. */
    private fun newRow(id: String, name: String, room: String, now: Long) {
        val chat = JSONObject()
            .put("id", id).put("name", name).put("avatarUrl", "").put("isGroup", false).put("lastMessage", "")
            .put("roomId", room).put("time", clock(now)).put("sortKey", now).put("unreadCount", 0)
        act(CARD_PEOPLE, "chats", JSONObject().put("op", "save").put("chat", chat.toString()).put("keys", JSONArray(chat.keys().asSequence().toList()))
            .put("moved", false).put("removed", false).put("tag", JSONObject.NULL))
    }

    /** `updateChatLastMessage` (sender's side, no `at`): the core asks back for the clock label once. */
    private fun chatsUpdate(id: String, text: String, now: Long) {
        val a = JSONObject().put("op", "update").put("id", id).put("text", JSONObject.quote(text)).put("me", me() ?: JSONObject.NULL).put("now", now)
        val r = act(CARD_PEOPLE, "chats", a) as? JSONObject ?: return
        val at = r.optString("needText").toDoubleOrNull() ?: return
        act(CARD_PEOPLE, "chats", a.put("labelAt", at).put("label", clock(at.toLong())))
    }

    /** The stored clock text, „HH:MM" (`clockStamp`). */
    private fun clock(at: Long): String = java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(at))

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
            taskId = (m.opt("relatedTaskId").orNull() as? String)?.ifEmpty { null },
            taskTitle = (m.opt("relatedTaskTitle").orNull() as? String)?.ifEmpty { null },
            mediaId = (m.opt("mediaId").orNull() as? String)?.ifEmpty { null },
            fileData = (m.opt("fileData").orNull() as? String)?.ifEmpty { null },
            fileMime = (m.opt("fileMime").orNull() as? String)?.ifEmpty { null },
            at = (m.opt("at").orNull() as? Number)?.toDouble()?.takeIf { it.isFinite() }?.toLong(),
        )
    }

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    internal companion object {
        const val POT_CHAT_READ = "chat_read"
        private val WRITING = Any()

        /** A medium read whole into memory for a bubble: at most this many bytes. */
        const val MEDIA_MAX_BYTES = 32L * 1024 * 1024
    }
}
