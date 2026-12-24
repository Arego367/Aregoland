package eu.aregoland.app.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** Two lines of this size at [TWO_LINES] stand inside the bar's 64 dp. */
private val LARGEST_ON_TWO_LINES = 24.dp
private val TWO_LINES = 1.25.em

/**
 * The title of every page's top bar that is a plain text (0 App Module.md
 * 0.1.1, 6865): one line in the bar's own size where it fits, otherwise two
 * lines and then dots. The bar does not get higher, so on two lines a large
 * system font grows only as far as both lines still fit into it.
 */
@Composable
internal fun BarTitle(text: String) {
    BoxWithConstraints {
        val style = LocalTextStyle.current
        val measurer = rememberTextMeasurer()
        val room = constraints.maxWidth
        val oneLine = remember(text, style, room, measurer) {
            measurer.measure(text, style, softWrap = false, maxLines = 1).size.width <= room
        }
        if (oneLine) {
            Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        } else {
            val largest = with(LocalDensity.current) { LARGEST_ON_TWO_LINES.toSp() }
            Text(
                text,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                style = style.copy(fontSize = minOf(style.fontSize.value, largest.value).sp, lineHeight = TWO_LINES),
            )
        }
    }
}
