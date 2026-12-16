package eu.aregoland.app.settings

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.util.Log
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.Locale

/**
 * The app language on native (card 0 0.30, cover 6417): the code card 0
 * stores under `aregoland_language` — the person's own choice (the web's
 * `setLanguage`) or a guardian's take-over (card 2 `guardianApply`) — and
 * not the phone's system language. Nothing stored (or a code card 0's list
 * does not know, such as the web's first-start `boot`) leaves the system
 * language standing.
 *
 * The store lies in the core, which opens after the activity has its
 * resources; so the activity takes [chosen] in `attachBaseContext` and,
 * once the core is open (or a guardian's setting arrived), [settle] compares
 * the stored code with what the activity shows and recreates it once when
 * they differ — as a rotation does. [chosen] lives as long as the process.
 */
object AppLanguage {
    private const val TAG = "aregoland-language"

    /** Our codes where the platform's resource folders name the language otherwise (strings.ts `PLATFORM_LANG`). */
    private val PLATFORM_LANG = mapOf("no" to "nb")

    /** The language the activity was last told to show; null = the system's. */
    @Volatile
    var chosen: Locale? = null
        private set

    /** The stored language as a locale; null when none is stored or card 0's list does not know the code. */
    fun stored(core: AppCore): Locale? = runCatching {
        val code = core.local("aregoland_language")?.trim().orEmpty()
        if (code.isEmpty() || code !in codes(core)) return@runCatching null
        localeOf(code)
    }.getOrNull()

    /** Card 0's language list, its codes (`LANGUAGE_CODES`). */
    private fun codes(core: AppCore): Set<String> = languages(core).map { it.code }.toSet()

    /** One row of card 0's language list: our code, the language's own name, its flag. */
    data class Choice(val code: String, val name: String, val flag: String)

    /** Card 0's language list (`settings` q `languages`), all 27 in its order. */
    fun languages(core: AppCore): List<Choice> {
        val list = JSONArray(core.ask(CARD_APP, "settings", JSONObject().put("q", "languages")) as String)
        return (0 until list.length()).map { i ->
            val o = list.getJSONObject(i)
            Choice(o.getString("code"), o.getString("name"), o.optString("flag"))
        }
    }

    /**
     * The code the settings page shows as chosen: the stored one, else the
     * language the activity shows (the system's) when card 0's list knows it.
     */
    fun current(core: AppCore, showing: Locale?): String? {
        val known = codes(core)
        val stored = runCatching { core.local("aregoland_language")?.trim() }.getOrNull()
        if (!stored.isNullOrEmpty() && stored in known) return stored
        val shown = showing?.language ?: return null
        return (PLATFORM_LANG.entries.firstOrNull { it.value == shown }?.key ?: shown).takeIf { it in known }
    }

    /**
     * The person's own choice (6422f): card 0 writes the code (`language`
     * op `save`, only a code of its list); true when the store took it. The
     * caller then [settle]s, which redraws the app in it at once.
     */
    fun save(core: AppCore, code: String): Boolean = runCatching {
        JSONTokener(core.act(CARD_APP, JSONObject().put("language", JSONObject().put("op", "save").put("code", code)).toString())).nextValue() == true
    }.onFailure { Log.w(TAG, "language not saved", it) }.getOrDefault(false)

    /** The locale of a code of card 0's list. */
    fun localeOf(code: String): Locale = Locale.forLanguageTag(PLATFORM_LANG[code] ?: code)

    /** Called in `attachBaseContext` after `super`: the chosen language over the system's. */
    fun override(base: Context): Configuration? = chosen?.let { locale ->
        Configuration().apply {
            setLocale(locale)
            setLayoutDirection(locale)
        }
    }

    /**
     * The stored language [wanted] against the one [activity] shows: a
     * different one is taken over and the activity recreated (on the main
     * thread). True when it recreates.
     */
    fun settle(activity: Activity, wanted: Locale?): Boolean {
        val showing = activity.resources.configuration.locales[0]
        val same = if (wanted == null) chosen == null else wanted.language == showing?.language
        chosen = wanted
        if (same) return false
        Log.i(TAG, "language ${showing?.language} → ${wanted?.language ?: "system"}, activity recreated")
        activity.recreate()
        return true
    }
}
