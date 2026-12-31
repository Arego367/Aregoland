@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.theme.Aregoland

/** One row of a [SelectField]. */
internal data class SelectOption(val id: String, val text: String, @DrawableRes val glyph: Int?)

/** The 0.1.32 selection field: a read-only field with its name as label, the list under it, a check on the chosen row. */
@Composable
internal fun SelectField(
    name: String,
    value: String,
    @DrawableRes leading: Int?,
    enabled: Boolean,
    options: List<SelectOption>,
    chosen: String?,
    modifier: Modifier = Modifier,
    onPick: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = expanded && enabled, onExpandedChange = { if (enabled) expanded = it }, modifier = modifier) {
        OutlinedTextField(
            value = value,
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(name) },
            leadingIcon = leading?.let { { Glyph(it, contentDescription = null, size = 18.dp) } },
            // Our chevron, not Material's arrow (every glyph ours).
            trailingIcon = { Glyph(if (expanded && enabled) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null) },
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, enabled),
        )
        ExposedDropdownMenu(expanded = expanded && enabled, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.text) },
                    leadingIcon = option.glyph?.let { { Glyph(it, contentDescription = null, size = 18.dp) } },
                    trailingIcon = if (option.id == chosen) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) }
                    } else {
                        null
                    },
                    onClick = {
                        expanded = false
                        if (option.id != chosen) onPick(option.id)
                    },
                )
            }
        }
    }
}
