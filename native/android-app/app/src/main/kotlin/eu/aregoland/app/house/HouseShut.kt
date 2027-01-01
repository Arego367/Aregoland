package eu.aregoland.app.house

import android.content.Context
import android.util.Log
import eu.aregoland.app.R
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.live.SyncPot
import eu.aregoland.core.AppCore
import eu.aregoland.core.HouseSide
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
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

/** The pot of a person's houses on all own devices (6.140). */
internal const val POT_OWN_HOUSE = "own_house"

/**
 * `own_house` as far as it is native: a leave of mine, so that a house left on
 * one device goes from the others without waiting for the founder (3505). A
 * house's state in it is not taken yet; it comes over the house's own line.
 */
internal class HouseLeftPot(private val core: AppCore, private val side: HouseSide) : SyncPot(POT_OWN_HOUSE) {
    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read(): List<JSONObject> {
        val all = JSONTokener(core.houseLefts(side)).nextValue() as? JSONArray ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    override fun take(item: JSONObject): Boolean {
        if (item.optJSONObject("left") == null) return false
        val taken = core.houseLeftTake(item.toString(), side)
        if (taken) Log.i("HouseShut", "${idOf(item)?.takeLast(8)} left on another own device")
        return taken
    }

    /** A leave ends by its age, never over the line. */
    override fun drop(id: String) = false
}
