@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.EventCard
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import java.util.Locale
import kotlinx.coroutines.launch

/*
 * The appointment card (card 5 5.25, `EventDetailModal`; a page of its own
 * since 5812, 0.1.124), native 4477hc: the one header with the appointment's
 * name (back closes), under the heading „Termin" one card — the colour bar,
 * „Nur als „belegt“ gezeigt" for a shielded one, the date (with „um … Uhr"),
 * the time window or „Ganztägig", a span's days and its sentence (5.4.4), the
 * reminder, the label, the repeat, „Von dir gestellt" (5.66), then the place
 * and the note each in their own part —, and under „Eingeladene" every
 * invitee with a dot and the state of their answer (none where the stock
 * case of 1389 never sent the invitation). Everything read from the core
 * ([eu.aregoland.app.day.DayView.card]).
 *
 * The bottom bar holds „Löschen" (4477mk: asked twice in the bar itself,
 * `PageDeleteQuestion` — at a series the scope „Nur diesen Termin" /
 * „Diesen und alle zukünftigen" / „Alle Termine der Serie" in stage 1, stage
 * 2 says what is gone after) and „Bearbeiten" (4477jt, the form).
 *
 * „Duplizieren" (4477ml) beside „Löschen" opens the form with a copy.
 *
 * At a span's tapped day the bar adds „Diesen Tag ausfallen lassen" and the
 * card shows the span's skipped days as restore chips (4477mm, 5.4.4).
 *
 * A received invitation (4477jj, `AlltagAnswerPart.kt`) has „Deine Antwort"
 * at the end, or the banner of a withdrawn one on top; at an own appointment
 * the state of my invitation stands above the invitees.
 */
@Composable
fun AlltagEventPage(
    day: DayView,
    card: EventCard,
    paint: DayPaint,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onEdit: (() -> Unit)? = null,
    /** Closes the page itself once it is stored; false where the store refused. */
    onDelete: (suspend (scope: String?) -> Boolean)? = null,
    onDuplicate: (() -> Unit)? = null,
    /** As [onDelete]. */
    onSkipDay: (suspend (date: String) -> Boolean)? = null,
    /** False where the store refused; the page stays either way. */
    onRestoreDay: (suspend (date: String) -> Boolean)? = null,
    /** As [onRestoreDay]. */
    onAnswer: suspend (status: String) -> Boolean = { true },
    /** As [onDelete]. */
    onKeep: suspend () -> Boolean = { true },
    /** As [onDelete]. */
    onDeleteWithdrawn: suspend () -> Boolean = { true },
    onResend: () -> Unit = {},
) {
    val colors = Aregoland.colors
    val ev = card.event
    // A series asks for the scope (also at its first occurrence, 2944b #4); „one" preselected (3276).
    val series = (ev.member("rrule") as? String).orEmpty().isNotEmpty()
    var asking by rememberSaveable { mutableStateOf(false) }
    // What the store refused is said at the pressed button; the page and its question stay (4477afu).
    val refusal = rememberRefusal(day)
    val restoring = rememberRefusal(day)
    val answering = rememberRefusal(day)
    val withdrawing = rememberRefusal(day)
    val work = rememberCoroutineScope()
    var writing by remember { mutableStateOf(false) }
    fun ask(open: Boolean) {
        asking = open
        refusal.clear()
    }
    // One at a time keeps their order.
    fun store(at: Refusal = refusal, change: suspend () -> Boolean) {
        if (writing) return
        writing = true
        work.launch {
            if (change()) at.clear() else at.tell(day)
            writing = false
        }
    }
    if (asking) BackHandler { ask(false) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(ev.optString("title")) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            // The bottom bar (0.1.124), only at the own appointment: Löschen ·
            // Duplizieren side by side; „Bearbeiten" the main action, full width, last.
            if (onEdit != null) {
                PageBar {
                    Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (asking && onDelete != null) {
                            DeleteQuestion(ev.optString("title"), series, refusal, onCancel = { ask(false) }, onConfirm = { scope ->
                                store { onDelete(if (series) scope else null) }
                            })
                        } else {
                            // „Diesen Tag ausfallen lassen" (5.4.4) only at a span's tapped day that may go.
                            if (card.canSkip && onSkipDay != null) {
                                Column {
                                    OutlinedButton(onClick = { store { onSkipDay(card.date) } }, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)) {
                                        Glyph(R.drawable.ic_calendar_x_2, null, size = 16.dp)
                                        ButtonLabel(label(R.string.calendar__skipDay), afterGlyph = 4.dp)
                                    }
                                    RefusalLine(refusal)
                                }
                            }
                            ActionRow {
                                if (onDelete != null) {
                                    OutlinedButton(
                                        onClick = { ask(true) },
                                        modifier = Modifier.heightIn(min = 44.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                    ) {
                                        Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                        ButtonLabel(label(R.string.common__delete), afterGlyph = 4.dp)
                                    }
                                }
                                if (onDuplicate != null) {
                                    OutlinedButton(onClick = onDuplicate, modifier = Modifier.heightIn(min = 44.dp)) {
                                        Glyph(R.drawable.ic_copy, null, size = 16.dp)
                                        ButtonLabel(label(R.string.calendar__duplicate), afterGlyph = 4.dp)
                                    }
                                }
                            }
                            Button(onClick = onEdit, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                Glyph(R.drawable.ic_pencil, null, size = 16.dp)
                                ButtonLabel(label(R.string.common__edit), afterGlyph = 4.dp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                val invitation = card.invitation
                if (invitation?.withdrawn != null) {
                    WithdrawnBanner(invitation, ev.optString("title"), withdrawing, onKeep = { store(withdrawing, onKeep) }, onDelete = { store(withdrawing, onDeleteWithdrawn) })
                }
                Section(label(R.string.calendar__detailCardEvent)) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ColourBar(ev.member("color"), paint)
                        if (ev.member("shielded") == true) {
                            val (violet, _) = colors.tone(AccentTone.VIOLET)
                            Line(R.drawable.ic_eye_off, label(R.string.calendar__shieldedBadge), tint = violet, textColor = violet)
                        }
                        Muted(dateLine(card))
                        Line(R.drawable.ic_clock, timeLine(ev))
                        spanRange(card)?.let { Line(R.drawable.ic_calendar_range, it) }
                        spanHint(card)?.let { Muted(it, small = true) }
                        card.reminder?.let { Muted(label(R.string.calendar__reminderLabel, reminderText(it))) }
                        (ev.member("label") as? String)?.takeIf { it.isNotEmpty() }?.let { Line(R.drawable.ic_tag, it) }
                        if (card.recur.isNotEmpty()) Line(R.drawable.ic_repeat, recurText(card.recur))
                        // The skipped days of a span (5.4.4): taking one back stands here — reachable from any other day of it.
                        if (card.skippedDays.isNotEmpty() && onRestoreDay != null) {
                            Column {
                                RestoreChips(card.skippedDays) { d -> store(restoring) { onRestoreDay(d) } }
                                RefusalLine(restoring)
                            }
                        }
                        if (ev.member("organizerAttending") == false) Line(R.drawable.ic_corner_down_right, label(R.string.calendar__eventAssignedByMe))
                    }
                    (ev.member("address") as? String)?.takeIf { it.isNotEmpty() }?.let { place ->
                        HorizontalDivider(color = colors.line)
                        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("📍", style = MaterialTheme.typography.bodyMedium)
                            Text(place, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
                        }
                    }
                    (ev.member("note") as? String)?.takeIf { it.isNotEmpty() }?.let { note ->
                        HorizontalDivider(color = colors.line)
                        Text(note, modifier = Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
                    }
                }
                if (card.invitees.isNotEmpty()) {
                    Section(label(R.string.calendar__invitees)) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            if (card.withheld) NeverSentLine() else card.sending?.let { InvitationSendingLine(it, onResend) }
                            card.invitees.forEach { inv -> InviteeRow(inv, card.withheld) }
                        }
                    }
                }
                if (invitation?.asks == true) {
                    Section(label(R.string.calendar__yourResponse)) { AnswerPart(invitation, answering, onAnswer = { status -> store(answering) { onAnswer(status) } }, onResend) }
                }
            }
        }
    }
}

/** The delete of an appointment ([PageDeleteQuestion]): at a series the scope (smallest preselected), and what is gone after it. */
@Composable
private fun DeleteQuestion(title: String, series: Boolean, refusal: Refusal, onCancel: () -> Unit, onConfirm: (String) -> Unit) {
    val colors = Aregoland.colors
    var scope by rememberSaveable { mutableStateOf("one") }
    PageDeleteQuestion(
        question = label(R.string.calendar__deleteTitle, title),
        final = label(
            when {
                !series -> R.string.calendar__deleteFinalOne
                scope == "future" -> R.string.calendar__deleteFinalFuture
                scope == "all" -> R.string.calendar__deleteFinalAll
                else -> R.string.calendar__deleteFinalOne
            },
        ),
        refusal = refusal,
        onCancel = onCancel,
        onConfirm = { onConfirm(scope) },
    ) {
        if (series) {
            Column(Modifier.selectableGroup()) {
                Text(label(R.string.calendar__recurDeletePrompt), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
                listOf("one" to R.string.calendar__recurScopeOne, "future" to R.string.calendar__recurScopeFuture, "all" to R.string.calendar__recurScopeAll)
                    .forEach { (value, text) ->
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 44.dp)
                                .selectable(selected = scope == value, role = Role.RadioButton) { scope = value }
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = scope == value, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = colors.accent))
                            Text(label(text), modifier = Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium, color = colors.text)
                        }
                    }
            }
        }
    }
}

/**
 * `PageDeleteQuestion` (0.1.8, 0.1.124): the delete asked twice in the page's
 * bar. Stage 1 the line [question], a [choice] to make first, „Abbrechen" and
 * the red „Löschen"; stage 2 „Bist du sicher?", what is gone after ([final]),
 * the red „Ja, löschen" and the safe „Abbrechen", which takes the focus.
 * Stage 2 is read out. What the store refused ([refusal]) stands directly under
 * „Ja, löschen", the question stays. On a page with several bins [about] names the one asked
 * for: another one starts at stage 1.
 */
@Composable
internal fun PageDeleteQuestion(question: String, final: String, refusal: Refusal, onCancel: () -> Unit, onConfirm: () -> Unit, about: String = "", choice: @Composable () -> Unit = {}) {
    val colors = Aregoland.colors
    var stage by rememberSaveable(about) { mutableStateOf(1) }
    val safeFocus = remember { FocusRequester() }
    val full = Modifier.fillMaxWidth().heightIn(min = 44.dp)
    val danger = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg)
    if (stage == 1) {
        Text(question, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = colors.text)
        choice()
        Button(onClick = onCancel, modifier = full, colors = ButtonDefaults.buttonColors(containerColor = colors.surface2, contentColor = colors.text)) {
            ButtonLabel(label(R.string.common__cancel))
        }
        Button(onClick = { stage = 2 }, modifier = full, colors = danger) {
            Glyph(R.drawable.ic_trash_2, null, size = 16.dp)
            ButtonLabel(label(R.string.common__delete), afterGlyph = 4.dp)
        }
    } else {
        val sure = label(R.string.common__confirmSureTitle)
        Column(Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
            Text(sure, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = colors.text)
            Text(final, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
        }
        Column {
            Button(onClick = onConfirm, modifier = full, colors = danger) {
                Glyph(R.drawable.ic_trash_2, null, size = 16.dp)
                ButtonLabel(label(R.string.common__confirmYesDelete), afterGlyph = 4.dp)
            }
            RefusalLine(refusal)
        }
        Button(
            onClick = onCancel,
            modifier = full.focusRequester(safeFocus),
            colors = ButtonDefaults.buttonColors(containerColor = colors.safe, contentColor = colors.safeFg),
        ) {
            Glyph(R.drawable.ic_undo_2, null, size = 16.dp)
            ButtonLabel(label(R.string.common__cancel), afterGlyph = 4.dp)
        }
        LaunchedEffect(Unit) { runCatching { safeFocus.requestFocus() } }
    }
}

/** The skipped days as chips, struck through with the undo glyph; a tap takes the day back („<Tag> wieder aufnehmen"). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RestoreChips(days: List<String>, onRestore: (String) -> Unit) {
    val colors = Aregoland.colors
    val months = stringArrayResource(R.array.calendar__months)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // Level with the first row of chips.
        Box(Modifier.height(44.dp), contentAlignment = Alignment.Center) { Glyph(R.drawable.ic_calendar_x_2, null, tint = colors.textMuted, size = glyphSize(14.sp)) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            days.forEach { d ->
                val shown = dayMonth(d, months)
                val name = label(R.string.calendar__restoreDay, shown)
                Row(
                    Modifier
                        .heightIn(min = 44.dp)
                        .background(colors.surface2, RoundedCornerShape(12.dp))
                        .clickable(role = Role.Button, onClickLabel = name) { onRestore(d) }
                        .semantics(mergeDescendants = true) { contentDescription = name }
                        .padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(shown, style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.LineThrough), color = colors.text)
                    Glyph(R.drawable.ic_rotate_ccw, null, tint = colors.text, size = 12.dp)
                }
            }
        }
    }
}

/** A heading over a card (`heading` + `card` of the page pattern). */
@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    Column {
        Text(
            title.uppercase(),
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = colors.textMuted,
        )
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.surface, RoundedCornerShape(16.dp))
                .border(1.dp, colors.line, RoundedCornerShape(16.dp)),
        ) { content() }
    }
}

/** The colour bar: the appointment's colour (a tone's solid, a free colour itself). */
@Composable
private fun ColourBar(stored: Any?, paint: DayPaint) {
    val colors = Aregoland.colors
    val p = remember(stored) { paint.of(stored) }
    val c = when (p) {
        is DayPaint.Paint.Tone -> colors.solid(toneOf(p.tone))
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb)
    }
    Box(Modifier.fillMaxWidth().height(6.dp).background(c, CircleShape))
}

@Composable
private fun Line(icon: Int, text: String, tint: Color = Aregoland.colors.textMuted, textColor: Color = Aregoland.colors.textMuted) {
    SignLine(icon, 14.sp, MaterialTheme.typography.bodyMedium, tint, 8.dp) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = textColor)
    }
}

@Composable
private fun Muted(text: String, small: Boolean = false) {
    Text(
        text,
        style = if (small) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium,
        color = Aregoland.colors.textMuted,
    )
}

/** An invitee: the dot in the colour of their answer, the name, the answer (left out where nothing was sent, 1389). */
@Composable
private fun InviteeRow(inv: EventCard.Invitee, withheld: Boolean) {
    val colors = Aregoland.colors
    val dot = when (inv.status) {
        "accepted" -> colors.accent
        "declined" -> colors.danger
        "maybe" -> colors.warning
        else -> colors.surface2
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(8.dp).background(dot, CircleShape))
        Text(inv.name, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
        if (!withheld) {
            val status = when (inv.status) {
                "accepted" -> R.string.calendar__rsvpAccepted
                "declined" -> R.string.calendar__rsvpDeclined
                "maybe" -> R.string.calendar__rsvpMaybe
                else -> R.string.calendar__rsvpPending
            }
            Text(label(status), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
    }
}

/* ------------------------------------------------------------- the texts */

/** „18. November 2026 | 10:00 Uhr" — the tapped day (`d. <Monat> yyyy`), the start for a timed one. */
@Composable
private fun dateLine(card: EventCard): String {
    val months = stringArrayResource(R.array.calendar__months)
    val (y, m, d) = card.date.split("-").map { it.toIntOrNull() ?: 0 } + listOf(0, 0, 0)
    val base = "$d. ${months.getOrElse(m - 1) { "" }} $y"
    val ev = card.event
    return if (ev.optString("duration") == "allday") base else "$base | ${label(R.string.calendar__atTime, ev.optString("startTime"))}"
}

/** „Ganztägig" or „10:00 – 11:00", the end the next morning's time when the window runs past midnight. */
@Composable
private fun timeLine(ev: org.json.JSONObject): String {
    if (ev.optString("duration") == "allday") return label(R.string.calendar__allDay)
    val start = ev.optString("startTime")
    val total = minutesOf(start) + maxOf(0, durationOf(ev))
    val end = if (total > DAY_MIN) total - DAY_MIN else total
    return "$start – ${hhmm(end)}"
}

/** „Mehrtägig: 3. August bis 5. August (3 Tage)" / „Durchgehend: …" — only over several days. */
@Composable
private fun spanRange(card: EventCard): String? {
    val s = card.span ?: return null
    val days = s.optInt("dayCount", 1)
    if (days <= 1) return null
    val months = stringArrayResource(R.array.calendar__months)
    val from = dayMonth(s.optString("startDate"), months)
    val to = dayMonth(s.optString("endDate"), months)
    return label(if (s.optBoolean("continuous")) R.string.calendar__spanRangeContinuous else R.string.calendar__spanRange, from, to, days.toString())
}

/** `spanHintText`: the one sentence on a span, or on a window past midnight. */
@Composable
private fun spanHint(card: EventCard): String? {
    val s = card.ownSpan ?: return null
    val days = s.optInt("dayCount", 1)
    val from = hhmm(s.optInt("startMin"))
    val to = hhmm(s.optInt("endMin"))
    val allDay = s.optBoolean("allDay")
    val continuous = s.optBoolean("continuous")
    val overnight = s.optBoolean("overnight")
    if (days > 1) {
        return when {
            allDay -> label(R.string.calendar__spanAllDayHint, days.toString())
            continuous -> label(R.string.calendar__spanContinuousHint, days.toString(), from, to)
            overnight -> label(R.string.calendar__spanOvernightHint, (days - 1).toString(), from, to)
            else -> label(R.string.calendar__spanDailyHint, days.toString(), from, to)
        }
    }
    if (overnight || (continuous && !allDay && s.optInt("endMin") <= s.optInt("startMin"))) return label(R.string.calendar__overnightHint, to)
    return null
}

@Composable
internal fun reminderText(r: EventCard.Reminder): String {
    val context = LocalContext.current
    return when (r) {
        is EventCard.Reminder.Preset -> keyText(context, r.key)
        is EventCard.Reminder.Custom -> label(R.string.calendar__customReminderValue, r.value, keyText(context, r.unitKey))
        is EventCard.Reminder.Many -> "${r.count} ${label(R.string.calendar__remMultiple)}"
    }
}

/** `rruleLabel`: the core's parts in their order, joined by „ · ". */
@Composable
internal fun recurText(parts: List<Pair<String, String?>>): String {
    val context = LocalContext.current
    return parts.joinToString(" · ") { (key, arg) ->
        val id = LegalPages.resId(context, key)
        when {
            id == 0 -> ""
            arg != null -> context.getString(id, arg)
            else -> context.getString(id)
        }
    }
}

private fun keyText(context: android.content.Context, key: String): String {
    val id = LegalPages.resId(context, key)
    return if (id != 0) context.getString(id) else ""
}

/** „3. August" (`formatDayMonth`). */
private fun dayMonth(date: String, months: Array<String>): String {
    val p = date.split("-").map { it.toIntOrNull() ?: 0 }
    return "${p.getOrElse(2) { 0 }}. ${months.getOrElse(p.getOrElse(1) { 1 } - 1) { "" }}".trim()
}

private fun minutesOf(t: String): Int {
    val p = t.split(":")
    return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
}

/** `durationMinutes`. */
private fun durationOf(ev: org.json.JSONObject): Int = when (ev.optString("duration")) {
    "15min" -> 15
    "30min" -> 30
    "1h" -> 60
    "2h" -> 120
    "custom" -> (ev.member("customDurationMinutes") as? Number)?.toInt() ?: 60
    else -> 0
}

private fun hhmm(minutes: Int): String {
    val m = minutes.coerceIn(0, DAY_MIN)
    return "%02d:%02d".format(Locale.ROOT, m / 60, m % 60)
}

private const val DAY_MIN = 24 * 60
