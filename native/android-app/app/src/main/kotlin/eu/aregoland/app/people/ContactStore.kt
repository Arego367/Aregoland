package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * The contact list's two writes without a word to the own devices — the web's
 * `saveThroughCore` and `internalRemoveContact` (`auth/contacts.ts`). What the
 * person does here goes on through `syncChanged` / `syncRemoved`; what an own
 * device sent ends here.
 */

/**
 * `saveThroughCore`: the core's save (never this device or an own one, newer
 * wins, a younger removal wins), asked again with the retired keys it names.
 * The answer carries `stored`, `why` and the contact as it is stored (`clean`).
 */
internal fun AppCore.storeContact(contact: JSONObject): JSONObject {
    val id = contact.optString("deviceId")
    val own = JSONArray()
    val roster = JSONArray(ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
    for (i in 0 until roster.length()) own.put(roster.optJSONObject(i)?.opt("deviceId") ?: JSONObject.NULL)
    val tomb = ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", RequestAnswer.POT_CONTACT).put("id", id)) as? Number
    val base = JSONObject()
        .put("op", "save")
        .put("contact", contact.toString())
        .put("keys", JSONArray(contact.keys().asSequence().toList()))
        .put("me", myDeviceId() ?: JSONObject.NULL)
        .put("own", own)
        .put("tomb", tomb?.toDouble() ?: 0.0)
    var r = actOn(CARD_PEOPLE, "contacts", base) as JSONObject
    r.optJSONArray("need")?.let { need ->
        val retired = JSONArray()
        for (i in 0 until need.length()) {
            val jwk = need.getString(i)
            if (ask(CARD_ACCOUNT, "lineage", JSONObject().put("q", "retiredSync").put("jwk", jwk)) == true) retired.put(jwk)
        }
        r = actOn(CARD_PEOPLE, "contacts", JSONObject(base.toString()).put("retired", retired)) as JSONObject
    }
    // 370: a stale copy the removal's note covers goes as well.
    if (r.optString("why") == "tombstone") dropContact(id)
    if (r.optBoolean("stored")) actOn(CARD_ACCOUNT, "sync", JSONObject().put("op", "clear").put("pot", RequestAnswer.POT_CONTACT).put("id", id))
    return r
}

/** `internalRemoveContact`: the contact with its own note and its device list. False when none lay here. */
internal fun AppCore.dropContact(id: String): Boolean {
    if (actOn(CARD_PEOPLE, "contacts", JSONObject().put("op", "remove").put("id", id).put("me", myDeviceId() ?: JSONObject.NULL)) != true) return false
    actOn(CARD_PEOPLE, "notes", JSONObject().put("op", "delete").put("id", id))
    actOn(CARD_ACCOUNT, "rosters", JSONObject().put("op", "remove").put("contact", id))
    return true
}

private fun AppCore.actOn(card: UByte, part: String, action: JSONObject): Any? =
    JSONTokener(act(card, JSONObject().put(part, action).toString())).nextValue()
