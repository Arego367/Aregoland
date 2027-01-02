package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.LinkedChildren
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.ChatRemovals
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.Normalizer

/**
 * A contact's shared profile coming in on the native line (card 0 0.135,
 * cover 6147, part 6147cb; card 4 4.21/4.24/74) — `onProfileShare` of
 * `use-p2p-handlers.ts`. The decisions are the core's:
 *
 * * who may send it (1187f, S17): the claimed sender is exactly the line's
 *   peer (card 4 `profileShare` `sender`);
 * * the store of shared profiles (card 4 `sharedProfiles`, 6147ch): LWW save
 *   with the snapshot rules, the picture in pieces (69b: assembled here per
 *   sender, the length checked against `totalBytes`), the deletion (69a) and
 *   the deleted account (74);
 * * which AL-ID is taken (card 4 `profileShare` `alId`, after the one shape
 *   check [alIdShape], 1342em) and the contact's name and AL-ID (card 4
 *   `contacts` `updateName`, `clearName`, `updateAlId`);
 * * the chat row's name and picture (card 4 `chats` `list`/`save`): a
 *   withheld profile (2943) or a deletion empties them; never a bare device
 *   id as a name (Forgejo #59, card 4 `small` `isDeviceId`).
 *
 * Not on native yet: a card that came over one of my further profiles'
 * rooms (3347h, `applyCardToIdentity`) — native has no further profiles.
 */
internal class LineProfile(private val core: AppCore, private val removals: ChatRemovals) {
    private val names = NameFacts(core)
    private val chunks = HashMap<String, Chunks>()

    private class Chunks(val id: String, val total: Int, val totalBytes: Int, val updatedAt: String) {
        val parts = arrayOfNulls<String>(total)
        var received = 0
    }

    /** Takes a `profile_share` that came over [room] from the line's [peer]. */
    fun take(room: String, peer: String?, text: String) {
        val share = JSONObject(text)
        val sender = share.opt("senderDeviceId") as? String
        if (people("profileShare", JSONObject().put("q", "sender").put("peer", peer ?: JSONObject.NULL).put("claimed", sender ?: JSONObject.NULL)) != true) {
            return log(room, "profile from a sender that is not the line's peer: dropped (1187f)")
        }
        sender ?: return
        val me = identityId()
        when {
            share.has("avatarChunk") -> chunk(sender, share)
            share.optBoolean("deleted") -> deleted(room, sender, share.optString("reason") == "account_deleted", me)
            share.optJSONObject("profile") != null -> profile(room, sender, share, me)
        }
    }

    /** 69b: one piece of a big picture; the whole one goes to the store. */
    private fun chunk(sender: String, share: JSONObject) {
        val ch = share.getJSONObject("avatarChunk")
        val id = ch.optString("id")
        val total = ch.optInt("total", -1)
        if (total <= 0 || total > MAX_CHUNKS) return
        var buf = chunks[sender]
        if (buf == null || buf.id != id) {
            buf = Chunks(id, total, ch.optInt("totalBytes", -1), share.optString("updatedAt"))
            chunks[sender] = buf
        }
        val index = ch.optInt("index", -1)
        if (index < 0 || index >= buf.total || buf.parts[index] != null) return
        buf.parts[index] = ch.optString("data")
        buf.received++
        if (buf.received < buf.total) return
        chunks.remove(sender)
        val avatar = buf.parts.joinToString("")
        if (avatar.length != buf.totalBytes) return
        val stored = act("sharedProfiles", JSONObject().put("op", "avatar").put("id", sender).put("avatar", avatar).put("updatedAt", buf.updatedAt))
        if (stored != true) return
        chatRow(sender) { row -> if (row.optString("avatarUrl") != avatar) row.put("avatarUrl", avatar) else null }
    }

    /** 69a/74: the contact deleted its profile (or its account). */
    private fun deleted(room: String, sender: String, account: Boolean, me: String?) {
        act("sharedProfiles", JSONObject().put("op", "remove").put("id", sender))
        if (account) act("sharedProfiles", JSONObject().put("op", "accountDeleted").put("id", sender))
        act("contacts", JSONObject().put("op", "clearName").put("id", sender).put("me", me ?: JSONObject.NULL))
        emptyChatRow(sender)
        if (account) removals.endRequestsOfGone(room)
        log(room, if (account) "contact's account deleted" else "contact's profile deleted")
    }

    /** A profile: stored when fresher; the AL-ID, the contact's name and the chat row follow. */
    private fun profile(room: String, sender: String, share: JSONObject, me: String?) {
        val p = share.getJSONObject("profile")
        val updatedAt = share.opt("updatedAt") as? String ?: return
        val fresher = act("sharedProfiles", JSONObject().put("op", "save").put("id", sender).put("profile", p.toString()).put("updatedAt", updatedAt)) == true
        val known = names.contacts().firstOrNull { it.optString("deviceId") == sender }?.opt("alId") as? String
        val alId = people("profileShare", JSONObject().put("q", "alId").put("incoming", alIdShape(p.opt("alId")) ?: JSONObject.NULL)
            .put("known", known ?: JSONObject.NULL).put("fresher", fresher)) as? String
        if (alId != null) act("contacts", JSONObject().put("op", "updateAlId").put("id", sender).put("alId", alId).put("me", me ?: JSONObject.NULL))
        if (!fresher) return
        val withheld = p.optJSONArray("withheld")
        if (withheld != null && (0 until withheld.length()).any { withheld.opt(it) == "personal" }) {
            act("contacts", JSONObject().put("op", "clearName").put("id", sender).put("me", me ?: JSONObject.NULL))
            emptyChatRow(sender)
            return log(room, "contact withholds its personal data: name and picture emptied (2943)")
        }
        val name = listOf(p.opt("displayName"), p.opt("nickname")).firstNotNullOfOrNull { (it as? String)?.takeIf { s -> s.isNotEmpty() && !isDeviceId(s) } }.orEmpty()
        if (name.isNotEmpty()) {
            act("contacts", JSONObject().put("op", "updateName").put("id", sender).put("name", name).put("me", me ?: JSONObject.NULL))
            LinkedChildren(core).reapplyNames()
        }
        chatRow(sender) { row ->
            val nextName = name.ifEmpty { row.optString("name") }
            val nextAvatar = if (p.has("avatarBase64") && !p.isNull("avatarBase64")) p.getString("avatarBase64") else row.optString("avatarUrl")
            if (nextName == row.optString("name") && nextAvatar == row.optString("avatarUrl")) null
            else row.put("name", nextName).put("avatarUrl", nextAvatar)
        }
    }

    private fun emptyChatRow(sender: String) = chatRow(sender) { row ->
        if (row.optString("avatarUrl").isEmpty() && row.optString("name").isEmpty()) null else row.put("avatarUrl", "").put("name", "")
    }

    /** The 1:1 chat row of [id], changed by [change] (null = unchanged), saved back. */
    private fun chatRow(id: String, change: (JSONObject) -> JSONObject?) {
        val rows = JSONArray(people("chats", JSONObject().put("q", "list")) as? String ?: return)
        val row = (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.firstOrNull { it.optString("id") == id } ?: return
        val next = change(row) ?: return
        val keys = JSONArray().also { k -> next.keys().forEach { k.put(it) } }
        act("chats", JSONObject().put("op", "save").put("chat", next.toString()).put("keys", keys).put("moved", false).put("removed", false).put("tag", JSONObject.NULL))
    }

    private fun isDeviceId(s: String): Boolean = people("small", JSONObject().put("q", "isDeviceId").put("id", s)) == true

    private fun identityId(): String? =
        (JSONTokener(core.act(eu.aregoland.app.core.CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String)
            ?.let { JSONObject(it).optString("deviceId").ifEmpty { null } }

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()
    private fun act(part: String, a: JSONObject): Any? =
        runCatching { JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, a).toString())).nextValue().orNull() }.getOrNull()

    private fun log(room: String, text: String) { Log.i(TAG, "${room.takeLast(8)} $text") }

    companion object {
        private const val TAG = "LineProfile"
        /** A picture of 14 KB pieces: far more than any profile picture needs. */
        private const val MAX_CHUNKS = 512

        private val SHAPE = Regex("^[0-9\\p{IsLatin}]+(-[0-9\\p{IsLatin}]+)*$")

        /** `normalizeAlId`: NFC, trimmed, 1–37 code points of digits, Latin letters and inner dashes. */
        fun alIdShape(raw: Any?): String? {
            val s = raw as? String ?: return null
            val t = Normalizer.normalize(s, Normalizer.Form.NFC).trim()
            val n = t.codePointCount(0, t.length)
            return if (n in 1..37 && SHAPE.matches(t)) t else null
        }
    }
}
