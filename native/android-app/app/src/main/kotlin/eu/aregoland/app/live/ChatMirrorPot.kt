package eu.aregoland.app.live

import android.util.Base64
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.CHAT_HISTORY
import eu.aregoland.app.people.ChatRemovals
import eu.aregoland.app.people.ChatRooms
import eu.aregoland.app.people.POT_CHAT_MESSAGE
import eu.aregoland.app.people.chatAct
import eu.aregoland.app.people.chatHistory
import eu.aregoland.app.people.chatRowAct
import eu.aregoland.app.people.mirrorStamp
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * `chat_message` (card 4 4.49, the web's `chat-mirror-sync.ts`): a contact
 * hands a message to ONE reachable device of the person; this pot brings it to
 * the others, like everything the person sends, corrects or deletes.
 *
 * One entry is `{roomId, message, identityId?}`, the room as the sending device
 * names it ([ChatRooms.ofMirror] finds it here). A message is taken once, by
 * its id; a later one of the same id only fills missing bytes or corrects the
 * text. The state carries the newest 50 of each conversation without bytes; a
 * live one carries them, put to it where it leaves ([outgoing]).
 *
 * A conversation of a further own identity is kept as it came, without a chat
 * row, and not told on from here: this app holds no separated profile (4476cf).
 */
internal class ChatMirrorPot(private val core: AppCore, private val word: (String) -> String?) : SyncPot(POT_CHAT_MESSAGE) {
    private val rooms = ChatRooms(core)
    private val removals = ChatRemovals(core, word)
    private val media = LineMedia(core)

    /** Where a mirrored room lies here; a state names the same one up to fifty times. */
    private val placed = HashMap<String, Pair<Long, String>>()

    override val late = true

    /** A deleted message never comes back, not even corrected later. */
    override val removalFinal = true

    /** Contacts and devices first: they say whose conversation a room is. */
    override val last = true

    override fun idOf(item: JSONObject) = item.optJSONObject("message")?.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.optJSONObject("message")?.let(::mirrorStamp) ?: ""

    override fun read(): List<JSONObject> {
        val all = core.ask(CARD_PEOPLE, "history", JSONObject().put("q", "rooms")) as? JSONArray ?: return emptyList()
        val mine = (0 until all.length()).map { all.getString(it) }.filter(rooms::mine)
        val q = JSONObject().put("q", "snapshot").put("rooms", JSONArray(mine.map { JSONArray().put(it).put(JSONObject.NULL) }))
        val list = JSONArray(core.ask(CARD_PEOPLE, "history", q) as? String ?: "[]")
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    override fun take(item: JSONObject) = take(item, live = false)

    override fun take(item: JSONObject, live: Boolean): Boolean {
        val message = item.optJSONObject("message") ?: return false
        val identity = (item.opt("identityId") as? String)?.ifEmpty { null }
        val room = place(item.optString("roomId"), identity)
        return synchronized(CHAT_HISTORY) { taken(room, message, identity, live) }
    }

    private fun taken(room: String, message: JSONObject, identity: String?, live: Boolean): Boolean {
        if (removals.removed(room, message)) return false
        if (history("isNew", room, message) != true) {
            fill(room, message)
            return ((message.opt("editedAt") as? Number)?.toDouble() ?: 0.0) > 0 && removals.corrected(room, message)
        }
        internalize(message)
        val done = core.chatAct("history", JSONObject().put("op", "merge").put("room", room).put("message", message.toString())) as? JSONObject
        if (done?.optBoolean("taken") != true) {
            // A full store wants it again; anything else was decided.
            if (done?.optJSONObject("saved")?.optString("outcome") == "unsaved") throw NotYet()
            return false
        }
        val row = JSONObject().put("room", room).put("text", JSONObject.quote(ChatRemovals.preview(message, word))).put("me", core.myDeviceId() ?: JSONObject.NULL)
        if (identity != null) row.put("identity", JSONObject.NULL)
        // 7097: an older message does not replace the newer one's line.
        if (live && !isOlder(room, message.optString("id"))) core.chatRowAct(row.put("op", "mirrored").put("now", System.currentTimeMillis()))
        else core.chatRowAct(row.put("op", "backfilled").put("at", (message.opt("at") as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: 0))
        // 7234: the contact handed it to one of my devices, so on the others it is counted
        // here. In the chat that is open the screen marks it read (`ChatView.markArrived`).
        core.act(CARD_PEOPLE, JSONObject().put("read", JSONObject().put("op", "arrived").put("room", room).put("id", message.optString("id")).put("live", live)).toString())
        return true
    }

    override fun drop(id: String) = removals.taken(id)

    override fun pruneNoted(): Int = removals.pruned()

    private fun place(room: String, identity: String?): String {
        val now = System.currentTimeMillis()
        val key = "${identity.orEmpty()}|$room"
        placed[key]?.let { (at, here) -> if (kotlin.math.abs(now - at) < PLACE_KEEP_MS) return here }
        return rooms.ofMirror(room, identity).also { placed[key] = now to it }
    }

    private fun history(q: String, room: String, message: JSONObject): Any? =
        core.ask(CARD_PEOPLE, "history", JSONObject().put("q", q).put("room", room).put("id", JSONObject.quote(message.optString("id"))))

    private fun isOlder(room: String, id: String): Boolean =
        core.chatHistory(room).let { l -> (l.lastOrNull() as? JSONObject)?.optString("id") != id }

    // ── the bytes of a medium ──────────────────────────────────────────────

    /**
     * `resolveMediaDataUrl`: the bytes go along where they lie here, up to the
     * size the web sends whole. A larger one goes without them, like one whose
     * bytes do not fit this device's memory now.
     */
    override fun outgoing(item: JSONObject): JSONObject {
        val m = item.optJSONObject("message") ?: return item
        val id = (m.opt("mediaId") as? String)?.ifEmpty { null } ?: return item
        return runCatching {
            val meta = core.mediaMeta(id)?.let(::JSONObject) ?: return item
            val bytes = media.read(id, WHOLE_MAX_BYTES - 1) ?: return item
            val mime = meta.optString("mime").ifEmpty { "application/octet-stream" }
            val full = JSONObject(m.toString()).put("fileData", "data:$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP))
            JSONObject().put("roomId", item.get("roomId")).put("message", full)
        }.getOrDefault(item)
    }

    /** `internalizeMedia`: the bytes into the store under the message's own id, so both devices name them alike. */
    private fun internalize(m: JSONObject): Boolean {
        val data = (m.opt("fileData") as? String)?.ifEmpty { null } ?: return false
        if ((m.opt("mediaId") as? String).isNullOrEmpty()) {
            val fields = media.externalize(m)?.fields ?: return false
            if (!fields.has("mediaId")) return false
            m.put("mediaId", fields.get("mediaId")).remove("fileData")
            return true
        }
        if (!media.file(m.getString("mediaId"), m, data)) return false
        m.remove("fileData")
        return true
    }

    /** `fillMissingChatMedia` (1830c): the message stands here, its bytes do not. */
    private fun fill(room: String, message: JSONObject) {
        val bytes = !(message.opt("fileData") as? String).isNullOrEmpty()
        if (!bytes || core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "mirrorFill").put("persistable", true).put("hasBytes", true)) != true) return
        val here = core.chatHistory(room).firstOrNull { (it as? JSONObject)?.optString("id") == message.optString("id") } as? JSONObject ?: return
        val a = JSONObject().put("existing", LineMedia.carrier(here)).put("incoming", LineMedia.carrier(message))
        if (core.ask(CARD_APP, "chatmediaform", JSONObject().put("q", "fill").put("a", a.toString())) != true) return
        val id = here.getString("mediaId")
        if (core.mediaMeta(id) != null) return
        media.file(id, message, message.getString("fileData"))
    }

    private companion object {
        /** `BLOB_MEDIA_MIN_BYTES` (card 0 `chatmediaform`): from here on a medium does not travel as one text. */
        const val WHOLE_MAX_BYTES = 8L * 1024 * 1024
        const val PLACE_KEEP_MS = 2_000L
    }
}
