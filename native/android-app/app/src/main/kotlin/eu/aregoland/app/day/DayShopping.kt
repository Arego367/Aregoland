package eu.aregoland.app.day

import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * One line of the shopping list. [planned] = the recipes that need it more
 * than once, how often and which; [mine] = I bought it, [buyers] = everybody
 * who did, by name; [twice] = two people did („Doppelkauf?"); [removable] =
 * typed by hand (what the meal plan put there goes with the plan).
 */
data class ShoppingLine(
    val id: String, val name: String, val amount: String, val planned: List<Pair<Int, String>>,
    val mine: Boolean, val buyers: List<String>, val twice: Boolean, val removable: Boolean,
)

/** The lines of one shop; [store] empty = „Egal wo", which stands last. */
data class ShoppingStore(val store: String, val lines: List<ShoppingLine>)

/** The shopping list as it stands under „Listen". */
data class ShoppingCard(val stores: List<ShoppingStore>) {
    val total: Int get() = stores.sumOf { it.lines.size }
    val open: Int get() = stores.sumOf { s -> s.lines.count { it.buyers.isEmpty() } }
}

/**
 * The shopping list under „Listen" (card 5 5.62, 4477zj) — the web's
 * `ShoppingListBlock` with `shopping-list-place.ts`. The rules are the
 * core's; every change goes through [HouseholdList], so it also reaches my
 * own devices and the household.
 *
 * Blocking (core store): off the main thread.
 */
class DayShopping internal constructor(private val core: AppCore, private val names: NameFacts, private val unknownName: String, send: HouseholdSend) {
    private val list = HouseholdList(core, send)

    /** The list, reckoned from the meal plan first; null while it does not stand under „Listen". */
    fun read(): ShoppingCard? {
        // A plan that cannot be read must not take the list away.
        runCatching { list.fromMealPlan() }.onFailure { android.util.Log.w("DayShopping", "meal plan not reckoned", it) }
        val items = rows(list.ask("shopItems")).filter { it.member("removed") != true }
        if (!shown(items)) return null
        val me = core.myDeviceId() ?: ""
        val known = HashMap<String, String>()
        val groups = list.ask("shopGroups", JSONObject().put("items", JSONArray(items)))
        return ShoppingCard(rows(groups).map { g -> ShoppingStore(g.member("store") as? String ?: "", rows(g.opt("items")).map { line(it, me, known) }) })
    }

    /** `isShoppingListShown`: as the person chose, else once it carries something or is shared. */
    private fun shown(items: List<JSONObject>): Boolean =
        (core.askDay("layout", "load") as? JSONObject)?.member("shoppingList") as? Boolean ?: (items.isNotEmpty() || rows(list.ask("shopActive")).isNotEmpty())

    private fun line(item: JSONObject, me: String, known: HashMap<String, String>): ShoppingLine {
        val buyers = rows(list.ask("shopBuyers", JSONObject().put("item", item))).map { it.member("deviceId") as? String ?: "" }
        return ShoppingLine(
            id = item.optString("id"),
            name = item.member("name") as? String ?: "",
            amount = item.member("amount") as? String ?: "",
            planned = rows(item.opt("recipeRefs")).mapNotNull { r ->
                val n = (r.member("count") as? Number)?.toInt() ?: 0
                if (n < 2) null else n to (r.member("recipeName") as? String ?: "")
            },
            mine = me in buyers,
            buyers = buyers.map { id -> known.getOrPut(id) { nameOf(id, me) } },
            twice = buyers.size > 1 && list.ask("shopDoubleBuy", JSONObject().put("item", item)) == true,
            removable = item.member("origin") == "manual",
        )
    }

    /** `resolveMemberName`. */
    private fun nameOf(id: String, me: String): String = names.names("memberKnown", JSONObject().put("id", id).put("me", me), id) as? String ?: unknownName

    fun add(name: String, store: String, amount: String) {
        val input = JSONObject().put("name", name).put("store", store).put("amount", amount)
        list.act("shopAdd", JSONObject().put("input", input).put("newId", UUID.randomUUID().toString()))
    }

    /** My own „gekauft" at [id]. */
    fun buy(id: String, bought: Boolean) {
        val who = JSONObject().put("deviceId", core.myDeviceId() ?: return).put("name", names.names("ownShareable", JSONObject(), "") as? String ?: "")
        list.act("shopSetBought", JSONObject().put("id", id).put("who", who).put("bought", bought))
    }

    fun remove(id: String) {
        list.act("shopRemove", JSONObject().put("id", id))
    }

    private fun rows(a: Any?): List<JSONObject> = (a as? JSONArray)?.let { l -> (0 until l.length()).mapNotNull { l.optJSONObject(it) } }.orEmpty()
}
