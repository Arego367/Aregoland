package eu.aregoland.app.ui.help

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.help.SupportTickets.Ticket
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * „Weitere Anliegen" in the native Hilfe (card 0.1.104, the web's
 * ReportsGate + SavedReportsTab; cover 6097e): the reports of this device
 * behind the lock. A report sent from here keeps its ticket (ReportSend,
 * `ticketReport`); its row names the reported person, the day and „Gesendet",
 * a new answer of ours puts the dot on it. The kept copies (6097n/o) and
 * „Einstellungen fürs Melden" (6097m) join this page.
 */

/** Who a report ticket names (`report.name` of the core's record). */
internal fun reportName(t: Ticket): String =
    runCatching { JSONObject(t.raw).optJSONObject("report")?.optString("name") }.getOrNull().orEmpty()

/**
 * The plain row at the end of „Meine Anliegen" on the menu: no count, no
 * name; absent with no report; the dot for an unread answer.
 */
@Composable
internal fun MoreRequestsRow(model: SupportTickets, onOpen: () -> Unit) {
    val reports = rememberReportTickets(model)
    if (reports.isEmpty()) return
    val c = Aregoland.colors
    ListItem(
        headlineContent = { Text(label(R.string.help__moreRequests), color = c.textMuted) },
        trailingContent = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                UnreadDot(reports.any { it.unread })
                Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen),
    )
}

/** The report tickets as they stand now, read again whenever the model says it changed. */
@Composable
internal fun rememberReportTickets(model: SupportTickets): List<Ticket> {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(model) {
        val stop = model.subscribe { tick++ }
        onDispose { stop() }
    }
    return remember(model, tick) {
        runCatching { model.reportTickets().sortedByDescending { it.sentAt } }.getOrDefault(emptyList())
    }
}

/**
 * The lock (the web's ReportsGate): with an app lock its PIN, titled
 * „Weitere Anliegen", with a way back; without one [onOpen] at once.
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
                    Text(
                        label(R.string.help__moreRequestsPinWrong),
                        Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
                        style = MaterialTheme.typography.bodySmall,
                        color = c.danger,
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

/** „Weitere Anliegen" (the web's SavedReportsTab): every report of this device, newest first. */
@Composable
internal fun MoreRequestsScreen(
    model: SupportTickets,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onOpen: (String) -> Unit,
    onSettings: (() -> Unit)? = null,
) {
    val reports = rememberReportTickets(model)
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

/** The reports as rows: the flag with the dot, „Meldung: <Name>", the day, „Gesendet". */
@Composable
private fun ReportRows(reports: List<Ticket>, onOpen: (String) -> Unit) {
    val c = Aregoland.colors
    MenuCard {
        Column {
            for (t in reports) {
                ListItem(
                    headlineContent = { Text(label(R.string.help__reportRowTitle, reportName(t)), maxLines = 2) },
                    supportingContent = { Text(whenText(t.sentAt), color = c.textMuted) },
                    leadingContent = {
                        Box {
                            Box(Modifier.size(36.dp).background(c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                                Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.danger, size = 18.dp)
                            }
                            Box(Modifier.align(Alignment.TopEnd)) { UnreadDot(t.unread) }
                        }
                    },
                    trailingContent = { SentBadge(label(R.string.help__reportSent)) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { onOpen(t.id) },
                )
            }
        }
    }
}

/** The green „Gesendet" badge (0.1.15). */
@Composable
private fun SentBadge(text: String) {
    val c = Aregoland.colors
    Text(
        text,
        Modifier.background(c.safeSoft, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
        style = MaterialTheme.typography.labelSmall,
        color = c.safe,
    )
}

/**
 * One report sent without a copy (the web's ReportView for a ticket-only
 * entry): who was reported, that only the ticket stands here, our answer;
 * „Löschen" asks twice and takes it out of the list.
 */
@Composable
internal fun ReportTicketScreen(model: SupportTickets, id: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val reports = rememberReportTickets(model)
    val t = reports.firstOrNull { it.id == id }
    LaunchedEffect(t?.id, t?.unread) {
        if (t?.unread == true) withContext(Dispatchers.IO) { runCatching { model.markRead(t.id) } }
    }
    val c = Aregoland.colors
    var confirm by rememberSaveable { mutableIntStateOf(0) }
    HelpPageFrame(label(R.string.help__reportViewTitle), onBack, onMenu) {
        if (t == null) return@HelpPageFrame
        SentBadge(label(R.string.help__reportSentAt, whenText(t.sentAt)))
        MenuCard {
            Column(Modifier.padding(12.dp)) {
                Row(Modifier.padding(vertical = 4.dp)) {
                    Text(label(R.string.help__reportReported), Modifier.widthIn(min = 112.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                    Text(reportName(t).ifEmpty { "—" }, style = MaterialTheme.typography.bodyMedium)
                }
                Text(label(R.string.help__reportNoCopy), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
        t.answer?.let { answer ->
            MenuCard {
                Column(Modifier.padding(12.dp)) {
                    Text(label(R.string.help__reportAnswer), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(answer.text, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = { confirm = 1 },
                colors = ButtonDefaults.outlinedButtonColors(containerColor = c.dangerSoft, contentColor = c.danger),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
                Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger, size = 18.dp)
                Spacer(Modifier.size(8.dp))
                Text(label(R.string.help__reportDelete))
            }
            TextButton(onClick = onBack, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_arrow_left, contentDescription = null, size = 18.dp, modifier = Modifier.mirrorInRtl())
                Spacer(Modifier.size(8.dp))
                Text(label(R.string.common__back))
            }
        }
    }
    if (confirm > 0 && t != null) {
        ReportDeleteConfirm(
            stage = confirm,
            onNext = { confirm = 2 },
            onConfirm = {
                confirm = 0
                runCatching { model.hide(t.id) }
                onBack()
            },
            onDismiss = { confirm = 0 },
        )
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
