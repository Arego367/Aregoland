@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.house.HouseReport
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.CheckRow
import eu.aregoland.app.ui.people.DangerNotice
import eu.aregoland.app.ui.people.ReportEnd
import eu.aregoland.app.ui.people.SwitchRow
import eu.aregoland.app.ui.people.reasonText
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/*
 * The report window of a house and its public page (card 0.1.104, card 6 6.15
 * „Native", cover 4478eo), the web's PageReportSheet.tsx through the
 * Native-Bausteine mapping: what is reported, the reasons, who gets it, a note,
 * „Für mich speichern". It opens from „Melden" on a found house and from
 * „Jetzt senden …" on a kept report ([HouseReport.Open.again]). A refusal stands
 * under „Meldung senden" and the form stays.
 */

private const val COPYRIGHT = "copyright"

@Composable
internal fun HouseReportSheet(report: HouseReport, open: HouseReport.Open, onClose: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0].toLanguageTag()
    // The same while this window stands: a retry keeps no second copy and gets the ticket that already stands.
    val copyId = remember(open) { UUID.randomUUID().toString() }
    val requestId = remember(open) { OwnSession.newRequestId() }
    var said by remember(open) { mutableStateOf(open.said) }
    var toFounder by remember(open) { mutableStateOf(open.toFounder) }
    var toUs by remember(open) { mutableStateOf(!open.toFounder) }
    var keep by remember(open) { mutableStateOf(!open.again) }
    var sending by remember(open) { mutableStateOf(false) }
    var refused by remember(open) { mutableStateOf<String?>(null) }
    var done by remember(open) { mutableStateOf<HouseReport.Sent.Ok?>(null) }

    fun go(founder: Boolean, us: Boolean, keeps: Boolean) {
        if (sending) return
        sending = true
        refused = null
        scope.launch {
            when (val out = withContext(Dispatchers.IO) { report.send(open, said, founder, us, keeps, copyId, requestId, locale) }) {
                is HouseReport.Sent.Ok -> done = out
                is HouseReport.Sent.Refused -> refused = out.reason
            }
            sending = false
        }
    }

    ModalBottomSheet(
        onDismissRequest = { if (!sending) onClose() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !sending }),
        containerColor = c.surface,
    ) {
        done?.let {
            Done(it, onClose)
            return@ModalBottomSheet
        }
        Head(open, enabled = !sending, onClose)
        HorizontalDivider(color = c.line)
        Column(
            Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            What(open)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = c.textMuted, size = 14.dp)
                Text(label(R.string.pageReport__seenHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
            Reasons(open, said) { said = it }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(label(R.string.pageReport__recipientsLabel), Modifier.semantics { heading() }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                if (open.toFounder) {
                    CheckRow(label(R.string.pageReport__toFounder, open.house), toFounder, label(R.string.pageReport__toFounderHint)) { toFounder = !toFounder }
                }
                CheckRow(label(R.string.pageReport__toUs), toUs, label(R.string.pageReport__toUsHint)) { toUs = !toUs }
            }
            OutlinedTextField(
                value = said.note,
                onValueChange = { said = said.copy(note = it.take(open.noteMax)) },
                label = { Text(label(R.string.chat__report__noteLabel)) },
                minLines = 3,
                modifier = Modifier.fillMaxWidth(),
            )
            if (!open.again) SwitchRow(label(R.string.chat__report__keep), keep, label(R.string.pageReport__keepHint), keeps = true) { keep = !keep }
        }
        HorizontalDivider(color = c.line)
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val nobody = !toFounder && !toUs
            Button(onClick = { go(toFounder, toUs, keep) }, enabled = !sending && !nobody, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_send, contentDescription = null, size = 18.dp)
                Text(label(if (sending) R.string.chat__report__sending else R.string.chat__report__send), Modifier.padding(start = 8.dp))
            }
            if (nobody) Text(label(R.string.pageReport__noRecipient), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            Box(Modifier.refusalInView(refused, standing = true).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                refused?.let { ErrorLine(refusal(it)) }
            }
            if (!open.again) {
                Button(
                    onClick = { go(founder = false, us = false, keeps = true) }, enabled = !sending, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = c.warningSoft, contentColor = c.warning),
                ) {
                    Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.warning, size = 18.dp)
                    Text(label(R.string.chat__report__save), Modifier.padding(start = 8.dp))
                }
            }
            OutlinedButton(onClick = onClose, enabled = !sending, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
        }
    }
}

@Composable
private fun Head(open: HouseReport.Open, enabled: Boolean, onClose: () -> Unit) {
    val c = Aregoland.colors
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(36.dp).background(c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.danger, size = 18.dp)
        }
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Text(label(R.string.pageReport__title), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            Text(
                open.host?.let { label(R.string.pageReport__introFrom, it) } ?: label(R.string.pageReport__introNoPage),
                style = MaterialTheme.typography.bodySmall, color = c.textMuted,
            )
        }
        IconButton(onClick = onClose, enabled = enabled) { Glyph(R.drawable.ic_x, label(R.string.common__cancel), tint = c.textMuted) }
    }
}

/** What is reported: the part, the house and who served it, the page's words. */
@Composable
private fun What(open: HouseReport.Open) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().background(c.surface2, RoundedCornerShape(8.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label(R.string.pageReport__whatLabel), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = c.textMuted)
        Text(
            open.part?.let { label(R.string.pageReport__bereich, pagePartName(it)) } ?: label(R.string.pageReport__wholeHouse),
            style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold,
        )
        Text(
            open.host?.let { label(R.string.pageReport__servedBy, open.house, it) } ?: listOfNotNull(open.house, open.alId).joinToString(" · "),
            style = MaterialTheme.typography.bodySmall, color = c.textMuted,
        )
        val quote = open.quote.replace(Regex("\\s+"), " ").trim()
        if (quote.isNotEmpty()) Text("„$quote“", Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium, maxLines = 6, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun Reasons(open: HouseReport.Open, said: HouseReport.Said, onSaid: (HouseReport.Said) -> Unit) {
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label(R.string.chat__report__reasonsLabel), Modifier.semantics { heading() }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Text(label(R.string.chat__report__reasonsHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        for (r in open.reasons) {
            CheckRow(reasonText(r), r in said.reasons) { onSaid(said.copy(reasons = if (r in said.reasons) said.reasons - r else said.reasons + r)) }
        }
        DangerNotice(said.reasons)
        if (COPYRIGHT in said.reasons) {
            Text(label(R.string.pageReport__copyrightHint), Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            OutlinedTextField(
                value = said.name,
                onValueChange = { onSaid(said.copy(name = it.take(open.nameMax))) },
                label = { Text(label(R.string.pageReport__nameLabel)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            CheckRow(label(R.string.pageReport__goodFaith), said.goodFaith) { onSaid(said.copy(goodFaith = !said.goodFaith)) }
        }
    }
}

@Composable
private fun Done(sent: HouseReport.Sent.Ok, onClose: () -> Unit) {
    val lines = if (sent.founder || sent.us) {
        val who = when {
            sent.founder && sent.us -> R.string.pageReport__whoBoth
            sent.founder -> R.string.pageReport__whoFounder
            else -> R.string.pageReport__whoUs
        }
        listOfNotNull(label(R.string.pageReport__sentTo, label(who)), if (sent.kept) label(R.string.chat__report__sentCopy) else null)
    } else {
        listOf(label(R.string.chat__report__savedWhere), label(R.string.chat__report__savedLock))
    }
    val went = sent.founder || sent.us
    ReportEnd(went, label(if (went) R.string.chat__report__sentTitle else R.string.chat__report__savedTitle), onClose) {
        lines.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center) }
    }
}

@Composable
private fun refusal(reason: String): String = when (reason) {
    "save" -> label(R.string.chat__report__refusalSave)
    "page-limit" -> label(R.string.pageReport__refusalPageLimit)
    "rate-limited" -> label(R.string.help__supportWindowRateLimited)
    "no-session" -> label(R.string.help__supportWindowNoSession)
    else -> label(R.string.chat__report__refusalOffline)
}
