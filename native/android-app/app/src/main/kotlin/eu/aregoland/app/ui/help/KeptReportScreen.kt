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
import androidx.compose.runtime.remember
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
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.reasonText
import eu.aregoland.app.ui.theme.Aregoland
import java.text.DateFormat
import java.util.Date

/*
 * A kept report in full (card 0.1.104, the web's SavedReportsTab ReportView;
 * covers 6097o, 6137): who was reported and their AL-ID, from whom, the
 * reporter's AL-ID, the device and app state, when it was saved (to the
 * second), the reasons and the note; „Echtheit"; „Löschen" asks twice;
 * „Zurück". It stays on this device (6137, Vision 1B.2B.3G): no badge, no
 * answer, no send; only its signed fingerprint goes to us (6238). The native report keeps no messages yet (4477u), so the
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

    HelpPageFrame(label(R.string.help__reportViewTitle), onBack, onMenu) {
        if (rep == null) return@HelpPageFrame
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
