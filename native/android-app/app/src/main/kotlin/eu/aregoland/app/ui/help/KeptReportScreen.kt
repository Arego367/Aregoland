package eu.aregoland.app.ui.help

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.KeptReports.Kept
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.people.ReportSend
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.reasonText
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date
import eu.aregoland.app.ui.people.refusalText as reportRefusalText

/*
 * A kept report in full (card 0.1.104, the web's SavedReportsTab ReportView;
 * cover 6097o): the badge „Gesendet <Zeit>" / „Noch nicht gesendet", then who
 * was reported and their AL-ID, from whom, the reporter's AL-ID, the device
 * and app state, when it was saved (to the second), the reasons and the note;
 * our answer when it came; „Echtheit"; „Jetzt an Aregoland senden" while it is
 * not sent; „Löschen" asks twice; „Zurück". The native report keeps no
 * messages yet (4477u), so the message list and „Teilen" stay out; „Ergänzen"
 * joins once messages can be chosen.
 */

/** The kept reports as they stand now, read again whenever the store says it changed. */
@Composable
internal fun rememberKept(kept: KeptReports): List<Kept> {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(kept) {
        val stop = kept.subscribe { tick++ }
        onDispose { stop() }
    }
    return remember(kept, tick) { kept.list() }
}

/** Date and time to the second, in the app language (0.1.84). */
@Composable
internal fun fullTime(ms: Long): String {
    val locale = LocalConfiguration.current.locales[0]
    return remember(ms, locale) { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.MEDIUM, locale).format(Date(ms)) }
}

/** The badge: green „Gesendet …" or amber „Noch nicht gesendet" (0.1.15). */
@Composable
internal fun ReportBadge(sent: Boolean, text: String) {
    val c = Aregoland.colors
    Text(
        text,
        Modifier.background(if (sent) c.safeSoft else c.warningSoft, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
        style = MaterialTheme.typography.labelSmall,
        color = if (sent) c.safe else c.warning,
    )
}

@Composable
internal fun KeptReportScreen(
    kept: KeptReports,
    tickets: SupportTickets,
    send: ReportSend?,
    id: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val c = Aregoland.colors
    val list = rememberKept(kept)
    val rep = list.firstOrNull { it.id == id }
    val reportTickets = rememberReportTickets(tickets)
    val ticket = rep?.ticket?.let { tk -> reportTickets.firstOrNull { it.id == tk } }
    LaunchedEffect(ticket?.id, ticket?.unread) {
        if (ticket?.unread == true) withContext(Dispatchers.IO) { runCatching { tickets.markRead(ticket.id) } }
    }
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0]
    // One report, one request id: a retry after a timeout gets the ticket that already stands.
    val requestId = rememberSaveable(id) { OwnSession.newRequestId() }
    var busy by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    var confirm by rememberSaveable { mutableIntStateOf(0) }

    HelpPageFrame(label(R.string.help__reportViewTitle), onBack, onMenu) {
        if (rep == null) return@HelpPageFrame
        val sentAt = rep.sentAt
        ReportBadge(sentAt != null, if (sentAt != null) label(R.string.help__reportSentAt, fullTime(sentAt)) else label(R.string.help__reportNotSent))
        MenuCard {
            Column(Modifier.padding(12.dp)) {
                Field(label(R.string.help__reportReported), rep.name)
                Field(label(R.string.help__reportTheirAlId), rep.alId, mono = true)
                Field(label(R.string.help__reportFrom), label(R.string.chat__report__you))
                Field(label(R.string.help__reportOwnAlId), rep.reporterAlId, mono = true)
                Field(label(R.string.help__reportDevice), rep.device)
                Field(label(R.string.help__reportSavedAt), fullTime(rep.savedAt))
                Field(label(R.string.help__reportReasons), rep.reasons.map { reasonText(it) }.joinToString(", "))
                Field(label(R.string.help__reportNote), rep.note)
            }
        }
        ticket?.answer?.let { answer ->
            MenuCard {
                Column(Modifier.padding(12.dp)) {
                    Text(label(R.string.help__reportAnswer), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(answer.text, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        MenuCard {
            Column(Modifier.padding(12.dp)) {
                Row {
                    Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.safe, size = 16.dp)
                    Spacer(Modifier.width(8.dp))
                    Text(label(R.string.help__reportProofTitle), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                }
                // The native app does not sign a kept report yet: no check value to show.
                Text(label(R.string.help__reportProofNone), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (sentAt == null && send != null) {
                Button(
                    onClick = {
                        if (!busy) {
                            busy = true
                            refusal = null
                            scope.launch {
                                val r = withContext(Dispatchers.IO) {
                                    runCatching {
                                        send.send(rep.deviceId.orEmpty(), rep.name, rep.reasons, rep.note, locale.toLanguageTag(), System.currentTimeMillis(), requestId)
                                    }.getOrDefault(ReportSend.Result.Refused("offline"))
                                }
                                when (r) {
                                    is ReportSend.Result.Sent -> withContext(Dispatchers.IO) { kept.markSent(rep.id, r.ticket) }
                                    is ReportSend.Result.Refused -> refusal = r.reason
                                }
                                busy = false
                            }
                        }
                    },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) {
                    Glyph(R.drawable.ic_send, contentDescription = null, size = 18.dp, modifier = Modifier.mirrorInRtl())
                    Spacer(Modifier.size(8.dp))
                    Text(if (busy) label(R.string.chat__report__sending) else label(R.string.help__reportSendNow))
                }
                refusal?.let {
                    Text(
                        reportRefusalText(it),
                        Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
                        style = MaterialTheme.typography.bodySmall,
                        color = c.danger,
                    )
                }
            }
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
    if (confirm > 0 && rep != null) {
        ReportDeleteConfirm(
            stage = confirm,
            onNext = { confirm = 2 },
            onConfirm = {
                confirm = 0
                runCatching { kept.delete(rep.id) }
                rep.ticket?.let { tk -> runCatching { tickets.hide(tk) } }
                onBack()
            },
            onDismiss = { confirm = 0 },
        )
    }
}

/** One line of the report card: the name on the start side, the value („—" when empty). */
@Composable
private fun Field(name: String, value: String?, mono: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(name, Modifier.width(112.dp), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
        Text(
            value?.takeIf { it.isNotEmpty() } ?: "—",
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium,
            fontFamily = if (mono) FontFamily.Monospace else null,
        )
    }
}
