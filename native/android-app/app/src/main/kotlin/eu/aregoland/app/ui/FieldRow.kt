package eu.aregoland.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.dp

/** What an `OutlinedTextField` keeps free beside its text, both sides together. */
private val FIELD_ROOM = 32.dp

/**
 * A field and the button with words that belongs to it (0 App Module.md 0.135,
 * 7193). They share one line as long as [hint], the words in the empty field,
 * stands whole on one line beside the button. Otherwise the button moves below
 * the field and both take the full width, as in [ActionRow]. The text keeps
 * the person's size.
 *
 * [fieldRoom] is what the field needs beside its words. [field] and [button]
 * are ONE element each and carry no width of their own (`weight` has no effect
 * here).
 */
@Composable
internal fun FieldRow(
    hint: String,
    modifier: Modifier = Modifier,
    gap: Dp = 8.dp,
    fieldRoom: Dp = FIELD_ROOM,
    alignment: Alignment.Vertical = Alignment.CenterVertically,
    field: @Composable () -> Unit,
    button: @Composable () -> Unit,
) {
    val style = MaterialTheme.typography.bodyLarge
    val measurer = rememberTextMeasurer()
    Layout(
        content = {
            field()
            button()
        },
        modifier = modifier,
    ) { (fieldPart, buttonPart), constraints ->
        val space = gap.roundToPx()
        val words = measurer.measure(hint, style, softWrap = false, maxLines = 1, density = this, layoutDirection = layoutDirection).size.width
        val wanted = words + fieldRoom.roundToPx()
        val buttonWidth = buttonPart.maxIntrinsicWidth(Constraints.Infinity)
        val full = if (constraints.hasBoundedWidth) constraints.maxWidth else wanted + space + buttonWidth
        val beside = full - space - buttonWidth
        if (beside >= wanted) {
            val placedField = fieldPart.measure(Constraints.fixedWidth(beside))
            val placedButton = buttonPart.measure(Constraints.fixedWidth(buttonWidth))
            val height = maxOf(placedField.height, placedButton.height)
            layout(full, constraints.constrainHeight(height)) {
                placedField.placeRelative(0, alignment.align(placedField.height, height))
                placedButton.placeRelative(beside + space, alignment.align(placedButton.height, height))
            }
        } else {
            val placedField = fieldPart.measure(Constraints.fixedWidth(full))
            val placedButton = buttonPart.measure(Constraints.fixedWidth(full))
            layout(full, constraints.constrainHeight(placedField.height + space + placedButton.height)) {
                placedField.placeRelative(0, 0)
                placedButton.placeRelative(0, placedField.height + space)
            }
        }
    }
}
