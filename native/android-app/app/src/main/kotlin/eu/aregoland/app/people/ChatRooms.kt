package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * Which conversation of this device a room means (`resolveCanonicalRoomId`,
 * and the room half of `chat-mirror-sync.ts`). A pair room carries both device
 * ids, so each own device names the same conversation differently; the core
 * says whose it is (card 0 `names` `canonicalRoom`, card 2 `sync`
 * `mirrorRoom`), here the facts are read.
 */
internal class ChatRooms(private val core: AppCore) {
    private val names = NameFacts(core)

    /** All devices of one contact lead into that contact's one conversation. */
    fun canonical(room: String): String {
        val me = core.myDeviceId() ?: return room
        if (!room.contains(':')) return room
        val a = JSONObject().put("room", room).put("me", me)
        val peer = names.names("peerFromRoom", a, "") as? String ?: return room
        return names.names("canonicalRoom", a, peer) as? String ?: room
    }

    /**
     * `localRoomOfMirror`: where a conversation named by an own device lies
     * here. One of a further own identity stays as it came: this app holds no
     * separated profile yet (4476cf), so its keys are never here.
     */
    fun ofMirror(room: String, identity: String?): String {
        val me = core.myDeviceId()
        if (!identity.isNullOrEmpty() || me == null || !room.contains(':')) return room
        val contacts = names.contacts().mapTo(HashSet()) { it.optString("deviceId") }
        val children = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as String)
            .let { a -> (0 until a.length()).mapNotNullTo(HashSet()) { a.optJSONObject(it)?.optString("childId") } }
        val parts = JSONArray()
        for (side in room.split(':')) {
            parts.put(JSONObject().put("known", names.fact("deviceRoster", side) ?: JSONObject.NULL).put("contact", side in contacts).put("child", side in children))
        }
        val plan = core.ask(
            CARD_ACCOUNT, "sync",
            JSONObject().put("q", "mirrorRoom").put("room", room).put("me", me).put("own", JSONArray(ownDevices())).put("parts", parts),
        ) as? JSONObject ?: return room
        return when (plan.optString("as")) {
            "canon" -> canonical(room)
            "contact" -> canonical(core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", me).put("b", plan.optString("contact"))) as String)
            else -> room
        }
    }

    /** Whether this device itself speaks in [room]: a group, or a pair with this device in it. */
    fun mine(room: String): Boolean = !room.contains(':') || core.myDeviceId()?.let { it in room.split(':') } == true

    /** The account's list and the server's, for a device that is in only one of them yet. */
    private fun ownDevices(): Set<String> {
        val out = LinkedHashSet<String>()
        (core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")).orNull() as? String)?.let(::JSONArray)
            ?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.optString("deviceId")?.ifEmpty { null }?.let(out::add) }
        (core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "known").put("dedupe", true)) as? JSONArray)
            ?.let { a -> for (i in 0 until a.length()) (a.opt(i) as? String)?.let(out::add) }
        return out
    }
}
