@file:OptIn(ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.house.HouseStage
import eu.aregoland.app.house.HouseTaskComment
import eu.aregoland.app.house.HouseTaskItem
import eu.aregoland.app.house.HouseTasksView
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.FieldRow
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.day.AddRow
import eu.aregoland.app.ui.day.BUTTON
import eu.aregoland.app.ui.day.ButtonText
import eu.aregoland.app.ui.day.CardButton
import eu.aregoland.app.ui.day.CardHeading
import eu.aregoland.app.ui.day.PersonLine
import eu.aregoland.app.ui.day.Pill
import eu.aregoland.app.ui.day.Refusal
import eu.aregoland.app.ui.day.RefusalLine
import eu.aregoland.app.ui.day.TaskPhotoStrip
import eu.aregoland.app.ui.day.openTask
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.keepInView
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date

/*
 * „Aufgaben" of a house (card 6 6.34a, 6.34e, 6.34f; cover 4478au), the web's
 * `RoomTaskManagerSection`: the counter, the one task card per task, „+
 * Aufgabe hinzufügen", the templates (HouseTemplatesPart.kt) and where the
 * house's tasks stand in my Alltag. Which button stands follows from what the
 * core says I am to a task; its page is the one of Alltag (AlltagTaskForm.kt).
 * The house's points line is not native yet.
 */

/** The taps on a house's tasks; what carries typed text answers false when it was not stored. */
internal class HouseTaskActs(
    val onState: (task: String, to: HouseTaskState) -> Unit,
    val onDecline: suspend (task: String, reason: String) -> Boolean,
    val onReport: (task: String, on: Boolean) -> Unit,
    val onComment: suspend (task: String, text: String) -> Boolean,
    val onLater: (task: String) -> Unit,
    /** The page of a task of my own, and of a new one. */
    val onOpen: (task: String) -> Unit,
    val onNew: () -> Unit,
    val onStage: (HouseStage) -> Unit,
    /** The bytes of a photo; null when it is not on this device. Called off the main thread. */
    val picture: (id: String) -> ByteArray?,
    val templates: TemplateActs,
)

@Composable
internal fun HouseTasks(view: HouseTasksView?, refusal: Refusal, acts: HouseTaskActs) {
    if (view == null) return
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // The refusal brings its own distance, so without one nothing is left open here.
        Column {
            Text(
                label(R.string.spaces__roomTasks__counter, view.open.toString(), view.total.toString()),
                Modifier.padding(horizontal = 4.dp),
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
                color = c.textMuted,
            )
            RefusalLine(refusal)
        }
        if (view.tasks.isEmpty()) {
            Text(label(R.string.spaces__roomTasks__empty), Modifier.fillMaxWidth().padding(vertical = 24.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        }
        view.tasks.forEach { key(it.id) { TaskCard(it, acts, if (it.under) Modifier.padding(start = 24.dp) else Modifier) } }
        if (view.create) AddRow(label(R.string.spaces__roomTasks__add), acts.onNew)
        Templates(view.templates, view.create, refusal, acts.templates)
        AlltagCard(view.stage, acts.onStage)
    }
}

@Composable
private fun TaskCard(task: HouseTaskItem, acts: HouseTaskActs, modifier: Modifier) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Column(modifier.fillMaxWidth().clip(shape).background(if (task.finished) c.surface2 else c.surface).border(1.dp, c.line, shape)) {
        if (task.photos.isNotEmpty()) TaskPhotoStrip(task.photos, acts.picture)
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Head(task, openTask(task.creator) { acts.onOpen(task.id) })
            Buttons(task, acts)
            Comments(task, acts)
        }
    }
}

/** What it is, who does it and until when, and how far it is; only its creator opens it. */
@Composable
private fun Head(task: HouseTaskItem, modifier: Modifier) {
    val c = Aregoland.colors
    Column(
        modifier.fillMaxWidth().heightIn(min = 48.dp).semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.title,
                Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold, textDecoration = if (task.finished) TextDecoration.LineThrough else null),
                color = if (task.finished) c.textMuted else c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (task.series) Glyph(R.drawable.ic_repeat, label(R.string.spaces__roomTasks__recurringBadge), tint = c.iconTeal, size = glyphSize(12.sp))
        }
        if (task.people.isNotEmpty() || task.due != null) PersonLine(task.people, task.due)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Pill(label(stateWord(task.state)), null, c.textMuted, if (task.finished) c.surface else c.surface2)
            if (task.children.isNotEmpty() && !task.mine) {
                Pill(label(R.string.spaces__roomTasks__forChild, task.children.joinToString(", ")), null, c.iconViolet, c.iconVioletSoft)
            }
        }
    }
}

private fun stateWord(state: HouseTaskState): Int = when (state) {
    HouseTaskState.OPEN -> R.string.spaces__roomTasks__statusOpen
    HouseTaskState.IN_PROGRESS -> R.string.spaces__roomTasks__statusInProgress
    HouseTaskState.DONE -> R.string.spaces__roomTasks__statusDone
    HouseTaskState.REJECTED -> R.string.spaces__roomTasks__statusRejected
}

/** Whose task it is answers it; its creator confirms what was reported, and opens again what is finished. */
@Composable
private fun Buttons(task: HouseTaskItem, acts: HouseTaskActs) {
    val c = Aregoland.colors
    var declining by rememberSaveable { mutableStateOf(false) }
    if (task.finished) {
        if (task.mine || task.creator) HouseQuietButton(R.string.day__reopen) { acts.onState(task.id, HouseTaskState.OPEN) }
        return
    }
    if (task.mine && !declining) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            when {
                task.state == HouseTaskState.OPEN -> HouseMainButton(R.string.spaces__roomTasks__actionAccept) { acts.onState(task.id, HouseTaskState.IN_PROGRESS) }
                task.confirms && task.reported -> HouseQuietButton(R.string.day__approvalWithdraw) { acts.onReport(task.id, false) }
                task.confirms -> HouseMainButton(R.string.day__approvalReportSubmit) { acts.onReport(task.id, true) }
                else -> HouseMainButton(R.string.spaces__roomTasks__actionDone) { acts.onState(task.id, HouseTaskState.DONE) }
            }
            CardButton(R.string.day__cardSnooze, label(R.string.day__cardSnoozeAria, task.title), c.accent) { acts.onLater(task.id) }
            CardButton(R.string.spaces__roomTasks__actionDecline, label(R.string.spaces__roomTasks__actionDecline), c.danger) { declining = true }
        }
    }
    if (task.reported && task.confirms) {
        Text(label(R.string.day__approvalPendingPill), style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = c.warning)
    }
    if (task.creator && task.reported) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            HouseMainButton(R.string.day__approvalApprove) { acts.onState(task.id, HouseTaskState.DONE) }
            CardButton(R.string.day__approvalReject, label(R.string.day__approvalReject), c.danger) { acts.onReport(task.id, false) }
        }
    }
    if (task.mine && declining) DeclineReason(onBack = { declining = false }) { reason -> acts.onDecline(task.id, reason) }
}

@Composable
internal fun HouseMainButton(text: Int, onClick: () -> Unit) {
    val spoken = label(text)
    Button(onClick = onClick, modifier = Modifier.semantics { contentDescription = spoken }, contentPadding = BUTTON) { ButtonText(text) }
}

@Composable
internal fun HouseQuietButton(text: Int, onClick: () -> Unit) = CardButton(text, label(text), Aregoland.colors.accent, onClick)

/** „Ablehnen" with its reason, in the card; a reason is not asked for. */
@Composable
internal fun DeclineReason(onBack: () -> Unit, onDecline: suspend (reason: String) -> Boolean) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val scope = rememberCoroutineScope()
    var reason by rememberSaveable { mutableStateOf("") }
    val hint = label(R.string.spaces__roomTasks__rejectReasonPlaceholder)
    val confirm = label(R.string.spaces__roomTasks__rejectConfirm)
    Column(
        Modifier.fillMaxWidth().background(c.dangerSoft, shape).border(1.dp, c.danger.copy(alpha = 0.3f), shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(label(R.string.spaces__roomTasks__rejectReasonTitle), style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = c.danger)
        OutlinedTextField(
            value = reason,
            onValueChange = { reason = it },
            placeholder = { Text(hint) },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = hint },
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(
                onClick = { scope.launch { if (onDecline(reason.trim())) onBack() } },
                modifier = Modifier.semantics { contentDescription = confirm },
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
                contentPadding = BUTTON,
            ) { ButtonText(R.string.spaces__roomTasks__rejectConfirm) }
            HouseQuietButton(R.string.common__cancel, onBack)
        }
    }
}

/** The task's comments, folded under the card. */
@Composable
private fun Comments(task: HouseTaskItem, acts: HouseTaskActs) {
    val c = Aregoland.colors
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { open = !open },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(label(R.string.spaces__roomTasks__commentsTitle, task.comments.size.toString()), Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = c.textMuted)
        Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted, size = glyphSize(16.sp))
    }
    if (!open) return
    if (task.comments.isEmpty()) {
        Text(label(R.string.spaces__roomTasks__commentsEmpty), style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic), color = c.textMuted)
    }
    task.comments.forEach { key(it.id) { Comment(it) } }
    CommentField(task.comments.map { it.id }) { acts.onComment(task.id, it) }
}

@Composable
private fun Comment(comment: HouseTaskComment) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().background(c.background, shape).border(1.dp, c.line, shape).padding(8.dp).semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(comment.author, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold), color = c.textMuted)
            comment.at?.let { Text(moment(it), style = MaterialTheme.typography.labelSmall, color = c.textMuted) }
        }
        Text(comment.text, style = MaterialTheme.typography.bodySmall, color = c.text)
    }
}

@Composable
private fun moment(at: Long): String {
    val locale = appFormatLocale()
    return remember(at, locale) { SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMMjjmm"), locale).format(Date(at)) }
}

/** The field empties at once; what could not be stored comes back into it. */
@Composable
private fun CommentField(above: List<String>, onSend: suspend (String) -> Boolean) {
    val scope = rememberCoroutineScope()
    var draft by rememberSaveable { mutableStateOf("") }
    fun submit() {
        val said = draft.trim()
        if (said.isEmpty()) return
        draft = ""
        scope.launch { if (!onSend(said) && draft.isEmpty()) draft = said }
    }
    val name = label(R.string.spaces__roomTasks__commentPlaceholder)
    val send = label(R.string.spaces__roomTasks__commentSend)
    FieldRow(
        name,
        Modifier.fillMaxWidth().keepInView(above),
        field = {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                placeholder = { FieldHint(name) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { submit() }),
                modifier = Modifier.semantics { contentDescription = name },
            )
        },
    ) {
        Button(onClick = { submit() }, enabled = draft.isNotBlank(), modifier = Modifier.semantics { contentDescription = send }, contentPadding = BUTTON) { ButtonText(R.string.spaces__roomTasks__commentSend) }
    }
}

/** Where the house's tasks stand in my Alltag (6.34e). */
@Composable
private fun AlltagCard(stage: HouseStage, onStage: (HouseStage) -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        CardHeading(label(R.string.kreis__tasksInAlltag), R.drawable.ic_calendar_days)
        Text(label(R.string.spaces__roomTasks__inAlltagHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        Segments(
            listOf(label(R.string.kreis__stageNone), label(R.string.kreis__stageMine), label(R.string.kreis__stageAll)),
            HouseStage.entries.indexOf(stage), least = 48.dp,
        ) { onStage(HouseStage.entries[it]) }
    }
}
