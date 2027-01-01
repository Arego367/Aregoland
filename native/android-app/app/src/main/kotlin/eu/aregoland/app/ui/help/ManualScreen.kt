package eu.aregoland.app.ui.help

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.ReadPlace
import eu.aregoland.app.ui.gallery.FormattedBlocks
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.HeadingMark
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * „Bedienungsanleitung" in the native Hilfe (card 2 2.3.2, the web's
 * BedienungTab; cover 6097g). The list: the search field (0.1.37 search form,
 * the magnifier at the start, the clearing cross at the end), then one row
 * per chapter this device's level may read (the book glyph on the accent
 * tile, the title, the chevron) or „Keine Treffer."; the search finds the
 * query in a chapter's title or readable text, in the manual's order. A tap
 * opens the chapter: its title in the header, its readable segments drawn as
 * formatted text (0.1.28); back leads to the list. A chapter the level no
 * longer gives (a level lowered while it is open) closes by itself.
 * At a chapter's end „Hast du gefunden, was du suchst?" (FoundFeedback,
 * 6097ao), the search word going along when the chapter was opened from a
 * search. The Help card's search and the hints of „Neues Anliegen" open a
 * chapter here straight ([startChapter], 6097ap); a page's help link
 * (HelpLink.kt, 0.1.34) opens it at one of its sections.
 */

@Composable
internal fun ManualScreen(
    manual: Manual,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    /** Sends „Hast du gefunden …?"; null where the app has no core (the gallery). */
    tickets: SupportTickets? = null,
    onNewRequest: (() -> Unit)? = null,
    /** The chapter to open at once (from the Help card or the hints of „Neues Anliegen", 6097ap); back leads to the list. */
    startChapter: String? = null,
    /** The search word that chapter was found by — it fills the search and goes with „Hast du gefunden". */
    startQuery: String? = null,
    /** The heading [startChapter] opens at, word for word as in the manual; none like it = the chapter's top. */
    startSection: String? = null,
    /** Entered straight on [startChapter] from another page: back from it leaves the manual (6050p). */
    entered: Boolean = false,
) {
    var query by rememberSaveable { mutableStateOf(startQuery ?: "") }
    var open by rememberSaveable { mutableStateOf(startChapter) }
    var chapters by remember(manual) { mutableStateOf<List<Manual.Chapter>?>(null) }
    LaunchedEffect(manual) {
        chapters = withContext(Dispatchers.Default) { runCatching { manual.chapters().map(manual::readable) }.getOrDefault(emptyList()) }
    }
    val list = chapters
    val active = open?.let { f -> list?.firstOrNull { it.file == f } }
    // A chapter the level no longer gives closes by itself.
    LaunchedEffect(list, open) { if (open != null && list != null && active == null) open = null }
    // A chapter asked for at once waits for the list instead of showing it first.
    if (open != null && list == null) {
        HelpPageFrame(label(R.string.help__usage), onBack, onMenu) {}
        return
    }
    if (active != null) {
        val back: () -> Unit = {
            if (entered && active.file == startChapter) {
                onBack()
            } else {
                open = null
            }
        }
        val scroll = rememberScrollState()
        // Once: turning the phone keeps the place read to (ReadPlace).
        var jumped by rememberSaveable { mutableStateOf(false) }
        val focus = remember { FocusRequester() }
        var top by remember { mutableStateOf<LayoutCoordinates?>(null) }
        var goal by remember { mutableStateOf<Int?>(null) }
        LaunchedEffect(goal) {
            val y = goal ?: return@LaunchedEffect
            // A screen reader goes along; focusing alone would leave the heading at the lower edge.
            runCatching { focus.requestFocus() }
            scroll.scrollTo(y)
            jumped = true
        }
        val mark = startSection?.takeIf { active.file == startChapter }?.let { said ->
            HeadingMark(said, focus) { at ->
                val from = top
                if (!jumped && goal == null && from != null && from.isAttached && at.isAttached) goal = from.localPositionOf(at, Offset.Zero).y.toInt()
            }
        }
        BackHandler(onBack = back)
        HelpPageFrame(active.title, back, onMenu, scroll) {
            Column(Modifier.onPlaced { top = it }) {
                ReadPlace(scroll) {
                    Column { active.segments.forEachIndexed { i, s -> FormattedBlocks(s.blocks, mark = mark, part = "$i") } }
                }
                // The search word goes along when the chapter was opened from a search (the web's fromQuery).
                if (tickets != null) FoundFeedback(tickets, active.file, query.trim().ifEmpty { null }, onNewRequest)
            }
        }
        return
    }
    HelpPageFrame(label(R.string.help__usage), onBack, onMenu) {
        ManualSearchField(query) { query = it }
        if (list == null) return@HelpPageFrame
        val hits = remember(list, query) { Manual.search(list, query) }
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
            if (hits.isEmpty()) {
                Text(
                    label(R.string.help__bedienung__noResults),
                    Modifier.fillMaxWidth().padding(vertical = 32.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Aregoland.colors.textMuted,
                    textAlign = TextAlign.Center,
                )
            }
        }
        if (hits.isNotEmpty()) ChapterRows(hits) { open = it.file }
    }
}

/** The search field (0.1.37 search form): the magnifier at the start, the clearing cross at the end. */
@Composable
internal fun ManualSearchField(query: String, hint: String = label(R.string.help__bedienung__searchPlaceholder), onQuery: (String) -> Unit) {
    val c = Aregoland.colors
    OutlinedTextField(
        value = query,
        onValueChange = onQuery,
        placeholder = { FieldHint(hint) },
        leadingIcon = { Glyph(R.drawable.ic_search, contentDescription = null, tint = c.textMuted) },
        trailingIcon = if (query.isEmpty()) null else {
            {
                IconButton(onClick = { onQuery("") }) {
                    Glyph(R.drawable.ic_x, label(R.string.common__clearSearch), tint = c.textMuted)
                }
            }
        },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** The chapters as rows: the book on the accent tile, the title, the chevron. */
@Composable
private fun ChapterRows(chapters: List<Manual.Chapter>, onOpen: (Manual.Chapter) -> Unit) {
    val c = Aregoland.colors
    MenuCard {
        Column {
            chapters.forEachIndexed { i, ch ->
                if (i > 0) HorizontalDivider(color = c.line)
                ListItem(
                    headlineContent = { Text(ch.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    leadingContent = {
                        Box(Modifier.size(36.dp).background(c.accentSoft, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
                            Glyph(R.drawable.ic_book_open, contentDescription = null, tint = c.accent, size = 18.dp)
                        }
                    },
                    trailingContent = { Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl()) },
                    colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                    modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { onOpen(ch) },
                )
            }
        }
    }
}
