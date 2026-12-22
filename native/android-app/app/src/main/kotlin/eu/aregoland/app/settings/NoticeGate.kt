package eu.aregoland.app.settings

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.askDay
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.util.Calendar

/**
 * Whether something received while the app is open may show a notice
 * (4477pi; the web's `decideNotif` in `notif-gate.ts` with
 * `getEffectiveDndForSender`). Every rule is the core's: the chat mute
 * (card 4 `marks` `isMuted`), the own and the guardian's quiet hours
 * (card 0 `notif` `quietActive`), the running block's do-not-disturb
 * (card 5 `blocks` `effective`), then the switches (card 0 `notif` `gate`).
 */
class NoticeGate(private val core: AppCore) {
    private val own = OwnFacts(core)

    /** Whether a notice of [category] (a key of the notification settings) from [sender] shows now. */
    fun shows(category: String, sender: String): Boolean {
        val now = Calendar.getInstance()
        // `Date.getDay()`: 0 = Sunday.
        val day = now.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY
        val hours = now.get(Calendar.HOUR_OF_DAY)
        val minutes = now.get(Calendar.MINUTE)
        val muted = sender.isNotEmpty() && core.ask(CARD_PEOPLE, "marks", JSONObject().put("q", "isMuted").put("id", sender)) == true
        val quiet = core.ask(
            CARD_APP, "notif",
            JSONObject().put("q", "quietActive").put("at", JSONObject().put("day", day).put("minute", hours * 60 + minutes)),
        ) == true
        val clock = JSONObject().put("year", now.get(Calendar.YEAR)).put("month", now.get(Calendar.MONTH)).put("date", now.get(Calendar.DAY_OF_MONTH))
            .put("day", day).put("hours", hours).put("minutes", minutes)
        val dnd = core.askDay(
            "blocks", "effective",
            JSONObject().put("muted", muted).put("quiet", quiet).put("clock", clock).put("deviceId", sender),
        ) as? String
        val decided = core.ask(
            CARD_APP, "notif",
            JSONObject().put("q", "gate").put("category", category).put("child", own.childAccount()).put("muted", false).put("dnd", dnd ?: JSONObject.NULL),
        ) as? JSONObject
        return decided?.optBoolean("show") == true
    }
}
