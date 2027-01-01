package eu.aregoland.app.house

import android.content.Context
import eu.aregoland.app.R
import eu.aregoland.app.day.DayTasks
import eu.aregoland.core.AppCore
import eu.aregoland.core.HouseSide
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/*
 * A house that is there and cannot be entered (card 6 6.73, covers 4478fv and
 * 4478gb): one without a server, and one whose server refuses this person.
 * Which these are is the core's answer ([AppCore.houseShut]); it keeps what
 * the node list and the line said ([AppCore.houseLineSaid]).
 */

/** Why a house cannot be entered. */
sealed interface HouseShut {
    /** No server; [runs] = I may connect one (founder, admin). */
    data class Serverless(val runs: Boolean) : HouseShut

    /** Its server refuses me; [until] = the end of a ban (ISO), null = none named. */
    data class Refused(val banned: Boolean, val until: String?) : HouseShut
}

/** The houses of this device that cannot be entered now, by their id. Reads the store: off the main thread. */
internal fun AppCore.housesShut(): Map<String, HouseShut> {
    val all = JSONObject(houseShut(PlainSide))
    return all.keys().asSequence().associateWith { id ->
        val one = all.getJSONObject(id)
        if (one.getString("why") == "serverless") HouseShut.Serverless(one.optBoolean("runs"))
        else HouseShut.Refused(one.getString("why") == "banned", one.opt("until") as? String)
    }
}

/** Answers what needs no account ([houseRule]). */
internal object PlainSide : HouseSide {
    // Nothing may leave a callback the core calls (4477ay).
    override fun answer(rule: String, args: String): String? = runCatching { houseRule(rule, JSONArray(args))?.let(::houseText) }.getOrNull()
}

/** `spaceBanNoticeText` (3299): the fact, its end [until], where objections go ([contact]). */
internal fun Context.houseBanNotice(until: String?, contact: String?): String {
    val fact = until?.let { getString(R.string.spaces__banNoticeUntil, banDay(it)) } ?: getString(R.string.spaces__banNotice)
    val to = contact?.let { getString(R.string.spaces__banNoticeContact, it) } ?: getString(R.string.spaces__banNoticeNoContact)
    return "$fact $to"
}

private fun Context.banDay(iso: String): String {
    val locale = resources.configuration.locales[0] ?: Locale.getDefault()
    val at = DayTasks.stampMs(iso) ?: return iso
    return SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(Date(at))
}
