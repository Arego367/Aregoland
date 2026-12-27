package eu.aregoland.app.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp

/**
 * Buttons side by side (0 App Module.md 0.135, 7050), the web's `PageBarRow`:
 * each starts from the width of its label on ONE line and the room left in
 * the line is shared equally. A button that no longer fits moves to the next
 * line; every line is filled and the order stays. The text keeps the person's
 * size, the row grows instead. Its buttons carry no width of their own
 * (`weight` and `fillMaxWidth` have no effect here).
 *
 * Not a `FlowRow` with weights: the break has to go by the one-line width,
 * which is a child's largest intrinsic width.
 */
@Composable
internal fun ActionRow(modifier: Modifier = Modifier, gap: Dp = 8.dp, content: @Composable () -> Unit) {
    Layout(content, modifier) { children, constraints ->
        val space = gap.roundToPx()
        val wanted = children.map { it.maxIntrinsicWidth(Constraints.Infinity) }
        val full = if (constraints.hasBoundedWidth) constraints.maxWidth else wanted.sum() + space * (wanted.size - 1).coerceAtLeast(0)

        val lines = mutableListOf<MutableList<Int>>()
        var used = 0
        wanted.forEachIndexed { i, width ->
            if (lines.isEmpty() || used + space + width > full) {
                lines += mutableListOf(i)
                used = width
            } else {
                lines.last() += i
                used += space + width
            }
        }

        val placed = lines.map { line ->
            val left = (full - space * (line.size - 1) - line.sumOf { wanted[it] }).coerceAtLeast(0)
            line.mapIndexed { n, i ->
                // The pixels that do not divide go to the first ones, so the line ends flush.
                val width = (wanted[i] + left / line.size + if (n < left % line.size) 1 else 0).coerceAtMost(full)
                children[i].measure(Constraints(minWidth = width, maxWidth = width))
            }
        }
        val heights = placed.map { line -> line.maxOf { it.height } }
        val height = heights.sum() + space * (heights.size - 1).coerceAtLeast(0)
        layout(full, constraints.constrainHeight(height)) {
            var y = 0
            placed.forEachIndexed { l, line ->
                var x = 0
                line.forEach {
                    it.placeRelative(x, y + (heights[l] - it.height) / 2)
                    x += it.width + space
                }
                y += heights[l] + space
            }
        }
    }
}

/**
 * The words on a button of a bar or an [ActionRow]. The theme hyphenates to
 * balance the lines, so a label over two lines could lose a word that would
 * have fitted whole; here it wraps between its words, and only a word wider
 * than the button itself is hyphenated. [afterGlyph] is the room to the glyph
 * before it — never a space in the text, which a long word would leave alone
 * on the first line.
 */
@Composable
internal fun ButtonLabel(text: String, afterGlyph: Dp = 0.dp, fontWeight: FontWeight? = null) {
    var wordTooWide by remember(text) { mutableStateOf(false) }
    Text(
        text,
        modifier = Modifier.padding(start = afterGlyph),
        fontWeight = fontWeight,
        textAlign = TextAlign.Center,
        style = LocalTextStyle.current.copy(hyphens = if (wordTooWide) Hyphens.Auto else Hyphens.None),
        onTextLayout = { wordTooWide = it.multiParagraph.intrinsics.minIntrinsicWidth > it.layoutInput.constraints.maxWidth },
    )
}
