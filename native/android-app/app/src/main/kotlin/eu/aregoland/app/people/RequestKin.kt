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
 * 7091 (the web's `contact-request-person.ts`): one PERSON asking is one
 * request, however many of their devices send it. The rule is the core's (card
 * 4 `requests` `kin` / `settle`); this gathers what it is asked over: the
 * account keys the requests prove (card 2 `cert` `proven`), the contacts not
 * marked removed, the person index. No further identities here, so only the
 * page's requests.
 */
internal object RequestKin {
    /** [held]: a contact is this person; [waiting]: another device of theirs has a request here. */
    data class Kin(val held: Boolean, val waiting: Boolean)

    fun of(core: AppCore, names: NameFacts, sender: JSONObject): Kin {
        val from = sender.getString("deviceId")
        val others = requests(core).filter { it.optString("deviceId") != from }
        val r = core.ask(CARD_PEOPLE, "requests", inputs(core, names, others + sender).put("q", "kin").put("id", from)) as JSONObject
        return Kin(r.opt("held").orNull() != null, r.getJSONArray("waiting").length() > 0)
    }

    /** Is the person of device [id] a contact of mine, whichever of their devices I hold? */
    fun held(core: AppCore, names: NameFacts, id: String): Boolean =
        (core.ask(CARD_PEOPLE, "requests", inputs(core, names, emptyList()).put("q", "kin").put("id", id)) as JSONObject).opt("held").orNull() != null

    fun settle(core: AppCore, names: NameFacts) {
        val shares = JSONArray(core.ask(CARD_PEOPLE, "shares", JSONObject().put("q", "list")) as String)
        for (i in 0 until shares.length()) {
            val person = shares.optJSONObject(i)?.optString("recommendedDeviceId").orEmpty()
            if (person.isEmpty() || !held(core, names, person)) continue
            core.act(CARD_PEOPLE, JSONObject().put("shares", JSONObject().put("op", "remove").put("id", person)).toString())
        }
        val all = requests(core)
        if (all.isEmpty()) return
        core.act(CARD_PEOPLE, JSONObject().put("requests", inputs(core, names, all).put("op", "settle")).toString())
    }

    /** `provenAccountKey`: the account key a share or a stored request proves, or null. */
    fun provenKey(core: AppCore, share: JSONObject): JSONObject? {
        val text = core.ask(CARD_ACCOUNT, "cert", JSONObject().put("q", "proven").put("share", share.toString())).orNull() as? String ?: return null
        return JSONObject(text).optJSONObject("anchor")?.optJSONObject("accountKeyJwk")
    }

    /**
     * `isBlockedPersonAsking`: does the sender name the AL-ID of somebody
     * blocked here? The block holds the device that asked; the person's other
     * device would bring the request back. The AL-ID is the sender's word: it
     * only ever drops the sender's own request.
     */
    fun blockedAsking(core: AppCore, alId: String?): Boolean {
        if (alId.isNullOrEmpty()) return false
        val list = JSONTokener(core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "list")) as String).nextValue() as? JSONArray ?: return false
        return (0 until list.length()).any { i ->
            val id = list.opt(i) as? String ?: return@any false
            val label = core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "label").put("id", id)).orNull() as? String ?: return@any false
            (JSONTokener(label).nextValue() as? JSONObject)?.opt("alId") == alId
        }
    }

    private fun requests(core: AppCore): List<JSONObject> {
        val list = JSONTokener(core.ask(CARD_PEOPLE, "requests", JSONObject().put("q", "list")) as String).nextValue() as JSONArray
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter { it.optString("identityId").isEmpty() }
    }

    private fun inputs(core: AppCore, names: NameFacts, senders: List<JSONObject>): JSONObject {
        val keys = JSONArray()
        for (s in senders) provenKey(core, s)?.let { keys.put(JSONArray().put(s.optString("deviceId")).put(it.toString())) }
        val held = JSONArray()
        for (c in names.contacts()) {
            val id = c.optString("deviceId")
            if (status(core, id) == "removed") continue
            held.put(JSONObject().put("deviceId", id).put("accountKeyJwk", c.opt("accountKeyJwk")).put("accountKeyCert", c.opt("accountKeyCert")))
        }
        val persons = core.personInputs()
        return JSONObject().put("keys", keys.toString()).put("held", held.toString())
            .put("rosters", persons.getJSONArray("rosters").toString()).put("verbund", persons.getJSONArray("verbund").toString())
            .put("pairs", persons.getJSONArray("pairs").toString())
    }

    private fun status(core: AppCore, id: String): String? {
        val text = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONTokener(text).nextValue() as? String }.getOrNull()
    }
}
