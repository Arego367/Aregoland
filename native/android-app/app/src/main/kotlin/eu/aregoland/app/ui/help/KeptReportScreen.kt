package eu.aregoland.app.ui.help

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.KeptReports.Kept
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.house.HouseReport
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.day.Pill
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.house.HouseReportSheet
import eu.aregoland.app.ui.house.pagePartName
import eu.aregoland.app.ui.people.reasonText
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date

/*
 * A kept report in full (card 0.1.104, the web's SavedReportsTab ReportView;
 * covers 6097o, 6137): who was reported and their AL-ID, from whom, the
 * reporter's AL-ID, the device and app state, when it was saved (to the
 * second), the reasons and the note; „Echtheit"; „Löschen" asks twice;
 * „Zurück". A report about a person stays on this device (6137, Vision
 * 1B.2B.3G): no badge, no answer, no send; only its signed fingerprint goes to
 * us (6238). A report of a house's page (4478eo) says what was reported and who
 * served it, whether it was sent, and can be sent later. The native report keeps no messages yet (4477u), so the
 * message list and „Teilen" stay out; „Ergänzen" joins once messages can be
 * chosen.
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

@Composable
internal fun KeptReportScreen(
    kept: KeptReports,
    tickets: SupportTickets?,
    id: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val c = Aregoland.colors
    val list = rememberKept(kept)
    val rep = list.firstOrNull { it.id == id }
    var confirm by rememberSaveable { mutableIntStateOf(0) }
    // 6238: a proof not signed or not confirmed yet is completed when the report is opened (the web's 3375bk).
    val unproved = rep != null && rep.proof?.confirmedAt == null
    LaunchedEffect(id, unproved) { if (unproved) kept.ensureProof(id) }

    // 4478eo: a report of a house's page can still be sent; what came back to a sent one stands here.
    val scope = rememberCoroutineScope()
    var sending by remember { mutableStateOf<HouseReport.Open?>(null) }
    val answer by produceState<String?>(null, rep?.ticket) {
        value = rep?.takeIf { it.page != null }?.ticket?.let { withContext(Dispatchers.IO) { runCatching { tickets?.reportAnswer(it) }.getOrNull() } }
    }

    HelpPageFrame(label(R.string.help__reportViewTitle), onBack, onMenu) {
        if (rep == null) return@HelpPageFrame
        val page = rep.page
        if (page != null) {
            Row { rep.sentAt?.let { Pill(label(R.string.help__reportSentAt, fullTime(it)), null, c.accent, c.accentSoft) } ?: Pill(label(R.string.help__reportNotSent), null, c.warning, c.warningSoft) }
        }
        MenuCard {
            Column(Modifier.padding(12.dp)) {
                if (page != null) {
                    Field(label(R.string.help__reportReported), page.part?.let { label(R.string.help__reportPageBereich, pagePartName(it), rep.name) } ?: label(R.string.help__reportPageHouse, rep.name))
                    Field(label(R.string.help__reportHouse), rep.alId, mono = true)
                    if (page.address.isNotEmpty()) Field(label(R.string.help__reportAddress), page.address, mono = true)
                    if (page.host.isNotEmpty()) {
                        val served = when (page.signed) {
                            null -> R.string.help__reportServedByNone
                            true -> R.string.help__reportServedByOk
                            false -> R.string.help__reportServedByBad
                        }
                        Field(label(R.string.help__reportServedBy), label(served, page.host))
                        Field(label(R.string.help__reportLooked), "„${page.quote}“")
                    }
                } else {
                    Field(label(R.string.help__reportReported), rep.name)
                    Field(label(R.string.help__reportTheirAlId), rep.alId, mono = true)
                    Field(label(R.string.help__reportFrom), label(R.string.chat__report__you))
                }
                Field(label(R.string.help__reportOwnAlId), rep.reporterAlId, mono = true)
                Field(label(R.string.help__reportDevice), rep.device)
                Field(label(R.string.help__reportSavedAt), fullTime(rep.savedAt))
                Field(label(R.string.help__reportReasons), rep.reasons.map { reasonText(it) }.joinToString(", "))
                Field(label(R.string.help__reportNote), rep.note)
            }
        }
        answer?.let {
            MenuCard {
                Column(Modifier.padding(12.dp)) {
                    Text(label(R.string.help__reportAnswer), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Text(it, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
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
                // 6238 (the web's ReportView): signed by this device, our confirmation or that it is pending, the fingerprint.
                val proof = rep.proof
                if (proof == null) {
                    Text(label(R.string.help__reportProofNone), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                } else {
                    Text(label(R.string.help__reportProofSigned, rep.reporterAlId ?: "—"), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium)
                    val confirmedAt = proof.confirmedAt
                    Text(
                        if (confirmedAt != null) label(R.string.help__reportProofConfirmed, fullTime(confirmedAt)) else label(R.string.help__reportProofPending),
                        Modifier.padding(top = 4.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = c.textMuted,
                    )
                    Text(proof.fingerprint, Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = c.textMuted)
                    Text(label(R.string.help__reportProofWhat), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
            }
        }
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val houses = kept.houses
            if (page != null && rep.sentAt == null && houses != null) {
                Button(
                    onClick = { scope.launch { sending = withContext(Dispatchers.IO) { houses.again(rep.id) } } },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) {
                    Glyph(R.drawable.ic_send, contentDescription = null, size = 18.dp)
                    Spacer(Modifier.size(8.dp))
                    Text(label(R.string.help__reportSendLater))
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
    val open = sending
    val houses = kept.houses
    if (open != null && houses != null) HouseReportSheet(houses, open) { sending = null }
    if (confirm > 0 && rep != null) {
        ReportDeleteConfirm(
            stage = confirm,
            onNext = { confirm = 2 },
            onConfirm = {
                confirm = 0
                runCatching { kept.delete(rep.id) }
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
