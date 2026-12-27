package eu.aregoland.app.ui.day

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.TaskDepends
import eu.aregoland.app.day.TaskEditing
import eu.aregoland.app.day.TaskSwitches
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import org.json.JSONObject

/*
 * The switches of „Weitere Angaben" on the task page below the repetition
 * (card 5 5.39, 5.58; 5267), native 4477sp: „Muss bis zu einer Uhrzeit",
 * the priority with „Wird wichtiger", several times a day, „Hängt von etwas
 * ab" around the time block and what it waits for (`AlltagTaskWaits.kt`,
 * 4477sq), and the list. What belongs to a switch shows while it is on; which stand on for
 * a stored task and what one turned off drops is the core's (`switches`,
 * `switchFields`).
 *
 * On somebody else's task they only show what stands ([LocalLookOnly]).
 */

private val PRIORITIES = 1..10
private const val PRIORITY_NORMAL = 5

/** The switches across a configuration change, as one line of text. */
internal val TaskSwitchesSaver = Saver<TaskSwitches, String>(
    save = { it.json().toString() },
    restore = { TaskSwitches.of(JSONObject(it)) },
)

/** The closed line of „Weitere Angaben": the names of the switches that are on. */
@Composable
internal fun taskMoreSummary(v: TaskSwitches, hasDue: Boolean, repeats: Boolean, depends: TaskDepends): String = listOfNotNull(
    if (repeats) label(R.string.day__editorSumRepeat) else null,
    if (v.dueTimeOn && hasDue) label(R.string.day__editorSumDueTime, v.dueTime) else null,
    if (v.priorityOn) label(R.string.day__taskCard__priority) else null,
    if (v.multiOn) label(R.string.day__editorSumTimesPerDay, v.timesPerDay.coerceAtLeast(2)) else null,
    if (depends.on && (v.timeBlockOn || (depends.waitsOn && depends.rows.isNotEmpty()) || (depends.beforeOn && depends.drafts.isNotEmpty()))) label(R.string.day__editorSumDepends) else null,
    if (v.listOn) label(R.string.day__taskCard__list) else null,
).joinToString(" · ")

/** The switches, each behind its line; [repeats] = the task has a repetition. */
@Composable
internal fun TaskSwitchParts(
    v: TaskSwitches,
    of: TaskEditing,
    hasDue: Boolean,
    repeats: Boolean,
    depends: TaskDepends,
    onPickWait: () -> Unit,
    onNewList: () -> Unit,
    onNewBlock: () -> Unit,
    onDepends: (TaskDepends) -> Unit,
    onChange: (TaskSwitches) -> Unit,
) {
    val colors = Aregoland.colors
    val look = LocalLookOnly.current
    // On the due date, so only with one.
    if (hasDue) {
        Part {
            SwitchLine(label(R.string.day__editorDueTimeSwitch), null, v.dueTimeOn) { onChange(v.copy(dueTimeOn = it)) }
            if (v.dueTimeOn) {
                TimeField(label(R.string.day__editorDueTimeField), v.dueTime, enabled = true, error = null, modifier = Modifier.width(maxOf(128.dp, timeRoom()))) { t ->
                    if (TIME.matches(t)) onChange(v.copy(dueTime = t))
                }
                Small(label(R.string.day__editorDueTimeHint))
            }
        }
    }
    Part {
        val name = label(R.string.day__taskCard__priority)
        SwitchLine(name, null, v.priorityOn) { onChange(v.copy(priorityOn = it)) }
        if (v.priorityOn) {
            PickSelect(PRIORITIES.map { it.toString() to priorityName(it) }, v.priority.toString(), name, Modifier.fillMaxWidth()) { onChange(v.copy(priority = it.toInt())) }
            of.raised?.let { Text(label(R.string.day__editorPriorityEscalatedHint, it), style = MaterialTheme.typography.bodySmall, color = colors.warning) }
            if (repeats) {
                SwitchLine(label(R.string.day__editorPriorityRises), label(R.string.day__editorPriorityRisesHint), v.rises) { onChange(v.copy(rises = it)) }
            }
        }
    }
    Part {
        SwitchLine(label(R.string.day__editorMultiDay), label(R.string.day__editorMultiDayHint), v.multiOn) { onChange(v.copy(multiOn = it)) }
        if (v.multiOn) {
            val name = label(R.string.day__editorTimesPerDay)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(name, style = MaterialTheme.typography.bodyMedium, color = colors.text)
                NumberBox(v.timesPerDay, name, Modifier.width(88.dp)) { onChange(v.copy(timesPerDay = it)) }
            }
        }
    }
    Part {
        SwitchLine(label(R.string.day__editorDependsSwitch), label(R.string.day__editorDependsHint), depends.on) { onDepends(depends.copy(on = it)) }
        if (depends.on) {
            // Somebody else's block is not on this device: nothing to name. On my own task the switch always stands, a block can be made here.
            if (!look || of.blocks.any { it.first == v.timeBlockId }) {
                SwitchLine(label(R.string.day__editorInTimeBlock), null, v.timeBlockOn) { onChange(v.copy(timeBlockOn = it)) }
                if (v.timeBlockOn) {
                    if (!look) TextButton(onClick = onNewBlock) {
                        Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
                        Text(" " + label(R.string.calendar__addTimeBlock))
                    }
                    val none = "" to label(R.string.day__editorTimeBlockNone)
                    // A block that was deleted stays named until another is chosen.
                    val missing = label(R.string.day__editorTimeBlockMissing)
                    val gone = if (v.timeBlockId.isEmpty() || of.blocks.any { it.first == v.timeBlockId }) emptyList() else listOf(v.timeBlockId to missing)
                    PickSelect(listOf(none) + gone + of.blocks, v.timeBlockId, label(R.string.day__taskCard__timeBlock), Modifier.fillMaxWidth()) { onChange(v.copy(timeBlockId = it)) }
                }
            }
            TaskWaitParts(depends, of, onPickWait, onDepends)
        }
    }
    Part {
        SwitchLine(label(R.string.day__editorInList), null, v.listOn) { onChange(v.copy(listOn = it)) }
        if (v.listOn) {
            if (!look) TextButton(onClick = onNewList) {
                Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
                Text(" " + label(R.string.day__listNew))
            }
            PickSelect(listOf("" to label(R.string.day__editorListNone)) + of.lists, v.listId, label(R.string.day__taskCard__list), Modifier.fillMaxWidth()) { onChange(v.copy(listId = it)) }
        }
    }
}

@Composable
private fun priorityName(p: Int): String = when (p) {
    PRIORITIES.first -> label(R.string.day__editorPriorityLowest, p)
    PRIORITY_NORMAL -> label(R.string.day__editorPriorityNormal, p)
    PRIORITIES.last -> label(R.string.day__editorPriorityHighest, p)
    else -> p.toString()
}

/** One switch with what belongs to it, a line above it. */
@Composable
private fun Part(content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        HorizontalDivider(color = Aregoland.colors.line)
        content()
    }
}

/** A switch with its name and a line on what it does; the whole row switches. */
@Composable
internal fun SwitchLine(title: String, hint: String?, on: Boolean, onChange: (Boolean) -> Unit) {
    val enabled = !LocalLookOnly.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.text)
            if (hint != null) Small(hint)
        }
        Switch(checked = on, onCheckedChange = null, enabled = enabled)
    }
}
