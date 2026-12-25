package eu.aregoland.app.ui

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em

/** What a title may take of the bar's 64 dp. */
private val BAR_ROOM = 60.dp
/** The smallest size a title shrinks to, as shown on the screen. */
private val LEAST_SIZE = 16.dp
private val LINE_HEIGHT = 1.25.em
/** How close the search comes to the largest size that fits, in pixels. */
private const val STEP_PX = 0.5f

/**
 * The title of every page's top bar that is a plain text (0 App Module.md
 * 0.1.1, 6865, 6910): in the bar's own size at the person's font size as long
 * as it is whole, which means at most two lines, no word split and not higher
 * than the bar. Otherwise it takes the largest size at which that holds, down
 * to 16 dp; only a title too long even for that ends in dots.
 */
@Composable
internal fun BarTitle(text: String) {
    BoxWithConstraints {
        val style = LocalTextStyle.current
        val density = LocalDensity.current
        val measurer = rememberTextMeasurer()
        val room = constraints.maxWidth
        val fitted = remember(text, style, density, room, measurer) {
            fittedStyle(text, style, density, room, measurer)
        }
        Text(text, maxLines = 2, overflow = TextOverflow.Ellipsis, style = fitted)
    }
}

private fun fittedStyle(text: String, style: TextStyle, density: Density, room: Int, measurer: TextMeasurer): TextStyle {
    val oneLine = measurer.measure(text, style, softWrap = false, maxLines = 1, density = density)
    if (oneLine.size.width <= room) return style

    val full = with(density) { style.fontSize.toPx() }
    val least = minOf(with(density) { LEAST_SIZE.toPx() }, full)
    val height = with(density) { BAR_ROOM.toPx() }
    // From pixels, so a system font size that grows unevenly is met exactly.
    fun at(px: Float) = style.copy(fontSize = with(density) { px.toSp() }, lineHeight = LINE_HEIGHT)
    fun whole(px: Float): Boolean {
        val drawn = measurer.measure(
            text,
            at(px).copy(hyphens = Hyphens.None),
            constraints = Constraints(maxWidth = room),
            density = density,
        )
        return drawn.lineCount <= 2 &&
            drawn.size.height <= height &&
            drawn.multiParagraph.intrinsics.minIntrinsicWidth <= room
    }

    // Too long even at the smallest size: dots, and only here a word may split.
    if (!whole(least)) return at(least)
    var size = least
    var tooBig = full
    if (whole(full)) {
        size = full
    } else {
        while (tooBig - size > STEP_PX) {
            val middle = (size + tooBig) / 2
            if (whole(middle)) size = middle else tooBig = middle
        }
    }
    return at(size).copy(hyphens = Hyphens.None)
}
