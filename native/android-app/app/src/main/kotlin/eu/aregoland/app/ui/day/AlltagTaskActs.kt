package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.FinishedTask
import eu.aregoland.app.day.PutOff
import eu.aregoland.app.day.ReportedDone
import eu.aregoland.app.day.TaskSending
import eu.aregoland.app.day.WithdrawnLine
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland

/*
 * What a person does to a task in „Tag" (card 5 5.37, 5.49, 5.50; cover
 * 4477qy): the buttons of a card, the counter of a counted habit, the line a
 * finished card leaves behind, and the page „Verschieben". The rules are the
 * core's ([eu.aregoland.app.day.DayTasks]); here is only what is drawn.
 */

/** A card finished by a tap: its place in its section ([group], null = the own tasks) and its height in px, for the line „Rückgängig" there. */
internal data class JustFinished(val id: String, val group: String?, val at: Int, val height: Int)

/** The taps on the tasks and entries of the shown day. */
internal class TaskActs(
    /** What a line with a typed text asks why it was not stored; its act answers false then, and the text stays (4477afc). */
    val day: DayView,
    /** The cards finished in this visit of the day. */
    val finished: List<JustFinished>,
    /** The box of an entry, a sub-task's „Erledigt", a waiting report taken back; what its creator confirms opens „Erledigung melden" (4477rc). */
    val onTick: (id: String) -> Unit,
    val onDone: (JustFinished) -> Unit,
    val onCancel: (JustFinished) -> Unit,
    val onPutOff: (id: String) -> Unit,
    /** The report of [member] on a task of mine: its page (4477wx). */
    val onCheck: (id: String, member: String) -> Unit,
    val onMore: (id: String) -> Unit,
    val onLess: (id: String) -> Unit,
    /** „Wieder öffnen" and „Rückgängig". */
    val onReopen: (id: String) -> Unit,
    /** The page of a task, a sub-task or an entry (4477qz). */
    val onOpen: (id: String) -> Unit,
    /** „Neue Aufgabe". */
    val onNew: () -> Unit,
    /** „+ Eintrag" at the list [list]. */
    val onAddEntry: suspend (list: String, title: String) -> Boolean,
    /** A comment on the shared list [list] (4477vq). */
    val onComment: suspend (list: String, text: String) -> Boolean,
    /** The comment a pill in the chat led to, while it is lit (4477ye). */
    val lit: String?,
    /** „Im Chat öffnen": the 1:1 chat with [peer]. */
    val onChat: (peer: String) -> Unit,
    /** A meal on the shown day, in the meal block [block] when one was chosen; „Aus dem Plan nehmen" (4477zi). */
    val onAddMeal: suspend (name: String, block: String?) -> Boolean,
    val onRemoveMeal: (id: String) -> Unit,
    /** The tasks of my houses (4477acy, 4477xr). */
    val house: HouseActs,
    /** The shopping list under „Listen" (4477zj). */
    val shopping: ShoppingActs,
    /** The page of a list: the pencil at its name, or „Neue Liste" (null). */
    val onList: (id: String?) -> Unit,
    /** „Behalten" and „Löschen" at a withdrawn task and at a withdrawn list (4477ur). */
    val onKeepTask: (id: String) -> Unit,
    val onDeleteTask: (id: String) -> Unit,
    val onKeepList: (id: String) -> Unit,
    val onDeleteList: (id: String) -> Unit,
    /** „Erneut senden" at the X of my shared task or list, and at a withdrawn one (4477vi). */
    val onResend: (TaskSending) -> Unit,
    val onResendWithdrawal: (WithdrawnLine) -> Unit,
    /** The bytes of a task's photo; null when it is not on this device. Called off the main thread. */
    val picture: (id: String) -> ByteArray?,
)

/** The tap that opens a task's page, read out as „Aufgabe öffnen"; none when it does not open. */
@Composable
internal fun openTask(opens: Boolean, open: () -> Unit): Modifier =
    if (opens) Modifier.clickable(onClickLabel = label(R.string.day__taskOpenEditor), role = Role.Button, onClick = open) else Modifier

/** „Erledigt · Verschieben · Absagen". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CardButtons(title: String, onDone: () -> Unit, onPutOff: () -> Unit, onCancel: () -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val done = label(R.string.day__cardDoneAria, title)
        Button(onClick = onDone, modifier = Modifier.semantics { contentDescription = done }, contentPadding = BUTTON) { ButtonText(R.string.day__cardDone) }
        CardButton(R.string.day__cardSnooze, label(R.string.day__cardSnoozeAria, title), Aregoland.colors.accent, onPutOff)
        CardButton(R.string.day__cardCancel, label(R.string.day__cardCancelAria, title), Aregoland.colors.danger, onCancel)
    }
}

/** On a card whose report waits for its creator (5.60): only the way back. */
@Composable
internal fun WithdrawReport(title: String, onWithdraw: () -> Unit) {
    val name = label(R.string.day__approvalWithdraw)
    CardButton(R.string.day__approvalWithdraw, "$title: $name", Aregoland.colors.accent, onWithdraw)
}

/** Under a task of mine: who reported it done, each its own button to check it (5.60). */
@Composable
internal fun ReportRows(reports: List<ReportedDone>, onCheck: (member: String) -> Unit) {
    val colors = Aregoland.colors
    reports.forEach { r ->
        Button(
            onClick = { onCheck(r.member) },
            colors = ButtonDefaults.buttonColors(containerColor = colors.warningSoft, contentColor = colors.warning),
            contentPadding = BUTTON,
        ) {
            Glyph(R.drawable.ic_clock_3, null, tint = colors.warning, size = 12.dp)
            Text(label(R.string.day__approvalReviewButton, r.name), modifier = Modifier.padding(start = 6.dp), style = MaterialTheme.typography.labelMedium)
        }
    }
}

/** A quieter button of a card; [spoken] names the task too. */
@Composable
internal fun CardButton(text: Int, spoken: String, ink: Color, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.semantics { contentDescription = spoken },
        colors = ButtonDefaults.outlinedButtonColors(contentColor = ink),
        contentPadding = BUTTON,
    ) { ButtonText(text) }
}

@Composable
internal fun ButtonText(text: Int) {
    Text(label(text), modifier = Modifier.clearAndSetSemantics {}, style = MaterialTheme.typography.labelMedium, maxLines = 1)
}

/** `MultiTapCounter` (0.1.83): the number is one more, the minus beside it one less. */
@Composable
internal fun TapCounter(count: Int, onMore: () -> Unit, onLess: () -> Unit) {
    val colors = Aregoland.colors
    val times = label(R.string.day__multiTapCount, count.toString())
    val spoken = "${label(R.string.day__multiTapCountName)}: $times"
    val less = label(R.string.day__multiTapDecrement)
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(
            Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clickable(role = Role.Button, onClick = onMore).semantics { contentDescription = spoken },
            contentAlignment = Alignment.Center,
        ) { Pill(times, null, colors.accent, colors.accentSoft, Modifier.clearAndSetSemantics {}) }
        Box(
            Modifier.sizeIn(minWidth = 48.dp, minHeight = 48.dp).clickable(role = Role.Button, onClick = onLess).semantics { contentDescription = less },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.background(colors.accentSoft, CircleShape).padding(horizontal = 10.dp, vertical = 4.dp)) {
                Glyph(R.drawable.ic_minus, null, tint = colors.accent, size = 10.dp)
            }
        }
    }
}

/** `FinishedUndoRow`: at the place and height of the card, what the tap did and the way back. */
@Composable
internal fun UndoRow(task: FinishedTask, height: Int, onUndo: () -> Unit, modifier: Modifier) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    val undo = label(R.string.day__undoAria, task.title)
    Row(
        modifier.fillMaxWidth().heightIn(min = with(LocalDensity.current) { height.toDp() }).border(1.dp, colors.line, shape).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(R.drawable.ic_check, null, tint = colors.textMuted, size = glyphSize(14.sp))
        Text(
            label(if (task.calledOff) R.string.day__undoCancelled else R.string.day__undoDone, task.title),
            modifier = Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.bodyMedium,
            color = colors.textMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        TextButton(onClick = onUndo, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = undo }) {
            Row(Modifier.clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Glyph(R.drawable.ic_undo_2, null, tint = colors.accent, size = 14.dp)
                Text(label(R.string.day__undo), style = MaterialTheme.typography.labelMedium, color = colors.accent)
            }
        }
    }
}

/** „Verschieben" (`SnoozePage`, 0.1.124): three days to choose from, a row is the act. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AlltagPutOffPage(onPick: (PutOff) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    BackHandler(onBack = onBack)
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.day__cardSnooze)) },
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
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp)) {
                Group(label(R.string.day__snoozeTo), padded = false) {
                    PUT_OFF_ROWS.forEachIndexed { i, (to, text) ->
                        if (i > 0) HorizontalDivider(color = colors.line)
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onPick(to) }.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            SignLine(R.drawable.ic_alarm_clock, 16.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, 12.dp) {
                                Text(label(text), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = colors.text)
                            }
                        }
                    }
                }
            }
        }
    }
}

private val PUT_OFF_ROWS = listOf(
    PutOff.TOMORROW to R.string.day__snoozeTomorrow,
    PutOff.WEEKEND to R.string.day__snoozeWeekend,
    PutOff.NEXT_WEEK to R.string.day__snoozeNextWeek,
)
internal val BUTTON = PaddingValues(horizontal = 14.dp, vertical = 4.dp)
