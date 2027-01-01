@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DockedSearchBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.people.HouseLook
import eu.aregoland.app.people.PeopleRow
import eu.aregoland.app.people.SearchHits
import eu.aregoland.app.people.matchRange
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.day.toneOf
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/*
 * The central search of the Menschen screen (card 4 4.5, cover 4477al) drawn
 * through the Native-Bausteine mapping: the magnifier in the header toggles
 * the 0.1.37 search field (DockedSearchBar input: search glyph, text, X to
 * empty) under the header; while there is text, the grouped hits replace the
 * list — persons, houses, messages, calls, each with its 0.1.39 counter and
 * the match marked. A query of crisis words shows the help card instead of
 * any hit (crisisHelp, 0.1.64: announced as it appears), its button opens the
 * emergency numbers. The hits come from card 4 `search` `run`; which words
 * are a crisis from card 4 `crisis` `hit`.
 *
 * Not yet: tapping a hit (the contact detail is 4477t, the chat 4477u) — a
 * hit is therefore not a button yet, as the list's rows are not.
 */

/** What the search shows: the field [open], the [query], its [hits] (null while asked) and the crisis card. */
data class PeopleSearch(
    val open: Boolean = false,
    val query: String = "",
    val hits: SearchHits? = null,
    val crisis: Boolean = false,
) {
    /** The web's `searchActive`: the trimmed query holds text. */
    val active: Boolean get() = query.isNotBlank()

    /** The bar stays while there is text (`searchOpen || searchActive`). */
    val barShown: Boolean get() = open || active
}

/** The magnifier in the header: a toggle, soft while the bar is open (0.1.1 exception 7). */
@Composable
internal fun SearchToggle(open: Boolean, onToggle: () -> Unit) {
    val c = Aregoland.colors
    IconButton(
        onClick = onToggle,
        modifier = Modifier.background(if (open) c.accentSoft else Color.Transparent, CircleShape)
            .semantics { selected = open },
    ) {
        Glyph(R.drawable.ic_search, label(R.string.common__search))
    }
}

/** The search field under the header (0.1.37), also Alltag's (4477hg); it takes the focus when it opens ([autoFocus]). */
@Composable
internal fun SearchField(
    query: String,
    onQuery: (String) -> Unit,
    placeholder: String = label(R.string.menschen__search__placeholder),
    spoken: String = label(R.string.menschen__search__ariaLabel),
    autoFocus: Boolean = true,
    onSearch: () -> Unit = {},
    modifier: Modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (autoFocus) runCatching { focus.requestFocus() } }
    DockedSearchBar(
        inputField = {
            SearchBarDefaults.InputField(
                query = query,
                onQueryChange = onQuery,
                onSearch = { onSearch() },
                expanded = false,
                onExpandedChange = {},
                placeholder = { Text(placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                leadingIcon = { Glyph(R.drawable.ic_search, contentDescription = null) },
                trailingIcon = if (query.isEmpty()) null else {
                    {
                        IconButton(onClick = { onQuery("") }) {
                            Glyph(R.drawable.ic_x, label(R.string.common__clearSearch))
                        }
                    }
                },
                // Material ends the input at 720 dp by itself; the full width carries it to the end of its bar (4478fz).
                modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = spoken },
            )
        },
        expanded = false,
        onExpandedChange = {},
        modifier = modifier,
    ) {}
}

/** „Du bist nicht allein" — in place of every hit; the region announces it as it appears. */
@Composable
internal fun CrisisHelpCard(onOpen: () -> Unit) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().padding(16.dp)
            .semantics { liveRegion = LiveRegionMode.Polite }
            .background(c.dangerSoft, RoundedCornerShape(16.dp))
            .border(1.dp, c.danger.copy(alpha = 0.3f), RoundedCornerShape(16.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(R.drawable.ic_life_buoy, contentDescription = null, tint = c.danger, size = 22.dp)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    label(R.string.crisisHelp__title),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { heading() },
                )
                Text(label(R.string.crisisHelp__body), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
        Button(
            onClick = onOpen,
            colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            modifier = Modifier.fillMaxWidth(),
        ) { Text(label(R.string.crisisHelp__openButton)) }
    }
}

/** The frame of an empty state: on a short page (the phone lying across) it gives up its air, and it scrolls when that is not enough (4478fz). */
@Composable
internal fun EmptyFrame(air: Dp, content: @Composable ColumnScope.() -> Unit) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val room = if (maxHeight < 400.dp) 16.dp else air
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 32.dp, vertical = room),
            horizontalAlignment = Alignment.CenterHorizontally,
            content = content,
        )
    }
}

/** `SearchResultsView`: the grouped hits, or „Nichts gefunden". */
@Composable
internal fun SearchResults(query: String, hits: SearchHits, onOpen: (PeopleRow) -> Unit = {}) {
    if (hits.total == 0) {
        EmptyFrame(64.dp) {
            Box(Modifier.background(Aregoland.colors.surface, CircleShape).padding(20.dp)) {
                Glyph(R.drawable.ic_search, contentDescription = null, tint = Aregoland.colors.textMuted, size = 32.dp)
            }
            Text(
                label(R.string.menschen__search__emptyHeader),
                style = MaterialTheme.typography.titleSmall,
                color = Aregoland.colors.textMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 16.dp, bottom = 4.dp).semantics { heading() },
            )
            Text(
                label(R.string.menschen__search__emptyDesc, query),
                style = MaterialTheme.typography.bodyMedium,
                color = Aregoland.colors.textMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(max = 320.dp),
            )
        }
        return
    }
    val people = label(R.string.menschen__search__peopleHeader)
    val rooms = label(R.string.menschen__search__roomsHeader)
    val messages = label(R.string.menschen__search__messagesHeader)
    val calls = label(R.string.menschen__search__callsHeader)
    val peopleSaid = label(R.string.menschen__search__sectionCount, hits.people.size.toString(), people)
    val roomsSaid = label(R.string.menschen__search__sectionCount, hits.rooms.size.toString(), rooms)
    val messagesSaid = label(R.string.menschen__search__sectionCount, hits.messages.size.toString(), messages)
    val callsSaid = label(R.string.menschen__search__sectionCount, hits.calls.size.toString(), calls)
    LazyColumn(Modifier.fillMaxSize()) {
        section(people, peopleSaid, hits.people, { "p-" + it.optString("id") }) { EntryHit(it, query, onOpen = onOpen) }
        section(rooms, roomsSaid, hits.rooms, { "r-" + it.optString("id") }) { EntryHit(it, query, hits.houses[it.optString("id")], onOpen) }
        section(messages, messagesSaid, hits.messages, { "m-" + it.optString("entryId") + "-" + it.optString("messageId") }) { MessageHit(it, query) }
        section(calls, callsSaid, hits.calls.withIndex().toList(), { "c-" + it.index }) { CallHit(it.value, query) }
    }
}

private fun <T> LazyListScope.section(title: String, spoken: String, list: List<T>, key: (T) -> String, row: @Composable (T) -> Unit) {
    if (list.isEmpty()) return
    item(key = "h-$title") {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                title.uppercase(),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = Aregoland.colors.textMuted,
                modifier = Modifier.semantics { heading() },
            )
            Badge(
                containerColor = Aregoland.colors.surface,
                contentColor = Aregoland.colors.textMuted,
                modifier = Modifier.semantics { contentDescription = spoken },
            ) { Text(list.size.toString()) }
        }
    }
    items(list, key = key) {
        row(it)
        HorizontalDivider(color = Aregoland.colors.line)
    }
}

/** `EntryHitRow`: avatar, the name with its match, the kind word; a waiting row's badge word as description. */
@Composable
private fun EntryHit(e: JSONObject, query: String, house: HouseLook? = null, onOpen: (PeopleRow) -> Unit = {}) {
    val room = e.optString("kind") == "room"
    val context = when {
        e.optBoolean("guardianBitte") -> label(R.string.spaces__joinWaitingGuardian)
        e.optBoolean("contactRequest") -> label(R.string.menschen__contactRequestLabel)
        e.optBoolean("contactShare") -> label(R.string.menschen__contactShareLabel)
        e.optBoolean("pendingShare") -> label(R.string.menschen__pendingShareLabel)
        else -> null
    }
    HitRow(
        name = e.optString("name"),
        avatar = e.optString("avatar").ifEmpty { null },
        room = room,
        house = house,
        title = marked(e.optString("name"), query),
        line = AnnotatedString(label(if (room) R.string.menschen__kinds__room else R.string.menschen__kinds__person)),
        description = context,
        // `onSelectEntry={onAvatarTap}`: a plain person hit opens the contact detail (4477t), a request its answer (4477ar), a share its question (4477pi).
        onClick = PeopleRow.of(e, emptySet()).takeIf { it.opens }?.let { r -> { onOpen(r) } },
    )
}

/** `MessageHitRow`: the chat's name, when, and „sender: text" with the match. */
@Composable
private fun MessageHit(m: JSONObject, query: String) {
    val name = m.optString("chatName")
    val sender = if (m.optString("kind") == "direct") {
        if (m.optString("sender") == "me") label(R.string.menschen__search__senderMe) else name
    } else {
        m.optString("sender")
    }
    val at = m.optLong("timestamp")
    HitRow(
        name = name,
        avatar = m.optString("chatAvatar").ifEmpty { null },
        room = m.optString("kind") == "room",
        title = AnnotatedString(name),
        trailing = if (at > 0) relativeTimeText(at) else null,
        line = buildAnnotatedString {
            append("$sender: ")
            append(marked(m.optString("text"), query))
        },
    )
}

/** `CallHitRow`: the name with its match; direction, kind, date and time, duration. */
@Composable
private fun CallHit(c: JSONObject, query: String) {
    val locale = appFormatLocale()
    val missed = c.optString("direction") == "missed"
    val video = c.optString("callType") == "video"
    val direction = label(
        when (c.optString("direction")) {
            "missed" -> R.string.menschen__callMissed
            "outgoing" -> R.string.menschen__search__callOutgoing
            else -> R.string.menschen__search__callIncoming
        },
    )
    val kind = label(if (video) R.string.menschen__callVideo else R.string.menschen__callAudio)
    val at = c.optLong("timestamp")
    val date = SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyy"), locale).format(Date(at))
    val time = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, locale).format(Date(at))
    val duration = durationText(if (c.isNull("durationSeconds")) null else c.optLong("durationSeconds"))
    HitRow(
        name = c.optString("contactName"),
        avatar = c.optString("contactAvatar").ifEmpty { null },
        room = false,
        title = marked(c.optString("contactName"), query),
        line = AnnotatedString("$direction · $kind · $date, $time" + if (duration.isNotEmpty()) " · $duration" else ""),
        lineGlyph = when {
            missed -> R.drawable.ic_phone_missed
            video -> R.drawable.ic_video
            else -> R.drawable.ic_phone
        },
        lineGlyphTint = if (missed) Aregoland.colors.danger else Aregoland.colors.textMuted,
    )
}

/** The initials circle's ground and lettering (`avatarSurfaceFor`): a house in its own colour, else violet; a person blue. */
@Composable
internal fun avatarSurface(room: Boolean, house: HouseLook?): Pair<Color, Color> {
    val c = Aregoland.colors
    val surface = house?.surface ?: return (if (room) c.iconVioletSolid else c.iconBlueSolid) to Color.White
    val ground = when (val p = surface.paint) {
        is DayPaint.Paint.Tone -> c.solid(toneOf(p.tone))
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb)
    }
    return ground to (if (surface.lightInk) Color.White else Color.Black)
}

/** One hit row (40 dp avatar, title, line); [description] is said after the name, never shown. */
@Composable
private fun HitRow(
    name: String,
    avatar: String?,
    room: Boolean,
    house: HouseLook? = null,
    title: AnnotatedString,
    line: AnnotatedString,
    trailing: String? = null,
    description: String? = null,
    lineGlyph: Int? = null,
    lineGlyphTint: Color = Aregoland.colors.textMuted,
    onClick: (() -> Unit)? = null,
) {
    val c = Aregoland.colors
    val picture = remember(avatar) { avatar?.let(::decodeDataImage) }
    val (ground, ink) = avatarSurface(room, house)
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .semantics(mergeDescendants = true) { if (description != null) stateDescription = description },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(40.dp)) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(ground),
                contentAlignment = Alignment.Center,
            ) {
                if (picture != null) {
                    Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                } else {
                    Text(PeopleRow.initials(name), color = ink, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                }
            }
            if (room) {
                Box(
                    Modifier.align(Alignment.BottomEnd).offset(x = 2.dp, y = 2.dp).size(16.dp).clip(CircleShape)
                        .background(c.iconVioletSolid).border(2.dp, c.line, CircleShape),
                    contentAlignment = Alignment.Center,
                ) { Glyph(R.drawable.ic_users, contentDescription = null, tint = Color.White, size = 8.dp) }
            }
        }
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    title,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (trailing != null) Text(trailing, style = MaterialTheme.typography.labelSmall, color = c.textMuted, maxLines = 1)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (lineGlyph != null) Glyph(lineGlyph, contentDescription = null, tint = lineGlyphTint, size = 12.dp)
                Text(line, style = MaterialTheme.typography.bodySmall, color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** The text with its match marked (the web's `<mark>`: warning ink on warning-soft). */
@Composable
private fun marked(text: String, query: String): AnnotatedString {
    val range = matchRange(text, query, appFormatLocale()) ?: return AnnotatedString(text)
    val c = Aregoland.colors
    return buildAnnotatedString {
        append(text.substring(0, range.first))
        withStyle(SpanStyle(color = c.warning, background = c.warningSoft)) { append(text.substring(range.first, range.last + 1)) }
        append(text.substring(range.last + 1))
    }
}

/** The date and time of a call as the core matches it (`formatDate` 2-digit day and month, full year, then the clock). */
fun callWhen(at: Long, locale: Locale): String {
    val date = SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(Date(at))
    val time = java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT, locale).format(Date(at))
    return "$date $time"
}
