package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TaskSending
import eu.aregoland.app.day.WithdrawnLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * What the creator of a shared task or list sees of it on its way (4477vi,
 * card 0 0.1.68, card 5 5.41): the X at its row, the line on its page, and
 * the struck-through line after deleting it until the withdrawal is over
 * there. Never who, never why.
 */

/** `TaskRowSendingState`: only the X, with „Erneut senden" beside it. */
@Composable
internal fun NotDeliveredLine(s: TaskSending?, title: String, onResend: (TaskSending) -> Unit) {
    if (s?.failed != true) return
    val spoken = label(R.string.day__taskResendAria, title)
    SignRow(R.drawable.ic_x, label(R.string.day__taskNotDelivered), Aregoland.colors.danger, spoken, if (s.resends) ({ onResend(s) }) else null)
}

/** `TaskSendingLine`: above the people on the page of a saved task or [list]; read again when a sending changes and when the clock changes it. */
@Composable
internal fun TaskSendingLine(day: DayView, list: Boolean, id: String) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    var sending by remember(id) { mutableStateOf<TaskSending?>(null) }
    LaunchedEffect(day, list, id, tick) {
        val s = withContext(Dispatchers.Default) { runCatching { day.tasks.signs.onPage(list, id) }.getOrNull() }
        sending = s
        val at = s?.nextChangeAt ?: return@LaunchedEffect
        delay((at - System.currentTimeMillis() + 1).coerceAtLeast(1_000L))
        tick++
    }
    val scope = rememberCoroutineScope()
    sending?.let { s ->
        val again: () -> Unit = { scope.launch(Dispatchers.Default) { runCatching { day.tasks.signs.resend(s.of) } } }
        SendingLine(s.state, invitationWord(s.state, s.change), again.takeIf { s.resends })
    }
}

/** `WithdrawnTaskRow`: no box, no buttons, no page — a withdrawn task can be neither done nor changed. */
@Composable
internal fun WithdrawnTaskRow(w: WithdrawnLine, paint: DayPaint, onResend: (WithdrawnLine) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (w.color != null) Box(Modifier.padding(top = 4.dp).width(4.dp).height(24.dp).background(paintOf(paint, w.color), CircleShape))
        Column(Modifier.weight(1f)) { WithdrawnText(w, FontWeight.Normal, onResend) }
    }
}

/** `WithdrawnListHead`. */
@Composable
internal fun WithdrawnListHead(w: WithdrawnLine, onResend: (WithdrawnLine) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(R.drawable.ic_list_checks, null, tint = Aregoland.colors.warning, size = 18.dp)
        Column(Modifier.weight(1f)) { WithdrawnText(w, FontWeight.SemiBold, onResend) }
    }
}

@Composable
private fun WithdrawnText(w: WithdrawnLine, weight: FontWeight, onResend: (WithdrawnLine) -> Unit) {
    val colors = Aregoland.colors
    Text(
        w.title,
        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = weight, textDecoration = TextDecoration.LineThrough),
        color = colors.text,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
    SignRow(
        if (w.failed) R.drawable.ic_x else R.drawable.ic_clock,
        label(if (w.failed) R.string.day__withdrawalNotDelivered else R.string.day__withdrawalInDelivery),
        colors.textMuted,
        label(R.string.day__taskResendAria, w.title),
        if (w.failed && w.resends) ({ onResend(w) }) else null,
    )
}

/** Sign and word, the button beside them; [spoken] names it with what it sends. */
@Composable
private fun SignRow(icon: Int, word: String, ink: Color, spoken: String, onResend: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Glyph(icon, null, tint = ink, size = 13.dp)
            Text(word, style = MaterialTheme.typography.bodySmall, color = ink)
        }
        if (onResend != null) {
            OutlinedButton(onClick = onResend, modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = spoken }) {
                Text(label(R.string.calendar__resend), modifier = Modifier.clearAndSetSemantics {})
            }
        }
    }
}
