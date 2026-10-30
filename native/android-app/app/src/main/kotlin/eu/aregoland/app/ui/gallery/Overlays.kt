@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.gallery

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.clickable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The overlays draw in their own window (a popup, a dialog), so each is its own
 * picture: the tests open it and photograph the screen with every window.
 */
@Composable
internal fun OverlayOpener(section: GallerySection) {
    var open by remember { mutableStateOf(true) }
    Box(Modifier.padding(horizontal = 16.dp)) {
        when (section) {
            // The menu hangs on its „⋯" button (the gesture rule: never only a long press).
            GallerySection.MENU -> Box {
                IconButton(onClick = { open = true }) { Glyph(R.drawable.ic_ellipsis_vertical, label(R.string.common__menu)) }
                GalleryMenu(expanded = open, onDismiss = { open = false })
            }
            else -> {
                OutlinedButton(onClick = { open = true }) { Text(section.title) }
                if (open) GalleryOverlay(section, onDismiss = { open = false })
            }
        }
    }
}

/** The app screen's way in: an overlay opened by its button. */
@Composable
internal fun GalleryOverlay(section: GallerySection, onDismiss: () -> Unit) {
    when (section) {
        GallerySection.MENU -> Box { GalleryMenu(expanded = true, onDismiss = onDismiss) }
        GallerySection.DIALOG -> GalleryDialog(onDismiss)
        GallerySection.SHEET -> GallerySheet(onDismiss)
        else -> Unit
    }
}

@Composable
private fun GalleryMenu(expanded: Boolean, onDismiss: () -> Unit) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        listOf(
            R.drawable.ic_pencil to R.string.common__edit,
            R.drawable.ic_share_2 to R.string.common__share,
            R.drawable.ic_copy to R.string.common__copy,
        ).forEach { (glyph, text) ->
            DropdownMenuItem(
                text = { Text(label(text)) },
                leadingIcon = { Glyph(glyph, contentDescription = null) },
                onClick = onDismiss,
            )
        }
        val danger = Aregoland.colors.danger
        DropdownMenuItem(
            text = { Text(label(R.string.common__delete), color = danger) },
            leadingIcon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = danger) },
            onClick = onDismiss,
        )
    }
}

/** The delete confirmation keeps its two stages; „Abbrechen" stays in the safe colour (0.1.8). */
@Composable
private fun GalleryDialog(onDismiss: () -> Unit) {
    val c = Aregoland.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(label(R.string.common__confirmSureTitle)) },
        text = { Text(label(R.string.common__confirmSureBody)) },
        confirmButton = {
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) { Text(label(R.string.common__confirmYesDelete)) }
        },
        dismissButton = {
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg),
            ) { Text(label(R.string.common__cancel)) }
        },
    )
}

@Composable
private fun GallerySheet(onDismiss: () -> Unit) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
    ) {
        Column(Modifier.padding(bottom = 24.dp)) {
            listOf(
                R.drawable.ic_share_2 to R.string.common__share,
                R.drawable.ic_copy to R.string.common__copy,
                R.drawable.ic_printer to R.string.common__print,
            ).forEach { (glyph, text) ->
                ListItem(
                    headlineContent = { Text(label(text)) },
                    leadingContent = { Glyph(glyph, contentDescription = null) },
                    modifier = Modifier.clickable(role = Role.Button, onClick = onDismiss),
                )
            }
        }
    }
}
