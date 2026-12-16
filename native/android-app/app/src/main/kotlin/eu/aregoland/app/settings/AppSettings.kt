package eu.aregoland.app.settings

import eu.aregoland.app.dashboard.DashboardTiles
import eu.aregoland.core.AppCore
import java.util.Locale

/**
 * What Einstellungen › App › „App Einstellungen" reads and writes (designer
 * order 6422f, cover 6417): the language (card 0's list, the stored code,
 * the save that redraws the app) and the start screen „App öffnet mit"
 * (card 3 `start`, only the screens the app start would open), each with
 * its guardian lock (categories `language` and `start_screen`).
 */
class AppSettings(private val core: AppCore) {
    private val tiles = DashboardTiles(core)
    private val locks = SettingLock(core)

    /** What the page shows when it opens (read off the main thread). */
    data class Shown(
        val languages: List<AppLanguage.Choice>,
        val language: String?,
        val languageLock: SettingLock.State,
        val screens: List<String>,
        val screen: String,
        val screenLock: SettingLock.State,
    )

    fun read(showing: Locale?): Shown {
        val screens = runCatching { tiles.startChoices() }.getOrDefault(listOf(DASHBOARD))
        return Shown(
            languages = runCatching { AppLanguage.languages(core) }.getOrDefault(emptyList()),
            language = runCatching { AppLanguage.current(core, showing) }.getOrNull(),
            languageLock = locks.of("language"),
            screens = screens,
            screen = runCatching { tiles.savedStartScreen() }.getOrNull()?.takeIf { it.isNotEmpty() } ?: DASHBOARD,
            screenLock = locks.of("start_screen"),
        )
    }

    /** Writes the language code; true when stored (the caller settles the activity). */
    fun saveLanguage(code: String): Boolean = AppLanguage.save(core, code)

    /** The stored language as the activity should show it. */
    fun storedLocale(): Locale? = AppLanguage.stored(core)

    /** Writes the start screen; it holds at the next start. */
    fun saveScreen(screen: String): Boolean = runCatching { tiles.saveStartScreen(screen) }.getOrDefault(false)

    companion object {
        const val DASHBOARD = "dashboard"
    }
}
