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
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „<Vorname> melden" from the contact detail (card 4 4.140, cover 4477bv) —
 * the web's ReportSheet.tsx for a person, drawn through the Native-Bausteine
 * mapping as a bottom sheet. It opens quick (title, „Geht direkt an das
 * Aregoland-Team …", „Meldung senden" with the pencil into the full form,
 * „Abbrechen"); the full form says what reaches us („Keine Nachricht geht an
 * uns …" — the native app has no chat to choose from yet, 4477u), the reasons
 * as 0.1.38 square-check rows (several at once, the danger notice in a polite
 * live region once „Drohung oder Gefahr" is ticked), the note (the core's
 * length) and „<Vorname> auch blockieren" when the person is not blocked.
 * After a send that took: „Danke. Deine Meldung ist bei uns." with where the
 * answer will be, „ist blockiert" when it blocked, „Fertig". A refusal stands
 * under the send button in an assertive live region; the form stays.
 * Not yet: „Für mich speichern", „Meldung speichern" and the report settings
 * (4477bw). The send is [eu.aregoland.app.people.ReportSend], i.e. the core's.
 */

/** The sheet's state: which view, what is chosen, a send under way or done, a refusal. */
data class ReportState(
    val open: Boolean = false,
    val full: Boolean = false,
    val reasons: Set<String> = emptySet(),
    val note: String = "",
    val block: Boolean = false,
    val sending: Boolean = false,
    /** The refusal's reason while the form stands; null without one. */
    val refused: String? = null,
    /** Sent: whether it blocked too. */
    val sentBlocked: Boolean? = null,
    /**
     * The support request id of the last send and the content it was for
     * (6095): a retry of the same reasons and note keeps the id, so the
     * server gives the ticket that already stands; changed content gets a new one.
     */
    val request: Pair<String, String>? = null,
) {
    /** What the server sees of this report: the reasons and the note (the block switch stays here). */
    fun contentKey(): String = reasons.sorted().joinToString(",") + "\n" + note

    /** The request id for a send of this content: the last one when the content is the same, else [fresh]. */
    fun requestFor(fresh: () -> String): Pair<String, String> =
        request?.takeIf { it.first == contentKey() } ?: (contentKey() to fresh())
}

@Composable
fun ReportSheet(
    name: String,
    reasons: List<String>,
    noteMax: Int,
    canBlock: Boolean,
    state: ReportState,
    onChange: (ReportState) -> Unit,
    onSend: () -> Unit,
    onFinish: () -> Unit,
) {
    val c = Aregoland.colors
    val first = name.split(' ').first()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !state.sending })
    ModalBottomSheet(
        onDismissRequest = { if (!state.sending) onFinish() },
        sheetState = sheet,
        containerColor = c.surface,
    ) {
        val blocked = state.sentBlocked
        if (blocked != null) {
            Sent(name, first, blocked, onFinish)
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
            IconButton(onClick = onFinish, enabled = !state.sending) {
                Glyph(R.drawable.ic_x, label(R.string.common__cancel), tint = c.textMuted)
            }
        }
        HorizontalDivider(color = c.line)
        if (state.full) {
            Form(first, reasons, noteMax, canBlock, state, onChange, Modifier.weight(1f, fill = false))
            HorizontalDivider(color = c.line)
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onSend, enabled = !state.sending, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_send, contentDescription = null, size = 18.dp)
                    Text(
                        if (state.sending) label(R.string.chat__report__sending) else label(R.string.chat__report__send),
                        modifier = Modifier.padding(start = 8.dp),
                    )
                }
                if (!state.full) {
                    OutlinedButton(
                        onClick = { onChange(state.copy(full = true)) },
                        enabled = !state.sending,
                        modifier = Modifier.size(48.dp),
                        contentPadding = androidx.compose.foundation.layout.PaddingValues(0.dp),
                        border = BorderStroke(1.dp, c.line),
                    ) {
                        Glyph(R.drawable.ic_pencil, label(R.string.chat__report__edit), tint = c.text, size = 18.dp)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                state.refused?.let { Text(refusalText(it), color = c.danger, style = MaterialTheme.typography.bodySmall) }
            }
            OutlinedButton(
                onClick = { if (state.full) onChange(state.copy(full = false)) else onFinish() },
                enabled = !state.sending,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                border = BorderStroke(1.dp, c.line),
            ) { Text(label(R.string.common__cancel), color = c.text) }
        }
    }
}

/** The full form: what reaches us, the reasons with the danger notice, the note, the block switch. */
@Composable
private fun Form(first: String, reasons: List<String>, noteMax: Int, canBlock: Boolean, state: ReportState, onChange: (ReportState) -> Unit, modifier: Modifier) {
    val c = Aregoland.colors
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = c.textMuted, size = 14.dp, modifier = Modifier.padding(top = 2.dp))
            Text(label(R.string.chat__report__readableNone), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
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
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                if (THREAT in state.reasons) {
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

/** A 0.1.38 row: the whole row taps, the square check at the end (several at once). */
@Composable
private fun CheckRow(text: String, on: Boolean, onToggle: () -> Unit) {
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
        Text(text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Box(
            Modifier.size(20.dp).background(if (on) c.accent else c.surface, RoundedCornerShape(6.dp))
                .border(1.dp, if (on) c.accent else c.lineStrong, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (on) Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accentFg, size = 14.dp)
        }
    }
}

/** „<Vorname> auch blockieren": the web's ReportSwitchRow, danger tile with the Ban glyph. */
@Composable
private fun SwitchRow(text: String, on: Boolean, onToggle: () -> Unit) {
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
        Box(Modifier.size(36.dp).background(c.dangerSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_ban, contentDescription = null, tint = c.danger, size = 18.dp)
        }
        Text(text, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
        Switch(checked = on, onCheckedChange = null)
    }
}

/** „Danke. Deine Meldung ist bei uns." with where the answer comes, the block said, „Fertig". */
@Composable
private fun Sent(name: String, first: String, blocked: Boolean, onFinish: () -> Unit) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 24.dp).navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(56.dp).background(c.safeSoft, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_circle_check, contentDescription = null, tint = c.safe, size = 30.dp)
        }
        Text(
            label(R.string.chat__report__sentTitle),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(label(R.string.chat__report__sentBody, first), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        Text(label(R.string.chat__report__sentWhere), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        if (blocked) Text(label(R.string.chat__report__sentBlocked, name), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
        Button(onClick = onFinish, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(top = 8.dp), colors = ButtonDefaults.buttonColors()) {
            Text(label(R.string.chat__report__done))
        }
    }
}

/** The web's `refusalText`: what a refused send says. */
@Composable
internal fun refusalText(reason: String): String = when (reason) {
    "too-large" -> label(R.string.chat__report__refusalTooLarge)
    "too-long" -> label(R.string.chat__report__refusalTooLong)
    "rate-limited" -> label(R.string.help__supportWindowRateLimited)
    "no-session" -> label(R.string.help__supportWindowNoSession)
    else -> label(R.string.chat__report__refusalOffline)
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
    else -> r
}

private const val THREAT = "threat"
