@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TaskDepends
import eu.aregoland.app.day.TaskDraft
import eu.aregoland.app.day.TaskEditing
import eu.aregoland.app.day.TaskSubLine
import eu.aregoland.app.day.TaskWaitRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.FieldRow
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/*
 * What a task depends on and what lies below it, on the task page (card 5
 * 5.58, 5.49; 805, 5267), native 4477sq: „Wartet auf …" — a row per task,
 * list entry or appointment, a task's with its number of times or days —
 * whose choice is a page of its own with a search line ([TaskWaitPage]);
 * „Vorher eine andere Aufgabe anlegen", made when the page is saved; and the
 * sub-tasks ([TaskSubsGroup]). What can be waited for and what a row saves is
 * the core's (`waitChoices`, `waitDeps`).
 */

/** „Hängt von etwas ab" across a configuration change, as one line of text. */
internal val TaskDependsSaver = Saver<TaskDepends, String>(
    save = { d ->
        JSONObject().put("on", d.on).put("waitsOn", d.waitsOn).put("rows", JSONArray(d.rows.map { it.json() }))
            .put("beforeOn", d.beforeOn).put("drafts", JSONArray(d.drafts.map { draftJson(it) })).put("typed", draftJson(d.typed)).toString()
    },
    restore = { t ->
        val o = JSONObject(t)
        val rows = o.getJSONArray("rows")
        val drafts = o.getJSONArray("drafts")
        TaskDepends(
            o.getBoolean("on"), o.getBoolean("waitsOn"), (0 until rows.length()).map { TaskWaitRow.of(rows.getJSONObject(it)) },
            o.getBoolean("beforeOn"), (0 until drafts.length()).map { draftOf(drafts.getJSONArray(it)) }, draftOf(o.getJSONArray("typed")),
        )
    },
)

private fun draftJson(d: TaskDraft) = JSONArray(listOf(d.title, d.listId))

private fun draftOf(a: JSONArray) = TaskDraft(a.getString(0), a.getString(1))

/** What stands under „Hängt von etwas ab" below the time block. */
@Composable
internal fun TaskWaitParts(v: TaskDepends, of: TaskEditing, before: Boolean, onPick: () -> Unit, onChange: (TaskDepends) -> Unit) {
    val locale = appFormatLocale()
    val look = LocalLookOnly.current
    SwitchLine(label(R.string.day__editorWaitsOn), null, v.waitsOn) { onChange(v.copy(waitsOn = it)) }
    if (v.waitsOn) {
        v.rows.forEachIndexed { i, row ->
            val name = waitName(row, of.listNames, locale)
            WaitCard(waitGlyph(row), name, { onChange(v.copy(rows = v.rows.filterIndexed { j, _ -> j != i })) }) {
                if (!row.event) WaitAmount(row, name) { next -> onChange(v.copy(rows = v.rows.mapIndexed { j, x -> if (j == i) next else x })) }
            }
        }
        if (!look && of.choices.any { c -> v.rows.none { it.key == c.key } }) {
            OutlinedButton(onClick = onPick, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)) { Text(label(R.string.day__editorBlockerAdd)) }
        }
    }
    if (look || !before) return
    SwitchLine(label(R.string.day__editorBeforeTask), label(R.string.day__editorBeforeTaskHint), v.beforeOn) { onChange(v.copy(beforeOn = it)) }
    if (v.beforeOn) {
        v.drafts.forEachIndexed { i, d ->
            WaitCard(R.drawable.ic_sparkles, d.title, { onChange(v.copy(drafts = v.drafts.filterIndexed { j, _ -> j != i })) }, badge = label(R.string.day__editorBlockerNewBadge)) {
                of.listNames[d.listId]?.let { Small(it) }
            }
        }
        val typed = v.typed
        fun type(next: TaskDraft) = onChange(v.copy(typed = next))
        fun add() {
            val said = typed.title.trim().ifEmpty { return }
            onChange(v.copy(drafts = v.drafts + TaskDraft(said, typed.listId), typed = typed.copy(title = "")))
        }
        OutlinedTextField(
            value = typed.title,
            onValueChange = { type(typed.copy(title = it)) },
            label = { Text(label(R.string.day__editorBlockerDraftLabel)) },
            placeholder = { FieldHint(label(R.string.day__editorBlockerDraftExample)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { add() }),
            modifier = Modifier.fillMaxWidth(),
        )
        val targets = listOf("" to label(R.string.day__freestandingTasksTitle)) + of.ownLists
        // The choice wraps between its words, so only the longest word has to stand whole; the row does not jump with what is chosen.
        val longestWord = remember(targets) { targets.flatMap { it.second.split(' ') }.maxByOrNull { it.length }.orEmpty() }
        FieldRow(
            longestWord,
            fieldRoom = SELECT_ROOM,
            field = {
                PickSelect(targets, typed.listId, label(R.string.day__editorBlockerDraftTarget), Modifier) { type(typed.copy(listId = it)) }
            },
        ) {
            TextButton(onClick = ::add, enabled = typed.title.isNotBlank()) { Text(label(R.string.day__editorBlockerDraftAdd), fontWeight = FontWeight.Bold) }
        }
    }
}

/** What [PickSelect] keeps free beside its words: its padding, the gap and the arrow. */
private val SELECT_ROOM = 56.dp

/** One thing waited for: its glyph and name, „Nicht mehr darauf warten" at the end, [content] below. */
@Composable
private fun WaitCard(glyph: Int, name: String, onRemove: () -> Unit, badge: String? = null, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().border(1.dp, colors.line, RoundedCornerShape(12.dp)).padding(start = 12.dp, top = 4.dp, end = 4.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            SignLine(glyph, 16.sp, MaterialTheme.typography.bodyMedium, if (badge == null) colors.textMuted else colors.accent, 8.dp, Modifier.weight(1f)) {
                Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
            }
            if (badge != null) Text(badge, style = MaterialTheme.typography.labelSmall, color = colors.accent)
            if (!LocalLookOnly.current) IconButton(onClick = onRemove) { Glyph(R.drawable.ic_x, label(R.string.day__editorBlockerRemove) + ": " + name, size = 18.dp) }
        }
        content()
    }
}

/** „nach X-mal Erledigung" or „nach X Tagen", with a line saying what that means. */
@Composable
private fun WaitAmount(row: TaskWaitRow, name: String, onChange: (TaskWaitRow) -> Unit) {
    val colors = Aregoland.colors
    Column(Modifier.padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        EvenSegments(listOf(R.string.day__editorTriggerModeCount, R.string.day__editorTriggerModeTime), if (row.byDays) 1 else 0, !LocalLookOnly.current) { onChange(row.copy(byDays = it == 1)) }
        val what = label(if (row.byDays) R.string.day__editorTriggerDaysLabel else R.string.day__editorTriggerCountLabel)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            NumberBox(if (row.byDays) row.days else row.times, what, Modifier.width(88.dp)) { onChange(if (row.byDays) row.copy(days = it) else row.copy(times = it)) }
            Text(what, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
        Text(
            if (row.byDays) label(R.string.day__editorTriggerPreviewDays, row.days, name) else label(R.string.day__editorTriggerPreviewCount, row.times, name),
            style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic),
            color = colors.accent,
        )
    }
}

/** An appointment with its day, a list entry with its list. */
@Composable
private fun waitName(row: TaskWaitRow, listNames: Map<String, String>, locale: Locale): String {
    val title = row.title ?: return label(R.string.day__editorBlockerEventGone)
    if (row.event) return row.date?.let { "$title — ${dateText(it, "yMd", locale)}" } ?: title
    val list = row.listId?.let(listNames::get) ?: return title
    return label(R.string.day__editorTriggerSourceListPrefix, list, title)
}

private fun waitGlyph(row: TaskWaitRow): Int = when {
    row.event -> R.drawable.ic_calendar_days
    !row.listId.isNullOrEmpty() -> R.drawable.ic_list_checks
    else -> R.drawable.ic_square_check
}

/** What to wait for: the search line, then the tasks and list entries, then the appointments. */
@Composable
internal fun TaskWaitPage(choices: List<TaskWaitRow>, listNames: Map<String, String>, onPick: (TaskWaitRow) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    var query by rememberSaveable { mutableStateOf("") }
    val named = choices.map { it to waitName(it, listNames, locale) }
    val needle = query.trim().lowercase(locale)
    val shown = if (needle.isEmpty()) named else named.filter { it.second.lowercase(locale).contains(needle) }
    val (events, tasks) = shown.partition { it.first.event }
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.day__editorTrigger)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxSize()) {
                val searchName = label(R.string.day__blockerSearch)
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { FieldHint(searchName) },
                    leadingIcon = { Glyph(R.drawable.ic_search, null, size = 18.dp) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().padding(16.dp).semantics { contentDescription = searchName },
                )
                if (shown.isEmpty()) {
                    Text(
                        label(R.string.day__blockerSearchNone, query.trim()),
                        Modifier.padding(horizontal = 16.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted,
                    )
                }
                LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
                    for ((group, rows) in listOf(R.string.day__editorBlockerGroupTasks to tasks, R.string.day__editorBlockerGroupEvents to events)) {
                        if (rows.isEmpty()) continue
                        item(key = group) {
                            Text(
                                label(group).uppercase(),
                                Modifier.padding(start = 8.dp, top = 12.dp, bottom = 8.dp).semantics { heading() },
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                                color = colors.textMuted,
                            )
                        }
                        items(rows, key = { it.first.key }) { (row, name) ->
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onPick(row) }.padding(horizontal = 8.dp, vertical = 8.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                SignLine(waitGlyph(row), 18.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, 12.dp, Modifier.weight(1f)) {
                                    Text(name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colors.text)
                                }
                            }
                            HorizontalDivider(color = colors.line)
                        }
                    }
                }
            }
        }
    }
}

/** The sub-tasks of the stored task [id] ([typed] = the one being typed, asked anew after a refusal): a tap opens one in place of this page, a new one stands at once, a refused one stays in the field. */
@Composable
internal fun TaskSubsGroup(day: DayView, id: String, read: (String) -> List<TaskSubLine>, onAdd: (String, String) -> Boolean, typed: () -> String, onTitle: (String) -> Unit, onOpen: (String) -> Unit) {
    val title = typed()
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    var subs by remember { mutableStateOf<List<TaskSubLine>?>(null) }
    LaunchedEffect(id) { subs = withContext(Dispatchers.Default) { runCatching { read(id) }.getOrDefault(emptyList()) } }
    val refusal = rememberRefusal(day)
    fun add() {
        val said = title.trim().ifEmpty { return }
        onTitle("")
        refusal.clear()
        scope.launch {
            if (!withContext(Dispatchers.Default) { runCatching { onAdd(id, said) }.getOrDefault(false) }) {
                if (typed().isEmpty()) onTitle(said)
                return@launch refusal.tell(day)
            }
            subs = withContext(Dispatchers.Default) { runCatching { read(id) }.getOrDefault(emptyList()) }
        }
    }
    Group(label(R.string.day__editorSubtasks)) {
        Small(label(R.string.day__editorSubtasksHint))
        val rows = subs
        if (rows != null && rows.isEmpty()) Small(label(R.string.day__editorSubtasksEmpty))
        rows?.forEach { sub ->
            val name = label(R.string.day__editorSubtaskOpen) + ": " + sub.title + if (sub.done) ", " + label(R.string.day__memberStatusDone) else ""
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .then(if (sub.opens) Modifier.clickable(role = Role.Button) { onOpen(sub.id) }.semantics { contentDescription = name } else Modifier),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SignLine(R.drawable.ic_corner_down_right, 14.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, 8.dp, Modifier.weight(1f)) {
                    val line = lineRoom(MaterialTheme.typography.bodyMedium)
                    Box(Modifier.height(line), contentAlignment = Alignment.Center) { Box(Modifier.size(10.dp).background(if (sub.done) colors.accent else colors.line, CircleShape)) }
                    Text(
                        sub.title,
                        Modifier.weight(1f),
                        style = MaterialTheme.typography.bodyMedium,
                        color = if (sub.done) colors.textMuted else colors.text,
                        textDecoration = if (sub.done) TextDecoration.LineThrough else null,
                    )
                }
                if (sub.opens) Glyph(R.drawable.ic_chevron_right, null, Modifier.mirrorInRtl(), tint = colors.textMuted, size = glyphSize(14.sp))
            }
        }
        if (LocalLookOnly.current) return@Group
        val field = label(R.string.day__editorSubtaskPlaceholder)
        Column {
            FieldRow(
                field,
                field = {
                    OutlinedTextField(
                        value = title,
                        onValueChange = onTitle,
                        placeholder = { FieldHint(field) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { add() }),
                        modifier = Modifier.semantics { contentDescription = field },
                    )
                },
            ) {
                TextButton(onClick = ::add, enabled = title.isNotBlank()) { Text(label(R.string.day__editorSubtaskAdd), fontWeight = FontWeight.Bold) }
            }
            RefusalLine(refusal)
        }
    }
}
