package eu.aregoland.app.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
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
    val style = MaterialTheme.typography.labelLarge
    val widest = with(LocalDensity.current) { (words.maxOfOrNull { measurer.measure(it, style, softWrap = false).size.width } ?: 0).toDp() }
    return widest + SEGMENT_SIDES + if (tick) TICK_ROOM else 0.dp
}

/**
 * ChoicePills (0.1.15) as Material's segmented row. The chosen one carries the
 * tick wherever every word of the row still stands whole on one line beside
 * it; where it would not, its word is bold instead (Vision rule 185). A word
 * longer than its segment wraps, never cut, and every segment takes the
 * tallest one's height, so the row stays one pill (4075j).
 */
@Composable
internal fun Segments(words: List<String>, selected: Int, enabled: Boolean = true, modifier: Modifier = Modifier.fillMaxWidth(), least: Dp = Dp.Unspecified, onSelect: (Int) -> Unit) {
    if (words.isEmpty()) return
    BoxWithConstraints(modifier) {
        // The sides leave 2 dp to spare, so a rounded width does not lose the tick.
        val tick = maxWidth / words.size + 1.dp >= segmentRoom(words, tick = true)
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
            words.forEachIndexed { i, word ->
                val chosen = i == selected
                SegmentedButton(
                    selected = chosen,
                    onClick = { onSelect(i) },
                    shape = SegmentedButtonDefaults.itemShape(index = i, count = words.size),
                    enabled = enabled,
                    icon = { if (chosen && tick) Glyph(R.drawable.ic_check, contentDescription = null, size = TICK) },
                    modifier = Modifier.fillMaxHeight().heightIn(min = least),
                ) { Text(word, textAlign = TextAlign.Center, fontWeight = if (chosen && !tick) FontWeight.Bold else null) }
            }
        }
    }
}
