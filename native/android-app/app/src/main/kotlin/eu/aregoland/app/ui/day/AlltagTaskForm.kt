@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.InvitePeople
import eu.aregoland.app.day.TaskDepends
import eu.aregoland.app.day.TaskEditing
import eu.aregoland.app.day.TaskFor
import eu.aregoland.app.day.TaskReminderRow
import eu.aregoland.app.day.TaskTurns
import eu.aregoland.app.day.member
import eu.aregoland.app.day.undefMark
import eu.aregoland.app.house.HouseTaskPage
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpChapterPage
import eu.aregoland.app.ui.help.HelpLink
import eu.aregoland.app.ui.help.MANUAL_DAY
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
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
 * „Duplizieren" (4477sr) turns the page into „Neue Aufgabe" with everything
 * as it stands and the photos as the copy's own; nothing is saved before
 * „Aufgabe erstellen". A picked photo is stored at once and deleted again
 * when no task took it (`TaskPhotos.sweep`).
 *
 * „Für wen" (4477sw, 1108d, 5.60, 5.66) stands between „Wann" and „Was" once
 * there is a contact: one row per person, me first, and with somebody else in
 * it „Erledigung muss ich bestätigen". Saving sends the task to them and to
 * the people of its list, and tells who was taken out (`TaskAnswers`).
 *
 * A task made in a Kreis group (4477vv) offers the group's members instead,
 * from two people on „Abwechselnd erledigen" (5267x), and „Für alle in der
 * Gruppe sichtbar" (4894): whoever of the group does not get it sees it.
 *
 * Somebody else's task (4477vw, 163b) opens to look at: every field shows its
 * value and takes nothing ([LocalLookOnly]), „Für wen" names who got it, and
 * only „Löschen" stands below — it leaves the task, its creator hears of it.
 *
 * A house's task (4478er, 0.1.119) is the same page with [HouseTaskEdit]: only
 * the house's members, all ticked on a new one, „Für alle im Haus sichtbar",
 * its photos, its points where the house has some, the priority, and this device's own list,
 * time block and „Wartet auf …" (4894u). It is read and saved in the house; „Löschen" takes it from every member.
 */

/** The house a task on this page belongs to. */
class HouseTaskEdit(internal val page: HouseTaskPage, internal val id: String)

/** Where the page starts: the stored task or occurrence [id], or a new one with the due date [due]. */
data class TaskStart(val id: String?, val due: String = "")

/** The open page across a configuration change; nothing saved = none open. */
internal val TaskStartSaver = listSaver<TaskStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.id, it.due) },
    restore = { l -> if (l.isEmpty()) null else TaskStart(l[0], l[1].orEmpty()) },
)

/** What the page reads before it opens: the task and its rows, the repeat fields, a rule the fields cannot express in words, the stored colour and the colour row. */
private data class TaskRead(
    val of: TaskEditing,
    val repeat: RepeatValue,
    val lockedRule: List<Pair<String, String?>>?,
    val color: String,
    val row: List<String>,
    val people: InvitePeople,
    val ownName: String,
    /** The group's name when the task was made in one (empty = nothing names it), and whether all of it sees the task. */
    val group: String?,
    val visible: Boolean,
    /** A house's task: what the house gives per task (null = no points) and the task's own count. */
    val points: Int? = null,
    val reward: Int? = null,
) {
    /** The group's people who do not get it when it is for [people]. */
    fun left(people: List<String>): List<String> = this.people.rows.map { it.id }.filter { row -> people.none { this.people.same(it, row) } }
}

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
fun AlltagTaskForm(day: DayView, paint: DayPaint, start: TaskStart, onDone: () -> Unit, onOpen: (String) -> Unit, onMenu: (MenuEntry) -> Unit, house: HouseTaskEdit? = null) {
    var read by remember { mutableStateOf<TaskRead?>(null) }
    var gone by remember { mutableStateOf(false) }
    LaunchedEffect(start) {
        val r = withContext(Dispatchers.Default) {
            runCatching {
                val home = house?.let { it.page.editing(it.id, start.id) ?: return@runCatching null }
                (home?.of ?: day.tasks.editing(start.id))?.let { of ->
                    val (repeat, locked) = ruleRepeat(day, of.task?.member("recurrence") as? String ?: "", of.task?.member("dueDate") as? String ?: start.due)
                    val color = (of.task?.member("color") as? String).orEmpty()
                    if (home != null) return@let TaskRead(
                        of, repeat, locked, if (color.isEmpty()) "" else paint.valueOf(color), paint.row(), home.people, day.ownName(), home.house, home.visible, home.points, home.reward,
                    )
                    val known = day.invitePeople()
                    // Of somebody else's task the group's people are not mine to choose from.
                    val place = of.group?.takeIf { !of.locked }?.let { day.groupPlace(it, known) }
                    TaskRead(of, repeat, locked, if (color.isEmpty()) "" else paint.valueOf(color), paint.row(), place?.people ?: known, day.ownName(), place?.name, false)
                        .let { it.copy(visible = day.tasks.visibleStart(of.task, it.left(of.people.keys.toList()))) }
                }
            }.getOrNull()
        }
        read = r
        gone = r == null
    }
    BackHandler { onDone() }
    // The task went meanwhile, or has no page here.
    if (gone) LaunchedEffect(Unit) { onDone() }
    read?.let { TaskForm(day, paint, start, it, onDone, onOpen, onMenu, house) }
}

@Composable
private fun TaskForm(day: DayView, paint: DayPaint, start: TaskStart, r: TaskRead, onDone: () -> Unit, onOpen: (String) -> Unit, onMenu: (MenuEntry) -> Unit, house: HouseTaskEdit?) {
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
    // Who else it is for, without me: stored ids stay, a picked one is its row's.
    var people by rememberSaveable(stateSaver = PickedSaver) { mutableStateOf(r.of.people.keys.toList()) }
    var withMe by rememberSaveable { mutableStateOf(r.of.withMe) }
    var approval by rememberSaveable { mutableStateOf(r.of.approval) }
    var turnsOn by rememberSaveable { mutableStateOf(r.of.turns.isNotEmpty()) }
    var turnsFirst by rememberSaveable { mutableStateOf(r.of.turns.firstOrNull().orEmpty()) }
    var oneEnough by rememberSaveable { mutableStateOf(r.of.oneEnough) }
    var visible by rememberSaveable { mutableStateOf(r.visible) }
    var points by rememberSaveable { mutableStateOf(r.reward) }
    // Only a group's task is taken in turns.
    val turns = remember(people, withMe, turnsFirst) { if (r.group == null || house != null) null else day.tasks.turns(people, withMe || people.isEmpty(), turnsFirst) }?.takeIf { it.offered }
    var colourRow by rememberSaveable { mutableStateOf(r.row) }
    var colourPageOpen by rememberSaveable { mutableStateOf(false) }
    var moreOpen by rememberSaveable { mutableStateOf(false) }
    // Presses the wrong „bis" stopped (4477aih); with the card still closed they wait until it stands open.
    val stopped = remember { RefusedPress() }
    var stopWaits by remember { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf(false) }
    // What the date choice is open for: "due", "until" or the number of a reminder row.
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    var pickingWait by rememberSaveable { mutableStateOf(false) }
    var subTitle by rememberSaveable { mutableStateOf("") }
    var photos by rememberSaveable(stateSaver = TaskPhotosSaver) { mutableStateOf(r.of.photos) }
    // „Neue Liste" beside the list field: its page is open.
    var makingList by rememberSaveable { mutableStateOf(false) }
    // „Zeitblock hinzufügen" beside the time block: the page „Zeitblöcke" is open.
    var makingBlock by rememberSaveable { mutableStateOf(false) }
    // „Mehr zu Aufgaben": the manual stands in front.
    var helping by rememberSaveable { mutableStateOf(false) }
    // What the page can choose from; a list or a time block made from here comes in.
    var of by remember { mutableStateOf(r.of) }
    var picked by rememberSaveable(stateSaver = PickedSaver) { mutableStateOf(emptyList<String>()) }
    // „Duplizieren" was tapped: the page makes a new task from here on.
    var copied by rememberSaveable { mutableStateOf(false) }
    val editing = task != null && !copied
    val locked = r.of.locked
    // A photo or the copies being made; saving waits for it.
    var making by remember { mutableStateOf<Job?>(null) }
    var writing by remember { mutableStateOf(false) }
    // Kept while a page of a choice stands in front.
    val scroll = rememberScrollState()
    val refusal = rememberRefusal(day)
    val photoRefusal = rememberRefusal(day)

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

    fun make(work: suspend () -> Unit) {
        if (making != null || writing) return
        making = scope.launch {
            work()
            making = null
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) make {
            photoRefusal.clear()
            val photo = withContext(Dispatchers.IO) { day.tasks.photos.take(context.applicationContext, uri) }
            if (photo == null) return@make photoRefusal.tell(day)
            picked = picked + photo.id
            photos = photos + photo
        }
    }

    /** Leaves without saving; what was picked here goes first. */
    fun leave(then: () -> Unit) {
        if (writing) return
        if (making == null && picked.isEmpty()) return then()
        writing = true
        scope.launch {
            making?.join()
            withContext(Dispatchers.IO) { runCatching { day.tasks.photos.sweep(picked) } }
            then()
        }
    }

    BackHandler { leave(onDone) }
    fun ask(open: Boolean) {
        asking = open
        refusal.clear()
    }
    BackHandler(enabled = asking) { ask(false) }
    val hasDue = isDate(due)
    val ruleLocked = r.lockedRule != null
    val untilError = if (ruleLocked || !hasDue) null else repeatUntilError(rep, due, R.string.day__recurEndUntilBeforeDue)
    val untitled = label(R.string.day__taskUntitled)

    if (helping) {
        HelpChapterPage(MANUAL_DAY, TASKS_SECTION, onBack = { helping = false }, onMenu = onMenu)
        return
    }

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

    if (makingList) {
        AlltagListForm(
            day, ListStart(null),
            onSaved = { id ->
                sw = sw.copy(listId = id)
                makingList = false
                scope.launch {
                    withContext(Dispatchers.Default) { runCatching { day.tasks.editing(start.id) }.getOrNull() }?.let {
                        of = of.copy(lists = it.lists, ownLists = it.ownLists, listNames = it.listNames)
                    }
                }
            },
            onDone = { makingList = false },
            onMenu = onMenu,
        )
        return
    }

    if (makingBlock) {
        AlltagBlocksPage(
            day, paint,
            onStand = { of = of.copy(blocks = blockChoices(it)) },
            onPicked = { sw = sw.copy(timeBlockId = it) },
            onBack = { makingBlock = false },
            onMenu = onMenu,
        )
        return
    }

    if (pickingWait) {
        BackHandler { pickingWait = false }
        TaskWaitPage(
            choices = r.of.choices.filter { c -> depends.rows.none { it.key == c.key } },
            listNames = of.listNames,
            onPick = {
                depends = depends.copy(rows = depends.rows + it)
                pickingWait = false
            },
            onBack = { pickingWait = false },
            onMenu = onMenu,
        )
        return
    }

    /** One write, then the page closes; a second tap waits for nothing more. A refused one leaves it as it is. */
    fun write(change: () -> Unit) {
        if (writing) return
        writing = true
        scope.launch {
            making?.join()
            val done = withContext(Dispatchers.Default) { runCatching(change) }
            if (done.isSuccess) return@launch onDone()
            writing = false
            refusal.tell(day)
        }
    }

    fun save() {
        if (locked) return
        // Never greyed; only a wrong end of the repetition holds it, red at its field.
        if (untilError != null) {
            if (moreOpen) stopped.tell() else stopWaits = true
            moreOpen = true
            return
        }
        val said = title.trim().ifEmpty { untitled }
        val rows = reminders
        val repeat = rep
        val switches = sw
        val waitsFor = depends
        val whom = TaskFor(people, r.people.rows.associate { it.id to it.snapshot }, withMe, approval, if (r.group == null || house != null) null else if (visible) r.left(people) else emptyList())
        val order = turns?.order?.takeIf { turnsOn }
        val fields = JSONObject()
            .put("title", said)
            .put("dueDate", if (hasDue) due else undefMark())
            .put("description", description.trim().ifEmpty { null } ?: undefMark())
            // An untouched colour stays as it was stored.
            .put("color", if (color.isEmpty()) undefMark() else if (color == r.color) task?.member("color") ?: color else color)
        if (copied) {
            // What this page does not show goes along to the copy.
            task?.member("groupId")?.let { fields.put("groupId", it) }
            if (ruleLocked && hasDue) task?.member("recurrence")?.let { fields.put("recurrence", it) }
        }
        write {
            // A rule the fields cannot express is not named, so it stays.
            val rule = if (hasDue && !ruleLocked) repeatRule(day, repeat) else null
            if (!ruleLocked) fields.put("recurrence", rule ?: undefMark())
            if (house != null) {
                // The house writes every field, so a rule the page cannot show is named too.
                if (ruleLocked) fields.put("recurrence", task?.member("recurrence") ?: undefMark())
                check(house.page.save(house.id, if (editing) task?.optString("id") else null, fields, rows, switches, hasDue && (ruleLocked || rule != null), waitsFor, photos, picked, whom, visible, points))
                return@write
            }
            // Without a repetition the core lets the turns go.
            if (r.group != null) fields.put("turns", order?.let { JSONObject().put("order", JSONArray(it)) } ?: undefMark())
                // „Eine Person reicht" (6659l): from two people, not in turns.
                .put("oneEnough", if (turns != null && !turnsOn && oneEnough) true else undefMark())
            day.tasks.save(if (editing) task?.optString("id") else null, fields, rows, switches, hasDue && (ruleLocked || rule != null), waitsFor, photos, picked, whom)
        }
    }

    fun duplicate() = make {
        refusal.clear()
        val own = withContext(Dispatchers.IO) { day.tasks.photos.copies(photos) } ?: return@make refusal.tell(day)
        picked = picked + own.map { it.id }
        photos = own
        title = "${title.trim().ifEmpty { untitled }} ${context.getString(R.string.calendar__copySuffix)}"
        copied = true
    }

    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(if (editing) R.string.day__taskEdit else R.string.day__taskNew)) },
                navigationIcon = {
                    IconButton(onClick = { leave(onDone) }) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (asking && task != null && editing) {
                            val series = (task.member("recurrence") as? String).orEmpty().isNotEmpty()
                            PageDeleteQuestion(
                                question = label(R.string.day__taskDeleteTitle, title.trim().ifEmpty { task.member("title") as? String ?: "" }),
                                final = label(if (series) R.string.day__taskDeleteFinalSeries else R.string.day__taskDeleteFinal),
                                refusal = refusal,
                                onCancel = { ask(false) },
                                onConfirm = { write { if (house != null) check(house.page.remove(house.id, task.optString("id"), picked)) else day.tasks.remove(task.optString("id"), picked) } },
                            ) { if (house != null) NoticeBox(NoticeKind.DANGER, label(R.string.day__editorHouseTaskDeleteHint)) else if (!locked && r.of.people.isNotEmpty()) NoticeBox(NoticeKind.INFO, label(R.string.day__editorTaskDeleteSharedHint)) }
                        } else {
                            if (editing) {
                                ActionRow {
                                    OutlinedButton(
                                        onClick = { ask(true) },
                                        modifier = Modifier.heightIn(min = 44.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                    ) {
                                        Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                        ButtonLabel(label(R.string.day__editorDelete), afterGlyph = 4.dp)
                                    }
                                    if (!locked) OutlinedButton(onClick = ::duplicate, enabled = making == null, modifier = Modifier.heightIn(min = 44.dp)) {
                                        Glyph(R.drawable.ic_copy, null, size = 16.dp)
                                        ButtonLabel(label(R.string.calendar__duplicate), afterGlyph = 4.dp)
                                    }
                                }
                            }
                            if (!locked) Button(onClick = ::save, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                if (editing) {
                                    Glyph(R.drawable.ic_check, null, size = 16.dp)
                                    ButtonLabel(label(R.string.day__editorSave), afterGlyph = 4.dp)
                                } else {
                                    ButtonLabel(label(R.string.day__taskCreate))
                                }
                            }
                        }
                    }
                    if (!asking) RefusalLine(refusal)
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            CompositionLocalProvider(LocalLookOnly provides locked) { Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                if (locked) LockedLine(label(if (r.of.viewOnly) R.string.day__editorViewerHint else R.string.day__editorReadOnlyHint))
                Group(label(R.string.calendar__form__groupWhen)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text(label(R.string.day__editorTitle)) },
                        placeholder = { FieldHint(label(R.string.day__taskPlaceholder)) },
                        singleLine = true,
                        readOnly = locked,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    DateField(label(R.string.day__taskCard__dueDate), due, ::changeDue, { picking = "due" }, error = null, modifier = Modifier.fillMaxWidth())
                    HorizontalDivider(color = colors.line)
                    TaskReminders(reminders, hasDue, onPickDate = { picking = it.toString() }, onAdd = { reminders = reminders + day.tasks.newReminder() }) { reminders = it }
                }
                if (r.people.rows.isNotEmpty() || people.isNotEmpty()) {
                    Group(label(R.string.day__taskGroupFor)) {
                        val place = r.group?.ifEmpty { label(R.string.kreis__areaGroupTasks) }
                        if (!locked) Small(if (place == null) label(R.string.day__peopleFromContacts) else label(R.string.day__peopleFromGroup, place))
                        if (!locked && house == null) r.of.task?.optString("id")?.let { TaskSendingLine(day, false, it) }
                        WhomPart(day, r, people, { people = it }, withMe) { withMe = it }
                        if (locked) LockedLine(label(R.string.day__editorMembersReadOnly))
                        if (turns != null && !turnsOn && !locked) {
                            SwitchLine(label(R.string.day__oneEnough), label(if (oneEnough) R.string.day__oneEnoughOn else R.string.day__oneEnoughOff), oneEnough) { oneEnough = it }
                        }
                        if (turns != null) TurnsPart(turnsOn, { turnsOn = it }, turns, hasDue && (ruleLocked || rep.on), { turnName(r, it, people) }) { turnsFirst = it }
                        if (place != null) {
                            SwitchLine(label(if (house != null) R.string.day__taskVisibleHouse else R.string.day__taskVisibleGroup), if (visible) label(R.string.day__taskVisibleOn, place) else label(R.string.day__taskVisibleOff), visible) { visible = it }
                        }
                        val asksHint = if (locked) label(R.string.day__editorRequiresApprovalReadOnlyHint) else null
                        if (people.isNotEmpty() || (locked && approval)) SwitchLine(label(R.string.day__editorRequiresApproval), asksHint, approval) { approval = it }
                    }
                }
                Group(label(R.string.day__taskGroupWhat)) {
                    OutlinedTextField(
                        value = description,
                        onValueChange = { description = it },
                        label = { Text(label(R.string.day__descriptionOptional)) },
                        minLines = 2,
                        readOnly = locked,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    TaskPhotosField(photos, making != null, day.tasks.photos::bytes, onRemove = { p -> photos = photos.filter { it.id != p.id } }) {
                        // A device without the system's picker and without a files app adds nothing.
                        runCatching { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
                    }
                    RefusalLine(photoRefusal)
                    HorizontalDivider(color = colors.line)
                    Text(label(R.string.day__taskCard__color), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
                    ColourRow(paint, colourRow, color, onColor = { color = it }, onMore = { colourPageOpen = true })
                    val none = color.isEmpty()
                    FilterChip(
                        selected = none,
                        enabled = !locked,
                        onClick = { color = "" },
                        label = { Text(label(R.string.day__editorColorNone)) },
                        leadingIcon = if (none) {
                            { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                        } else {
                            null
                        },
                    )
                }
                if (r.points != null) HousePoints(r.points, points) { points = it }
                val repeats = hasDue && (ruleLocked || rep.on)
                val onUnfolded = {
                    if (stopWaits) stopped.tell()
                    stopWaits = false
                }
                MoreCard(moreOpen, { moreOpen = !moreOpen }, onUnfolded) {
                    val locked = r.lockedRule
                    val needsDue = if (hasDue) null else label(R.string.day__editorRecurNeedsDueDate)
                    if (locked != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(label(R.string.day__taskCard__recurrence), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
                            Text(recurText(locked), style = MaterialTheme.typography.bodyMedium, color = colors.text)
                            if (needsDue != null) Small(needsDue)
                        }
                    } else {
                        RepeatPart(rep, due, untilError, onPickUntil = { picking = "until" }, blockedBy = needsDue, stopped = stopped) { rep = it }
                    }
                    TaskSwitchParts(sw, of, hasDue, repeats, depends, onPickWait = { pickingWait = true }, onNewList = { makingList = true }, onNewBlock = { makingBlock = true }, onDepends = { depends = it }, house = house != null) { sw = it }
                }
                if (task != null && editing && r.of.holdsSubs) {
                    TaskSubsGroup(
                        day, task.optString("id"),
                        read = { id -> if (house != null) house.page.subs(house.id, id) else day.tasks.subs(id) },
                        onAdd = { id, said -> if (house != null) house.page.addSub(house.id, id, said) else day.tasks.addSub(id, said) },
                        { subTitle }, { subTitle = it }, onOpen = { id -> leave { onOpen(id) } })
                } else if (!editing && !(sw.listOn && sw.listId.isNotEmpty())) {
                    Small(label(R.string.day__editorSubtasksNeedSave))
                }
                HelpLink(label(R.string.day__taskHelpMore)) { helping = true }
            } }
        }
    }
}

/** „Punkte" of a house's task (6.142): empty = what the house gives, 0 = none. */
@Composable
private fun HousePoints(gives: Int, value: Int?, onChange: (Int?) -> Unit) {
    val name = label(R.string.spaces__roomTasks__fieldReward)
    Group(name) {
        OutlinedTextField(
            value = value?.toString().orEmpty(),
            onValueChange = { t -> onChange(t.filter { it in '0'..'9' }.take(POINT_DIGITS).toIntOrNull()) },
            placeholder = { Text(gives.toString()) },
            suffix = { Text(label(R.string.spaces__roomTasks__fieldRewardSuffix)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.widthIn(max = 200.dp).fillMaxWidth().semantics { contentDescription = name },
        )
    }
}

private const val POINT_DIGITS = 4

/** The people of the task: me first, then one row per contact; a member who is no contact any more keeps a row under the stored name. */
@Composable
private fun WhomPart(day: DayView, r: TaskRead, people: List<String>, onPeople: (List<String>) -> Unit, withMe: Boolean, onWithMe: (Boolean) -> Unit) {
    // Somebody else's task names who got it; the contacts offer nothing there.
    val known = if (r.of.locked) emptyList() else r.people.rows
    val left = r.of.people.filterKeys { id -> known.none { r.people.same(it.id, id) } }.entries
        .fold(emptyList<Pair<String, String>>()) { all, (id, name) -> if (all.any { r.people.same(it.first, id) }) all else all + (id to name) }
    val rows = listOf(PersonRow(SELF_ROW, label(R.string.day__peopleSelfRow, r.ownName.ifEmpty { label(R.string.menschen__unknownLabel) }), label(R.string.day__peopleYou))) +
        known.map { PersonRow(it.id, it.label, it.label) } + left.map { (id, name) -> PersonRow(id, name, name) }
    val pickedRows = rows.drop(1).map { it.value }.filter { row -> people.any { r.people.same(it, row) } }
    PeoplePart(rows, (if (withMe || people.isEmpty()) listOf(SELF_ROW) else emptyList()) + pickedRows, r.group) { next ->
        // No task for nobody: one tick stays; me alone is an own task.
        onWithMe(SELF_ROW in next)
        var out = people.filter { x -> pickedRows.none { it !in next && r.people.same(it, x) } }
        for (id in next) if (id != SELF_ROW && id !in pickedRows) out = day.togglePerson(out, id, r.people)
        onPeople(out)
    }
}

/** One of the [people] by the name its row shows; me by my own. */
private fun turnName(r: TaskRead, id: String, people: List<String>): String =
    if (id !in people) r.ownName else r.people.rows.firstOrNull { r.people.same(it.id, id) }?.label ?: r.of.people[id].orEmpty()

/** „Abwechselnd erledigen" (5267x): on a repeating task who starts and how it goes on; without a repetition that it needs one. */
@Composable
private fun TurnsPart(on: Boolean, onSwitch: (Boolean) -> Unit, turns: TaskTurns, repeats: Boolean, nameOf: (String) -> String, onFirst: (String) -> Unit) {
    SwitchLine(label(R.string.day__turnsSwitch), label(R.string.day__turnsSwitchHint), on, onSwitch)
    if (!on) return
    if (!repeats) return Small(label(R.string.day__turnsNeedRepeat))
    val name = label(R.string.day__turnsFirst)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(name, style = MaterialTheme.typography.labelMedium, color = Aregoland.colors.textMuted)
        PickSelect(turns.people.map { it to nameOf(it) }, turns.first, name, Modifier.fillMaxWidth(), onPick = onFirst)
    }
    Small(label(R.string.day__turnsAfter, turns.order.drop(1).joinToString(label(R.string.day__turnsThen)) { nameOf(it) }, nameOf(turns.first)))
}

/** The width of the time beside a reminder's choice. */
private val REMINDER_TIME = 104.dp

/** The Erinnerung rows of a task (4894): what each counts from with its time; „Eigene" asks days or weeks before, „An einem bestimmten Tag" its date. */
@Composable
private fun TaskReminders(rows: List<TaskReminderRow>, hasDue: Boolean, onPickDate: (Int) -> Unit, onAdd: () -> Unit, onChange: (List<TaskReminderRow>) -> Unit) {
    val colors = Aregoland.colors
    val name = label(R.string.day__taskCard__reminder)
    val customName = label(R.string.calendar__reminderCustomValue)
    val look = LocalLookOnly.current
    // The time stands beside the choice as long as it shows whole there (4477afx).
    val beside = timeRoom() <= REMINDER_TIME
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(name, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        rows.forEachIndexed { i, r ->
            fun put(next: TaskReminderRow) = onChange(rows.mapIndexed { j, x -> if (j == i) next else x })
            val time: @Composable (Modifier) -> Unit = { width ->
                TimeField(label(R.string.day__reminderTime), clockOf(r.minutes), enabled = true, error = null, modifier = width) { t ->
                    if (TIME.matches(t)) put(r.copy(minutes = t.take(2).toInt() * 60 + t.takeLast(2).toInt()))
                }
            }
            // Beside the time's border label every box starts below it, all of one height (4477anh).
            val top = if (beside) borderLabelRoom() else 0.dp
            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PickSelect(CHOICES.map { it.first to label(it.second) }, r.choice, name, Modifier.weight(1f).fillMaxHeight().padding(top = top), tall = true) { put(r.copy(choice = it)) }
                if (beside) time(Modifier.width(REMINDER_TIME).fillMaxHeight())
                if (!look) IconButton(modifier = Modifier.padding(top = top), onClick = { onChange(rows.filterIndexed { j, _ -> j != i }) }) {
                    Glyph(R.drawable.ic_x, label(R.string.day__taskPhotoRemove), size = 18.dp)
                }
            }
            if (!beside) time(Modifier.fillMaxWidth())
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
        if (!look) TextButton(onClick = onAdd) {
            Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
            Text(" " + label(R.string.calendar__bdAddReminder))
        }
    }
}

/** The section on tasks and lists, word for word as in the manual. */
internal const val TASKS_SECTION = "Aufgaben & Listen anlegen, ändern, löschen"

/** Minutes since midnight as „HH:MM". */
private fun clockOf(minutes: Int): String = "%02d:%02d".format(java.util.Locale.ROOT, minutes / 60, minutes % 60)
