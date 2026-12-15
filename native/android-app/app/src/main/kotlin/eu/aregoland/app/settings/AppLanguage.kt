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
        Locale.forLanguageTag(PLATFORM_LANG[code] ?: code)
    }.getOrNull()

    /** Card 0's language list, its codes (`LANGUAGE_CODES`). */
    private fun codes(core: AppCore): Set<String> {
        val list = JSONArray(core.ask(CARD_APP, "settings", JSONObject().put("q", "languages")) as String)
        return (0 until list.length()).map { list.getJSONObject(it).getString("code") }.toSet()
    }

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
