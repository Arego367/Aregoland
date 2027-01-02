package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.provenOn
import eu.aregoland.app.live.syncRemovedMany
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What is deleted or corrected in a chat holds on every own device (card 4
 * 4.49) — the web's `chat-removals.ts` for the native app. The notes lie with
 * the deletion notes of the pot `chat_message`; which ids they name, what a
 * mark of a whole conversation covers and what goes out of a history are the
 * core's (card 4 parts `removals`, `history`). Here: which room a mark means
 * on this device, the writes, and the chat row's text.
 *
 * [word] names a medium or a call in the app's language (`message-preview.ts`).
 */
internal class ChatRemovals(private val core: AppCore, private val word: (String) -> String? = { null }) {
    private val rooms = ChatRooms(core)

    // ── what is noted here ─────────────────────────────────────────────────

    /** A note of a conversation, not a message's id. */
    fun isMark(id: String): Boolean = '|' in id && rule("removals", JSONObject().put("q", "isMark").put("id", id)) == true

    /** `isRemovedByNote`: the message of this id was deleted on an own device. */
    fun noted(id: String): Boolean =
        ((core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", POT_CHAT_MESSAGE).put("id", id)) as? Number)?.toDouble() ?: 0.0) > 0

    /** `wasMessageDeleted`: for a message or a correction that arrives again. */
    fun wasDeleted(room: String, id: String): Boolean {
        if (noted(id)) return true
        val marks = marksOf(room)
        return marks.length() > 0 && rule("removals", JSONObject().put("q", "deleted").put("room", room).put("id", id).put("noted", false).put("marks", marks)) == true
    }

    /** `isRemovedFromChat`: a mirrored message that may not come (back) into this conversation. */
    fun removed(room: String, message: JSONObject): Boolean {
        val id = message.optString("id")
        if (noted(id)) return true
        val marks = marksOf(room)
        if (marks.length() == 0) return isMark(id)
        return rule("removals", JSONObject().put("q", "removed").put("room", room).put("message", message.toString()).put("noted", false).put("marks", marks)) == true
    }

    private fun notes(): List<String> {
        val all = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "export").put("pots", JSONArray().put(POT_CHAT_MESSAGE))).orNull()
        val of = (all as? JSONObject ?: (all as? String)?.let(::JSONObject))?.optJSONObject(POT_CHAT_MESSAGE) ?: return emptyList()
        return of.keys().asSequence().toList()
    }

    /** The marks among [notes], each with the room it means here. */
    private fun marks(notes: List<String>): List<JSONObject> {
        val barred = notes.filter { '|' in it }
        if (barred.isEmpty()) return emptyList()
        val read = rule("removals", JSONObject().put("q", "marks").put("notes", JSONArray(barred))) as? JSONArray ?: return emptyList()
        return (0 until read.length()).mapNotNull { read.optJSONObject(it) }.map { m ->
            m.put("room", rooms.ofMirror(m.optString("room"), m.optString("identity")))
            m.remove("identity")
            m
        }
    }

    private fun marksOf(room: String): JSONArray = JSONArray(marksHere(core) { marks(notes()) }.filter { it.optString("room") == room })

    // ── taking out ─────────────────────────────────────────────────────────

    private class Swept(val room: String, val ids: List<String>)

    private fun sweep(room: String? = null, ids: List<String> = emptyList(), marks: List<JSONObject> = emptyList()): List<Swept> {
        val (bound, plain) = marks.partition { !it.optString("from").isEmpty() }
        val a = JSONObject().put("op", "sweep").put("ids", JSONArray(ids)).put("marks", JSONArray(plain))
        if (room != null) a.put("room", room)
        val done = core.chatAct("history", a) as? JSONArray ?: return emptyList()
        val out = ArrayList<Swept>()
        for (i in 0 until done.length()) {
            val s = done.optJSONObject(i) ?: continue
            out.add(Swept(s.optString("room"), strings(s.optJSONArray("ids"))))
            if (s.optBoolean("last")) refreshRow(s.optString("room"))
        }
        // 7140: a mark bound to an author takes its message out by the id, once it is that author's.
        if (bound.isNotEmpty()) {
            val theirs = rule("removals", JSONObject().put("q", "authored").put("marks", JSONArray(bound))) as? JSONArray ?: JSONArray()
            for (i in 0 until theirs.length()) theirs.optJSONObject(i)?.let { out += sweep(it.optString("room"), listOf(it.optString("id"))) }
        }
        return out
    }

    /** The chat's row shows its newest message, not one that is gone or was corrected. */
    fun refreshRow(room: String) {
        val rows = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        val row = (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.firstOrNull { it.optString("roomId") == room } ?: return
        val shown = shown(room, !row.optBoolean("isGroup") && accountGone(core, row.optString("id")))
        val last = shown?.let { core.chatHistory(room).getOrNull(it.optInt("index")) as? JSONObject }
        var text = last?.let { preview(it, word) } ?: ""
        if (last?.optBoolean("callbackRequest") == true) text = word(if (last.optString("sender") == "me") "callbackWaiting" else "callbackAsks") ?: text
        val label = last?.optString("senderLabel").orEmpty()
        if (row.optBoolean("isGroup") && last?.optString("sender") != "me" && label.isNotEmpty()) text = "$label: $text"
        core.chatRowAct(
            JSONObject().put("op", "update").put("id", row.optString("id")).put("text", JSONObject.quote(text)).put("at", shown?.opt("at") ?: 0)
                .put("me", core.myDeviceId() ?: JSONObject.NULL).put("now", System.currentTimeMillis()),
        )
    }

    /**
     * `endRequestsOfGone` (4476it): a deleted account's requests to call back have
     * ended — its row no longer names one as the last message.
     */
    fun endRequestsOfGone(room: String) {
        val last = shown(room) ?: return
        if ((core.chatHistory(room).getOrNull(last.optInt("index")) as? JSONObject)?.optBoolean("callbackRequest") == true) refreshRow(room)
    }

    private fun shown(room: String, gone: Boolean = false): JSONObject? =
        rule("removals", JSONObject().put("q", "shown").put("room", room).put("gone", gone)) as? JSONObject

    // ── notes going out ────────────────────────────────────────────────────

    private fun noteDeleted(room: String, ids: List<String>, live: Boolean = true) {
        if (ids.isEmpty()) return
        val index = core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "ids")) as? JSONArray ?: JSONArray()
        val holding = HashMap<String, MutableList<String>>()
        for (i in 0 until index.length()) index.optJSONArray(i)?.let { r -> for (id in strings(r.optJSONArray(1))) holding.getOrPut(id) { ArrayList() }.add(r.optString(0)) }
        val held = JSONArray(ids.map { JSONArray(holding[it].orEmpty()) })
        val plain = strings(rule("removals", JSONObject().put("q", "notable").put("room", room).put("ids", JSONArray(ids)).put("held", held)) as? JSONArray)
        if (plain.isNotEmpty()) core.syncRemovedMany(POT_CHAT_MESSAGE, plain, live)
        forgetMarks()
    }

    private fun noteMark(kind: String, room: String, vararg last: String) {
        val id = rule(
            "removals",
            JSONObject().put("q", "markText").put("kind", kind).put("room", rooms.canonical(room)).put("identity", "").put("last", JSONArray(last.toList())),
        ) as? String ?: return
        core.syncRemovedMany(POT_CHAT_MESSAGE, listOf(id), live = true)
        forgetMarks()
    }

    // ── what the contact's word does ───────────────────────────────────────

    /**
     * `applyIncomingEdit` / `applyIncomingDelete`: the core's plan for a 1:1
     * correction ([text]) or deletion of the message [id] (card 4 part
     * `signals`), carried out. The answer is the receipt's verdict.
     */
    fun signal(room: String, id: String, text: String?): String = synchronized(CHAT_HISTORY) {
        val q = JSONObject().put("q", if (text == null) "delete" else "edit").put("room", room).put("id", JSONObject.quote(id))
        if (text != null) q.put("text", JSONObject.quote(text))
        val plan = rule("signals", q) { name, _ -> if (name == "deleted") wasDeleted(room, id) else null } as? JSONObject ?: return "not-yet"
        when (plan.optString("do")) {
            "correct" -> if (!correct(room, id, text.orEmpty())) return "not-yet"
            "delete" -> if (!delete(room, listOf(id))) return "not-yet"
            "noteTheirs" -> if (!wasDeleted(room, id)) noteMark("theirs", room, id)
        }
        plan.optString("filed")
    }

    /** `deleteChatMessages`; false when the history could not be written. */
    private fun delete(room: String, ids: List<String>): Boolean {
        sweep(room, ids)
        if (core.chatHistory(room).any { (it as? JSONObject)?.optString("id") in ids }) return false
        noteDeleted(room, ids)
        return true
    }

    /** `correctChatMessage`: stored, and on to the own devices. */
    private fun correct(room: String, id: String, text: String): Boolean {
        val list = core.chatHistory(room)
        val m = list.firstOrNull { (it as? JSONObject)?.optString("id") == id } as? JSONObject ?: return false
        val now = System.currentTimeMillis()
        val at = rule("removals", JSONObject().put("q", "editedAt").put("room", room).put("id", JSONObject.quote(id)).put("now", now)) as? Number ?: now
        m.put("text", text).put("isEdited", true).put("editedAt", at)
        if (id !in core.saveChatHistory(room, list).heldIds()) return false
        if (shown(room)?.optString("id") == id) refreshRow(room)
        if (!isMark(id) && !noted(id)) core.mirrorMessage(room, m)
        return true
    }

    /**
     * `clearChatByContact`: the contact deleted the chat for both, up to the
     * newest message IT held. [body] is the packet; without a reach (an app
     * before 7137) this device alone is cleared. [forget] drops what of mine
     * still waits for the contact. False when the history could not be written.
     */
    fun clearedByContact(room: String, body: String, forget: (List<String>?) -> Unit): Boolean = synchronized(CHAT_HISTORY) {
        val p = runCatching { JSONObject(body) }.getOrNull()
        val upTo = (p?.opt("upTo") as? Number)?.toDouble()?.takeIf { it.isFinite() }
        if (upTo == null) {
            val media = core.chatHistory(room).mapNotNull { (it as? JSONObject)?.opt("mediaId") as? String }
            core.chatAct("history", JSONObject().put("op", "clear").put("room", room))
            dropMedia(media)
            forget(null)
            refreshRow(room)
            return true
        }
        val q = JSONObject().put("q", "clearTheirs").put("room", room).put("upTo", upTo).put("now", System.currentTimeMillis())
            .put("at", (p.opt("at") as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: upTo)
        (p.opt("last") as? String)?.ifEmpty { null }?.let { q.put("last", it) }
        val goes = rule("removals", q) as? JSONObject ?: return false
        val ids = strings(goes.optJSONArray("ids"))
        if (ids.isNotEmpty()) {
            sweep(room, ids)
            if (core.chatHistory(room).any { (it as? JSONObject)?.optString("id") in ids }) return false
            dropMedia(strings(goes.optJSONArray("media")))
        }
        forget(if (goes.optBoolean("all")) null else ids)
        noteDeleted(room, ids, live = false)
        noteMark("clear", room, number(goes.opt("upTo")), number(goes.opt("at")))
        true
    }

    private fun dropMedia(ids: List<String>) {
        for (id in ids) runCatching { core.mediaDrop(id) }
    }

    // ── what comes from an own device ──────────────────────────────────────

    /** `applyMirroredCorrection`: true when it was newer than what stood here. */
    fun corrected(room: String, message: JSONObject): Boolean {
        val m = JSONObject()
        for (k in listOf("id", "text", "editedAt")) if (message.has(k)) m.put(k, message.get(k))
        val done = core.chatAct("history", JSONObject().put("op", "correct").put("room", room).put("message", m.toString())) as? JSONObject
        if (done?.optBoolean("taken") != true) return false
        if (shown(room)?.optString("id") == message.optString("id")) refreshRow(room)
        return true
    }

    /** `applyMirroredRemoval`: true when something went. */
    fun taken(note: String): Boolean = synchronized(CHAT_HISTORY) {
        if (!isMark(note)) return sweep(ids = listOf(note)).isNotEmpty()
        forgetMarks()
        val mark = marks(listOf(note)).firstOrNull() ?: return false
        val swept = sweep(marks = listOf(mark))
        // Held here after all: now its own note, so the Nest drops the row too.
        val id = mark.optString("id")
        if (id.isNotEmpty() && swept.isNotEmpty()) noteDeleted(mark.optString("room"), listOf(id), live = false)
        swept.isNotEmpty()
    }

    /** `pruneRemovedMessages`: a full state brought notes, everything they cover goes. How many went. */
    fun pruned(): Int = synchronized(CHAT_HISTORY) {
        forgetMarks()
        val notes = notes()
        val ids = notes.filter { !isMark(it) }
        ((if (ids.isEmpty()) emptyList() else sweep(ids = ids)) + marks(notes).let { if (it.isEmpty()) emptyList() else sweep(marks = it) }).sumOf { it.ids.size }
    }

    // ── the core ───────────────────────────────────────────────────────────

    /** `chatRule`: one question of [part], asked again with the facts it needs. */
    private fun rule(part: String, q: JSONObject, fact: (String, List<String>) -> Any? = { _, _ -> null }): Any? {
        val f = JSONObject()
        repeat(FACT_ROUNDS) {
            val answer = core.ask(CARD_PEOPLE, part, JSONObject(q.toString()).put("f", f)) as? JSONObject ?: return null
            val need = answer.optJSONArray("need") ?: return answer.opt("v").orNull()
            for (i in 0 until need.length()) {
                val entry = need.getJSONArray(i)
                val args = strings(entry)
                val said = if (args[0] == "proven") core.provenOn(args[2])(args[1]) else fact(args[0], args.drop(1))
                // The core looks an answer up by the entry as it writes it: without an escaped slash.
                f.put(entry.toString().replace("\\/", "/"), said ?: JSONObject.NULL)
            }
        }
        throw IllegalStateException("$part: ${q.optString("q")} asked for facts without end")
    }

    private fun strings(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    /** A moment as `String(n)` writes it. */
    private fun number(n: Any?): String = (n as? Number)?.toDouble()?.let { if (it == Math.floor(it)) it.toLong().toString() else it.toString() } ?: "0"

    companion object {
        private const val FACT_ROUNDS = 40

        /** `MARKS_KEEP_MS`: a mark that comes in sweeps by itself, so a moment's age is no harm. */
        private const val MARKS_KEEP_MS = 2_000L

        private class Kept(val core: AppCore, val at: Long, val list: List<JSONObject>)

        @Volatile private var kept: Kept? = null

        private fun marksHere(core: AppCore, read: () -> List<JSONObject>): List<JSONObject> {
            val now = System.currentTimeMillis()
            kept?.let { if (it.core === core && kotlin.math.abs(now - it.at) < MARKS_KEEP_MS) return it.list }
            return read().also { kept = Kept(core, now, it) }
        }

        private fun forgetMarks() {
            kept = null
        }

        /** `messagePreview`: what a message is called where only a line of it stands. */
        fun preview(m: JSONObject, word: (String) -> String?): String {
            val text = m.opt("text") as? String ?: ""
            val task = m.opt("relatedTaskTitle") as? String
            return when (val type = m.optString("type")) {
                "image", "audio", "call" -> word(type) ?: text
                "file" -> (m.opt("fileName") as? String)?.ifEmpty { null } ?: word("file") ?: text
                "task_discussion_marker" -> if (task.isNullOrEmpty()) text else "📋 $task: $text"
                else -> text
            }
        }
    }
}

/** `isDeletedAccountContact`: the whole account of this contact was deleted (74). */
internal fun accountGone(core: AppCore, id: String): Boolean =
    core.ask(CARD_PEOPLE, "sharedProfiles", JSONObject().put("q", "isDeleted").put("id", id)) == true
