package eu.aregoland.app.ui.day

import android.icu.text.ListFormatter
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.PastCounts
import eu.aregoland.app.day.PastEntry
import eu.aregoland.app.day.PastMonth
import eu.aregoland.app.day.PastSettings
import eu.aregoland.app.day.PastTab
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.MenuAction
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuCard
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.help.PageFrame
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.settings.ToneRow
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.ModuleTones
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Vergangenes" (card 5 5.89, 7048; the web's `PastPage.tsx`): past
 * appointments, done tasks and ticked-off lists on three tabs, one card per
 * month, the newest first — and its settings „Automatisch löschen". It opens
 * from the card at the bottom of „Tag" and from Einstellungen › Alltag.
 */

/** What the page shows, read together. */
private data class PastRead(val tab: PastTab, val settings: PastSettings, val months: List<PastMonth>)

private val AFTER = mapOf(6 to R.string.past__after6, 12 to R.string.past__after12, 24 to R.string.past__after24)
private val OLDER = mapOf(6 to R.string.past__older6, 12 to R.string.past__older12, 24 to R.string.past__older24)
private val PERIODS = mapOf(6 to R.string.past__period6, 12 to R.string.past__period12, 24 to R.string.past__period24)

/** The row that leads there. */
@Composable
internal fun PastRow(name: String, onOpen: () -> Unit) = ToneRow(name, R.drawable.ic_history, ModuleTones["calendar"], null, onOpen)

@Composable
internal fun AlltagPast(
    day: DayView,
    paint: DayPaint,
    tab: PastTab,
    onTab: (PastTab) -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSettings: () -> Unit,
    onEvent: (PastEntry.Event) -> Unit,
    onTask: (String) -> Unit,
    onList: (String) -> Unit,
    onReopen: (String) -> Unit,
) {
    val stored = rememberStoredSettings(day, tab) { day.past.settings()?.let { PastRead(tab, it, day.past.months(tab)) } }
    val refusal = rememberRefusal(day)
    val scroll = rememberScrollState()
    BackHandler(onBack = onBack)
    PageFrame(label(R.string.past__title), onBack, onMenu, gear = MenuAction(R.string.past__gear, R.drawable.ic_settings, onSettings)) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                val read = stored.value
                if (read != null && read.settings.on && !read.settings.seen) {
                    NoticeBox(NoticeKind.HINT, label(R.string.past__notice, label(AFTER.getValue(read.settings.months)))) {
                        Buttons {
                            TextButton(onClick = onSettings, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.common__change)) }
                            OutlinedButton(onClick = { stored.write(refusal) { day.past.understood() } }, modifier = Modifier.heightIn(min = 48.dp)) {
                                ButtonLabel(label(R.string.calendarSettings__subsEndedOk))
                            }
                        }
                    }
                    RefusalLine(refusal)
                }
                Segments(
                    listOf(label(R.string.day__eventsTitle), label(R.string.day__freestandingTasksTitle), label(R.string.day__listsTitle)),
                    tab.ordinal, least = 48.dp,
                ) { onTab(PastTab.entries[it]) }
                if (read != null && read.tab == tab) {
                    if (read.months.isEmpty()) {
                        Text(
                            label(when (tab) {
                                PastTab.EVENTS -> R.string.past__emptyEvents
                                PastTab.TASKS -> R.string.past__emptyTasks
                                PastTab.LISTS -> R.string.past__emptyLists
                            }),
                            Modifier.fillMaxWidth().padding(vertical = 16.dp),
                            style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center,
                        )
                    }
                    read.months.forEach { m -> key(m.month) { MonthCard(m, paint, onEvent, onTask, onList, onReopen) } }
                }
            }
        }
    }
}

@Composable
private fun MonthCard(m: PastMonth, paint: DayPaint, onEvent: (PastEntry.Event) -> Unit, onTask: (String) -> Unit, onList: (String) -> Unit, onReopen: (String) -> Unit) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    val style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
    MenuCard {
        Column(Modifier.fillMaxWidth().padding(12.dp)) {
            Text(dateText("${m.month}-01", "yMMMM", locale).uppercase(locale), Modifier.padding(bottom = 4.dp).semantics { heading() }, style = style, color = colors.textMuted)
            m.rows.forEachIndexed { i, r ->
                if (i > 0) HorizontalDivider(color = colors.line)
                when (r) {
                    is PastEntry.Event -> EntryRow(r.title, r.repeated, eventLine(r), { onEvent(r) }, bar = { Box(Modifier.padding(vertical = 4.dp).width(4.dp).fillMaxHeight().background(paintOf(paint, r.color), RoundedCornerShape(2.dp))) })
                    is PastEntry.Task -> EntryRow(r.title, r.repeated, taskLine(r), { onTask(r.id) }, sign = R.drawable.ic_check to colors.accent) {
                        if (r.reopens) {
                            val again = label(R.string.day__reopenAria, r.title)
                            TextButton(onClick = { onReopen(r.id) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = again }) { ButtonLabel(label(R.string.day__reopen)) }
                        }
                    }
                    is PastEntry.TickedList -> EntryRow(r.title, false, label(R.string.past__listLine, r.total.toString(), r.total.toString(), shortDay(r.day)), { onList(r.id) }, sign = R.drawable.ic_list_checks to colors.warning)
                }
            }
        }
    }
}

@Composable
private fun EntryRow(
    title: String, repeated: Boolean, line: String, onOpen: () -> Unit,
    bar: (@Composable () -> Unit)? = null,
    sign: Pair<Int, androidx.compose.ui.graphics.Color>? = null,
    beside: @Composable () -> Unit = {},
) {
    val colors = Aregoland.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).height(IntrinsicSize.Min).heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen).padding(vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            bar?.invoke()
            sign?.let { (glyph, ink) -> Glyph(glyph, contentDescription = null, tint = ink, size = glyphSize(16.sp)) }
            Column(Modifier.weight(1f)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        title, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    if (repeated) Glyph(R.drawable.ic_repeat, contentDescription = null, tint = colors.textMuted, size = glyphSize(12.sp))
                }
                Small(line)
            }
        }
        beside()
    }
}

@Composable
private fun shortDay(iso: String): String = dateText(iso, "EEEdMMM", appFormatLocale())

@Composable
private fun eventLine(r: PastEntry.Event): String {
    val at = if (r.endDate != r.date) "${shortDay(r.date)} – ${shortDay(r.endDate)}" else shortDay(r.date) + r.time?.let { " · $it" }.orEmpty()
    return if (r.repeated) label(R.string.past__lastOn, at) else at
}

@Composable
private fun taskLine(r: PastEntry.Task): String = when {
    r.calledOff -> "${label(R.string.day__finishedCancelled)} · ${shortDay(r.day)}"
    else -> label(if (r.repeated) R.string.past__lastDoneOn else R.string.past__doneOn, shortDay(r.day))
}

/** Buttons at the end of a notice. */
@Composable
private fun Buttons(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxWidth().padding(top = 8.dp), contentAlignment = Alignment.CenterEnd) { ActionRow(content = content) }
}

/** What „Löschen" is asked for: the period and what goes at once. */
private data class Asked(val months: Int, val going: PastCounts)

/** „Automatisch löschen"; [onOpen] = „Vergangenes ansehen", null where the person came from the page itself. */
@Composable
internal fun AlltagPastSettings(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onOpen: (() -> Unit)? = null) {
    val stored = rememberStoredSettings(day) { day.past.settings() }
    val refusal = rememberRefusal(day)
    val work = rememberCoroutineScope()
    var asked by remember { mutableStateOf<Asked?>(null) }
    BackHandler(onBack = onBack)
    // A period that would delete something at once is asked for first; the old value stands until „Löschen".
    val take: (Int) -> Unit = { months ->
        work.launch {
            val going = withContext(Dispatchers.Default) { runCatching { day.past.going(months) }.getOrNull() } ?: return@launch
            asked = if (going.all > 0) Asked(months, going) else null
            if (going.all == 0) stored.write(refusal) { day.past.set(true, months) }
        }
    }
    val question: @Composable () -> Unit = {
        asked?.let { a ->
            DeletesAtOnce(a, onCancel = { asked = null }) {
                asked = null
                stored.write(refusal) {
                    day.past.set(true, a.months)
                    day.past.sweep()
                }
            }
        }
    }
    HelpPageFrame(label(R.string.past__title), onBack, onMenu) {
        MenuGroup(R.string.past__autoTitle) {
            val s = stored.value ?: return@MenuGroup
            SettingPart(first = true) {
                SwitchLine(label(R.string.past__autoSwitch), null, s.on) { on ->
                    if (on) {
                        take(s.months)
                    } else {
                        asked = null
                        stored.write(refusal) { day.past.set(false) }
                    }
                }
                if (!s.on) question()
                RefusalLine(refusal)
            }
            if (s.on) {
                SettingPart {
                    BlockField(label(R.string.past__autoPeriod)) {
                        Segments(s.choices.map { label(PERIODS.getValue(it)) }, s.choices.indexOf(s.months), least = 48.dp) { i ->
                            s.choices[i].let { if (it == s.months) asked = null else take(it) }
                        }
                        question()
                    }
                }
            }
        }
        if (onOpen != null) MenuCard { PastRow(label(R.string.past__view), onOpen) }
    }
}

@Composable
private fun DeletesAtOnce(asked: Asked, onCancel: () -> Unit, onDelete: () -> Unit) {
    val colors = Aregoland.colors
    val g = asked.going
    val parts = listOf(R.plurals.past__events to g.events, R.plurals.past__tasks to g.tasks, R.plurals.past__lists to g.lists)
        .filter { it.second > 0 }.map { (name, n) -> pluralStringResource(name, n, n.toString()) }
    // Android 7 has no list form of its own: the plain one, as `formatNameList` on the web.
    val what = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListFormatter.getInstance(appFormatLocale()).format(parts) else parts.joinToString(", ")
    // The arguments stand in the order of the English text.
    NoticeBox(
        NoticeKind.DANGER, pluralStringResource(R.plurals.past__going, g.all, what, label(OLDER.getValue(asked.months))),
        Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
    ) {
        Buttons {
            TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.common__cancel)) }
            Button(
                onClick = onDelete, modifier = Modifier.heightIn(min = 48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
            ) { ButtonLabel(label(R.string.common__delete)) }
        }
    }
}
