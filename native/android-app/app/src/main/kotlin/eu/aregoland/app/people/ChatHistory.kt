package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.live.LineMedia
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** The chat mirror's pot (`chat-mirror-sync.ts`): a message with the room it stands in. */
internal const val POT_CHAT_MESSAGE = "chat_message"

/**
 * Held from reading a history to writing it back: the line, the person's own
 * send and the mirror run on threads of their own, and a history is written as
 * a whole — without this the later writer takes the earlier one's message out.
 */
internal val CHAT_HISTORY = Any()

/** `loadHistory`: the stored messages of [room], the newest last. */
internal fun AppCore.chatHistory(room: String): MutableList<Any> {
    val all = JSONArray(ask(CARD_PEOPLE, "history", JSONObject().put("q", "load").put("room", room)) as? String ?: "[]")
    return (0 until all.length()).mapTo(ArrayList()) { all.get(it) }
}

/**
 * `saveHistory` with the mirror behind it (1649): what this write brought NEW
 * to the history goes to the person's own devices — the core says what was
 * new. Every writer of a person's message comes through here. The answer is
 * the core's (`outcome`, `held`); [heldIds] reads which ids stand now.
 */
internal fun AppCore.saveChatHistory(room: String, messages: List<Any>): JSONObject {
    val saved = chatAct("history", JSONObject().put("op", "save").put("room", room).put("messages", JSONArray(messages).toString()).put("mirror", true)) as JSONObject
    val fresh = saved.optJSONArray("mirror")?.let { a -> (0 until a.length()).mapTo(HashSet()) { a.optString(it) } }.orEmpty()
    if (fresh.isNotEmpty()) for (m in messages) if (m is JSONObject && m.optString("id") in fresh) mirrorStored(room, m)
    return saved
}

/** The ids a write left standing. */
internal fun JSONObject.heldIds(): Set<String> {
    val held = runCatching { JSONArray(optString("held")) }.getOrNull() ?: return emptySet()
    return (0 until held.length()).mapNotNullTo(HashSet()) { held.opt(it) as? String }
}

/** `mirrorNewlyStored`: an incoming call line stays (each device writes its own), and so does what was deleted. */
internal fun AppCore.mirrorStored(room: String, message: JSONObject) {
    val goes = JSONObject().put("q", "mirrorsMessage")
    for (k in listOf("type", "sender")) (message.opt(k) as? String)?.let { goes.put(k, it) }
    if (ask(CARD_ACCOUNT, "sync", goes) != true) return
    val id = message.opt("id") as? String ?: return
    val removals = ChatRemovals(this)
    if (removals.isMark(id) || removals.noted(id)) return
    mirrorMessage(room, message)
}

/**
 * `mirrorChatMessage`: under the room every own device reads as this
 * conversation. A medium goes only to who is there now; its bytes are put to
 * it where the packet leaves ([eu.aregoland.app.live.ChatMirrorPot]).
 */
internal fun AppCore.mirrorMessage(room: String, message: JSONObject) {
    val item = JSONObject().put("roomId", ChatRooms(this).canonical(room)).put("message", message)
    syncChanged(POT_CHAT_MESSAGE, message.optString("id"), mirrorStamp(message), item, waits = !mirrorLiveOnly(message))
}

/** `updatedAtOf`: a corrected message is newer than the one the siblings hold; an uncorrected one has no stamp a date reads. */
internal fun mirrorStamp(message: JSONObject): String {
    val edited = (message.opt("editedAt") as? Number)?.toLong() ?: 0L
    return if (edited > 0) LineMedia.isoOf(edited) else message.opt("timestamp") as? String ?: ""
}

private fun AppCore.mirrorLiveOnly(message: JSONObject): Boolean {
    val media = message.opt("mediaId").orNull()
    return ask(
        CARD_ACCOUNT, "sync",
        JSONObject().put("q", "mirrorLiveOnly").put("media", if (media == null) JSONObject.NULL else media != "")
            .put("hasBytes", !(message.opt("fileData") as? String).isNullOrEmpty()),
    ) == true
}

/** One action of card 4. */
internal fun AppCore.chatAct(part: String, action: JSONObject): Any? =
    JSONTokener(act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue().orNull()

/** One action of part `chats` that may ask back for the clock label of a moment (`withLabel`). */
internal fun AppCore.chatRowAct(action: JSONObject): Any? {
    val first = chatAct("chats", action)
    val at = (first as? JSONObject)?.opt("needText")?.toString()?.toDoubleOrNull() ?: return first
    val label = java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(java.util.Date(at.toLong()))
    return chatAct("chats", action.put("labelAt", at).put("label", label))
}
