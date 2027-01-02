package eu.aregoland.app.people

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.personIndex
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The names of people as the web's name cascades give them (card 4, cover
 * 4477ad): card 0 part `names` decides every name and asks back the facts it
 * needs about one device; this class answers each fact from the core's own
 * questions or the native store read, the same need-loop as the web's
 * `namesAsk` (app-helpers.ts). Nothing is decided in Kotlin.
 *
 * The facts and where they come from — the web's `deviceFacts`, one by one:
 *
 *  * `nick` card 4 `notes` `get`; `child` card 4 `family` `children`;
 *    `contact` card 4 `contacts` `list`; `shared` the stored shared profiles;
 *    `chat` card 4 `chats` `list`;
 *  * `identityName` card 2 `identity` `load`; `alId` card 2 `identity`
 *    `alId`; `ownDevices` card 2 `sync` `known`;
 *  * `roster` card 11 `groups` `rosterName`; `learned` card 2 `sealKeys`
 *    `learnedName`; `deviceRoster` card 2 `rosters` `find` (without the
 *    web's in-memory proof of attested lists: none is proven here, so only
 *    what the store proves counts — the safe side, 1650);
 *  * `screened` and `strangersOff` the guardian lock's limit and gate;
 *  * `person`, `contactIds` card 4's proven index and the contacts (the room
 *    of a contact's conversation, [ChatRooms]);
 *  * `givenName` card 4 `family` `givenName` (the contact detail's name, 4477t).
 *  * `further`, `furtherNick`, `furtherAlId` — a further identity of this
 *    device. The web finds one by walking its storage for identity key
 *    records; the native app holds one identity per profile (the first run
 *    makes one, 4476), so there is none: null.
 */
class NameFacts(private val core: AppCore) {

    private val own = OwnFacts(core)

    /** `resolveKnownSenderName`: the name of a device, or null when nothing names it. */
    fun known(id: String, withLocalNickname: Boolean = true): String? =
        names("known", JSONObject().put("id", id).put("noNick", !withLocalNickname), id) as? String

    /** `resolveSenderDisplayName`: the name, else [unknown]. */
    fun sender(id: String, unknown: String): String = known(id) ?: unknown

    /** `resolvePeerLabel`. */
    fun peerLabel(id: String, unknown: String, wire: String? = null): String {
        val a = JSONObject().put("id", id).put("unknown", unknown)
        if (wire != null) a.put("wire", wire)
        return names("peerLabel", a, id) as String
    }

    /** `resolveKnownContactRequestName`: a request's name, or null. */
    fun requestKnown(id: String, displayName: String?, alId: String? = null): String? {
        val a = JSONObject().put("id", id)
        if (displayName != null) a.put("displayName", displayName)
        // 6958: the AL-ID the request brought names a person nothing else names.
        ShortCodeRedeem.normalizeAlId(alId)?.let { a.put("alId", it) }
        return names("requestKnown", a, id) as? String
    }

    /** `senderNamedRequest` (6958): the shown name is the sender's own word, not mine and not known here anyway. */
    fun senderNamed(id: String, displayName: String?, alId: String?): Boolean = requestKnown(id, displayName, alId) != requestKnown(id, null, alId)

    /** `resolveContactRequestName`. */
    fun requestName(id: String, displayName: String?, unknown: String, alId: String? = null): String = requestKnown(id, displayName, alId) ?: unknown

    /** One question of card 0 part `names`, asked again with the facts it needs about device [id]. */
    internal fun names(q: String, a: JSONObject, id: String): Any? {
        val f = JSONObject()
        repeat(MAX_ROUNDS) {
            val args = JSONObject(a.toString()).put("f", JSONObject(f.toString()))
            val text = core.ask(CARD_APP, "names", JSONObject().put("q", q).put("a", args.toString())) as String
            val out = JSONObject(text)
            val need = out.optJSONArray("need") ?: return out.opt("v").orNull()
            for (i in 0 until need.length()) {
                val name = need.getString(i)
                f.put(name, fact(name, id) ?: JSONObject.NULL)
            }
        }
        throw IllegalStateException("names: $q asked for facts without end")
    }

    /** The web's `deviceFacts(id)(name)`; an unknown fact throws as the web's does. */
    internal fun fact(name: String, id: String): Any? = when (name) {
        "nick" -> (people("notes", JSONObject().put("q", "get").put("id", id)) as? String)?.let(::JSONObject)
        "child" -> rows(people("family", JSONObject().put("q", "children")) as String)
            .firstOrNull { it.optString("childId") == id }
            ?.let { pick(it, "displayName", "alId") }
        "contact" -> contacts().firstOrNull { it.optString("deviceId") == id }?.let { pick(it, "displayName", "alId") }
        // The web reads the store with JSON.parse in a try: a broken text reads as no profiles.
        "shared" -> core.local(SHARED_PROFILES)?.let { runCatching { parsed(it) }.getOrNull() as? JSONObject }?.optJSONObject(id)
            ?.let { pick(it, "displayName", "nickname") }
        "chat" -> JSONArray(rows(people("chats", JSONObject().put("q", "list")) as String)
            .filter { it.optString("id") == id }.map { pick(it, "isGroup", "name") })
        "identityName" -> identity()?.opt("displayName").orNull()
        "alId" -> core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull()
        "ownDevices" -> core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "known").put("dedupe", false))
        "further", "furtherNick", "furtherAlId" -> null
        "roster" -> core.ask(CARD_CIRCLE, "groups", JSONObject().put("q", "rosterName").put("device", id)).orNull()
        "learned" -> (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learnedName").put("device", id)) as? String)?.let(::parsed)
        "deviceRoster" -> core.ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", "find").put("deviceId", id).put("proven", "{}")).orNull()
        // `ownChildGivenName(id)`: card 4 `family` `givenName`. The web hands in the children's
        // alias map from the server's last list (`childAliasMap`); none came here, so the
        // child's own id only — the safe side.
        "givenName" -> people("family", JSONObject().put("q", "givenName").put("id", id).put("aliases", "{}"))
        "screened" -> core.ask(
            CARD_ACCOUNT, "guardianLock",
            JSONObject().put("q", "limit").put("what", "screened").put("f", JSONObject().put("child", own.childAccount()).put("level", own.level())),
        ) == true
        "strangersOff" -> own.gate("strangers") == true
        // `buildPersonIndex({ provenOnly: true }).personIdOf(id)`: an unknown device is its own person.
        "person" -> core.personIndex()[id] ?: id
        "contactIds" -> JSONArray(contacts().map { it.optString("deviceId") })
        else -> throw IllegalArgumentException("names: no fact $name")
    }

    // ---- the stores' answers ----

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun identity(): JSONObject? {
        val text = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        return text?.let(::JSONObject)
    }

    /** `loadContacts` without its one-time heal write (a read model writes nothing). */
    internal fun contacts(): List<JSONObject> {
        val me = identity()?.optString("deviceId")?.ifEmpty { null }
        val r = people("contacts", JSONObject().put("q", "list").put("me", me ?: JSONObject.NULL)) as JSONObject
        return rows(r.getString("list"))
    }

    companion object {
        private const val MAX_ROUNDS = 10
        const val SHARED_PROFILES = "aregoland_shared_contact_profiles"

        private fun parsed(text: String): Any? = JSONTokener(text).nextValue().orNull()

        private fun rows(text: String): List<JSONObject> {
            val list = JSONArray(text)
            return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
        }

        /** The members the web's object literal names, an absent one left out as JSON.stringify leaves undefined. */
        private fun pick(o: JSONObject, vararg keys: String): JSONObject {
            val out = JSONObject()
            for (k in keys) if (o.has(k)) out.put(k, o.get(k))
            return out
        }
    }
}
