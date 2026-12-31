package eu.aregoland.app.ui

import androidx.compose.foundation.layout.size
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/**
 * The round button with one glyph and an outline (4476dg). Material draws the
 * outline of its OutlinedIconButton in the glyph's own colour, darker than
 * everything around it; here it is the one of the outlined text button beside
 * it, disabled too. Use this one, never Material's directly.
 */
@Composable
internal fun RoundButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable () -> Unit) {
    OutlinedIconButton(
        onClick = onClick,
        modifier = modifier.size(48.dp),
        enabled = enabled,
        border = ButtonDefaults.outlinedButtonBorder(enabled),
        content = content,
    )
}
