package eu.aregoland.app.ui.day

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/*
 * Two fields side by side in the Alltag forms (4477afx): as long as both show
 * their value whole. Where the person's font size or a narrow screen leaves
 * less, they stand one below the other, each over the full width.
 */

/** What a field takes beside its text: 16 dp on both sides and room for the cursor. */
private val FIELD_EDGES = 34.dp
/** The same with the 48-dp button at its end, which stands 4 dp after the text. */
private val FIELD_EDGES_BUTTON = 70.dp
private val FIELD_GAP = 8.dp

@Composable
private fun widthOf(text: String): Dp {
    val style = MaterialTheme.typography.bodyLarge
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    return remember(text, style, density, measurer) {
        with(density) { measurer.measure(text, style, softWrap = false, maxLines = 1, density = density).size.width.toDp() }
    }
}

/** The width at which a [DateField] shows any date whole. */
@Composable
internal fun dateRoom(): Dp = widthOf("00.00.0000") + FIELD_EDGES_BUTTON

/** The width at which a [TimeField] shows any time whole. */
@Composable
internal fun timeRoom(): Dp = widthOf("00:00") + FIELD_EDGES

/** The width at which a field without a button shows [text] whole. */
@Composable
internal fun textRoom(text: String): Dp = widthOf(text) + FIELD_EDGES

/** Two halves of one line, or one below the other where a half is narrower than [room]. */
@Composable
internal fun FieldPair(room: Dp, first: @Composable (Modifier) -> Unit, second: @Composable (Modifier) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if ((maxWidth - FIELD_GAP) / 2 >= room) {
            Row(horizontalArrangement = Arrangement.spacedBy(FIELD_GAP)) {
                first(Modifier.weight(1f))
                second(Modifier.weight(1f))
            }
        } else {
            // A field's name stands on its upper edge: it needs air to the field above.
            Column(verticalArrangement = Arrangement.spacedBy(FIELD_GAP)) {
                first(Modifier.fillMaxWidth())
                second(Modifier.fillMaxWidth())
            }
        }
    }
}

/**
 * What a field with its label on the border leaves above its box (Material's
 * `OutlinedTextFieldTopPadding`, 8 sp). A box without one beside it takes the
 * same room above, so both boxes stand on one line.
 */
@Composable
internal fun borderLabelRoom(): Dp = with(LocalDensity.current) { 8.sp.toDp() }
