package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.ChildTasks
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.HouseTaskRow
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.day.TaskHouse
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The house tasks of „Tag" (card 6 6.34b, 6.34d; cover 4477rd), as the web's
 * `FromSpacesSection` and `ChildFromSpacesSection`: a card per task with its
 * house, its day and how far it is. They are to look at: „Annehmen",
 * „Erledigt" and „Ablehnen" come with sending to a house (cover 4478), the
 * tap into the house's tasks with 4477jk.
 */

/** One house task; [child] = whose it is, when it is my child's. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun HouseTaskCard(task: HouseTaskRow, child: String?, paint: DayPaint, modifier: Modifier = Modifier) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.line, shape)
            .padding(horizontal = 16.dp, vertical = 12.dp).semantics(mergeDescendants = true) {},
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
                if (task.series) Glyph(R.drawable.ic_repeat, label(R.string.spaces__roomTasks__recurringBadge), tint = colors.iconTeal, size = 12.dp)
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
                        Glyph(R.drawable.ic_clock, null, tint = colors.textMuted, size = 11.dp)
                        Small(dateText(it, withOtherYear(it, "ddMMM"), appFormatLocale()))
                    }
                }
                StatePill(task.state)
                task.block?.let { BlockPill(it, paint) }
            }
        }
    }
}

/** „Aufgaben für <Kind>": the child's open house tasks, above them what it collected with them. */
@Composable
internal fun ChildTasksCard(child: ChildTasks, open: Boolean, onToggle: () -> Unit, paint: DayPaint) {
    val colors = Aregoland.colors
    FoldCard(
        title = label(R.string.day__fromSpacesChildTitle, child.name),
        subtitle = pluralStringResource(R.plurals.day__fromSpacesChildCount, child.rows.size, child.rows.size.toString()),
        glyph = R.drawable.ic_building_2,
        tone = colors.iconViolet to colors.iconVioletSoft,
        open = open,
        onToggle = onToggle,
    ) {
        Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (child.points > 0 || child.streak > 0) Collected(child)
            child.rows.forEach { key(it.key) { HouseTaskCard(it, child.name, paint) } }
        }
    }
}

/** The stars, the points and the days in a row. */
@Composable
private fun Collected(child: ChildTasks) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    val strong = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold)
    Row(
        Modifier.fillMaxWidth().background(colors.warningSoft, shape).border(1.dp, colors.warning.copy(alpha = 0.3f), shape)
            .padding(horizontal = 16.dp, vertical = 8.dp).semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Ten points are one star: the points say it to a screen reader.
        Text("⭐ ${child.stars}", modifier = Modifier.clearAndSetSemantics {}, style = strong, color = colors.warning)
        Text(label(R.string.day__fromSpacesChildPoints, child.points.toString()), modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.warning)
        if (child.streak > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("🔥", modifier = Modifier.clearAndSetSemantics {}, style = strong)
                Text(pluralStringResource(R.plurals.day__fromSpacesChildStreak, child.streak, child.streak.toString()), style = strong, color = colors.warning)
            }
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
