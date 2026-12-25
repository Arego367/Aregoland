package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_COOKING
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** One meal of the day: [name] = the recipe's present name or the meal's own; [meal] = the meal of Kochen's week it stands in, [block] = the name of its meal block. */
data class DayMeal(val id: String, val name: String, val meal: MealName?, val block: String?)

/** A meal from Einstellungen › Kochen: the person's own [name], or the factory one ([factory]) in the app's language. */
data class MealName(val name: String?, val factory: String?)

/**
 * The card „Essen" of a day. [fromWeek] = Alltag uses Kochen, the card is a
 * day of its week; [recipes] = the names the field suggests; [blocks] = the
 * meal blocks to choose from, id to name.
 */
data class DayMealCard(val fromWeek: Boolean, val meals: List<DayMeal>, val recipes: List<String>, val blocks: List<Pair<String, String>>)

/**
 * The card „Essen" (5.61, step 4477zi) — the web's `MealsSection`. The meal
 * plan and the cookbook are the core's (card 14 `mealPlan`, `recipes`); here
 * stand the day's facts and the note for the own devices. Values cross as
 * JSON text (`cooking-core.ts`).
 *
 * Blocking (core store): off the main thread.
 */
class DayMeals internal constructor(private val core: AppCore, private val day: DayView, private val store: TaskStore) {

    fun read(date: String, layout: DayLayout): DayMealCard {
        val recipes = names()
        val ids = JSONArray().also { out -> for (i in 0 until recipes.length()) out.put(JSONObject().put("id", recipes.getJSONObject(i).optString("id"))) }
        val blocks = day.timeBlocks()
        val planned = list(ask("mealPlan", JSONObject().put("q", "day").put("day", JSONObject.quote(date))))
        val words = if (layout.cooking && planned.any { it.member("meal") != null }) mealNames() else emptyMap()
        val meals = planned.map { m ->
            val at = ask(
                "mealPlan",
                JSONObject().put("q", "displayIndex").put("meal", JSONObject().put("recipeId", m.member("recipeId")).toString()).put("recipes", ids.toString()),
            ) as? Number
            DayMeal(
                id = m.optString("id"),
                name = at?.toInt()?.takeIf { it >= 0 }?.let { recipes.getJSONObject(it).optString("name") } ?: (m.member("title") as? String).orEmpty(),
                meal = words[m.member("meal")],
                block = m.member("timeBlockId")?.let { id -> blocks.firstOrNull { it.member("id") == id } }?.optString("name"),
            )
        }
        return DayMealCard(
            fromWeek = layout.cooking,
            meals = meals,
            recipes = if (layout.suggest) (0 until recipes.length()).map { recipes.getJSONObject(it).optString("name") }.filter { it.isNotBlank() }.distinct() else emptyList(),
            blocks = blocks.filter { it.member("blockType") == "meal" }.map { it.optString("id") to it.optString("name") },
        )
    }

    /** A meal on [date]: while Alltag uses Kochen, the name of a recipe links that recipe and takes its spelling. */
    fun add(date: String, name: String, block: String?, cooking: Boolean) {
        val said = name.trim()
        if (said.isEmpty()) return
        val recipe = if (cooking) recipe(said) else null
        val entries = JSONArray()
            .put(entry("date", date))
            .put(entry("title", recipe?.optString("name") ?: said))
            .put(entry("recipeId", recipe?.optString("id")))
            .put(entry("timeBlockId", block?.takeIf { it.isNotEmpty() }))
        val done = act(JSONObject().put("op", "add").put("entries", entries).put("id", UUID.randomUUID().toString()))
        // Only what lies here goes to the own devices (1409e).
        if (done?.optBoolean("ok") != true) return
        (done.member("record") as? String)?.let { store.noteChanged(POT, JSONObject(it)) }
    }

    /** „Aus dem Plan nehmen". */
    fun remove(id: String) {
        if (act(JSONObject().put("op", "remove").put("id", JSONObject.quote(id)))?.optBoolean("ok") == true) store.noteRemoved(POT, id)
    }

    /** `findRecipeByName`. */
    private fun recipe(name: String): JSONObject? {
        val recipes = names()
        val at = ask("recipes", JSONObject().put("q", "byName").put("recipes", recipes.toString()).put("name", JSONObject.quote(name))) as? Number
        return at?.toInt()?.takeIf { it >= 0 }?.let(recipes::getJSONObject)
    }

    private fun names(): JSONArray = ask("recipes", JSONObject().put("q", "names")) as? JSONArray ?: JSONArray()

    /** The meals of Einstellungen › Kochen by their id. */
    private fun mealNames(): Map<Any?, MealName> {
        val settings = (ask("settings", JSONObject().put("q", "load")) as? String)?.let(::JSONObject)
        val meals = settings?.optJSONArray("meals") ?: return emptyMap()
        return (0 until meals.length()).mapNotNull { meals.optJSONObject(it) }
            .associate { it.member("id") to MealName(it.member("name") as? String, it.member("factory") as? String) }
    }

    private fun ask(part: String, q: JSONObject): Any? = core.ask(CARD_COOKING, part, q).orNull()

    private fun act(a: JSONObject): JSONObject? =
        JSONTokener(core.act(CARD_COOKING, JSONObject().put("mealPlan", a).toString())).nextValue() as? JSONObject

    private fun list(text: Any?): List<JSONObject> {
        val all = (text as? String)?.let(::JSONArray) ?: return emptyList()
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    /** One member of a record as it crosses: `null` = not set. */
    private fun entry(name: String, value: String?): JSONArray = JSONArray().put(name).put(value?.let(JSONObject::quote) ?: JSONObject.NULL)

    private companion object {
        /** `POT_MEAL_PLAN` (`meal-plan.ts`). */
        const val POT = "meal_plan"
    }
}
