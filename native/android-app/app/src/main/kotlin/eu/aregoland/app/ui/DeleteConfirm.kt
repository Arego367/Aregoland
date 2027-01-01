package eu.aregoland.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The web's `ConfirmDialog` variant `delete` (card 0, 0.1.8): a window that
 * asks twice. Stage 1 says [what] goes, with [more] below it, „Abbrechen" and
 * the red [confirm]; stage 2 asks „Bist du sicher?" and says what is gone
 * afterwards ([final]). The buttons swap places there, so a double tap lands
 * on „Abbrechen", which also takes the focus. While [busy] the window stays;
 * a refusal ([error]) stands inside it and is read out. Not [enabled]: the red
 * button is locked, [more] says why.
 */
@Composable
internal fun DeleteConfirm(
    title: String,
    what: String,
    confirm: String,
    final: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    busy: Boolean = false,
    enabled: Boolean = true,
    error: String? = null,
    more: @Composable () -> Unit = {},
) {
    val c = Aregoland.colors
    var stage by rememberSaveable { mutableIntStateOf(1) }
    val safeFocus = remember { FocusRequester() }
    val cancel = @Composable {
        Button(
            onClick = onDismiss,
            enabled = !busy,
            modifier = Modifier.heightIn(min = 48.dp).focusRequester(safeFocus),
            colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg),
        ) {
            if (stage == 2) Glyph(R.drawable.ic_undo_2, contentDescription = null, size = 18.dp)
            ButtonLabel(label(R.string.common__cancel), afterGlyph = if (stage == 2) 8.dp else 0.dp)
        }
    }
    val danger = @Composable {
        Button(
            onClick = { if (stage == 1) stage = 2 else onConfirm() },
            enabled = enabled && !busy,
            modifier = Modifier.heightIn(min = 48.dp),
            colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
        ) {
            if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Glyph(R.drawable.ic_trash_2, contentDescription = null, size = 18.dp)
            ButtonLabel(if (stage == 1) confirm else label(R.string.common__confirmYes, inSentence(confirm)), afterGlyph = 8.dp)
        }
    }
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(if (stage == 1) title else label(R.string.common__confirmSureTitle), Modifier.semantics { liveRegion = LiveRegionMode.Polite }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(if (stage == 1) what else final, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (stage == 1) more()
                // The area stands before its sentence does (0.1.64).
                Box(Modifier.fillMaxWidth().refusalInView(error, standing = true).semantics { liveRegion = LiveRegionMode.Assertive }) {
                    if (error != null) ErrorLine(error)
                }
            }
        },
        confirmButton = { if (stage == 1) DialogButtons(cancel, danger) else DialogButtons(danger, cancel) },
    )
    LaunchedEffect(stage) { if (stage == 2) runCatching { safeFocus.requestFocus() } }
}

/**
 * The two buttons of a window: side by side at the end, and where they do not
 * fit, below each other with [confirm] on top, as Material lays them. Its own
 * wrapping turns the rows around but keeps their heights in the old order: with
 * a label over two lines the lower button hung out of the window (7283c).
 */
@Composable
internal fun DialogButtons(dismiss: @Composable () -> Unit, confirm: @Composable () -> Unit) {
    Layout(contents = listOf(dismiss, confirm)) { (first, second), constraints ->
        val each = constraints.copy(minWidth = 0, minHeight = 0)
        val no = first.map { it.measure(each) }.single()
        val yes = second.map { it.measure(each) }.single()
        val beside = 8.dp.roundToPx()
        val below = 12.dp.roundToPx()
        val row = no.width + beside + yes.width
        if (row <= constraints.maxWidth) {
            val height = maxOf(no.height, yes.height)
            layout(row, height) {
                no.placeRelative(0, (height - no.height) / 2)
                yes.placeRelative(no.width + beside, (height - yes.height) / 2)
            }
        } else {
            val width = maxOf(no.width, yes.width)
            layout(width, yes.height + below + no.height) {
                yes.placeRelative(width - yes.width, 0)
                no.placeRelative(width - no.width, yes.height + below)
            }
        }
    }
}

/** `finalVerb`: a single word goes on in lower case behind „Ja,", several stay as they are. */
private fun inSentence(word: String): String = word.trim().let { w -> if (w.any(Char::isWhitespace)) w else w.replaceFirstChar(Char::lowercase) }
