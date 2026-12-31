@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „<Vorname> melden" from the contact detail (card 4 4.140, cover 4477bv;
 * card 0.1.104) — the web's ReportSheet.tsx for a person, drawn through the
 * Native-Bausteine mapping as a bottom sheet, in the designer's order 6137v.
 * REPORTING STAYS WITH YOU (6137, Vision 1B.2B.3G): nothing of a report goes
 * to Aregoland; „Meldung speichern" keeps it on this device only
 * ([eu.aregoland.app.help.ReportKeep]).
 * It opens quick: title, „Für dich gespeichert, zum Beispiel für die
 * Polizei. Aregoland und <Vorname> erfahren nichts davon.", „Bearbeiten"
 * above „Meldung speichern", both full width. „Bearbeiten" opens the full
 * form: the reasons as 0.1.38 square-check rows (several at once, the danger
 * notice in a polite live region once „Drohung oder Gefahr" is ticked), the
 * note (the core's length) and „<Vorname> auch blockieren" when the person
 * is not blocked. The native app has no chat to choose messages from yet
 * (4477u). After saving: „Gespeichert, nur bei dir" with where it lies, that
 * the app asks for the PIN when a lock stands, „ist blockiert" when it
 * blocked, „Fertig". „Als Datei teilen" joins once the native app can build
 * the files (the web's report-share.ts). A refusal stands above „Meldung
 * speichern" in an assertive live region; the form stays. The X closes.
 */

/** The sheet's state: which view, what is chosen, a save under way or done, a refusal. */
data class ReportState(
    val open: Boolean = false,
    val full: Boolean = false,
    val reasons: Set<String> = emptySet(),
    val note: String = "",
    val block: Boolean = false,
    val saving: Boolean = false,
    /** The last save was refused (the store took nothing); the form stays. */
    val refused: Boolean = false,
    /** The copy kept by an earlier try of this report (none kept twice). */
    val keptId: String? = null,
    /** Saved: whether it blocked too; null while the form stands. */
    val savedBlocked: Boolean? = null,
)

@Composable
fun ReportSheet(
    name: String,
    reasons: List<String>,
    noteMax: Int,
    canBlock: Boolean,
    state: ReportState,
    onChange: (ReportState) -> Unit,
    onSave: () -> Unit,
    onFinish: () -> Unit,
    /** A lock stands in front of the kept reports (the saved view says the app will ask for it). */
    locked: Boolean = false,
) {
    val c = Aregoland.colors
    val first = name.split(' ').first()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !state.saving })
    ModalBottomSheet(
        onDismissRequest = { if (!state.saving) onFinish() },
        sheetState = sheet,
        containerColor = c.surface,
    ) {
        val savedBlocked = state.savedBlocked
        if (savedBlocked != null) {
            Saved(name, savedBlocked, locked, onFinish)
            return@ModalBottomSheet
        }
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, bottom = 12.dp), verticalAlignment = Alignment.Top) {
            Box(Modifier.size(36.dp).background(c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.danger, size = 18.dp)
            }
            Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                Text(
                    label(R.string.chat__report__titlePerson, name),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    if (state.full) label(R.string.chat__report__intro, first) else label(R.string.chat__report__introQuick, first),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.textMuted,
                )
            }
            IconButton(onClick = onFinish, enabled = !state.saving) {
                Glyph(R.drawable.ic_x, label(R.string.common__cancel), tint = c.textMuted)
            }
        }
        HorizontalDivider(color = c.line)
        if (state.full) {
            Form(first, reasons, noteMax, canBlock, state, onChange, Modifier.weight(1f, fill = false))
            HorizontalDivider(color = c.line)
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.refusalInView(state.refused.takeIf { it }, standing = true).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                if (state.refused) ErrorLine(label(R.string.chat__report__refusalSave))
            }
            if (!state.full) {
                val editLabel = label(R.string.chat__report__edit)
                OutlinedButton(
                    onClick = { onChange(state.copy(full = true)) },
                    enabled = !state.saving,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { contentDescription = editLabel },
                    border = BorderStroke(1.dp, c.line),
                ) {
                    Glyph(R.drawable.ic_pencil, contentDescription = null, tint = c.text, size = 16.dp)
                    Text(label(R.string.chat__report__editShort), color = c.text, modifier = Modifier.padding(start = 8.dp))
                }
            }
            Button(onClick = onSave, enabled = !state.saving, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_lock, contentDescription = null, size = 18.dp)
                Text(label(R.string.chat__report__save), modifier = Modifier.padding(start = 8.dp))
            }
        }
    }
}

/** The full form: the reasons with the danger notice, the note, the block switch. */
@Composable
private fun Form(
    first: String,
    reasons: List<String>,
    noteMax: Int,
    canBlock: Boolean,
    state: ReportState,
    onChange: (ReportState) -> Unit,
    modifier: Modifier,
) {
    val c = Aregoland.colors
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row {
                Text(label(R.string.chat__report__reasonsLabel), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                Text(" " + label(R.string.chat__report__reasonsHint), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
            for (r in reasons) {
                CheckRow(reasonText(r), r in state.reasons) {
                    onChange(state.copy(reasons = if (r in state.reasons) state.reasons - r else state.reasons + r))
                }
            }
            DangerNotice(state.reasons)
        }
        OutlinedTextField(
            value = state.note,
            onValueChange = { v -> onChange(state.copy(note = if (noteMax > 0) v.take(noteMax) else v)) },
            label = { Text(label(R.string.chat__report__noteLabel)) },
            minLines = 3,
            modifier = Modifier.fillMaxWidth(),
        )
        if (canBlock) SwitchRow(label(R.string.chat__report__alsoBlock, first), state.block) { onChange(state.copy(block = !state.block)) }
    }
}

/** Said at once where „Drohung oder Gefahr" is among the [reasons]. */
@Composable
internal fun DangerNotice(reasons: Set<String>) {
    val c = Aregoland.colors
    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (THREAT in reasons) {
            Row(
                Modifier.fillMaxWidth().padding(top = 6.dp).background(c.warningSoft, RoundedCornerShape(12.dp))
                    .border(1.dp, c.warning.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = c.warning, size = 16.dp)
                Column {
                    Text(label(R.string.chat__report__dangerTitle), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold)
                    Text(label(R.string.chat__report__dangerBody), style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
    }
}

/** A 0.1.38 row: the whole row taps, the square check at the end (several at once). */
@Composable
internal fun CheckRow(text: String, on: Boolean, hint: String? = null, onToggle: () -> Unit) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp)
            .background(if (on) c.accentSoft else c.surface, RoundedCornerShape(8.dp))
            .border(1.dp, if (on) c.accent.copy(alpha = 0.4f) else c.line, RoundedCornerShape(8.dp))
            .clickable(role = Role.Checkbox, onClick = onToggle)
            .semantics { toggleableState = ToggleableState(on) }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(text, style = MaterialTheme.typography.bodyMedium)
            if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Box(
            Modifier.padding(start = 8.dp).size(20.dp).background(if (on) c.accent else c.surface, RoundedCornerShape(6.dp))
                .border(1.dp, if (on) c.accent else c.lineStrong, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (on) Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accentFg, size = 14.dp)
        }
    }
}

/** The web's ReportSwitchRow: „<Vorname> auch blockieren" with the danger tile and the Ban glyph; [keeps] = „Für mich speichern", the warning tile and the lock. */
@Composable
internal fun SwitchRow(text: String, on: Boolean, hint: String? = null, keeps: Boolean = false, onToggle: () -> Unit) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .background(c.surface, RoundedCornerShape(12.dp)).border(1.dp, c.line, RoundedCornerShape(12.dp))
            .clickable(role = Role.Switch, onClick = onToggle)
            .semantics { toggleableState = ToggleableState(on) }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(36.dp).background(if (keeps) c.warningSoft else c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
            Glyph(if (keeps) R.drawable.ic_lock else R.drawable.ic_ban, contentDescription = null, tint = if (keeps) c.warning else c.danger, size = 18.dp)
        }
        Column(Modifier.weight(1f)) {
            Text(text, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Switch(checked = on, onCheckedChange = null)
    }
}

/** „Gespeichert, nur bei dir" with where it lies, the lock line when one stands, the block said, „Fertig". */
@Composable
private fun Saved(name: String, blocked: Boolean, locked: Boolean, onFinish: () -> Unit) {
    val muted = Aregoland.colors.textMuted
    ReportEnd(sent = false, label(R.string.chat__report__savedTitle), onFinish) {
        Text(label(R.string.chat__report__savedWhereAmend), style = MaterialTheme.typography.bodyMedium, color = muted, textAlign = TextAlign.Center)
        if (locked) Text(label(R.string.chat__report__savedLock), style = MaterialTheme.typography.bodyMedium, color = muted, textAlign = TextAlign.Center)
        if (blocked) Text(label(R.string.chat__report__sentBlocked, name), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
    }
}

/** How a report window ends: kept (the lock) or [sent] (the check), what became of it, „Fertig". */
@Composable
internal fun ReportEnd(sent: Boolean, title: String, onFinish: () -> Unit, lines: @Composable () -> Unit) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 24.dp).navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(56.dp).background(if (sent) c.safeSoft else c.warningSoft, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(if (sent) R.drawable.ic_circle_check else R.drawable.ic_lock, contentDescription = null, tint = if (sent) c.safe else c.warning, size = 28.dp)
        }
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        lines()
        Button(onClick = onFinish, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(top = 8.dp), colors = ButtonDefaults.buttonColors()) {
            Text(label(R.string.chat__report__done))
        }
    }
}

/** A reason's words (`chat.report.reason.<r>`); one the app does not know yet shows as it is. */
@Composable
internal fun reasonText(r: String): String = when (r) {
    "insult" -> label(R.string.chat__report__reason__insult)
    "spam" -> label(R.string.chat__report__reason__spam)
    "inappropriate" -> label(R.string.chat__report__reason__inappropriate)
    "threat" -> label(R.string.chat__report__reason__threat)
    "mobbing" -> label(R.string.chat__report__reason__mobbing)
    "other" -> label(R.string.chat__report__reason__other)
    "copyright" -> label(R.string.pageReport__reasonCopyright)
    else -> r
}

private const val THREAT = "threat"
