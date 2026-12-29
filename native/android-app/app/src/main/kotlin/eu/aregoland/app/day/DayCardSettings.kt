package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** A card of „Tag" as its settings show it; [state] = `off`, `closed` or `open`. */
data class CardSetting(val key: String, val state: String)

/** „Kochen nutzen" and what works only while it is on. */
data class CookingSetting(val use: Boolean, val suggest: Boolean, val shop: Boolean)

/** [child] = the name of the one linked child, null with several or none. */
data class CardSettings(val cards: List<CardSetting>, val child: String?, val cooking: CookingSetting)

/**
 * Alltag's settings of the day view's cards and of Kochen (card 5 5.71 and
 * 5.61, 4477ahh), the web's `DayLayoutRows` and `CookingRows`. Which cards
 * are rows and where a moved one lands in the stored order is the core's
 * (part `layout`). Part of the account's one layout, so the own devices get
 * it. A write the store refused throws.
 *
 * Blocking (core store): off the main thread.
 */
class DayCardSettings internal constructor(private val core: AppCore, private val store: TaskStore) {
    private val names = NameFacts(core)

    fun read(): CardSettings? {
        val children = linkedChildren(core)
        val rows = core.askDay("layout", "cards", JSONObject().put("children", children.isNotEmpty())) as? JSONArray ?: return null
        val cooking = (core.askDay("layout", "load") as? JSONObject)?.optJSONObject("cooking") ?: return null
        return CardSettings(
            (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.map { CardSetting(it.optString("key"), it.optString("state")) },
            children.singleOrNull()?.let { c -> names.peerLabel(c.optString("childId"), "", c.member("displayName") as? String).takeIf { it.isNotBlank() } },
            CookingSetting(cooking.optBoolean("use"), cooking.optBoolean("suggest"), cooking.optBoolean("shop")),
        )
    }

    fun state(key: String, state: String) = store.layoutAct("setCard", JSONObject().put("key", key).put("state", state))

    /** [to] = the place among the rows shown. */
    fun place(key: String, to: Int) =
        store.layoutAct("placeCard", JSONObject().put("key", key).put("to", to).put("children", linkedChildren(core).isNotEmpty()))

    fun cookingUse(on: Boolean) = cooking("use", on)

    fun cookingSuggest(on: Boolean) = cooking("suggest", on)

    fun cookingShop(on: Boolean) = cooking("shop", on)

    private fun cooking(what: String, on: Boolean) = store.layoutAct("cooking", JSONObject().put("set", JSONObject().put(what, on)))
}

/** `loadLinkedChildPersons()`: one entry per child, however many devices it has. */
internal fun linkedChildren(core: AppCore): List<JSONObject> {
    val list = runCatching { JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "persons")) as String) }.getOrNull() ?: return emptyList()
    return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
}
