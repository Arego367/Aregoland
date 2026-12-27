package eu.aregoland.app.ui

import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.em

/*
 * A text that does not fit gets smaller, only until it is whole (6910, 6939,
 * 7034): the page title (BarTitle.kt), the start tiles' names and the weather
 * button share this one way, the web's `fit-text.ts`.
 */

private val LINE_HEIGHT = 1.25.em
/** How close the search comes to the largest size that fits, in pixels. */
private const val STEP_PX = 0.5f

/**
 * [style] in the largest size, its own at most and [least] as shown on the
 * screen at least, at which [text] stands in [room] pixels with no word split
 * and [fits] agrees. Null when that does not hold at [least] either.
 */
internal fun fittedStyle(
    text: String,
    style: TextStyle,
    least: Dp,
    room: Int,
    density: Density,
    measurer: TextMeasurer,
    fits: (TextLayoutResult) -> Boolean,
): TextStyle? {
    fun whole(tried: TextStyle): Boolean {
        val drawn = measurer.measure(text, tried, constraints = Constraints(maxWidth = room), density = density)
        return drawn.multiParagraph.intrinsics.minIntrinsicWidth <= room && fits(drawn)
    }

    val own = style.copy(hyphens = Hyphens.None)
    if (whole(own)) return own
    fun at(px: Float) = own.shownAt(px, density)
    var tooBig = with(density) { style.fontSize.toPx() }
    var size = minOf(with(density) { least.toPx() }, tooBig)
    if (!whole(at(size))) return null
    while (tooBig - size > STEP_PX) {
        val middle = (size + tooBig) / 2
        if (whole(at(middle))) size = middle else tooBig = middle
    }
    return at(size)
}

/** The style in the size that shows as [least]; its own size when that is smaller. */
internal fun TextStyle.atLeastSize(least: Dp, density: Density): TextStyle =
    shownAt(with(density) { minOf(least.toPx(), fontSize.toPx()) }, density)

/** From pixels, so a system font size that grows unevenly is met exactly. */
internal fun TextStyle.shownAt(px: Float, density: Density): TextStyle =
    copy(fontSize = with(density) { px.toSp() }, lineHeight = LINE_HEIGHT)
