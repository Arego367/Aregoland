package eu.aregoland.app.ui.help

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Hast du gefunden, was du suchst?" (card 2 2.3.2, cover 6097ao; the web's
 * FoundFeedback.tsx, design Hilfe-Fenster-3295) — at the end of every chapter
 * of the native manual. Ja or Nein, sent only on a tap
 * ([SupportTickets.found]); the grey line under the buttons says beforehand
 * what goes. Ja → thanks; Nein → thanks and the way to „Neues Anliegen".
 * Nothing is kept on the device: the block is keyed by chapter and word, so
 * another chapter or search asks anew.
 */

private enum class Found { ASK, SENDING, YES, NO, FAILED }

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FoundFeedback(tickets: SupportTickets, chapter: String?, query: String?, onNewRequest: (() -> Unit)?) {
    val c = Aregoland.colors
    val word = query?.trim()?.ifEmpty { null }
    var state by remember(chapter, word?.lowercase()) { mutableStateOf(Found.ASK) }
    val scope = rememberCoroutineScope()
    fun answer(found: Boolean) {
        state = Found.SENDING
        scope.launch {
            val ok = withContext(Dispatchers.IO) { tickets.found(chapter, word, found) }
            state = when {
                !ok -> Found.FAILED
                found -> Found.YES
                else -> Found.NO
            }
        }
    }
    Column(Modifier.fillMaxWidth().padding(top = 16.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
        when (state) {
            Found.YES -> FoundNotice(c.safe, c.safeSoft, R.drawable.ic_check) {
                Text(label(R.string.help__foundThanksYes), style = MaterialTheme.typography.bodyMedium)
            }
            Found.NO -> FoundNotice(c.accent, c.accentSoft, R.drawable.ic_info) {
                Text(label(R.string.help__foundThanksNo), style = MaterialTheme.typography.bodyMedium)
                if (onNewRequest != null) {
                    OutlinedButton(onClick = onNewRequest, modifier = Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) {
                        Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
                        Spacer(Modifier.size(8.dp))
                        Text(label(R.string.help__newRequest))
                    }
                }
            }
            else -> MenuCard {
                Column(Modifier.padding(16.dp)) {
                    Text(label(R.string.help__foundQuestion), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FoundButton(R.drawable.ic_check, R.string.help__foundYes, state != Found.SENDING) { answer(true) }
                        FoundButton(R.drawable.ic_x, R.string.help__foundNo, state != Found.SENDING) { answer(false) }
                    }
                    val goes = when {
                        word != null && chapter != null -> R.string.help__foundWhatGoes
                        word != null -> R.string.help__foundWhatGoesWord
                        else -> R.string.help__foundWhatGoesChapter
                    }
                    Text(label(goes), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    if (state == Found.FAILED) {
                        Text(label(R.string.help__foundFailed), Modifier.refusalInView(state).padding(top = 4.dp), style = MaterialTheme.typography.bodySmall, color = c.danger)
                    }
                }
            }
        }
    }
}

@Composable
private fun FoundButton(glyph: Int, text: Int, enabled: Boolean, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) {
        Glyph(glyph, contentDescription = null, size = 16.dp)
        Spacer(Modifier.size(8.dp))
        Text(label(text))
    }
}

/** A 0.1.12 notice in its role colours, the answer to one's own tap. */
@Composable
private fun FoundNotice(ink: Color, ground: Color, glyph: Int, content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().background(ground, RoundedCornerShape(12.dp)).padding(12.dp), verticalAlignment = Alignment.Top) {
        Glyph(glyph, contentDescription = null, tint = ink, size = 16.dp)
        Spacer(Modifier.size(8.dp))
        Column { content() }
    }
}
