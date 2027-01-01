package eu.aregoland.app.ui.help

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.house.pagePartName
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Meine Meldungen" in the native Hilfe (card 0.1.104, the web's
 * ReportsGate + SavedReportsTab; covers 6097e, 6137): the reports kept on
 * this device behind the lock, newest first — „Meldung: <Name>", the day and
 * what it holds. A report about a person never goes to us (6137, Vision
 * 1B.2B.3G): no badge, no answer, no sent ticket. „Einstellungen fürs
 * Melden" (6097m) closes the page.
 */

/**
 * The plain row at the end of „Meine Anliegen" on the menu: no count, no
 * name; absent with no kept report.
 */
@Composable
internal fun MoreRequestsRow(kept: KeptReports?, onOpen: () -> Unit) {
    val reports = if (kept != null) rememberKept(kept) else emptyList()
    if (reports.isEmpty()) return
    val c = Aregoland.colors
    ListItem(
        headlineContent = { Text(label(R.string.help__moreRequests), color = c.textMuted) },
        trailingContent = { Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl()) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen),
    )
}

/**
 * The lock (the web's ReportsGate): with an app lock its PIN, titled
 * „Meine Meldungen", with a way back; without one [onOpen] at once.
 */
@Composable
internal fun MoreRequestsGate(lock: ReportsLock, onOpen: () -> Unit, onCancel: () -> Unit) {
    val mode = remember(lock) { runCatching { lock.mode() }.getOrDefault(ReportsLock.Mode.OPEN) }
    LaunchedEffect(mode) { if (mode == ReportsLock.Mode.OPEN) onOpen() }
    if (mode == ReportsLock.Mode.OPEN) return
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var pin by remember { mutableStateOf("") }
    var wrong by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val submit = {
        if (!busy && pin.isNotEmpty()) {
            busy = true
            wrong = false
            val tried = pin
            scope.launch {
                val ok = withContext(Dispatchers.IO) { lock.verify(tried) }
                busy = false
                if (ok) onOpen() else { pin = ""; wrong = true }
            }
        }
    }
    Box(Modifier.fillMaxSize().background(c.background).padding(16.dp), contentAlignment = Alignment.Center) {
        MenuCard {
            Column(
                Modifier.widthIn(max = 384.dp).fillMaxWidth().padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(Modifier.background(c.accentSoft, RoundedCornerShape(16.dp)).padding(12.dp)) {
                    Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.accent, size = 26.dp)
                }
                Text(
                    label(R.string.help__moreRequests),
                    Modifier.semantics { heading() },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
                Text(label(R.string.help__moreRequestsLock), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                OutlinedTextField(
                    value = pin,
                    onValueChange = { v -> pin = v.filter { it.isDigit() } },
                    label = { Text(label(R.string.help__moreRequestsPin)) },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (wrong) {
                    ErrorLine(
                        label(R.string.help__moreRequestsPinWrong),
                        Modifier.refusalInView(wrong).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
                    )
                }
                Button(onClick = { submit() }, enabled = !busy && pin.isNotEmpty(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(label(R.string.appLock__unlock))
                }
                OutlinedButton(onClick = onCancel, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(label(R.string.common__cancel))
                }
            }
        }
    }
}

/** „Meine Meldungen" (the web's SavedReportsTab): every report kept on this device, newest first. */
@Composable
internal fun MoreRequestsScreen(
    kept: KeptReports?,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onOpen: (String) -> Unit,
    onSettings: (() -> Unit)? = null,
) {
    val reports = if (kept != null) rememberKept(kept) else emptyList()
    val c = Aregoland.colors
    HelpPageFrame(label(R.string.help__moreRequests), onBack, onMenu) {
        if (reports.isEmpty()) {
            Text(
                label(R.string.help__moreRequestsEmpty),
                Modifier.fillMaxWidth().padding(vertical = 32.dp),
                style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.Center,
            )
        } else {
            ReportRows(reports, onOpen)
        }
        // Under the list „Einstellungen fürs Melden" (6097m).
        onSettings?.let { open ->
            MenuCard {
                ListItem(
                    headlineContent = { Text(label(R.string.chat__report__settings)) },
                    supportingContent = { Text(label(R.string.help__reportSettingsRowSub), color = c.textMuted) },
                    leadingContent = {
                        Box(Modifier.size(36.dp).background(c.surface, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                            Glyph(R.drawable.ic_settings, contentDescription = null, tint = c.textMuted, size = 18.dp)
                        }
                    },
                    trailingContent = { Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl()) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = open),
                )
            }
        }
    }
}

/** The reports as rows: the flag, „Meldung: <Name>", the day and what it holds. */
@Composable
private fun ReportRows(reports: List<KeptReports.Kept>, onOpen: (String) -> Unit) {
    val c = Aregoland.colors
    MenuCard {
        Column {
            for (rep in reports) {
                // A native copy holds no messages yet (4477u): its line says „0 Nachrichten".
                // A page report holds none either: its line names what was reported, and whether it was sent (4478eo).
                val page = rep.page
                val holds = when {
                    page == null -> pluralStringResource(R.plurals.help__reportCountMessages, 0, 0)
                    page.part == null -> label(R.string.pageReport__wholeHouse)
                    else -> label(R.string.pageReport__bereich, pagePartName(page.part))
                }
                val sent = if (page == null) null else label(if (rep.sentAt != null) R.string.help__reportSent else R.string.help__reportNotSent)
                val sub = listOfNotNull(whenText(rep.savedAt), holds, sent).joinToString(" · ")
                ListItem(
                    headlineContent = { Text(label(R.string.help__reportRowTitle, rep.name), maxLines = 2) },
                    supportingContent = { Text(sub, color = c.textMuted) },
                    leadingContent = {
                        Box(Modifier.size(36.dp).background(c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                            Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.danger, size = 18.dp)
                        }
                    },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { onOpen(rep.id) },
                )
            }
        }
    }
}

/** „Meldung löschen?" asks twice (0.1.8, variant delete). */
@Composable
internal fun ReportDeleteConfirm(stage: Int, onNext: () -> Unit, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val c = Aregoland.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(if (stage == 1) label(R.string.help__reportDeleteTitle) else label(R.string.common__confirmSureTitle)) },
        text = { Text(if (stage == 1) label(R.string.help__reportDeleteDesc) else label(R.string.help__reportDeleteFinal)) },
        confirmButton = {
            Button(
                onClick = if (stage == 1) onNext else onConfirm,
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) {
                Text(if (stage == 1) label(R.string.help__reportDelete) else label(R.string.common__confirmYesDelete))
            }
        },
        dismissButton = {
            Button(onClick = onDismiss, colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg)) {
                Text(label(R.string.common__cancel))
            }
        },
    )
}
