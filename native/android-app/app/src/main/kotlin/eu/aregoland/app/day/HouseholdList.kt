package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_COOKING
import eu.aregoland.app.core.ask
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.myDeviceId
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** Sends the shopping list to the household's devices (`aregoland-send-shopping-list`, card 5 5.62). */
fun interface HouseholdSend {
    /**
     * The whole list [payload] to the devices [to]; [readers] = whom my name in
     * it reaches (every member, card 4 `ownName`). [silent] = nobody did
     * anything (the meal plan was reckoned again), so nobody is woken.
     */
    fun list(payload: JSONObject, to: List<String>, readers: List<String>, silent: Boolean)
}

/**
 * The household's shopping list (card 5 5.62, 4477zy) — the web's border
 * `shopCall` in `shopping-list.ts`: one question or action of part `tasks`,
 * and what an action names beside its change done here — the note for my own
 * devices, and the whole list to the household. Every change of the list on
 * this phone goes through [act], so none of them stays here unnoticed.
 *
 * Native has no further profiles, so this is always the main list (`scope`
 * null). Blocking (core store): off the main thread.
 */
internal class HouseholdList(private val core: AppCore, private val send: HouseholdSend) {
    private val store = TaskStore(core, other = ::effect)

    fun ask(q: String, args: JSONObject = JSONObject()): Any? = store.ask(q, mine(args))

    /** One change; throws when the core did not finish it. A write the store refused leaves the list as it was. */
    fun act(q: String, args: JSONObject = JSONObject()): Any? = store.received(q, mine(args)) { false }

    /**
     * `setShoppingListShown`: whether the list stands under „Listen" (card 5
     * `layout`, one setting of the account); what is on it stays either way.
     */
    fun stand(shown: Boolean) = store.layoutChange { it.put("shoppingList", shown) }

    /** `showAcceptedShoppingList`: someone's list was accepted by a tap — one hidden before stands under „Listen" again (4477aau). */
    fun standAccepted() {
        if ((core.askDay("layout", "load") as? JSONObject)?.member("shoppingList") == false) stand(true)
    }

    /** Whether the household counts more than me. */
    fun shared(): Boolean = ask("shopShared") == true

    /**
     * `reconcileFromMealPlan`: what the planned meals need stands on the list,
     * what they no longer need goes. Reckoned only when the plan, the
     * cookbook, the setting or the day is another than last time: a write the
     * store refused tells of a change too, and would call this again.
     */
    fun fromMealPlan() {
        val meals = core.ask(CARD_COOKING, "mealPlan", JSONObject().put("q", "list")) as? String ?: return
        val recipes = core.ask(CARD_COOKING, "recipes", JSONObject().put("q", "ingredients")) as? String ?: return
        val shops = core.askDay("layout", "cookingShops") == true
        val today = DayView.today()
        val now = listOf(meals, recipes, shops, today, core.myDeviceId())
        if (now == reckoned) return
        act("shopReconcile", JSONObject().put("meals", JSONArray(meals)).put("recipes", JSONArray(recipes)).put("shops", shops).put("today", today))
        reckoned = now
    }

    @Volatile
    private var reckoned: List<Any?>? = null

    private fun mine(args: JSONObject): JSONObject = args.put("scope", JSONObject.NULL).put("me", core.myDeviceId() ?: "")

    // ── what comes in ──────────────────────────────────────────────────────

    /** The members of a received list that may stand in my roster (2944f): me, who is in it already, my contacts with their devices, and the sender's account. */
    fun known(members: JSONArray?, line: String?): JSONArray {
        val names = NameFacts(core)
        val ids = HashSet<String>()
        core.myDeviceId()?.let(ids::add)
        rows(ask("shopMembers")).forEach { m -> (m.member("deviceId") as? String)?.let(ids::add) }
        names.contacts().forEach { ids.add(it.optString("deviceId")) }
        val proven = core.provenOn(line)
        val out = JSONArray()
        rows(members).filter { m ->
            val id = m.member("deviceId") as? String ?: return@filter false
            id in ids || !(names.fact("deviceRoster", id) as? String).isNullOrEmpty() || proven(id)
        }.forEach(out::put)
        return out
    }

    /** `isShoppingSenderMember`: [sender] belongs to my household, or takes me into theirs while I have none. */
    fun fromMember(sender: String, members: JSONArray): Boolean =
        store.ask("shopSenderMember", mine(JSONObject().put("sender", sender).put("members", members)), core.provenOn(sender)) == true

    /** `isKnown` of the consent gate: [sender] stands in MY roster as an active member. */
    fun memberHere(sender: String): Boolean {
        if (sender.isEmpty()) return false
        val proven = core.provenOn(sender)
        return rows(ask("shopActive")).any { m -> (m.member("deviceId") as? String)?.let { it == sender || proven(it) } == true }
    }

    /** `applyReceivedShoppingList`: merged into mine and noted for my own devices; it is not sent on. */
    fun take(payload: JSONObject): Boolean = act("shopReceived", JSONObject().put("payload", payload)) == true

    /** `applyDirectShoppingList`: let in without a tap — when it takes me into a household while I had none, my entries from before go out once (7077); else what it changed goes on to the members its sender does not reach (7077k). */
    fun takeDirect(payload: JSONObject): Boolean = act("shopReceivedDirect", JSONObject().put("payload", payload)) == true

    /** `announceJoinedShoppingList`: [payload] was accepted by a tap and taken in — my entries from before go to the household (7077). */
    fun joined(payload: JSONObject) {
        act("shopJoined", JSONObject().put("payload", payload))
    }

    // ── what a change brings with it ───────────────────────────────────────

    private fun effect(e: JSONObject) {
        when (e.optString("e")) {
            "shopSync" -> e.optJSONObject("entry")?.let { noted(e.optString("pot"), it) }
            "shopSyncRemove" -> (e.member("id") as? String)?.let { store.noteRemoved(e.optString("pot"), it) }
            "shopAnnounce" -> announce(ask("shopRecipients") as? JSONArray ?: JSONArray(), e.member("silent") == true)
            "shopAnnounceTo" -> announce(e.optJSONArray("recipients") ?: JSONArray(), e.member("silent") == true)
        }
    }

    /** A tick is a change too, though it leaves an item's own stamp alone. */
    private fun noted(pot: String, entry: JSONObject) {
        val id = entry.member(if (pot == POT_MEMBER) "deviceId" else "id") as? String ?: return
        val stamp = (if (pot == POT_ITEM) ask("shopChangedAt", JSONObject().put("item", entry)) else entry.member("updatedAt")) as? String
        store.noteChanged(pot, id, stamp ?: "")
    }

    /** `announceShoppingListTo`. */
    private fun announce(recipients: JSONArray, silent: Boolean) {
        val to = ask("shopAudience", JSONObject().put("recipients", recipients)) as? JSONObject ?: return
        val payload = to.optJSONObject("payload")?.onWire() ?: return
        send.list(payload, texts(to.optJSONArray("to")), texts(to.optJSONArray("gate")), silent)
    }

    private fun rows(a: Any?): List<JSONObject> = (a as? JSONArray)?.let { l -> (0 until l.length()).mapNotNull { l.optJSONObject(it) } }.orEmpty()

    private fun texts(a: JSONArray?): List<String> = (0 until (a?.length() ?: 0)).mapNotNull { a?.opt(it) as? String }

    companion object {
        /** `ShareKind` and the object of the consent gate. */
        const val KIND = "shopping_list"
        const val OBJECT = "shopping"
        const val POT_ITEM = "shopping_item"
        const val POT_MEMBER = "shopping_member"
    }
}
