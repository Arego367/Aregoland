package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * `backfillContactChats` (`lib/contact-link.ts`, card 4 4.73, 2955ey): a
 * contact without a chat has no pair room, so nothing of theirs reaches this
 * device. One that came from an own device gets its chat here. Who gets one
 * (never this device, a pending, removed or blocked one) and what the row
 * holds are the core's (part `link`). Returns how many were made.
 */
internal fun AppCore.backfillContactChats(contacts: List<JSONObject>): Int {
    val me = myDeviceId() ?: return 0
    val which = ask(CARD_PEOPLE, "link", JSONObject().put("q", "backfill").put("me", me).put("contacts", JSONArray(contacts).toString())) as JSONArray
    var made = 0
    for (i in 0 until which.length()) {
        val now = System.currentTimeMillis()
        val clock = SimpleDateFormat("HH:mm", Locale.ROOT).format(Date(now))
        val plan = ask(
            CARD_PEOPLE, "link",
            JSONObject().put("q", "ensure").put("me", me).put("contact", contacts[which.getInt(i)].toString()).put("stamp", clock).put("now", now),
        ) as JSONObject
        val chat = plan.opt("chat") as? String ?: continue
        val keys = JSONArray(JSONObject(chat).keys().asSequence().toList())
        val save = JSONObject().put("op", "save").put("chat", chat).put("keys", keys).put("moved", false).put("removed", false).put("tag", JSONObject.NULL)
        act(CARD_PEOPLE, JSONObject().put("chats", save).toString())
        made++
    }
    return made
}
