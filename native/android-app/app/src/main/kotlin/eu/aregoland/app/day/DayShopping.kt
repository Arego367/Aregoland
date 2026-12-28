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

/** Somebody of the household, or who could be: the device and its shown name. */
data class HouseholdPerson(val id: String, val name: String)

/** The list's own page (4477zk): its lines whether it stands under „Listen" or not, who shares it besides me, and the contacts who do not. */
data class ShoppingPage(val card: ShoppingCard, val others: List<HouseholdPerson>, val addable: List<HouseholdPerson>) {
    /** Something is bought: „Erledigtes aufräumen" has something to do. */
    val bought: Boolean get() = card.open < card.total
}

/**
 * The shopping list under „Listen" (card 5 5.62, 4477zj) and its page (4477zk) — the web's
 * `ShoppingListBlock` and `ShoppingListManager` with `shopping-list-place.ts`. The rules are the
 * core's; every change goes through [HouseholdList], so it also reaches my
 * own devices and the household.
 *
 * Blocking (core store): off the main thread.
 */
class DayShopping internal constructor(private val core: AppCore, private val names: NameFacts, private val unknownName: String, send: HouseholdSend) {
    private val list = HouseholdList(core, send)

    /** The list, reckoned from the meal plan first; null while it does not stand under „Listen". */
    fun read(): ShoppingCard? {
        val items = items()
        return if (shown(items)) card(items) else null
    }

    /** The list's page, with the household. */
    fun page(): ShoppingPage {
        val me = core.myDeviceId() ?: ""
        val members = rows(list.ask("shopActive")).mapNotNull { it.member("deviceId") as? String }
        return ShoppingPage(
            card = card(items()),
            others = members.filter { it != me }.map { HouseholdPerson(it, nameOf(it, me)) },
            addable = names.contacts().mapNotNull { c ->
                val id = c.optString("deviceId")
                if (id.isEmpty() || id in members) null else HouseholdPerson(id, names.peerLabel(id, unknownName, c.member("displayName") as? String))
            },
        )
    }

    /** Whether the list stands under „Listen" — there is only one. */
    fun exists(): Boolean = shown(items())

    private fun items(): List<JSONObject> {
        // A plan that cannot be read must not take the list away.
        runCatching { list.fromMealPlan() }.onFailure { android.util.Log.w("DayShopping", "meal plan not reckoned", it) }
        return rows(list.ask("shopItems")).filter { it.member("removed") != true }
    }

    private fun card(items: List<JSONObject>): ShoppingCard {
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

    fun add(name: String, store: String, amount: String): Boolean {
        val input = JSONObject().put("name", name).put("store", store).put("amount", amount)
        // The core answers a refused write of this list without an error (`answers_refusal`): then no line comes back.
        return list.act("shopAdd", JSONObject().put("input", input).put("newId", UUID.randomUUID().toString())) != null
    }

    /** My own „gekauft" at [id]. */
    fun buy(id: String, bought: Boolean) {
        val who = JSONObject().put("deviceId", core.myDeviceId() ?: return).put("name", ownName())
        list.act("shopSetBought", JSONObject().put("id", id).put("who", who).put("bought", bought))
    }

    fun remove(id: String) {
        list.act("shopRemove", JSONObject().put("id", id))
    }

    /** „Erledigtes aufräumen": what is bought goes from the list. */
    fun tidy() {
        list.act("shopClearBought")
    }

    /** A contact joins the household; the list goes to it. Its name travels as it is known without my nickname for it. */
    fun share(id: String) {
        list.act("shopAddMember", JSONObject().put("deviceId", id).put("wired", names.known(id, withLocalNickname = false)?.trim() ?: "").put("myName", ownName()))
    }

    /** [id] leaves the household and is told so. */
    fun unshare(id: String) {
        list.act("shopRemoveMember", JSONObject().put("deviceId", id))
    }

    /** „Einkaufsliste anlegen" and „Aus Listen nehmen". */
    fun stand(shown: Boolean) = list.stand(shown)

    /** `ownShareableName()`: "" when none. */
    private fun ownName(): String = names.names("ownShareable", JSONObject(), "") as? String ?: ""

    private fun rows(a: Any?): List<JSONObject> = (a as? JSONArray)?.let { l -> (0 until l.length()).mapNotNull { l.optJSONObject(it) } }.orEmpty()
}
