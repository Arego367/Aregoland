package eu.aregoland.app.ui.day

import android.icu.text.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayEntry
import eu.aregoland.app.day.WithdrawnEvent
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The Nachklang of a deleted appointment (4477jk, 2076, card 0 0.1.68): its
 * row in the card „Termine" of „Tag" and the card a tap on it opens — in
 * Monat, Woche and Tag. Never who, never why.
 */

/** `WithdrawnEventRow`: struck through, its time and how far the cancellation is. */
@Composable
internal fun WithdrawnEventRow(entry: DayEntry) {
    val colors = Aregoland.colors
    val ev = entry.event
    val title = ev.optString("title")
    val state = ev.member("withdrawal") as? String ?: return
    val time = if (ev.optString("duration") == "allday") label(R.string.day__allDay) else ev.optString("startTime")
    val spoken = label(if (state == NOT_DELIVERED) R.string.calendar__withdrawnPillNotDelivered else R.string.calendar__withdrawnPillInDelivery, title) + ", $time"
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).then(openTap(entry))
            .padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            title,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold, textDecoration = TextDecoration.LineThrough),
            color = colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            time,
            style = MaterialTheme.typography.bodySmall,
            color = colors.textMuted,
        )
        SendingLine(state, cancelWord(state), null)
    }
}

/** `WithdrawnEventModal`: title, day and time, one line; „Erneut senden" where the trying ended. No edit, no way back. */
@Composable
internal fun WithdrawnEventDialog(event: WithdrawnEvent, onResend: () -> Unit, onClose: () -> Unit) {
    val day = dayText(event.date, DateFormat.YEAR_MONTH_DAY, appFormatLocale())
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(event.title, style = MaterialTheme.typography.titleLarge.copy(textDecoration = TextDecoration.LineThrough)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    if (event.allDay) day else "$day | ${label(R.string.calendar__atTime, event.startTime)}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Aregoland.colors.textMuted,
                )
                SendingLine(event.state, cancelWord(event.state), onResend.takeIf { event.resends })
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text(label(R.string.common__close)) } },
    )
}

private fun cancelWord(state: String): Int = if (state == NOT_DELIVERED) R.string.calendar__cancelNotDelivered else R.string.calendar__cancelInDelivery
