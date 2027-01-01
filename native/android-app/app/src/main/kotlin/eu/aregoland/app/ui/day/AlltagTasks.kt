package eu.aregoland.app.ui.day

import android.text.format.DateFormat as SystemDate
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.BlockedTask
import eu.aregoland.app.day.DayHouseTasks
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayTaskCard
import eu.aregoland.app.day.FinishedTask
import eu.aregoland.app.day.HouseTaskRow
import eu.aregoland.app.day.TaskBlock
import eu.aregoland.app.day.TaskCardRow
import eu.aregoland.app.day.TaskHouse
import eu.aregoland.app.day.TaskWait
import eu.aregoland.app.day.WithdrawnLine
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.people.formatClock
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/*
 * The card „Aufgaben" of „Tag" (card 5 5.37, 5.50, 5.57; cover 4477qx): the
 * day's tasks as cards — the own ones, then each group's by its
 * stage —, as high as „Aufgaben auf einmal" cards, the rest scrolls inside;
 * below them the folds „Blockierte Aufgaben" (with what each waits for) and
 * „Erledigte Aufgaben" (with when, or who called it off).
 *
 * An own task has its buttons and its counter, a finished one „Wieder
 * öffnen", and a card finished here leaves „Rückgängig" at its place until
 * the day or the view is left (4477qy, AlltagTaskActs.kt). A tap on a card, a
 * sub-task or a held-back task opens its page, „Neue Aufgabe" stands below
 * the cards (4477qz, AlltagTaskForm.kt).
 *
 * The buttons stand on a shared card too (4477uq); one its creator confirms is
 * reported (4477rc, AlltagReportPage.kt), and while the report waits only the
 * way back stands. Its creator has a button per report to check (4477wx,
 * AlltagCheckPage.kt). After the groups each house has its heading and tasks
 * by its stage (4477rd, AlltagHouse.kt).
 */

@Composable
internal fun TasksCard(
    card: DayTaskCard,
    houses: DayHouseTasks,
    /** My withdrawn tasks that stand here until it is over there. */
    withdrawn: List<WithdrawnLine>,
    open: Boolean,
    folds: Map<String, Boolean>,
    onFold: (String, Boolean) -> Unit,
    paint: DayPaint,
    acts: TaskActs,
) {
    val colors = Aregoland.colors
    val sections = slots(card, acts.finished)
    FoldCard(
        title = label(R.string.day__freestandingTasksTitle),
        glyph = R.drawable.ic_square_check_big,
        tone = colors.accent to colors.accentSoft,
        open = open,
        onToggle = { onFold(CARD_TASKS, !open) },
    ) {
        Column(Modifier.fillMaxWidth()) {
            Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                // The list shows only so many at once, so how many there are stands above it.
                // Without any it is left out: „0 in total" above a withdrawn task reads as false.
                val total = card.total + houses.count
                if (total > 0) Small(label(R.string.day__bubbleCount, (card.open + houses.count).toString(), total.toString()), Modifier.padding(start = 12.dp))
                if (sections.all { it.second.isEmpty() } && card.blocked.isEmpty() && withdrawn.isEmpty() && houses.count == 0) {
                    Hint(label(if (card.finished.isEmpty()) R.string.day__bubbleEmpty else R.string.day__allDoneToday))
                }
                if (sections.isNotEmpty() || houses.houses.isNotEmpty()) TaskList(sections, houses.houses, card.atOnce, paint, acts)
                withdrawn.forEach { key(it.id) { WithdrawnTaskRow(it, paint, acts.onResendWithdrawal) } }
                AddRow(label(R.string.day__taskNew), acts.onNew)
            }
            if (card.blocked.isNotEmpty()) {
                val shown = folds[FOLD_BLOCKED] == true
                InlineFold(
                    label(R.string.day__bubbleBlockedTitle), label(R.string.day__bubbleBlockedCountHint, card.blocked.size.toString()),
                    R.drawable.ic_eye, shown, { onFold(FOLD_BLOCKED, !shown) },
                ) { card.blocked.forEach { BlockedRow(it, acts.onOpen) } }
            }
            val shown = folds[FOLD_FINISHED] == true
            val n = card.finished.size
            InlineFold(
                label(R.string.day__finishedTitle),
                if (n == 0) label(R.string.day__finishedNone) else pluralStringResource(R.plurals.day__finishedCount, n, n.toString()),
                R.drawable.ic_check, shown, { onFold(FOLD_FINISHED, !shown) },
            ) {
                if (n == 0) Hint(label(R.string.day__finishedEmpty))
                card.finished.forEach { FinishedRow(it) { acts.onReopen(it.id) } }
            }
        }
    }
}

/** What stands at one place of the list: a card, or the line of one finished here. */
private sealed interface Slot {
    val key: String

    class Card(val row: TaskCardRow) : Slot { override val key = row.id }
    class Undo(val mark: JustFinished, val task: FinishedTask) : Slot { override val key = "undo:${task.id}" }
}

/** The sections with „Rückgängig" where its card stood (`cardsWithUndo`); a group whose last card was finished keeps its heading. */
private fun slots(card: DayTaskCard, marks: List<JustFinished>): List<Pair<String?, List<Slot>>> {
    val done = marks.mapNotNull { m -> card.finished.firstOrNull { it.id == m.id && it.reopens }?.let { Slot.Undo(m, it) } }.sortedBy { it.mark.at }
    val groups = card.sections.map { it.group }
    return (groups + done.map { it.mark.group }.filter { it !in groups }.distinct()).map { group ->
        val out: MutableList<Slot> = card.sections.firstOrNull { it.group == group }?.rows.orEmpty().mapTo(ArrayList<Slot>()) { Slot.Card(it) }
        done.filter { it.mark.group == group }.forEach { out.add(minOf(it.mark.at, out.size), it) }
        group to out
    }.filter { it.second.isNotEmpty() } // no heading over nothing (the web's `cardsWithUndo`)
}

/** `FixedTaskList`: as high as the first N cards; a missing one, and one with photos, counts like the first without. */
@Composable
private fun TaskList(sections: List<Pair<String?, List<Slot>>>, houses: List<Pair<TaskHouse, List<HouseTaskRow>>>, atOnce: Int, paint: DayPaint, acts: TaskActs) {
    val heights = remember { mutableStateMapOf<String, Int>() }
    val ids = sections.flatMap { s -> s.second.map { it.key } } + houses.flatMap { h -> h.second.map { it.key } }
    val pictured = sections.flatMap { it.second }.filter { it is Slot.Card && it.row.photos.isNotEmpty() }.mapTo(HashSet()) { it.key }
    val plain = ids.firstOrNull { it !in pictured }
    val first = if (plain != null) heights[plain] else if (ids.isEmpty()) null else with(LocalDensity.current) { PLAIN_CARD.roundToPx() }
    val max: Dp? = if (first == null) {
        null
    } else {
        with(LocalDensity.current) { (0 until atOnce).sumOf { i -> ids.getOrNull(i)?.takeIf { it !in pictured }?.let { heights[it] } ?: first }.toDp() } + GAP * (atOnce - 1)
    }
    // It stands inside the scrolling page: without a height of its own (nothing measured yet, no card at all) it must not
    // scroll itself — Compose ends the app over a scroll area without a height (4477xx).
    val scroll = rememberScrollState()
    Column(
        Modifier.fillMaxWidth().then(if (max == null) Modifier else Modifier.heightIn(max = max).verticalScroll(scroll)),
        verticalArrangement = Arrangement.spacedBy(GAP),
    ) {
        sections.forEach { (group, slots) ->
            CardHeading(
                if (group == null) label(R.string.day__ownTasksHeading) else group.ifEmpty { label(R.string.kreis__areaGroupTasks) },
                if (group == null) R.drawable.ic_user else R.drawable.ic_users,
            )
            slots.forEachIndexed { i, slot ->
                key(slot.key) {
                    val measured = Modifier.onSizeChanged { heights[slot.key] = it.height }
                    when (slot) {
                        is Slot.Card -> TaskCardView(slot.row, paint, acts, { JustFinished(slot.row.id, group, i, heights[slot.key] ?: 0) }, measured)
                        is Slot.Undo -> UndoRow(slot.task, slot.mark.height, { acts.onReopen(slot.task.id) }, measured)
                    }
                }
            }
        }
        houses.forEach { (house, rows) ->
            CardHeading(house.name, R.drawable.ic_house)
            rows.forEach { row -> key(row.key) { HouseTaskCard(row, null, paint, acts.house, Modifier.onSizeChanged { heights[row.key] = it.height }) } }
        }
    }
}

/** [mark] = this card's place and height as it stands now. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskCardView(task: TaskCardRow, paint: DayPaint, acts: TaskActs, mark: () -> JustFinished, modifier: Modifier) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line, shape).height(IntrinsicSize.Min)) {
        if (task.color != null) Box(Modifier.width(4.dp).fillMaxHeight().background(paintOf(paint, task.color)))
        Column(Modifier.weight(1f)) {
            if (task.photos.isNotEmpty()) TaskPhotoStrip(task.photos, acts.picture)
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row {
                    TaskHead(task, paint, Modifier.weight(1f).then(openTask(task.opens) { acts.onOpen(task.id) }))
                    if (task.acts && task.count > 0) TapCounter(task.count, { acts.onMore(task.id) }, { acts.onLess(task.id) })
                }
                task.subs.forEach { sub ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Glyph(R.drawable.ic_corner_down_right, null, tint = colors.textMuted, size = glyphSize(12.sp))
                        Text(
                            sub.title,
                            modifier = Modifier.weight(1f).then(openTask(sub.opens) { acts.onOpen(sub.id) }).padding(vertical = 14.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (sub.acts) CardButton(R.string.day__cardDone, label(R.string.day__cardDoneAria, sub.title), colors.accent) { acts.onTick(sub.id) }
                    }
                }
                if (task.subsDone > 0) Small(label(R.string.day__subsDone, task.subsDone.toString(), (task.subs.size + task.subsDone).toString()))
                NotDeliveredLine(task.sending, task.title, acts.onResend)
                task.withdrawn?.let { WithdrawnTask(it, task.title, acts.onKeepTask, acts.onDeleteTask) }
                ReportRows(task.reports) { acts.onCheck(task.id, it) }
                if (task.acts && task.pending) WithdrawReport(task.title) { acts.onTick(task.id) }
                else if (task.acts) CardButtons(task.title, { acts.onDone(mark()) }, { acts.onPutOff(task.id) }, { acts.onCancel(mark()) })
            }
        }
    }
}

/** What the card says: the title with its marks, who and when, the pills, the turn, a missed „Bis". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TaskHead(task: TaskCardRow, paint: DayPaint, modifier: Modifier) {
    val colors = Aregoland.colors
    Column(modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.title,
                modifier = Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (task.series) Glyph(R.drawable.ic_repeat, label(R.string.day__taskRecurring), tint = colors.accent, size = glyphSize(12.sp))
            if (task.reminder) Glyph(R.drawable.ic_alarm_clock, label(R.string.day__taskHasReminder), tint = colors.warning, size = glyphSize(12.sp))
            if (task.count > 0 && !task.acts) {
                val times = label(R.string.day__multiTapCount, task.count.toString())
                val spoken = "${label(R.string.day__multiTapCountName)}: $times"
                Pill(times, null, colors.accent, colors.accentSoft, Modifier.clearAndSetSemantics { contentDescription = spoken })
            }
        }
        PersonLine(task.people, task.due)
        DoneByLine(task.doneBy)
        if (task.block != null || task.pending || task.isNew || task.onlySet || task.viewOnly) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                task.block?.let { BlockPill(it, paint) }
                if (task.pending) Pill(label(R.string.day__approvalPendingPill), R.drawable.ic_clock_3, colors.warning, colors.warningSoft)
                if (task.isNew) Pill(label(R.string.day__newForYou), R.drawable.ic_sparkles, colors.iconCyan, colors.iconCyanSoft)
                if (task.onlySet) Small(label(R.string.day__taskAssignedByMe))
                if (task.viewOnly) Small(label(R.string.day__taskViewOnly))
            }
        }
        task.turn?.let {
            Text(label(R.string.day__turnUp, it.up), style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
            Small(label(R.string.day__turnNext, it.next))
        }
        task.missed?.let {
            Text(
                label(R.string.day__taskDeadlineMissed, formatClock(it, appFormatLocale())),
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                color = colors.warning,
            )
        }
    }
}

/** „Lea hat erledigt" (6659l, the web's `TaskDoneByLine`): who else did it; it wraps, and nobody is no line. */
@Composable
private fun DoneByLine(people: List<String>) {
    if (people.isEmpty()) return
    val colors = Aregoland.colors
    SignLine(R.drawable.ic_check, 14.sp, MaterialTheme.typography.bodySmall, colors.accent, 4.dp) {
        Text(
            when (people.size) {
                1 -> label(R.string.day__taskDoneByOne, people[0])
                2 -> label(R.string.day__taskDoneByTwo, people[0], people[1])
                else -> label(R.string.day__taskDoneByMore, people[0], (people.size - 1).toString())
            },
            style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
            color = colors.text,
        )
    }
}

/** `PersonDueLine`: who does it · when it is due; too narrow, only the name gives way (6582bc). */
@Composable
internal fun PersonLine(people: List<String>, due: String?) {
    val colors = Aregoland.colors
    val first = people.firstOrNull().orEmpty()
    val more = if (people.size > 1) " " + label(R.string.day__taskPeopleMore, "", (people.size - 1).toString()).trim() else ""
    val day = due?.let { dateText(it, withOtherYear(it, "EEEddMM"), appFormatLocale()) }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(24.dp).background(colors.accentSoft, CircleShape).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
            val name = first.trim()
            val letter = if (name.isEmpty()) "?" else name.substring(0, name.offsetByCodePoints(0, 1)).uppercase()
            Text(letter, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold), color = colors.accent)
        }
        val tail = more + (if (first.isNotEmpty() && day != null) " · " else "") + day.orEmpty()
        Row(Modifier.semantics(mergeDescendants = true) {}) {
            Text(
                first,
                Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.bodySmall,
                color = colors.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (tail.isNotEmpty()) Text(tail, style = MaterialTheme.typography.bodySmall, color = colors.textMuted, maxLines = 1, softWrap = false)
        }
    }
}

@Composable
internal fun BlockPill(block: TaskBlock, paint: DayPaint) {
    val colors = Aregoland.colors
    val spoken = label(R.string.day__taskInTimeBlock, block.name)
    Pill(
        block.name, blockIcon(block.icon), colors.textMuted, colors.surface2,
        Modifier.clearAndSetSemantics { contentDescription = spoken }, iconTint = if (block.color != null) paintOf(paint, block.color) else colors.textMuted,
    )
}

@Composable
internal fun Pill(text: String, icon: Int?, ink: Color, ground: Color, modifier: Modifier = Modifier, iconTint: Color = ink) {
    Row(
        modifier.background(ground, CircleShape).padding(horizontal = 6.dp, vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (icon != null) Glyph(icon, null, tint = iconTint, size = glyphSize(10.sp))
        Text(text, style = MaterialTheme.typography.labelSmall, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
internal fun Small(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
}

@Composable
internal fun Hint(text: String) {
    Text(
        text,
        modifier = Modifier.padding(8.dp),
        style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
        color = Aregoland.colors.textMuted,
    )
}

/** A fold inside a card (`CollapsibleSection` inline): the row toggles, the summary beside the title. */
@Composable
internal fun InlineFold(title: String, summary: String, icon: Int, open: Boolean, onToggle: () -> Unit, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = colors.line)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SignLine(icon, 12.sp, MaterialTheme.typography.labelLarge, colors.textMuted, 8.dp, Modifier.weight(1f)) {
                Column(Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.labelLarge, color = colors.text)
                    Text(summary, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
                }
            }
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, null, tint = colors.textMuted, size = glyphSize(18.sp))
        }
        if (open) Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { content() }
    }
}

/** `BlockedItemRow`: the title and „Wartet auf: …". */
@Composable
internal fun BlockedRow(task: BlockedTask, onOpen: (String) -> Unit) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    val parts = task.waits.map { w ->
        when (w) {
            is TaskWait.Event -> label(R.string.day__blockedPartEvent, w.title, dateText(w.date, "yMd", locale))
            is TaskWait.Days -> pluralStringResource(R.plurals.day__blockedPartDays, w.count, w.title, w.count.toString())
            is TaskWait.Times -> label(R.string.day__blockedPartTaskCount, w.count.toString(), w.title)
            is TaskWait.Task -> w.title
        }
    }
    Row(
        Modifier.fillMaxWidth().alpha(0.7f).then(openTask(task.opens) { onOpen(task.id) }).padding(8.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.padding(top = 2.dp).size(16.dp).border(2.dp, colors.line, RoundedCornerShape(4.dp)))
        Column(Modifier.weight(1f)) {
            Text(task.title, style = MaterialTheme.typography.bodyMedium, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                if (parts.isEmpty()) label(R.string.day__blockedHintGeneric) else label(R.string.day__blockedWaitingOn, parts.joinToString(", ")),
                style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic),
                color = colors.textMuted,
            )
        }
    }
}

/** A finished task: when it was done or called off, or who else called it off. */
@Composable
private fun FinishedRow(task: FinishedTask, onReopen: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val locale = appFormatLocale()
    val time = task.at?.let { java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, locale).format(Date(it)) }
    val line = when {
        task.by != null -> label(R.string.day__finishedCancelledBy, task.by)
        task.calledOff -> if (time != null) label(R.string.day__finishedCancelledAt, time) else label(R.string.day__finishedCancelled)
        else -> if (time != null) label(R.string.day__finishedDoneAt, time) else label(R.string.day__finishedDone)
    }
    val again = label(R.string.day__reopenAria, task.title)
    Row(
        Modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.line, shape).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(vertical = 8.dp).semantics(mergeDescendants = true) {}) {
            Text(task.title, style = MaterialTheme.typography.bodyMedium, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Small(line)
            DoneByLine(task.doneBy)
        }
        if (task.reopens) {
            TextButton(onClick = onReopen, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = again }) {
                Text(label(R.string.day__reopen), modifier = Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.labelMedium, color = colors.accent)
            }
        }
    }
}

@Composable
internal fun paintOf(paint: DayPaint, stored: String): Color = when (val p = remember(stored) { paint.of(stored) }) {
    is DayPaint.Paint.Tone -> Aregoland.colors.solid(toneOf(p.tone))
    is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb)
}

/** A stored day (YYYY-MM-DD) in the app language's own order of [skeleton]; anything else as it stands. */
internal fun dateText(iso: String, skeleton: String, locale: Locale): String {
    val at = runCatching { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).parse(iso.take(10)) }.getOrNull() ?: return iso
    return SimpleDateFormat(SystemDate.getBestDateTimePattern(locale, skeleton), locale).format(at)
}

/** `yearIfOther`: [skeleton] with the year when [iso] does not lie in this year. */
internal fun withOtherYear(iso: String, skeleton: String): String =
    if (iso.take(4) == SimpleDateFormat("yyyy", Locale.ROOT).format(Date())) skeleton else skeleton + "y"

internal const val CARD_TASKS = "tasks"
private const val FOLD_BLOCKED = "tasks.blocked"
private const val FOLD_FINISHED = "tasks.finished"
private val GAP = 8.dp
/** `PLAIN_CARD_FALLBACK_PX`: a card without photos where every card has some. */
private val PLAIN_CARD = 104.dp

/** `BLOCK_TYPE_ICONS`: the icon of a block's type by its key. */
/** The icon of a time block's type by its key. */
internal fun blockIcon(key: String?): Int = BLOCK_ICONS[key] ?: R.drawable.ic_circle_help

private val BLOCK_ICONS = mapOf(
    "briefcase" to R.drawable.ic_briefcase, "lock" to R.drawable.ic_lock, "clock" to R.drawable.ic_clock,
    "dumbbell" to R.drawable.ic_dumbbell, "timer" to R.drawable.ic_timer, "check" to R.drawable.ic_circle_check,
    "graduation" to R.drawable.ic_graduation_cap, "book" to R.drawable.ic_book_open, "users" to R.drawable.ic_users,
    "utensils" to R.drawable.ic_utensils, "moon" to R.drawable.ic_moon, "car" to R.drawable.ic_car,
    "coffee" to R.drawable.ic_coffee, "stethoscope" to R.drawable.ic_stethoscope, "target" to R.drawable.ic_target,
    "heart" to R.drawable.ic_heart, "cart" to R.drawable.ic_shopping_cart, "palette" to R.drawable.ic_palette,
    "music" to R.drawable.ic_music, "gamepad" to R.drawable.ic_gamepad_2, "plane" to R.drawable.ic_plane,
    "home" to R.drawable.ic_house, "baby" to R.drawable.ic_baby, "dog" to R.drawable.ic_dog, "tree" to R.drawable.ic_tree_pine,
    "bike" to R.drawable.ic_bike, "phone" to R.drawable.ic_phone, "video" to R.drawable.ic_video, "wrench" to R.drawable.ic_wrench,
    "sparkles" to R.drawable.ic_sparkles, "sun" to R.drawable.ic_sun, "star" to R.drawable.ic_star,
)
