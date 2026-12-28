@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.icu.text.DateIntervalFormat
import android.icu.util.DateInterval
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TaskBlock
import eu.aregoland.app.day.WeekPlan
import eu.aregoland.app.day.WeekPlanTask
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The week-plan help (card 5 5.63, 4477zl; the web's `WeekPlanDialog.tsx`):
 * „Neue Woche – kurz planen?" on top of „Tag" and the page „Woche planen" in
 * two steps — the time blocks, then tasks, each stored as it is added.
 *
 * Not yet here: „Zum Wochenplan" of Kochen, which native has no page for
 * (4479c).
 */

/** „Neue Woche – kurz planen?" (`WeekPlanImpulse`): „Los geht's" ([onAnswer] true) or „Später"; both put it away for this week. */
@Composable
internal fun WeekPlanCard(onAnswer: (Boolean) -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().background(colors.accentSoft, shape).border(1.dp, colors.accent.copy(alpha = 0.3f), shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LineGlyph(R.drawable.ic_calendar_range, 20.sp, MaterialTheme.typography.bodyMedium, colors.accent)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label(R.string.day__weekPlanImpulseTitle), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
                Text(label(R.string.day__weekPlanImpulseBody), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
            }
        }
        Button(onClick = { onAnswer(true) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.day__weekPlanStart)) }
        TextButton(onClick = { onAnswer(false) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.day__weekPlanLater)) }
    }
}

private const val STEPS = 2

/** The tasks just made, kept over a rotation; a block goes as its name, colour and icon. */
private val MadeSaver = listSaver<List<WeekPlanTask>, String?>(
    save = { all -> all.flatMap { listOf(it.id, it.title, it.block?.name, it.block?.color, it.block?.icon) } },
    restore = { it.chunked(5).map { (id, title, name, color, icon) -> WeekPlanTask(id.orEmpty(), title.orEmpty(), name?.let { n -> TaskBlock(n, color, icon) }) } },
)

@Composable
internal fun AlltagWeekPlanPage(
    day: DayView,
    /** Any day of the week planned. */
    at: String,
    paint: DayPaint,
    /** Stores a task and gives it back when it lies there; null = refused, its title stays (4477afc). */
    onAdd: suspend (title: String, date: String, block: String) -> WeekPlanTask?,
    onCooking: () -> Unit,
    tick: () -> Int,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    var plan by remember { mutableStateOf<WeekPlan?>(null) }
    Reread(day, at, tick = tick) { withContext(Dispatchers.Default) { runCatching { day.weekPlan.read(at) }.getOrNull() }?.let { plan = it } }
    var step by rememberSaveable { mutableIntStateOf(0) }
    var made by rememberSaveable(stateSaver = MadeSaver) { mutableStateOf(emptyList<WeekPlanTask>()) }
    var title by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable { mutableStateOf("") }
    var block by rememberSaveable { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    BackHandler { onBack() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.day__weekPlanTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val wide = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    if (step > 0) OutlinedButton(onClick = { step-- }, modifier = wide) { ButtonLabel(label(R.string.common__back)) }
                    Button(onClick = { if (step < STEPS - 1) step++ else onBack() }, modifier = wide) {
                        ButtonLabel(label(if (step < STEPS - 1) R.string.common__next else R.string.day__weekPlanDone), fontWeight = FontWeight.Bold)
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val p = plan ?: return@Scaffold
        // Each step starts at its top.
        val scroll = rememberSaveable(step, saver = androidx.compose.foundation.ScrollState.Saver) { androidx.compose.foundation.ScrollState(0) }
        Box(Modifier.fillMaxSize().padding(inner).imePadding().verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                CardHeading(label(if (step == 0) R.string.day__weekPlanStepBlocks else R.string.day__weekPlanTasksTitle), if (step == 0) R.drawable.ic_calendar_range else R.drawable.ic_list_checks)
                WeekAndSteps(p.days, step)
                if (step == 0) {
                    Said(label(R.string.day__weekPlanIntro))
                    if (p.blocks.isEmpty()) {
                        Note(colors.accentSoft) { Said(label(R.string.day__weekPlanBlocksNone), colors.text) }
                    } else {
                        Note(colors.accentSoft) {
                            Text(
                                pluralStringResource(R.plurals.day__weekPlanBlocksHave, p.blocks.size, p.blocks.size.toString()),
                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                                color = colors.text,
                            )
                            Said(label(R.string.day__weekPlanBlocksHaveDesc))
                        }
                    }
                    Note(colors.surface2) {
                        Said(label(R.string.day__weekPlanMealsInCooking), colors.text)
                        if (!p.cooking) TextButton(onClick = onCooking, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.day__weekPlanCookingOn)) }
                    }
                } else {
                    Said(label(R.string.day__weekPlanTasksHint))
                    fun submit() {
                        val said = title.trim()
                        if (said.isEmpty()) return
                        // A block deleted meanwhile is no longer one.
                        val at = block.takeIf { b -> p.blocks.any { it.first == b } }.orEmpty()
                        title = ""
                        refusal.clear()
                        scope.launch {
                            val task = onAdd(said, date, at)
                            if (task != null) {
                                made = listOf(task) + made
                                return@launch
                            }
                            if (title.isEmpty()) title = said
                            refusal.tell(day)
                        }
                    }
                    val hint = label(R.string.day__weekPlanTaskPlaceholder)
                    val add = label(R.string.day__weekPlanTaskAdd)
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = title,
                                onValueChange = { title = it },
                                placeholder = { Text(hint, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                                keyboardActions = KeyboardActions(onDone = { submit() }),
                                modifier = Modifier.weight(1f).semantics { contentDescription = hint },
                            )
                            FilledIconButton(onClick = { submit() }, enabled = title.isNotBlank(), modifier = Modifier.size(48.dp).semantics { contentDescription = add }) {
                                Glyph(R.drawable.ic_plus, null, size = 18.dp)
                            }
                        }
                        RefusalLine(refusal)
                    }
                    val names = stringArrayResource(R.array.calendar__weekdaysShort)
                    val days = listOf("" to label(R.string.day__weekPlanTaskDayNone)) + p.days.mapIndexed { i, d -> d to "${names.getOrElse(i) { "" }} ${d.takeLast(2).trimStart('0')}." }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PickSelect(days, date, label(R.string.day__weekPlanTaskDayLabel), Modifier.weight(1f)) { date = it }
                        if (p.blocks.isNotEmpty()) {
                            PickSelect(listOf("" to label(R.string.day__weekPlanTaskBlockNone)) + p.blocks, block, label(R.string.day__weekPlanTaskBlockLabel), Modifier.weight(1f)) { block = it }
                        }
                    }
                    if (made.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Small(label(R.string.day__weekPlanTasksAdded))
                            made.forEach { MadeRow(it, paint) }
                        }
                    }
                    Note(colors.surface2) { Said(label(R.string.day__weekPlanSoftNote), colors.text) }
                }
            }
        }
    }
}

/** The week in the app's language and the dots of the steps. */
@Composable
private fun WeekAndSteps(days: List<String>, step: Int) {
    val colors = Aregoland.colors
    val locale = LocalConfiguration.current.locales[0]
    val range = remember(days, locale) {
        if (days.isEmpty()) return@remember ""
        DateIntervalFormat.getInstance("dMMMMy", locale)
            .format(DateInterval(calendarOf(days.first()).timeInMillis, calendarOf(days.last()).timeInMillis), StringBuffer(), java.text.FieldPosition(0)).toString()
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Small(range)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            repeat(STEPS) { i ->
                Box(Modifier.height(8.dp).width(if (i == step) 24.dp else 8.dp).background(if (i == step) colors.accent else colors.line, CircleShape))
            }
        }
    }
}

@Composable
private fun Said(text: String, color: Color = Aregoland.colors.textMuted) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = color)

@Composable
private fun Note(ground: Color, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().background(ground, RoundedCornerShape(12.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { content() }
}

@Composable
private fun MadeRow(task: WeekPlanTask, paint: DayPaint) {
    val colors = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().background(colors.surface2, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(R.drawable.ic_check, null, tint = colors.iconGreen, size = glyphSize(14.sp))
        Text(task.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        task.block?.let { BlockPill(it, paint) }
    }
}
