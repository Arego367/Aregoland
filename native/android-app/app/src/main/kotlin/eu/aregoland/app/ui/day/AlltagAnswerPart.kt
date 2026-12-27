package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.EventCard
import eu.aregoland.app.day.Sending
import eu.aregoland.app.day.Withdrawn
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * What the appointment card (`AlltagEventPage`) carries of an invitation
 * (4477jj): the banner of a withdrawn one (817h), the row with my answer
 * (0.1.15) and the line with the state of a sending (1834, 0.1.68).
 */

/** The answers of the row in their order, stored word and text. */
private val ANSWERS = listOf(
    "accepted" to R.string.calendar__rsvpAccept,
    "maybe" to R.string.calendar__rsvpMaybe,
    "declined" to R.string.calendar__rsvpDecline,
)

/**
 * „Vom Ersteller gelöscht" / „Du wurdest entfernt" with „Behalten" (it becomes
 * the own appointment; not at a shielded one, which holds nothing to keep) and
 * „Löschen". It stands instead of the answer row. What the store refused is
 * said under the two buttons.
 */
@Composable
internal fun WithdrawnBanner(inv: EventCard.Invitation, title: String, refusal: Refusal, onKeep: () -> Unit, onDelete: () -> Unit) {
    val removed = inv.withdrawn == "removed"
    WithdrawnNotice(
        label(if (removed) R.string.calendar__eventRevokedRemovedTitle else R.string.calendar__eventRevokedDeletedTitle),
        label(if (removed) R.string.calendar__eventRevokedRemovedBody else R.string.calendar__eventRevokedDeletedBody),
        if (inv.canKeep) Choice(label(R.string.calendar__eventRevokedKeep), label(R.string.calendar__eventRevokedKeepAria, title), onKeep) else null,
        Choice(label(R.string.calendar__eventRevokedDelete), label(R.string.calendar__eventRevokedDeleteAria, title), onDelete),
        refusal,
    )
}

/** The same at a withdrawn task (817g) on its card or entry. */
@Composable
internal fun WithdrawnTask(w: Withdrawn, title: String, onKeep: (String) -> Unit, onDelete: (String) -> Unit) = WithdrawnNotice(
    label(if (w.removed) R.string.day__taskRevokedRemovedTitle else R.string.day__taskRevokedDeletedTitle),
    label(if (w.removed) R.string.day__taskRevokedRemovedBody else R.string.day__taskRevokedDeletedBody),
    Choice(label(R.string.day__taskRevokedKeep), label(R.string.day__taskRevokedKeepAria, title)) { onKeep(w.id) },
    Choice(label(R.string.day__taskRevokedDelete), label(R.string.day__taskRevokedDeleteAria, title)) { onDelete(w.id) },
)

/** The same at a withdrawn list (817b), under its name. */
@Composable
internal fun WithdrawnList(w: Withdrawn, title: String, onKeep: (String) -> Unit, onDelete: (String) -> Unit) = WithdrawnNotice(
    label(if (w.removed) R.string.day__listRevokedRemovedTitle else R.string.day__listRevokedDeletedTitle),
    label(if (w.removed) R.string.day__listRevokedRemovedBody else R.string.day__listRevokedDeletedBody),
    Choice(label(R.string.day__listRevokedKeep), label(R.string.day__listRevokedKeepAria, title)) { onKeep(w.id) },
    Choice(label(R.string.day__listRevokedDelete), label(R.string.day__listRevokedDeleteAria, title)) { onDelete(w.id) },
)

/** A button of the notice; [spoken] names the thing too. */
private class Choice(val text: String, val spoken: String, val act: () -> Unit)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WithdrawnNotice(title: String, body: String, keep: Choice?, delete: Choice, refusal: Refusal? = null) {
    val colors = Aregoland.colors
    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.surface2, RoundedCornerShape(12.dp))
            .border(1.dp, colors.line, RoundedCornerShape(12.dp))
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LineGlyph(R.drawable.ic_info, 16.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, label(R.string.common__noticeKindInfo))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(body, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
            FlowRow(
                Modifier.padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (keep != null) {
                    OutlinedButton(onClick = keep.act, modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = keep.spoken }) {
                        Text(keep.text, modifier = Modifier.clearAndSetSemantics {})
                    }
                }
                Button(
                    onClick = delete.act,
                    modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = delete.spoken },
                    colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
                ) { Text(delete.text, modifier = Modifier.clearAndSetSemantics {}) }
            }
            // In the tab itself the card above the bar says it, no line there.
            if (refusal != null) RefusalLine(refusal)
        }
    }
}

/**
 * Zusagen · Vielleicht · Absagen, the stored answer lit; the lit one tapped
 * again sends nothing. Below, one line: „Noch nicht geantwortet" before the
 * first answer, after it the state of the answer's sending — never both. An
 * answer the store refused is said directly under the row; the stored one
 * stays lit.
 */
@Composable
internal fun AnswerPart(inv: EventCard.Invitation, refusal: Refusal, onAnswer: (String) -> Unit, onResend: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val lit = ANSWERS.indexOfFirst { it.first == inv.answer }
        Column {
            EvenSegments(ANSWERS.map { it.second }, lit) { i -> if (i != lit) onAnswer(ANSWERS[i].first) }
            RefusalLine(refusal)
        }
        if (inv.answer == null) {
            Text(label(R.string.calendar__notAnsweredYet), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
        } else if (refusal.reason == null) {
            // It speaks of the stored answer: beside a refused one it would read as if that had been delivered (4477agt).
            inv.sending?.let {
                val word = when (it.state) {
                    DELIVERED -> R.string.calendar__answerDelivered
                    NOT_DELIVERED -> R.string.calendar__answerNotDelivered
                    else -> R.string.calendar__answerInDelivery
                }
                SendingLine(it.state, word, onResend)
            }
        }
    }
}

/** The organizer's one line above the invitees: the state of the invitation, or of the change once each had the first one (2076). */
@Composable
internal fun InvitationSendingLine(s: Sending, onResend: () -> Unit) =
    SendingLine(s.state, invitationWord(s.state, s.change), onResend.takeIf { s.endedInvitees.isNotEmpty() || s.endedRemoved.isNotEmpty() })

/** `INVITATION_WORD`, `CHANGE_WORD`. */
internal fun invitationWord(state: String, change: Boolean): Int = when (state) {
    DELIVERED -> if (change) R.string.calendar__changeDelivered else R.string.calendar__invitationDelivered
    NOT_DELIVERED -> if (change) R.string.calendar__changeNotDelivered else R.string.calendar__invitationNotDelivered
    else -> if (change) R.string.calendar__changeInDelivery else R.string.calendar__invitationInDelivery
}

/** The stock case of 1389: this appointment never left the device. Nothing to send again — a new save does. */
@Composable
internal fun NeverSentLine() = SendingLine(NOT_DELIVERED, R.string.calendar__invitationNeverSent, null)

/** Sign and word, muted; at „nicht zugestellt" the way out below it. */
@Composable
internal fun SendingLine(state: String, word: Int, onResend: (() -> Unit)?) {
    val colors = Aregoland.colors
    val icon = when (state) {
        DELIVERED -> R.drawable.ic_check
        NOT_DELIVERED -> R.drawable.ic_x
        else -> R.drawable.ic_clock
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Glyph(icon, contentDescription = null, tint = colors.textMuted, size = 13.dp)
            Text(label(word), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
        if (state == NOT_DELIVERED && onResend != null) {
            OutlinedButton(onClick = onResend, modifier = Modifier.heightIn(min = 44.dp)) { Text(label(R.string.calendar__resend)) }
        }
    }
}

internal const val DELIVERED = "delivered"
internal const val NOT_DELIVERED = "not-delivered"
