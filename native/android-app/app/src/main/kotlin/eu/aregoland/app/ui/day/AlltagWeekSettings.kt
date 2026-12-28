@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.DayWeekSettings
import eu.aregoland.app.day.WeekBlock
import eu.aregoland.app.day.WeekSettings
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.Locale

/*
 * „Wochenansicht" (card 5 5.71, 4477ahd; the web's `WeekViewRows` on
 * `CalendarSettingsTab`): one group with the days side by side, the weekdays,
 * the visible hours, the time blocks and „Wochenplanung vorschlagen". The gear
 * of Woche and the row under Einstellungen › Alltag open this same page.
 *
 * Every row stands as it is stored: a change is written, then read again. One
 * the store refused leaves the old value and says so under its row.
 */

/** Which way „Zeitblöcke" was opened. */
private const val BLOCKS_LIST = "list"
private const val BLOCKS_ADD = "add"

private const val MAX_DAYS = 7
private const val WEEKDAYS = 7
private const val LAST_HOUR = 24

private fun hourText(hour: Int): String = String.format(Locale.ROOT, "%02d:00", hour)

/** [onDays]: something about the shown days or hours was stored. */
@Composable
internal fun AlltagWeekSettings(day: DayView, paint: DayPaint, onDays: () -> Unit = {}, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val short = stringArrayResource(R.array.calendar__weekdaysShort).toList()
    val everyDay = label(R.string.calendar__daysEveryDay)
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    var read by remember { mutableStateOf<WeekSettings?>(null) }
    suspend fun reread() {
        withContext(Dispatchers.Default) { runCatching { day.weekSettings.read(short, everyDay) }.getOrNull() }?.let { read = it }
    }
    Reread(day, short, everyDay, tick = { tick }) { reread() }

    val scroll = rememberScrollState()
    val countRefusal = rememberRefusal(day)
    val weekdayRefusal = rememberRefusal(day)
    val hourRefusal = rememberRefusal(day)
    val planRefusal = rememberRefusal(day)
    var blocks by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val writing = remember { Mutex() }

    /** One after the other, so every tap counts. */
    fun write(at: Refusal, days: Boolean = true, change: DayWeekSettings.() -> Unit) {
        at.clear()
        scope.launch {
            writing.withLock {
                val stored = withContext(Dispatchers.Default) { runCatching { day.weekSettings.change() }.isSuccess }
                reread()
                if (!stored) at.tell(day) else if (days) onDays()
            }
        }
    }

    val opened = blocks
    if (opened != null) {
        AlltagBlocksPage(day, paint, onStand = {}, onPicked = {}, onBack = { blocks = null }, onMenu = onMenu, startAdding = opened == BLOCKS_ADD)
        return
    }
    BackHandler(onBack = onBack)

    HelpPageFrame(label(R.string.calendarSettings__pageWeek), onBack, onMenu, scroll) {
        MenuGroup(R.string.daySettings__weekTitle) {
            val s = read ?: return@MenuGroup
            Part(first = true) {
                BlockField(label(R.string.daySettings__daysCount)) { CountSegments(s.days.count) { n -> write(countRefusal) { count(n) } } }
                RefusalLine(countRefusal)
            }
            Part {
                BlockField(label(R.string.daySettings__weekdays)) { WeekdayChips(s.days.selectedDays, short) { i -> write(weekdayRefusal) { toggle(i) } } }
                RefusalLine(weekdayRefusal)
            }
            Part {
                BlockField(label(R.string.calendar__daysHours)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        val hours = { range: IntRange -> range.map { it.toString() to hourText(it) } }
                        PickSelect(hours(0 until LAST_HOUR), s.days.startHour.toString(), label(R.string.calendar__from), Modifier.weight(1f)) { h -> write(hourRefusal) { from(h.toInt()) } }
                        Text("–", style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                        PickSelect(hours(1..LAST_HOUR), s.days.endHour.toString(), label(R.string.calendar__to), Modifier.weight(1f)) { h -> write(hourRefusal) { to(h.toInt()) } }
                    }
                    if (s.days.startHour != 0 || s.days.endHour != LAST_HOUR) {
                        TextButton(onClick = { write(hourRefusal) { wholeDay() } }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.calendar__daysHoursReset)) }
                    }
                }
                RefusalLine(hourRefusal)
            }
            Part {
                BlockField(label(R.string.calendar__timeBlocks)) {
                    if (s.blocks.isEmpty()) {
                        Text(label(R.string.calendar__noTimeBlocks), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                    }
                    s.blocks.forEachIndexed { i, b -> BlockLine(i, b, paint) { blocks = BLOCKS_LIST } }
                    OutlinedButton(onClick = { blocks = BLOCKS_ADD }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
                        ButtonLabel(label(R.string.calendar__addTimeBlock), afterGlyph = 4.dp)
                    }
                }
            }
            Part {
                SwitchLine(label(R.string.daySettings__weekPlanTitle), null, s.suggest) { on -> write(planRefusal, days = false) { suggest(on) } }
                RefusalLine(planRefusal)
            }
        }
    }
}

/** One row of the card, a line between it and the one before. */
@Composable
private fun Part(first: Boolean = false, content: @Composable () -> Unit) {
    if (!first) HorizontalDivider(color = Aregoland.colors.line)
    Column(Modifier.fillMaxWidth().padding(12.dp)) { content() }
}

/** 1 to 7 as ChoicePills (0.1.15). Without the tick of the chosen one: seven segments leave room for the number alone. */
@Composable
private fun CountSegments(chosen: Int, onPick: (Int) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        for (n in 1..MAX_DAYS) {
            SegmentedButton(
                selected = n == chosen,
                onClick = { if (n != chosen) onPick(n) },
                shape = SegmentedButtonDefaults.itemShape(index = n - 1, count = MAX_DAYS),
                icon = {},
                modifier = Modifier.fillMaxHeight().heightIn(min = 48.dp),
            ) { Text("$n", softWrap = false) }
        }
    }
}

@Composable
private fun WeekdayChips(chosen: List<Int>, short: List<String>, onToggle: (Int) -> Unit) {
    val full = stringArrayResource(R.array.calendar__weekdaysFull)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(WEEKDAYS) { i ->
            val on = i in chosen
            val name = short.getOrElse(i) { "" }
            val spoken = full.getOrElse(i) { name }
            FilterChip(
                selected = on,
                onClick = { onToggle(i) },
                label = { Text(name) },
                leadingIcon = if (on) {
                    { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                } else {
                    null
                },
                modifier = Modifier.semantics { contentDescription = spoken },
            )
        }
    }
}

/** A time block by its number, name and hours; a tap opens „Zeitblöcke". */
@Composable
private fun BlockLine(index: Int, b: WeekBlock, paint: DayPaint, onOpen: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val ink = if (b.color == null) colors.textMuted else blockPaint(paint, b.color).second
    val name = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium)
    Row(
        Modifier.fillMaxWidth().clip(shape).border(1.dp, colors.line, shape).clickable(role = Role.Button, onClick = onOpen).heightIn(min = 48.dp).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("${index + 1}.", style = name, color = colors.textMuted)
            LineGlyph(R.drawable.ic_timer, 16.sp, name, ink)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(b.name, style = name, color = colors.text)
                if (b.fromCooking) Pill(label(R.string.daySettings__fromCooking), null, colors.accent, colors.accentSoft)
                Text(
                    if (b.on == null) label(R.string.calendar__substituteOnly) else "${b.on} · ${b.start}–${b.end}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textMuted,
                )
            }
        }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = colors.textMuted, modifier = Modifier.mirrorInRtl(), size = 16.dp)
    }
}
