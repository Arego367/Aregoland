package eu.aregoland.app.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.style.TextOverflow

/**
 * The hint in an empty field of ONE line. `singleLine` holds only what is
 * typed; a hint without a limit wraps at a large font and the empty field
 * grows far taller than the filled one. What does not fit ends in „…".
 */
@Composable
internal fun FieldHint(text: String) {
    Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis)
}
