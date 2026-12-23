@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TaskDepends
import eu.aregoland.app.day.TaskEditing
import eu.aregoland.app.day.TaskReminderRow
import eu.aregoland.app.day.member
import eu.aregoland.app.day.undefMark
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/*
 * „Neue Aufgabe" / „Aufgabe bearbeiten" (card 5 5.39, 5.45, `TaskEditorModal`),
 * native 4477qz — its base: under „Wann" the title, the due date and the
 * reminder rows, under „Was" the description and the colour, in „Weitere
 * Angaben" the repetition and the switches (`AlltagTaskMore.kt`, 4477sp); the main action at the bottom outside the list,
 * never greyed — without a title the task is called „Aufgabe". An existing
 * task has „Löschen", asked twice. What a field means for the task is the
 * core's (`task_editor.rs`); a value of a part not shown here stays as stored.
 *
 * Below stand the sub-tasks of a stored task (5.49, 4477sq): one added or
 * opened stands at once; a new task says it has to be saved first.
 *
 * Not yet here: „Duplizieren" and photos (4477sr), „Für wen" —
 * so only a task that is the person's alone opens (4477rb).
 */

/** Where the page starts: the stored task or occurrence [id], or a new one with the due date [due]. */
data class TaskStart(val id: String?, val due: String = "")

/** The open page across a configuration change; nothing saved = none open. */
internal val TaskStartSaver = listSaver<TaskStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.id, it.due) },
    restore = { l -> if (l.isEmpty()) null else TaskStart(l[0], l[1].orEmpty()) },
)

/** What the page reads before it opens: the task and its rows, the repeat fields, a rule the fields cannot express in words, the stored colour and the colour row. */
private class TaskRead(
    val of: TaskEditing,
    val repeat: RepeatValue,
    val lockedRule: List<Pair<String, String?>>?,
    val color: String,
    val row: List<String>,
)

private val CHOICES = listOf(
    "due" to R.string.day__reminderOnDue,
    "day1" to R.string.calendar__rem1day,
    "week1" to R.string.day__reminderWeekBefore,
    "custom" to R.string.calendar__remCustom,
    "date" to R.string.day__reminderOnDate,
)
private val LEAD_UNITS = listOf("days" to R.string.calendar__unitDays, "weeks" to R.string.calendar__unitWeeks)

/** The reminder rows across a configuration change, as one line of text. */
private val TaskReminderSaver = Saver<List<TaskReminderRow>, String>(
    save = { rows -> JSONArray(rows.map { JSONArray(listOf(it.choice, it.minutes, it.n, it.unit, it.date)) }).toString() },
    restore = { t ->
        val a = JSONArray(t)
        (0 until a.length()).map { a.getJSONArray(it) }.map { TaskReminderRow(it.getString(0), it.getInt(1), it.getInt(2), it.getString(3), it.getString(4)) }
    },
)

@Composable
fun AlltagTaskForm(day: DayView, paint: DayPaint, start: TaskStart, onDone: () -> Unit, onOpen: (String) -> Unit, onMenu: (MenuEntry) -> Unit) {
    var read by remember { mutableStateOf<TaskRead?>(null) }
    var gone by remember { mutableStateOf(false) }
    LaunchedEffect(start) {
        val r = withContext(Dispatchers.Default) {
            runCatching {
                day.tasks.editing(start.id)?.let { of ->
                    val (repeat, locked) = ruleRepeat(day, of.task?.member("recurrence") as? String ?: "", of.task?.member("dueDate") as? String ?: start.due)
                    val color = (of.task?.member("color") as? String).orEmpty()
                    TaskRead(of, repeat, locked, if (color.isEmpty()) "" else paint.valueOf(color), paint.row())
                }
            }.getOrNull()
        }
        read = r
        gone = r == null
    }
    BackHandler { onDone() }
    // The task went meanwhile, or somebody joined it on another device.
    if (gone) LaunchedEffect(Unit) { onDone() }
    read?.let { TaskForm(day, paint, start, it, onDone, onOpen, onMenu) }
}

@Composable
private fun TaskForm(day: DayView, paint: DayPaint, start: TaskStart, r: TaskRead, onDone: () -> Unit, onOpen: (String) -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val task = r.of.task
    var title by rememberSaveable { mutableStateOf(task?.member("title") as? String ?: "") }
    var due by rememberSaveable { mutableStateOf(if (task == null) start.due else task.member("dueDate") as? String ?: "") }
    var description by rememberSaveable { mutableStateOf(task?.member("description") as? String ?: "") }
    var reminders by rememberSaveable(stateSaver = TaskReminderSaver) { mutableStateOf(r.of.reminders) }
    var rep by rememberSaveable(stateSaver = RepeatSaver) { mutableStateOf(r.repeat) }
    var sw by rememberSaveable(stateSaver = TaskSwitchesSaver) { mutableStateOf(r.of.switches) }
    // A saved task opens with „Hängt von etwas ab" on when it does.
    var depends by rememberSaveable(stateSaver = TaskDependsSaver) {
        mutableStateOf(TaskDepends(r.of.switches.timeBlockOn || r.of.waits.isNotEmpty(), r.of.waits.isNotEmpty(), r.of.waits))
    }
    var color by rememberSaveable { mutableStateOf(r.color) }
    var colourRow by rememberSaveable { mutableStateOf(r.row) }
    var colourPageOpen by rememberSaveable { mutableStateOf(false) }
    var moreOpen by rememberSaveable { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf(false) }
    // What the date choice is open for: "due", "until" or the number of a reminder row.
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    var pickingWait by rememberSaveable { mutableStateOf(false) }
    var subTitle by rememberSaveable { mutableStateOf("") }
    var writing by remember { mutableStateOf(false) }
    // Kept while a page of a choice stands in front.
    val scroll = rememberScrollState()

    // The last whole date: while one is typed the field holds none.
    var anchor by rememberSaveable { mutableStateOf(due) }

    /** The due date moved: the preset weekday of the repetition follows it. */
    fun changeDue(next: String) {
        if (isDate(next)) {
            rep = repeatFollow(rep, anchor, next)
            anchor = next
        }
        due = next
    }

    BackHandler(enabled = asking) { asking = false }
    val hasDue = isDate(due)
    val ruleLocked = r.lockedRule != null
    val untilError = if (ruleLocked || !hasDue) null else repeatUntilError(rep, due, R.string.day__recurEndUntilBeforeDue)
    val untitled = label(R.string.day__taskUntitled)

    if (colourPageOpen) {
        BackHandler { colourPageOpen = false }
        fun changeRow(next: List<String>) {
            colourRow = next
            scope.launch { withContext(Dispatchers.Default) { paint.saveRow(next) } }
        }
        ColourPage(
            paint = paint,
            row = colourRow,
            current = color.ifEmpty { "blue" },
            previewTitle = title.trim().ifEmpty { context.getString(R.string.day__widget__neutralTask) },
            onRemove = { v -> changeRow(colourRow.filter { it != v }) },
            onTake = { v ->
                if (v !in colourRow) changeRow(colourRow + v)
                color = v
                colourPageOpen = false
            },
            onBack = { colourPageOpen = false },
            onMenu = onMenu,
        )
        return
    }

    val pick = picking
    if (pick != null) {
        BackHandler { picking = null }
        val at = pick.toIntOrNull()
        AlltagDatePage(
            value = listOf(if (at != null) reminders.getOrNull(at)?.date.orEmpty() else if (pick == "until") rep.until else due, due, DayView.today()).first(::isDate),
            pickMonth = false,
            onPick = { iso ->
                when {
                    at != null -> reminders = reminders.mapIndexed { i, row -> if (i == at) row.copy(date = iso) else row }
                    pick == "until" -> rep = rep.copy(until = iso)
                    else -> changeDue(iso)
                }
                picking = null
            },
            onBack = { picking = null },
            onMenu = onMenu,
        )
        return
    }

    if (pickingWait) {
        BackHandler { pickingWait = false }
        TaskWaitPage(
            choices = r.of.choices.filter { c -> depends.rows.none { it.key == c.key } },
            listNames = r.of.listNames,
            onPick = {
                depends = depends.copy(rows = depends.rows + it)
                pickingWait = false
            },
            onBack = { pickingWait = false },
            onMenu = onMenu,
        )
        return
    }

    /** One write, then the page closes; a second tap waits for nothing more. */
    fun write(change: () -> Unit) {
        if (writing) return
        writing = true
        scope.launch {
            withContext(Dispatchers.Default) { runCatching(change) }
            onDone()
        }
    }

    fun save() {
        // Never greyed; only a wrong end of the repetition holds it, red at its field.
        if (untilError != null) {
            moreOpen = true
            return
        }
        val said = title.trim().ifEmpty { untitled }
        val rows = reminders
        val repeat = rep
        val switches = sw
        val waitsFor = depends
        val fields = JSONObject()
            .put("title", said)
            .put("dueDate", if (hasDue) due else undefMark())
            .put("description", description.trim().ifEmpty { null } ?: undefMark())
            // An untouched colour stays as it was stored.
            .put("color", if (color.isEmpty()) undefMark() else if (color == r.color) task?.member("color") ?: color else color)
        write {
            // A rule the fields cannot express is not named, so it stays.
            val rule = if (hasDue && !ruleLocked) repeatRule(day, repeat) else null
            if (!ruleLocked) fields.put("recurrence", rule ?: undefMark())
            day.tasks.save(task?.optString("id"), fields, rows, switches, hasDue && (ruleLocked || rule != null), waitsFor)
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(label(if (task != null) R.string.day__taskEdit else R.string.day__taskNew)) },
                navigationIcon = {
                    IconButton(onClick = onDone) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            Surface(color = colors.surface) {
                Column {
                    HorizontalDivider(color = colors.line)
                    Box(Modifier.fillMaxWidth().imePadding().padding(16.dp), contentAlignment = Alignment.Center) {
                        Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (asking && task != null) {
                                val series = (task.member("recurrence") as? String).orEmpty().isNotEmpty()
                                PageDeleteQuestion(
                                    question = label(R.string.day__taskDeleteTitle, title.trim().ifEmpty { task.member("title") as? String ?: "" }),
                                    final = label(if (series) R.string.day__taskDeleteFinalSeries else R.string.day__taskDeleteFinal),
                                    onCancel = { asking = false },
                                    onConfirm = { write { day.tasks.remove(task.optString("id")) } },
                                )
                            } else {
                                if (task != null) {
                                    OutlinedButton(
                                        onClick = { asking = true },
                                        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                    ) {
                                        Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                        Text(" " + label(R.string.day__editorDelete))
                                    }
                                }
                                Button(onClick = ::save, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                    if (task != null) {
                                        Glyph(R.drawable.ic_check, null, size = 16.dp)
                                        Text(" " + label(R.string.day__editorSave))
                                    } else {
                                        Text(label(R.string.day__taskCreate))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                Group(label(R.string.calendar__form__groupWhen)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text(label(R.string.day__editorTitle)) },
                        placeholder = { Text(label(R.string.day__taskPlaceholder)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    DateField(label(R.string.day__taskCard__dueDate), due, ::changeDue, { picking = "due" }, error = null, modifier = Modifier.fillMaxWidth())
                    HorizontalDivider(color = colors.line)
                    TaskReminders(reminders, hasDue, onPickDate = { picking = it.toString() }, onAdd = { reminders = reminders + day.tasks.newReminder() }) { reminders = it }
                }
                Group(label(R.string.day__taskGroupWhat)) {
                    OutlinedTextField(
                        value = description,
                        onValueChange = { description = it },
                        label = { Text(label(R.string.day__descriptionOptional)) },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    HorizontalDivider(color = colors.line)
                    Text(label(R.string.day__taskCard__color), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
                    ColourRow(paint, colourRow, color, onColor = { color = it }, onMore = { colourPageOpen = true })
                    val none = color.isEmpty()
                    FilterChip(
                        selected = none,
                        onClick = { color = "" },
                        label = { Text(label(R.string.day__editorColorNone)) },
                        leadingIcon = if (none) {
                            { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                        } else {
                            null
                        },
                    )
                }
                // „Weitere Angaben": its line names the switches that are on.
                val repeats = hasDue && (ruleLocked || rep.on)
                MoreCard(taskMoreSummary(sw, hasDue, repeats, depends), moreOpen, { moreOpen = !moreOpen }) {
                    val locked = r.lockedRule
                    val needsDue = if (hasDue) null else label(R.string.day__editorRecurNeedsDueDate)
                    if (locked != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(label(R.string.day__taskCard__recurrence), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
                            Text(recurText(locked), style = MaterialTheme.typography.bodyMedium, color = colors.text)
                            if (needsDue != null) Small(needsDue)
                        }
                    } else {
                        RepeatPart(rep, due, untilError, onPickUntil = { picking = "until" }, blockedBy = needsDue) { rep = it }
                    }
                    TaskSwitchParts(sw, r.of, hasDue, repeats, depends, onPickWait = { pickingWait = true }, onDepends = { depends = it }) { sw = it }
                }
                if (task != null && r.of.holdsSubs) {
                    TaskSubsGroup(day, task.optString("id"), subTitle, { subTitle = it }, onOpen)
                } else if (task == null && !(sw.listOn && sw.listId.isNotEmpty())) {
                    Small(label(R.string.day__editorSubtasksNeedSave))
                }
            }
        }
    }
}

/** The Erinnerung rows of a task (4894): what each counts from with its time; „Eigene" asks days or weeks before, „An einem bestimmten Tag" its date. */
@Composable
private fun TaskReminders(rows: List<TaskReminderRow>, hasDue: Boolean, onPickDate: (Int) -> Unit, onAdd: () -> Unit, onChange: (List<TaskReminderRow>) -> Unit) {
    val colors = Aregoland.colors
    val name = label(R.string.day__taskCard__reminder)
    val customName = label(R.string.calendar__reminderCustomValue)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(name, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        rows.forEachIndexed { i, r ->
            fun put(next: TaskReminderRow) = onChange(rows.mapIndexed { j, x -> if (j == i) next else x })
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PickSelect(CHOICES.map { it.first to label(it.second) }, r.choice, name, Modifier.weight(1f)) { put(r.copy(choice = it)) }
                TimeField(label(R.string.day__reminderTime), clockOf(r.minutes), enabled = true, error = null, modifier = Modifier.width(104.dp)) { t ->
                    if (TIME.matches(t)) put(r.copy(minutes = t.take(2).toInt() * 60 + t.takeLast(2).toInt()))
                }
                IconButton(onClick = { onChange(rows.filterIndexed { j, _ -> j != i }) }) {
                    Glyph(R.drawable.ic_x, label(R.string.day__taskPhotoRemove), size = 18.dp)
                }
            }
            if (r.choice == "custom") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    NumberBox(r.n, customName, Modifier.width(88.dp)) { put(r.copy(n = it)) }
                    PickSelect(LEAD_UNITS.map { it.first to label(it.second) }, r.unit, customName, Modifier.weight(1f)) { put(r.copy(unit = it)) }
                    Text(label(R.string.day__reminderBefore), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
                }
            }
            if (r.choice == "date") {
                DateField(label(R.string.day__reminderOnDate), r.date, { put(r.copy(date = it)) }, { onPickDate(i) }, error = null, modifier = Modifier.fillMaxWidth())
            }
        }
        if (!hasDue && rows.any { it.choice != "date" }) Small(label(R.string.day__editorReminderNeedsDueDate))
        TextButton(onClick = onAdd) {
            Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
            Text(" " + label(R.string.calendar__bdAddReminder))
        }
    }
}

/** Minutes since midnight as „HH:MM". */
private fun clockOf(minutes: Int): String = "%02d:%02d".format(java.util.Locale.ROOT, minutes / 60, minutes % 60)
