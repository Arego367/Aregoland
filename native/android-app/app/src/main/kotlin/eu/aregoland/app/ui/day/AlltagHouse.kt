package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.ChildTasks
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HousePress
import eu.aregoland.app.day.HouseTaskRow
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.day.TaskHouse
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.house.DeclineReason
import eu.aregoland.app.ui.house.HouseMainButton
import eu.aregoland.app.ui.house.HouseQuietButton
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch

/*
 * The house tasks of „Tag" (card 6 6.34b, 6.34d; cover 4477rd), as the web's
 * `FromSpacesSection` and `ChildFromSpacesSection`: a card per task with its
 * house, its day and how far it is. A tap opens the house on its tasks
 * (4477acy); one that is mine to do has its buttons (4477xr), a child's none.
 */

/** What is tapped on the house tasks; a press answers false when it was not stored. */
internal class HouseActs(
    /** What a card asks why its press was not stored. */
    val day: DayView,
    val onOpen: (house: String) -> Unit,
    /** Every press but „Ablehnen". */
    val onPress: suspend (HouseTaskRow, HousePress) -> Boolean,
    val onDecline: suspend (HouseTaskRow, reason: String) -> Boolean,
)

/** One house task; [child] = whose it is, when it is my child's. */
@Composable
internal fun HouseTaskCard(task: HouseTaskRow, child: String?, paint: DayPaint, acts: HouseActs, modifier: Modifier = Modifier) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Column(modifier.fillMaxWidth().clip(shape).background(colors.surface, shape).border(1.dp, colors.line, shape)) {
        HouseTaskHead(task, child, paint) { acts.onOpen(task.house.id) }
        if (task.presses.isNotEmpty()) Presses(task, acts)
    }
}

/** The buttons the core gives the task, and „Ablehnen" with its reason in their place. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Presses(task: HouseTaskRow, acts: HouseActs) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(acts.day)
    var declining by rememberSaveable { mutableStateOf(false) }
    suspend fun told(press: suspend () -> Boolean): Boolean {
        refusal.clear()
        return press().also { if (!it) refusal.tell(acts.day) }
    }
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (declining && HousePress.DECLINE in task.presses) {
            DeclineReason(onBack = { declining = false }) { reason -> told { acts.onDecline(task, reason) } }
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                task.presses.forEach { press ->
                    val go: () -> Unit = { scope.launch { told { acts.onPress(task, press) } } }
                    when (press) {
                        HousePress.ACCEPT -> HouseMainButton(R.string.spaces__roomTasks__actionAccept, go)
                        HousePress.DONE -> HouseMainButton(R.string.spaces__roomTasks__actionDone, go)
                        HousePress.REPORT -> HouseMainButton(R.string.day__approvalReportSubmit, go)
                        HousePress.WITHDRAW -> HouseQuietButton(R.string.day__approvalWithdraw, go)
                        HousePress.DECLINE -> CardButton(R.string.spaces__roomTasks__actionDecline, label(R.string.spaces__roomTasks__actionDecline), colors.danger) { declining = true }
                    }
                }
            }
            if (HousePress.WITHDRAW in task.presses) {
                Text(label(R.string.day__approvalPendingPill), style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.warning)
            }
        }
        RefusalLine(refusal)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HouseTaskHead(task: HouseTaskRow, child: String?, paint: DayPaint, onOpen: () -> Unit) {
    val colors = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = label(R.string.day__fromSpacesOpenInSpace, task.house.name), role = Role.Button, onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        HouseMark(task.house, paint)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    task.title,
                    modifier = Modifier.weight(1f, fill = false),
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (task.series) Glyph(R.drawable.ic_repeat, label(R.string.spaces__roomTasks__recurringBadge), tint = colors.iconTeal, size = glyphSize(12.sp))
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(task.house.name, style = MaterialTheme.typography.bodySmall, color = colors.iconTeal, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (child != null) {
                    Text(
                        label(R.string.day__fromSpacesForChild, child),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.iconViolet,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                task.due?.let {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Glyph(R.drawable.ic_clock, null, tint = colors.textMuted, size = glyphSize(11.sp))
                        Small(dateText(it, withOtherYear(it, "ddMMM"), appFormatLocale()))
                    }
                }
                StatePill(task.state)
                task.block?.let { BlockPill(it, paint) }
            }
        }
        Glyph(R.drawable.ic_clipboard_list, null, tint = colors.textMuted, size = glyphSize(16.sp))
    }
}

/** „Aufgaben für <Kind>": the child's open house tasks. What it collected is its own and stands with nobody else (Regel 329). */
@Composable
internal fun ChildTasksCard(child: ChildTasks, open: Boolean, onToggle: () -> Unit, paint: DayPaint, acts: HouseActs) {
    val colors = Aregoland.colors
    FoldCard(
        title = label(R.string.day__fromSpacesChildTitle, child.name),
        glyph = R.drawable.ic_building_2,
        tone = colors.iconViolet to colors.iconVioletSoft,
        open = open,
        onToggle = onToggle,
    ) {
        Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            child.rows.forEach { key(it.key) { HouseTaskCard(it, child.name, paint, acts) } }
        }
    }
}

/** `SpaceMarker`: the house's initial on its colour, neutral without one; its lettering is the one it chose, else white, on a free colour what reads there. */
@Composable
private fun HouseMark(house: TaskHouse, paint: DayPaint) {
    val colors = Aregoland.colors
    val ground = house.color?.let { paintOf(paint, it) } ?: colors.surface2
    val white = house.lightInk ?: (house.color?.let { c -> remember(c) { paint.of(c) } as? DayPaint.Paint.Free }?.whiteInk ?: true)
    val ink = if (house.color == null) colors.text else if (white) Color.White else Color.Black
    val name = house.name.trim()
    val letter = if (name.isEmpty()) "?" else name.substring(0, name.offsetByCodePoints(0, 1)).uppercase()
    Box(Modifier.size(36.dp).background(ground, RoundedCornerShape(12.dp)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        Text(letter, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold), color = ink)
    }
}

@Composable
private fun StatePill(state: HouseTaskState) {
    val colors = Aregoland.colors
    when (state) {
        HouseTaskState.OPEN -> Pill(label(R.string.spaces__roomTasks__statusOpen), null, colors.textMuted, colors.surface2)
        HouseTaskState.IN_PROGRESS -> Pill(label(R.string.spaces__roomTasks__statusInProgress), R.drawable.ic_clock, colors.accent, colors.accentSoft)
        HouseTaskState.DONE -> Pill(label(R.string.spaces__roomTasks__statusDone), R.drawable.ic_check, colors.textMuted, colors.surface)
        HouseTaskState.REJECTED -> Pill(label(R.string.spaces__roomTasks__statusRejected), null, colors.danger, colors.dangerSoft)
    }
}
