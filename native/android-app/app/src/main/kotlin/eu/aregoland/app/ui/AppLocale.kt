package eu.aregoland.app.ui

import android.content.res.Configuration
import android.icu.util.ULocale
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.core.os.ConfigurationCompat
import java.util.Locale

/**
 * The locale a person's values are written in (0 App Module.md 0.1.84): the app
 * language, completed with its likely region. The app's languages carry no
 * region („de", „ar"), and a formatter without one guesses — Sunday as the
 * first weekday for German, Latin day numbers beside an Arabic-Indic header
 * (4075j). With the likely region (de-DE, ar-EG) week start and digits are the
 * language's own, as `Intl` gives them on the web.
 */
@Composable
fun appFormatLocale(): Locale {
    val language = ConfigurationCompat.getLocales(LocalConfiguration.current)[0] ?: Locale.GERMAN
    return remember(language) {
        if (language.country.isNotEmpty()) language else ULocale.addLikelySubtags(ULocale.forLocale(language)).toLocale()
    }
}

/** Runs [content] with [appFormatLocale] as the configuration's locale — for platform pickers that read it. */
@Composable
fun WithAppFormatLocale(content: @Composable () -> Unit) {
    val locale = appFormatLocale()
    val base = LocalConfiguration.current
    val configuration = remember(base, locale) { Configuration(base).apply { setLocale(locale) } }
    CompositionLocalProvider(LocalConfiguration provides configuration) { content() }
}
