package eu.aregoland.app.ui.help

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.ReportSettings
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Einstellungen fürs Melden" (card 0.1.104, the web's ReportSettingsPanel;
 * covers 6097m, 6137) under „Meine Meldungen": two switches, title only —
 * „Nachrichten davor mitspeichern" (on by default) and „PIN für „Meine
 * Meldungen"" (off by default). A report is always kept, never sent (6137),
 * so „Für mich speichern" is gone. Switching the PIN on unfolds
 * its fields; switching it off removes it. With an app lock the place already
 * asks that lock — the switch then stands on and cannot be tapped. At the
 * end „Mehr zum Melden" opens the manual (HelpLink.kt, 7094).
 */

/** One switch row (the web's ReportSwitchRow): the glyph on its soft tile, the title, the switch; 56 dp. */
@Composable
internal fun ReportSwitchRow(
    text: String,
    on: Boolean,
    @DrawableRes glyph: Int,
    tone: Pair<Color, Color>,
    enabled: Boolean = true,
    onToggle: () -> Unit,
) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .background(c.surface, RoundedCornerShape(12.dp)).border(1.dp, c.line, RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, role = Role.Switch, onClick = onToggle)
            .semantics { toggleableState = ToggleableState(on) }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(36.dp).background(tone.second, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
            Glyph(glyph, contentDescription = null, tint = tone.first, size = 18.dp)
        }
        Text(text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Switch(checked = on, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
internal fun ReportSettingsScreen(settings: ReportSettings, lock: ReportsLock, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onNewRequest: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var values by remember(settings) { mutableStateOf(settings.load()) }
    val appLock = remember(lock) { lock.appLockActive() }
    var pinSet by remember(lock) { mutableStateOf(lock.pinStands()) }
    // The fields stand open while a new PIN is being set.
    var pinOpen by remember { mutableStateOf(false) }
    var pin by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<Int?>(null) }
    val refused = remember { RefusedPress() }
    var busy by remember { mutableStateOf(false) }
    val scroll = rememberScrollState()
    var helping by rememberSaveable { mutableStateOf(false) }

    val togglePin = {
        if (!appLock) {
            if (pinSet) {
                if (lock.clearPin()) pinSet = false
            } else {
                pinOpen = !pinOpen
                pin = ""
                again = ""
                error = null
            }
        }
    }
    val submit = {
        if (!busy) {
            error = when {
                !lock.validPin(pin) -> R.string.help__moreRequestsPinShort
                pin != again -> R.string.help__moreRequestsPinMismatch
                else -> null
            }
            if (error != null) {
                refused.tell()
            } else {
                busy = true
                val chosen = pin
                scope.launch {
                    val ok = withContext(Dispatchers.IO) { lock.setPin(chosen) }
                    busy = false
                    if (ok) {
                        pinSet = true
                        pinOpen = false
                        pin = ""
                        again = ""
                    } else {
                        error = R.string.help__moreRequestsPinShort
                        refused.tell()
                    }
                }
            }
        }
    }

    if (helping) {
        HelpChapterPage(MANUAL_PEOPLE, "Jemanden melden", onBack = { helping = false }, onMenu = onMenu, onNewRequest = onNewRequest)
        return
    }

    HelpPageFrame(label(R.string.chat__report__settings), onBack, onMenu, scroll) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ReportSwitchRow(label(R.string.chat__report__earlierLabel), values.sendEarlier, R.drawable.ic_message_square, c.accent to c.accentSoft) {
                if (settings.save(sendEarlier = !values.sendEarlier)) values = values.copy(sendEarlier = !values.sendEarlier)
            }
            ReportSwitchRow(
                label(R.string.help__reportSettingsPin),
                appLock || pinSet || pinOpen,
                R.drawable.ic_key_round,
                c.accent to c.accentSoft,
                enabled = !appLock,
                onToggle = togglePin,
            )
            if (pinOpen && !pinSet && !appLock) {
                OutlinedTextField(
                    value = pin,
                    onValueChange = { v -> pin = v.filter { it.isDigit() } },
                    label = { Text(label(R.string.help__moreRequestsPin)) },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = again,
                    onValueChange = { v -> again = v.filter { it.isDigit() } },
                    label = { Text(label(R.string.help__moreRequestsPinAgain)) },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(label(R.string.help__reportSettingsPinMin), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                error?.let {
                    ErrorLine(
                        label(it),
                        Modifier.refusalInView(refused).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
                    )
                }
                Button(onClick = { submit() }, enabled = !busy && pin.isNotEmpty(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(label(R.string.help__moreRequestsPinSet))
                }
            }
            HelpLink(label(R.string.help__reportSettingsMore)) { helping = true }
        }
    }
}
