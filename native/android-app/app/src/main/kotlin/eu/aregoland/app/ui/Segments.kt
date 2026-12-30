package eu.aregoland.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SingleChoiceSegmentedButtonRowScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph

/** The sides of a segment beside its word. */
private val SEGMENT_SIDES = 26.dp
private val TICK = 18.dp
/** The tick with the gap Material leaves behind it. */
private val TICK_ROOM = TICK + 8.dp

/** The width one segment needs so that each of [words] stands whole on one line, [tick] = beside the tick. */
@Composable
internal fun segmentRoom(words: List<String>, tick: Boolean): Dp {
    val measurer = rememberTextMeasurer()
    // Without the tick the chosen word is bold, and that is wider.
    val style = MaterialTheme.typography.labelLarge.let { if (tick) it else it.copy(fontWeight = FontWeight.Bold) }
    val widest = with(LocalDensity.current) { (words.maxOfOrNull { measurer.measure(it, style, softWrap = false).size.width } ?: 0).toDp() }
    return widest + SEGMENT_SIDES + if (tick) TICK_ROOM else 0.dp
}

/** A run of text no line may break: the words between the spaces. */
private val SPACE = Regex("\\s+")

/** The width each of [words] needs so that no word of it breaks inside, bold as the chosen one may be. */
@Composable
private fun wholeWordRooms(words: List<String>): List<Dp> {
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold)
    return with(LocalDensity.current) {
        words.map { w -> (w.split(SPACE).maxOf { measurer.measure(it, style, softWrap = false).size.width }).toDp() + SEGMENT_SIDES }
    }
}

/** The corners of the first and the last segment where they stand below each other. */
private val STACK_CORNER = 24.dp

private fun stackShape(i: Int, count: Int): Shape {
    val top = if (i == 0) STACK_CORNER else 0.dp
    val bottom = if (i == count - 1) STACK_CORNER else 0.dp
    return RoundedCornerShape(topStart = top, topEnd = top, bottomEnd = bottom, bottomStart = bottom)
}

/**
 * ChoicePills (0.1.15) as Material's segmented row. The chosen one carries the
 * tick wherever every word of the row still stands whole on one line beside
 * it; where it would not, its word is bold instead (Vision rule 185). A label
 * longer than its segment wraps between its words, and every segment takes the
 * tallest one's height, so the row stays one pill (4075j). A word never breaks
 * inside (6791bx): where an even share is too narrow for one, each segment gets
 * what its word needs, and where the row holds not even that, the segments
 * stand below each other.
 */
@Composable
internal fun Segments(words: List<String>, selected: Int, enabled: Boolean = true, modifier: Modifier = Modifier.fillMaxWidth(), least: Dp = Dp.Unspecified, onSelect: (Int) -> Unit) {
    if (words.isEmpty()) return
    BoxWithConstraints(modifier) {
        val width = maxWidth
        // The sides leave 2 dp to spare, so a rounded width does not lose the tick.
        val tick = width / words.size + 1.dp >= segmentRoom(words, tick = true)
        val rooms = wholeWordRooms(words)
        val needed = rooms.fold(0.dp) { sum, room -> sum + room }
        if (!tick && needed > width) {
            Column(Modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(-SegmentedButtonDefaults.BorderWidth)) {
                words.forEachIndexed { i, word ->
                    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                        Segment(word, i == selected, tick = width >= segmentRoom(words, tick = true), stackShape(i, words.size), enabled, Modifier.heightIn(min = least)) { onSelect(i) }
                    }
                }
            }
            return@BoxWithConstraints
        }
        val even = tick || rooms.max() <= width / words.size
        val spare = (width - needed) / words.size
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            words.forEachIndexed { i, word ->
                // The outer weight counts, not the even one the button sets itself.
                val share = if (even) Modifier else Modifier.weight((rooms[i] + spare).value)
                Segment(word, i == selected, tick, SegmentedButtonDefaults.itemShape(index = i, count = words.size), enabled, share.fillMaxHeight().heightIn(min = least)) { onSelect(i) }
            }
        }
    }
}

@Composable
private fun SingleChoiceSegmentedButtonRowScope.Segment(word: String, chosen: Boolean, tick: Boolean, shape: Shape, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    SegmentedButton(
        selected = chosen,
        onClick = onClick,
        shape = shape,
        enabled = enabled,
        icon = { if (chosen && tick) Glyph(R.drawable.ic_check, contentDescription = null, size = TICK) },
        modifier = modifier,
    ) { Text(word, textAlign = TextAlign.Center, fontWeight = if (chosen && !tick) FontWeight.Bold else null) }
}
