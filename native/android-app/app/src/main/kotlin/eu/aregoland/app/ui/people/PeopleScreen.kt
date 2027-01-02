@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Badge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.activity.compose.BackHandler
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.start.EmergencyPanel
import org.json.JSONObject
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.people.Activity
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.people.PeopleRow
import eu.aregoland.app.people.RowMark
import eu.aregoland.app.people.SearchHits
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/*
 * The Menschen screen in the native app (card 4 4.2, cover 4477s), drawn
 * through the Native-Bausteine mapping: the 0.1.1 header (back, title, avatar
 * menu), one row per person or house (0.1.71 row: 48 dp avatar, name,
 * activity line), the web's markers (4 dp stripe and soft ground per tone,
 * the word badge at the name, the 0.1.39 counter on the avatar for unread
 * messages, the red phone for missed calls, the house corner), the empty
 * state (0.1.58). The rows come from [PeopleList]; it is read again whenever
 * a card it reads changes.
 *
 * The open tab (4477aj) narrows the rows by its filter; there is no tab bar
 * — a tab is chosen on the settings page (4.3) — and is ordered by the tab's
 * sort mode (4.4, 4477ak; chosen on the settings page too). The magnifier
 * opens the central search (4.5, 4477al, [SearchField]). A person row's
 * avatar — and a plain person hit of the search — opens the contact detail
 * (4.23, 4477t, [ContactDetailHost]); a request row (avatar or row) and a
 * request hit open its answer (4.28, 4477ar, [RequestDialogHost]); a person
 * row itself opens the 1:1 chat, read only (4.41, 4477ce, [ChatHost]) — its
 * name leads on to the contact detail and back returns to the chat; a row
 * with something shared (avatar or row) opens „Mit dir geteilt" (4.81,
 * 4477pi, [ShareDialogHost]), a recommended one „Empfehlung" (4.29, 7109,
 * [RecommendDialogHost]); a house's avatar, row and search hit open the
 * house (4478co). Not yet on this screen: the recommendation
 * dialog; the call buttons (calls are cover 4481).
 */

/** The screen with its data: reads the list off the main thread and again on every change. */
@Composable
fun PeopleHost(people: PeopleList, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onTask: (task: String, message: String) -> Unit, onHouse: (String) -> Unit) {
    val detail = remember(people) { people.detail() }
    val answer = remember(people) { people.requestAnswer() }
    val chat = remember(people) { people.chat() }
    val recommend = remember(people) { people.shareAnswer() }
    val consent = remember(people) { people.shareConsent() }
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(people) {
        val stop = people.subscribe { tick++ }
        onDispose { stop() }
    }
    var shown by remember { mutableStateOf<PeopleShown?>(null) }
    var visible by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    Reread(people, tick = { tick }) {
        val (open, read) = withContext(Dispatchers.Default) {
            val contacts = people.contactIds()
            val all = people.entries()
            val open = people.shown(all, people.activeTab())
            open to PeopleShown(open.map { PeopleRow.of(it, contacts, people.houseLook(it)) }, anyone = all.isNotEmpty())
        }
        visible = open
        shown = read
    }
    // The search (4.5): over the rows the open tab shows, asked again as the text or the list changes.
    var search by rememberSaveable(stateSaver = SEARCH_SAVER) { mutableStateOf(PeopleSearch()) }
    val locale = appFormatLocale()
    LaunchedEffect(search.query, visible, tick) {
        if (!search.active) {
            search = search.copy(hits = null, crisis = false)
            return@LaunchedEffect
        }
        val query = search.query
        val over = visible
        val (crisis, hits) = withContext(Dispatchers.Default) {
            val crisis = people.crisis(query)
            val hits: SearchHits? = if (crisis) null else people.search(query, over) { at -> callWhen(at, locale) }
            Pair(crisis, hits)
        }
        if (search.query == query) search = search.copy(hits = hits, crisis = crisis)
    }
    var emergency by rememberSaveable { mutableStateOf(false) }
    if (emergency) {
        BackHandler { emergency = false }
        EmergencyPanel(onBack = { emergency = false })
        return
    }
    // The contact detail (4.23, 4477t): kept over a rotation by its id; its row is the open tab's entry.
    var contactOpen by rememberSaveable { mutableStateOf<String?>(null) }
    // The answer to a contact request (4.28, 4477ar): a dialog over the list, kept by the request's id.
    var requestOpen by rememberSaveable { mutableStateOf<String?>(null) }
    // „Mit dir geteilt" (4.81, 4477pi): a dialog over the list, kept by the person's id.
    var shareOpen by rememberSaveable { mutableStateOf<String?>(null) }
    // „Empfehlung" (4.29, 7109): a dialog over the list, kept by the recommended person's id.
    var recommendOpen by rememberSaveable { mutableStateOf<String?>(null) }
    // The 1:1 chat (4.41, 4477ce): kept over a rotation by the contact's id, named as its row.
    var chatOpen by rememberSaveable { mutableStateOf<Pair<String, String>?>(null) }
    if (contactOpen == null) chatOpen?.let { (id, name) ->
        BackHandler { chatOpen = null }
        ChatHost(chat, id, name, people::subscribe, onDetail = { contactOpen = id }, onBack = { chatOpen = null }, onMenu = onMenu, onTask = onTask)
        return
    }
    contactOpen?.let { id ->
        BackHandler { contactOpen = null }
        ContactDetailHost(detail, id, visible.firstOrNull { it.optString("id") == id }, people::subscribe, onBack = { contactOpen = null }, onMenu = onMenu, onGone = { chatOpen = null; contactOpen = null })
        return
    }
    PeopleScreen(
        shown?.rows, onBack, onMenu, anyone = shown?.anyone ?: false,
        search = search,
        onSearchToggle = { search = if (search.open) PeopleSearch() else search.copy(open = true) },
        onQuery = { search = search.copy(query = it) },
        onEmergency = { emergency = true },
        onOpen = { r ->
            when {
                r.opensRequest -> requestOpen = r.requestId
                r.opensShare -> shareOpen = r.id
                r.opensRecommend -> recommendOpen = r.recommendId
                r.opensHouse -> onHouse(r.houseId)
                else -> contactOpen = r.id
            }
        },
        // A house opens on its page until its channels are native (4478ax: at the entry's `roomChannelId`).
        onChat = { r -> if (r.opensHouse) onHouse(r.houseId) else chatOpen = r.id to r.name },
    )
    requestOpen?.let { id -> RequestDialogHost(answer, id, tick, onClose = { requestOpen = null }) }
    if (recommend != null) recommendOpen?.let { id -> RecommendDialogHost(recommend, id, tick, onClose = { recommendOpen = null }) }
    if (consent != null) shareOpen?.let { id -> ShareDialogHost(consent, id, tick, onClose = { shareOpen = null }) }
}

/** Keeps the open bar and its text over a rotation; the hits are asked again. */
private val SEARCH_SAVER = listSaver<PeopleSearch, Any>(
    save = { listOf(it.open, it.query) },
    restore = { PeopleSearch(open = it[0] as Boolean, query = it[1] as String) },
)

/** What the open tab shows, and whether the list has anyone at all (the two empty states). */
data class PeopleShown(val rows: List<PeopleRow>, val anyone: Boolean)

/**
 * The screen itself; [rows] null while the first read runs. [anyone] false:
 * nobody in the list („Noch keine Aktivität"); true with no rows: the open
 * tab's filter leaves nobody (1187, „menschen.tabEmpty").
 */
@Composable
fun PeopleScreen(
    rows: List<PeopleRow>?,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    anyone: Boolean = !rows.isNullOrEmpty(),
    search: PeopleSearch = PeopleSearch(),
    onSearchToggle: () -> Unit = {},
    onQuery: (String) -> Unit = {},
    onEmergency: () -> Unit = {},
    onOpen: (PeopleRow) -> Unit = {},
    /** A row tapped: the person's chat (4477ce), the house (4478co). */
    onChat: (PeopleRow) -> Unit = {},
) {
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.menschen__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = {
                    SearchToggle(search.barShown, onSearchToggle)
                    AvatarMenu(onMenu)
                },
                under = { if (search.barShown) SearchField(search.query, onQuery) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner)) {
            Box(Modifier.fillMaxWidth().weight(1f)) {
                PeopleBody(rows, anyone, search, onEmergency, onOpen, onChat)
            }
        }
    }
}

@Composable
private fun PeopleBody(rows: List<PeopleRow>?, anyone: Boolean, search: PeopleSearch, onEmergency: () -> Unit, onOpen: (PeopleRow) -> Unit, onChat: (PeopleRow) -> Unit) {
    when {
        search.active && search.crisis -> CrisisHelpCard(onEmergency)
        search.active -> search.hits?.let { SearchResults(search.query, it, onOpen) }
        rows == null -> Unit
        rows.isEmpty() && !anyone -> EmptyState(R.drawable.ic_message_square, R.string.menschen__empty, R.string.menschen__emptyDesc)
        rows.isEmpty() -> EmptyState(R.drawable.ic_search, R.string.menschen__tabEmpty, R.string.menschen__tabEmptyDesc)
        else -> LazyColumn(Modifier.fillMaxSize()) {
            items(rows, key = { it.id }) { row ->
                PeopleRowView(row, onOpen, onChat)
                HorizontalDivider(color = Aregoland.colors.line)
            }
        }
    }
}

@Composable
private fun EmptyState(glyph: Int, title: Int, line: Int) {
    EmptyFrame(80.dp) {
        Box(Modifier.background(Aregoland.colors.surface, CircleShape).padding(20.dp)) {
            Glyph(glyph, contentDescription = null, tint = Aregoland.colors.textMuted, size = 36.dp)
        }
        Text(
            label(title),
            style = MaterialTheme.typography.titleSmall,
            color = Aregoland.colors.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 16.dp, bottom = 4.dp).semantics { heading() },
        )
        Text(
            label(line),
            style = MaterialTheme.typography.bodyMedium,
            color = Aregoland.colors.textMuted,
            textAlign = TextAlign.Center,
            modifier = Modifier.widthIn(max = 320.dp),
        )
    }
}

/** The tone of a mark: stripe, ground, and the word badge's ink and ground (the web's 0.1.39 tones). */
private data class MarkTone(val stripe: Color, val ground: Color)

@Composable
private fun toneOf(mark: RowMark): MarkTone? {
    val c = Aregoland.colors
    return when (mark) {
        RowMark.REQUEST -> MarkTone(c.iconVioletSolid, c.iconVioletSoft)
        RowMark.SHARE -> MarkTone(c.iconCyanSolid, c.iconCyanSoft)
        RowMark.PENDING_SHARE -> MarkTone(c.iconGreenSolid, c.iconGreenSoft)
        RowMark.UNSEEN -> MarkTone(c.danger, c.dangerSoft)
        RowMark.UNKNOWN -> MarkTone(c.warning, c.warningSoft)
        RowMark.NONE -> null
    }
}

@Composable
internal fun PeopleRowView(row: PeopleRow, onAvatar: (PeopleRow) -> Unit = {}, onChat: (PeopleRow) -> Unit = {}) {
    val tone = toneOf(row.mark)
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        // 343a: a request row opens its answer from anywhere on the row, not only the avatar.
        Modifier.fillMaxWidth().then(
            when {
                row.opensRequest || row.opensShare || row.opensRecommend -> Modifier.clickable { onAvatar(row) }
                // 4477ce: a person's row opens the chat with them (the avatar keeps the detail), a house's row the house.
                row.opensChat -> Modifier.clickable(onClickLabel = label(R.string.menschen__openChat, row.name), role = Role.Button) { onChat(row) }
                else -> Modifier
            },
        )
            .background(tone?.ground ?: Color.Transparent).drawBehind {
            // The 4 dp stripe at the row's start edge (the web's `start-0 w-1`).
            if (tone != null) {
                val w = 4.dp.toPx()
                drawRect(tone.stripe, topLeft = Offset(if (rtl) size.width - w else 0f, 0f), size = Size(w, size.height))
            }
        },
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Avatar(row, onAvatar)
            Column(Modifier.weight(1f)) {
                // 6807: the name first, a row's word below it, so the word never takes the name's room.
                val word = markWord(row.mark)
                Text(
                    row.name,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = if (word != null) 2 else 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (word != null) WordBadge(word, row.mark, Modifier.padding(vertical = 2.dp))
                ActivityLine(row.activity, lines = if (row.mark.waitsForMe) 2 else 1)
            }
        }
    }
}

/** Rows that wait for my answer: their sentence may take two lines (6807). */
private val RowMark.waitsForMe: Boolean
    get() = this == RowMark.REQUEST || this == RowMark.SHARE || this == RowMark.PENDING_SHARE

@Composable
private fun markWord(mark: RowMark): String? = when (mark) {
    RowMark.REQUEST -> label(R.string.menschen__contactRequestLabel)
    RowMark.SHARE -> label(R.string.menschen__contactShareLabel)
    RowMark.PENDING_SHARE -> label(R.string.menschen__pendingShareLabel)
    RowMark.UNKNOWN -> label(R.string.menschen__unknownLabel)
    RowMark.UNSEEN, RowMark.NONE -> null
}

/** The word below the name (0.1.39 label badge) in the row's tone. */
@Composable
private fun WordBadge(word: String, mark: RowMark, modifier: Modifier = Modifier) {
    val c = Aregoland.colors
    val (ink, ground) = when (mark) {
        RowMark.REQUEST -> c.iconViolet to c.iconVioletSoft
        RowMark.SHARE -> c.iconCyan to c.iconCyanSoft
        RowMark.PENDING_SHARE -> c.iconGreen to c.iconGreenSoft
        else -> c.warning to c.warningSoft
    }
    Text(
        word,
        style = MaterialTheme.typography.labelSmall,
        color = ink,
        maxLines = 1,
        modifier = modifier.background(ground, RoundedCornerShape(50)).border(1.dp, ink.copy(alpha = 0.3f), RoundedCornerShape(50))
            .padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

@Composable
private fun Avatar(row: PeopleRow, onAvatar: (PeopleRow) -> Unit) {
    val c = Aregoland.colors
    val picture = remember(row.avatar) { row.avatar?.let(::decodeDataImage) }
    val (ground, ink) = avatarSurface(row.room, row.house)
    // The web's avatar button: a person row's avatar opens the contact detail („Profil von … öffnen", 4477t).
    val opens = if (row.opens) label(R.string.menschen__openProfile, row.name) else null
    Box(Modifier.size(48.dp)) {
        Box(
            Modifier.size(48.dp).clip(CircleShape).background(ground)
                .then(if (opens != null) Modifier.clickable(onClickLabel = opens, role = Role.Button) { onAvatar(row) }.semantics { contentDescription = opens } else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            if (picture != null) {
                Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            } else {
                Text(row.initials, color = ink, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
            }
        }
        if (row.room) {
            CornerMark(R.drawable.ic_users, label(R.string.menschen__roomMarker), c.iconVioletSolid, Modifier.align(Alignment.BottomEnd))
        }
        if (row.house?.muted == true) {
            CornerMark(R.drawable.ic_bell_off, label(R.string.menschen__roomMuted), c.surface2, Modifier.align(Alignment.TopEnd), top = true, ink = c.textMuted, size = 16.dp)
        }
        if (row.unread > 0) {
            val spoken = pluralStringResource(R.plurals.menschen__unseenBadge, row.unread, row.unread)
            Badge(
                containerColor = c.danger,
                contentColor = c.dangerFg,
                modifier = Modifier.align(Alignment.TopEnd).offset(x = 4.dp, y = (-4).dp).semantics { contentDescription = spoken },
            ) { Text(if (row.unread > 99) "99+" else row.unread.toString()) }
        }
        if (row.missedCalls > 0) {
            CornerMark(
                R.drawable.ic_phone_missed,
                label(R.string.menschen__missedCallBadge, row.missedCalls),
                c.danger,
                Modifier.align(Alignment.BottomEnd),
            )
        }
    }
}

/** A small round mark at the avatar's corner; the glyph is the state, so it is named. */
@Composable
private fun CornerMark(glyph: Int, name: String, ground: Color, modifier: Modifier, top: Boolean = false, ink: Color = Color.White, size: Dp = 20.dp) {
    Box(
        modifier.offset(x = 2.dp, y = if (top) (-2).dp else 2.dp).size(size).clip(CircleShape).background(ground)
            .border(2.dp, Aregoland.colors.line, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Glyph(glyph, contentDescription = name, tint = ink, size = size / 2)
    }
}

@Composable
private fun ActivityLine(activity: Activity?, lines: Int) {
    val muted = Aregoland.colors.textMuted
    val style = MaterialTheme.typography.bodyMedium
    when (activity) {
        null -> Text("—", style = style, color = muted)
        is Activity.Message -> Text(activity.preview, style = style, color = muted, maxLines = lines, overflow = TextOverflow.Ellipsis)
        is Activity.Call -> {
            val locale = appFormatLocale()
            val ink = if (activity.missed) Aregoland.colors.danger else muted
            val glyph = when {
                activity.missed -> R.drawable.ic_phone_missed
                activity.video -> R.drawable.ic_video
                else -> R.drawable.ic_phone
            }
            val text = if (activity.missed) {
                "${label(R.string.menschen__callMissed)}, ${relativeTime(activity.at, locale)}"
            } else {
                val kind = label(if (activity.video) R.string.menschen__callVideo else R.string.menschen__callAudio)
                val duration = durationText(activity.seconds)
                "$kind, ${clock(activity.at, locale)}" + if (duration.isNotEmpty()) ", $duration" else ""
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Glyph(glyph, contentDescription = null, tint = ink, size = 12.dp)
                Text(text, style = style, color = ink, maxLines = lines, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** `formatClock`: hours and minutes in the app language. */
private fun clock(at: Long, locale: Locale): String = DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(Date(at))

/** `formatRelativeTime` in the app's locale. */
@Composable
internal fun relativeTimeText(at: Long): String = relativeTime(at, appFormatLocale())

/** `formatRelativeTime` (MenschenScreen). */
@Composable
private fun relativeTime(at: Long, locale: Locale): String {
    val now = System.currentTimeMillis()
    val minutes = (now - at) / 60_000
    if (minutes < 1) return label(R.string.menschen__justNow)
    if (minutes < 60) return label(R.string.menschen__minutesAgo, minutes)
    val hours = minutes / 60
    if (hours < 24) return label(R.string.menschen__hoursAgo, hours)
    val day = Calendar.getInstance().apply { timeInMillis = at }
    val yesterday = Calendar.getInstance().apply { timeInMillis = now; add(Calendar.DAY_OF_YEAR, -1) }
    val sameDay = day.get(Calendar.YEAR) == yesterday.get(Calendar.YEAR) && day.get(Calendar.DAY_OF_YEAR) == yesterday.get(Calendar.DAY_OF_YEAR)
    if (sameDay) return "${label(R.string.menschen__yesterday)}, ${clock(at, locale)}"
    return "${DateFormat.getDateInstance(DateFormat.SHORT, locale).format(Date(at))}, ${clock(at, locale)}"
}

/** `formatDuration` (MenschenScreen). */
internal fun durationText(seconds: Long?): String {
    if (seconds == null || seconds <= 0) return ""
    val m = seconds / 60
    val s = seconds % 60
    return if (m == 0L) "${s}s" else "$m:${s.toString().padStart(2, '0')} min"
}

/** A stored picture (`data:image/...;base64,...`) decoded by the platform; anything else is no picture. */
internal fun decodeDataImage(address: String): ImageBitmap? {
    if (!address.startsWith("data:image/")) return null
    val comma = address.indexOf(',').takeIf { it > 0 } ?: return null
    if (!address.substring(0, comma).endsWith(";base64")) return null
    return runCatching {
        val bytes = Base64.decode(address.substring(comma + 1), Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()
}
