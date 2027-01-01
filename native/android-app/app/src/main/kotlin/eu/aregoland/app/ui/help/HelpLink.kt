package eu.aregoland.app.ui.help

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The one way a page points at its explanation (card 0 0.1.34, the web's
 * `HelpLink`; 4477hf): a quiet line at the page's end that opens the chapter
 * of the manual at the section that explains it. The page does not repeat
 * the text. The page stays as it is underneath: it holds „is the chapter
 * open" itself and shows [HelpChapterPage] in its place, so nothing typed is
 * lost; back leads to it in one step.
 */

/** What a help link opens: the manual, and where „Hast du gefunden …?" is sent. */
class HelpDesk(val manual: Manual, val tickets: SupportTickets?)

/** Null where the app has no manual at hand (the gallery): then no link is drawn, never a dead one. */
val LocalHelpDesk = staticCompositionLocalOf<HelpDesk?> { null }

/** The chapter on Alltag; its sections are named word for word as in the manual. */
internal const val MANUAL_DAY = "5 Alltag Bedienung.md"

/** The chapter on Menschen; its sections are named word for word as in the manual. */
internal const val MANUAL_PEOPLE = "4 Menschen Bedienung.md"

/** [topic] names the subject — „Mehr zu Aufgaben". */
@Composable
internal fun HelpLink(topic: String, onOpen: () -> Unit) {
    if (LocalHelpDesk.current == null) return
    val c = Aregoland.colors
    val said = label(R.string.help__link__openAria, topic)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics { contentDescription = said }
            .heightIn(min = 48.dp)
            .padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(R.drawable.ic_book_open, null, tint = c.textMuted, size = 16.dp)
        Text(topic, Modifier.weight(1f).clearAndSetSemantics {}, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        Glyph(R.drawable.ic_chevron_right, null, tint = c.textMuted, size = 16.dp, modifier = Modifier.mirrorInRtl())
    }
}

/** The chapter [file] at its [section]; a section the manual no longer has opens it at its top. */
@Composable
internal fun HelpChapterPage(
    file: String,
    section: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    /** „Neues Anliegen" after a „Nein" at the chapter's end; null where the page has no way to it. */
    onNewRequest: (() -> Unit)? = null,
) {
    val desk = LocalHelpDesk.current
    if (desk == null) {
        LaunchedEffect(Unit) { onBack() }
        return
    }
    BackHandler(onBack = onBack)
    ManualScreen(desk.manual, onBack, onMenu, desk.tickets, onNewRequest, startChapter = file, startSection = section, entered = true)
}
