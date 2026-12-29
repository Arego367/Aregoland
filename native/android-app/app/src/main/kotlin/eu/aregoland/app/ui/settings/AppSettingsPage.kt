@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.settings

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.os.ConfigurationCompat
import eu.aregoland.app.R
import eu.aregoland.app.settings.AppLanguage
import eu.aregoland.app.settings.AppSettings
import eu.aregoland.app.settings.SettingLock
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * Einstellungen › App › „App Einstellungen" (designer order 6422f, Aras' Yes
 * Q1734, sheet Handy-App-Einstellungen-6422.html; cover 6417): the settings
 * pages' frame, one group „ALLGEMEIN" with one card holding two selection
 * fields (0.1.32, ExposedDropdownMenuBox with a read-only OutlinedTextField,
 * our chevron, check glyph on the chosen row):
 *
 *  * „Sprache": all 27 of card 0's list, flag + own name; a pick writes the
 *    code and redraws the app in it at once (no download note — native
 *    carries every language);
 *  * „App öffnet mit": glyph + name of the screens the app start would open
 *    (a refused one is not in the list, rule 129); a pick holds at the next
 *    start.
 *
 * A field a guardian set stays visible but closed and pale, the warning
 * notice under it says what the web's GuardianLockNotice says (rule 190).
 */

/** A start screen's name and glyph, in the web's order (StartScreenSettingsTab). */
private data class ScreenMeta(val id: String, @StringRes val label: Int, @DrawableRes val glyph: Int)

private val SCREENS = listOf(
    ScreenMeta(AppSettings.DASHBOARD, R.string.settings__dashboardDefault, R.drawable.ic_layout_grid),
    ScreenMeta("menschen", R.string.dashboard__menschen, R.drawable.ic_users),
    ScreenMeta("calendar", R.string.dashboard__calendar, R.drawable.ic_calendar),
    ScreenMeta("spaces", R.string.dashboard__spacesLabel, R.drawable.ic_layout_grid),
    ScreenMeta("discover", R.string.dashboard__discover, R.drawable.ic_heart_handshake),
    ScreenMeta("cloud", R.string.dashboard__cloud, R.drawable.ic_cloud),
    ScreenMeta("world", R.string.dashboard__world, R.drawable.ic_globe),
)

@Composable
internal fun AppSettingsPage(app: AppSettings, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val showing = ConfigurationCompat.getLocales(LocalConfiguration.current)[0]
    val scope = rememberCoroutineScope()
    var shown by remember { mutableStateOf<AppSettings.Shown?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(app, tick) { shown = withContext(Dispatchers.IO) { app.read(showing) } }

    HelpPageFrame(label(R.string.settings__appSettings), onBack, onMenu) {
        MenuGroup(R.string.settings__appPage__groupGeneral) {
            val s = shown ?: return@MenuGroup
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val languages = s.languages
                val chosenLanguage = languages.firstOrNull { it.code == s.language }
                SelectField(
                    name = label(R.string.settings__language),
                    value = chosenLanguage?.let { "${it.flag} ${it.name}".trim() }.orEmpty(),
                    leading = null,
                    enabled = !s.languageLock.locked,
                    options = languages.map { Option(it.code, "${it.flag} ${it.name}".trim(), null) },
                    chosen = s.language,
                ) { code ->
                    scope.launch {
                        val saved = withContext(Dispatchers.IO) { app.saveLanguage(code) }
                        val wanted = withContext(Dispatchers.IO) { app.storedLocale() }
                        if (saved) context.findActivity()?.let { AppLanguage.settle(it, wanted) }
                        tick++
                    }
                }
                LockNotice("language", s.languageLock)

                val screens = SCREENS.filter { it.id in s.screens }
                val chosenScreen = SCREENS.firstOrNull { it.id == s.screen }
                SelectField(
                    name = label(R.string.settings__appPage__opensWith),
                    value = chosenScreen?.let { label(it.label) }.orEmpty(),
                    leading = chosenScreen?.glyph,
                    enabled = !s.screenLock.locked,
                    options = screens.map { Option(it.id, label(it.label), it.glyph) },
                    chosen = s.screen,
                ) { id ->
                    scope.launch {
                        withContext(Dispatchers.IO) { app.saveScreen(id) }
                        tick++
                    }
                }
                LockNotice("start_screen", s.screenLock)
            }
        }
    }
}

private data class Option(val id: String, val text: String, @DrawableRes val glyph: Int?)

/** The 0.1.32 selection field: a read-only field with its name as label, the list under it, a check on the chosen row. */
@Composable
private fun SelectField(
    name: String,
    value: String,
    @DrawableRes leading: Int?,
    enabled: Boolean,
    options: List<Option>,
    chosen: String?,
    onPick: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = expanded && enabled, onExpandedChange = { if (enabled) expanded = it }) {
        OutlinedTextField(
            value = value,
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(name) },
            leadingIcon = leading?.let { { Glyph(it, contentDescription = null, size = 18.dp) } },
            // Our chevron, not Material's arrow (every glyph ours).
            trailingIcon = { Glyph(if (expanded && enabled) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null) },
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, enabled),
        )
        ExposedDropdownMenu(expanded = expanded && enabled, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.text) },
                    leadingIcon = option.glyph?.let { { Glyph(it, contentDescription = null, size = 18.dp) } },
                    trailingIcon = if (option.id == chosen) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) }
                    } else {
                        null
                    },
                    onClick = {
                        expanded = false
                        if (option.id != chosen) onPick(option.id)
                    },
                )
            }
        }
    }
}

/** What a guardian set, by its category. */
private val LOCKED = mapOf(
    "language" to R.string.settings__guardianLock__language,
    "start_screen" to R.string.settings__guardianLock__start_screen,
    "rewards" to R.string.settings__guardianLock__rewards,
)

/**
 * The web's GuardianLockNotice: one warning box — first what holds (the
 * app's own strictest value, else the guardian's sentence with who set it),
 * then the update sentence; polite, no toast.
 */
@Composable
internal fun LockNotice(kategorie: String, lock: SettingLock.State) {
    if (!lock.shows) return
    val c = Aregoland.colors
    val first = when {
        !lock.locked -> null
        lock.atSafeState -> label(R.string.settings__guardianLock__ownSafeState)
        else -> {
            val what = label(LOCKED.getValue(kategorie))
            val by = lock.guardianName?.let { label(R.string.settings__guardianLock__byNamed, it) } ?: label(R.string.settings__guardianLock__by)
            "$what $by"
        }
    }
    val waiting = if (lock.waiting) label(R.string.settings__guardianLock__waitingForUpdate) else null
    Row(
        Modifier.fillMaxWidth().background(c.warningSoft, RoundedCornerShape(12.dp)).padding(12.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.Top,
    ) {
        Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.warning, size = 16.dp)
        Spacer(Modifier.size(8.dp))
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            first?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            waiting?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
