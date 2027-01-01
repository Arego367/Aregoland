package eu.aregoland.app.ui.day

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayBirthday
import eu.aregoland.app.day.DayEventRow
import eu.aregoland.app.day.DayEvents
import eu.aregoland.app.day.DayHouseTasks
import eu.aregoland.app.day.DayLayout
import eu.aregoland.app.day.DayList
import eu.aregoland.app.day.DayMealCard
import eu.aregoland.app.day.ShoppingCard
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayRewardCard
import eu.aregoland.app.day.DayTaskCard
import eu.aregoland.app.day.DayWithdrawn
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.MenuCard
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.tokens.AccentTone

/*
 * „Tag" (card 5 5.37, cover 4477qw): the day as a column of cards in the
 * person's order (Einstellungen › Alltag › Tagesansicht), each starting open
 * or closed as set there; a tap on its head folds it for this visit. With
 * every card off the view says so.
 *
 * The card „Termine" (`EventsSection`): the birthdays (pink, the age reached
 * on the shown day), then the appointments — all-day first, then by start —
 * each with its colour bar, its name in full, from when to when (the end the
 * opened appointment names, 4927) and its place; with a group's appointment
 * on the day, „Eigene Termine" and each group stand as headings. A tap opens
 * the appointment card (5.25); „Neuer Termin" opens the form at the shown
 * day.
 *
 * The card „Aufgaben" is [TasksCard] (4477qx), „Listen" [ListsCard] (4477rl), with the
 * shopping list ([ShoppingBlock], 4477zj).
 *
 * Above the cards stands today's reward ([RewardCard], 4477wy, 5.64), while
 * it is switched on.
 *
 * [ChildTasksCard] stands once per linked child with a house task (4477rd).
 *
 * The card „Essen" is [MealsCard] (4477zi, 5.61).
 */

/** What „Tag" shows of [date], read together. */
internal data class DayRead(
    val date: String, val layout: DayLayout, val events: DayEvents, val tasks: DayTaskCard, val lists: List<DayList>, val withdrawn: DayWithdrawn,
    /** Today's reward card; null on other days and while it is switched off. */
    val reward: DayRewardCard?,
    val houses: DayHouseTasks,
    /** The card „Essen"; null when its stores could not be read. */
    val meals: DayMealCard?,
    /** The shopping list; null while it does not stand under „Listen". */
    val shopping: ShoppingCard?,
    /** „Neue Woche – kurz planen?" stands on it. */
    val weekPlan: Boolean,
) {
    /** When the clock alone changes a sign of a sending on it. */
    val nextChangeAt: Long?
        get() = (
            tasks.sections.flatMap { it.rows }.map { it.sending } + lists.flatMap { l -> l.entries.flatMap { e -> e.subs + e }.map { it.sending } + l.sending }
            ).mapNotNull { it?.nextChangeAt }.plus(listOfNotNull(withdrawn.nextChangeAt)).minOrNull()
}

@Composable
internal fun DayTab(
    read: DayRead?,
    scroll: ScrollState,
    /** The cards folded by hand; any other follows its setting (`useCardOpen`). */
    folds: Map<String, Boolean>,
    paint: DayPaint,
    onFold: (String, Boolean) -> Unit,
    onNewEvent: () -> Unit,
    acts: TaskActs,
    /** „Los geht's" (true) or „Später" at „Neue Woche – kurz planen?". */
    onWeekPlan: (Boolean) -> Unit,
    /** From „Du hast alle Karten ausgeblendet." to the settings of „Tag". */
    onSettings: () -> Unit,
    /** From the reward card to „Punkte · Privat". */
    onPoints: () -> Unit,
    /** The card at the bottom: to „Vergangenes". */
    onPast: () -> Unit,
) {
    // Before the scroll: an empty page measured with it would pull the kept position up to the top (4477vq, back from the chat).
    if (read == null) return
    Column(
        // The field of a new entry stays above the keyboard.
        Modifier.fillMaxSize().imePadding().verticalScroll(scroll).padding(horizontal = 8.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        if (read.weekPlan) WeekPlanCard(onWeekPlan)
        read.reward?.let { RewardCard(it, onPoints) }
        if (read.layout.shown.isEmpty()) {
            Column(
                Modifier.fillMaxWidth().background(Aregoland.colors.accentSoft, RoundedCornerShape(16.dp)).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(label(R.string.day__allCardsOff), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.text)
                OutlinedButton(onClick = onSettings, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.day__allCardsOffOpen)) }
            }
        }
        read.layout.shown.forEach { card ->
            key(card.key) {
                val open = folds[card.key] ?: card.open
                if (card.key == CARD_EVENTS) EventsCard(read.events, open, { onFold(card.key, !open) }, paint, onNewEvent)
                // Its field starts empty on another day.
                if (card.key == CARD_MEALS && read.meals != null) {
                    key(read.date) { MealsCard(acts.day, read.meals, open, { onFold(card.key, !open) }, acts.onAddMeal, acts.onRemoveMeal) }
                }
                if (card.key == CARD_CHILDREN && read.houses.children.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        read.houses.children.forEach { child ->
                            key(child.id) {
                                val fold = "$CARD_CHILDREN.${child.id}"
                                val shown = folds[fold] ?: card.open
                                ChildTasksCard(child, shown, { onFold(fold, !shown) }, paint, acts.house)
                            }
                        }
                    }
                }
                // Its list measures itself per day.
                if (card.key == CARD_TASKS) key(read.date) { TasksCard(read.tasks, read.houses, read.withdrawn.free, open, folds, onFold, paint, acts) }
                if (card.key == CARD_LISTS) ListsCard(read.lists, read.shopping, read.houses.inLists, read.withdrawn, open, folds, onFold, paint, acts)
            }
        }
        // 7048: below every other card.
        MenuCard { PastRow(label(R.string.past__title), onPast) }
    }
}

@Composable
private fun EventsCard(events: DayEvents, open: Boolean, onToggle: () -> Unit, paint: DayPaint, onNew: () -> Unit) {
    val colors = Aregoland.colors
    FoldCard(
        title = label(R.string.day__eventsTitle),
        glyph = R.drawable.ic_calendar_days,
        tone = AccentTone.VIOLET,
        open = open,
        onToggle = onToggle,
    ) {
        Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            events.birthdays.forEach { BirthdayRow(it) }
            events.sections.forEach { sec ->
                if (events.headed) {
                    CardHeading(
                        if (sec.group == null) label(R.string.day__ownEventsHeading) else sec.group.ifEmpty { label(R.string.kreis__areaGroupEvents) },
                        if (sec.group == null) R.drawable.ic_user else R.drawable.ic_users,
                    )
                }
                sec.rows.forEach { EventRow(it, paint) }
            }
            events.withdrawn.forEach { WithdrawnEventRow(it) }
            if (events.count == 0 && events.withdrawn.isEmpty()) {
                Text(
                    label(R.string.day__eventsEmpty),
                    modifier = Modifier.padding(8.dp),
                    style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                    color = colors.textMuted,
                )
            }
            AddRow(label(R.string.day__eventNew), onNew)
        }
    }
}

@Composable
private fun BirthdayRow(b: DayBirthday) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().background(colors.iconPinkSoft, shape).border(1.dp, colors.iconPink.copy(alpha = 0.3f), shape)
            .padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LineGlyph(R.drawable.ic_cake, 18.sp, MaterialTheme.typography.bodyMedium, colors.iconPink, modifier = Modifier.widthIn(min = 34.dp))
        Column(Modifier.weight(1f)) {
            Text(
                b.name,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                if (b.age > 0) label(R.string.day__birthdayAge, b.age.toString()) else label(R.string.day__birthdayToday),
                style = MaterialTheme.typography.bodySmall,
                color = colors.iconPink,
            )
        }
    }
}

@Composable
private fun EventRow(row: DayEventRow, paint: DayPaint) {
    val colors = Aregoland.colors
    val ev = row.entry.event
    val shape = RoundedCornerShape(16.dp)
    val bar = when (val p = remember(ev) { paint.of(ev.member("color")) }) {
        is DayPaint.Paint.Tone -> colors.solid(toneOf(p.tone))
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb)
    }
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).then(openTap(row.entry))
            .padding(horizontal = 16.dp, vertical = 12.dp).height(IntrinsicSize.Min),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.width(4.dp).heightIn(min = 40.dp).fillMaxHeight().background(bar, CircleShape))
        Column(Modifier.weight(1f)) {
            // 4927: the name is never cut.
            Text(ev.optString("title"), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Glyph(R.drawable.ic_clock, null, tint = colors.textMuted, size = glyphSize(12.sp))
                Text(
                    if (row.allDay) label(R.string.day__allDay) else "${row.from} – ${row.to}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textMuted,
                )
            }
            row.place?.let { Text("📍 $it", style = MaterialTheme.typography.bodySmall, color = colors.textMuted) }
        }
    }
}

/** A sub-heading in a card (`TaskSectionHeading`): the person's own, a group's, a house's. */
@Composable
internal fun CardHeading(text: String, icon: Int) {
    val colors = Aregoland.colors
    SignLine(icon, 12.sp, MaterialTheme.typography.labelMedium, colors.textMuted, 4.dp, Modifier.padding(top = 4.dp).semantics(mergeDescendants = true) { heading() }) {
        Text(text, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
    }
}

/** The dashed „+ …" row under what it adds to (`AddEntryButton`); [spoken] where the word alone does not say what comes. */
@Composable
internal fun AddRow(text: String, onClick: () -> Unit) = AddRow(text, null, onClick)

@Composable
internal fun AddRow(text: String, spoken: String?, onClick: () -> Unit) {
    val colors = Aregoland.colors
    val line = colors.line
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(16.dp))
            .drawBehind {
                drawRoundRect(
                    color = line,
                    style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
                    cornerRadius = CornerRadius(16.dp.toPx()),
                )
            }
            .clickable(role = Role.Button, onClick = onClick)
            .then(if (spoken == null) Modifier else Modifier.semantics { contentDescription = spoken })
            .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(R.drawable.ic_plus, contentDescription = null, tint = colors.accent, size = 18.dp)
        Text(text, style = MaterialTheme.typography.labelLarge, color = colors.accent)
    }
}

private const val CARD_EVENTS = "events"
private const val CARD_CHILDREN = "children"
