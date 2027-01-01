@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.house

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.house.HouseIcon
import eu.aregoland.app.house.HouseList
import eu.aregoland.app.house.HouseListView
import eu.aregoland.app.house.HouseSort
import eu.aregoland.app.house.HouseState
import eu.aregoland.app.house.HouseTile
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.day.SortColumn
import eu.aregoland.app.ui.day.toneOf
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.CrisisHelpCard
import eu.aregoland.app.ui.people.SearchField
import eu.aregoland.app.ui.people.decodeDataImage
import eu.aregoland.app.ui.start.EmergencyPanel
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The page „Haus": the list of my houses (card 6 6.18 and 6.142, cover
 * 4478a), the web's list view drawn through the Native-Bausteine mapping: the
 * 0.1.1 header with „Neues Haus", the search and the sorting in its menu, the
 * search field with the tags under it, one tile per house in its own colour,
 * the empty states (0.1.58). In my own order a tile has a grip (0.1.44). A
 * house opens its page (HousePageScreen.kt), „Neues Haus" the ways to one
 * (JoinHouse.kt).
 */

/** [entered] = a house opened from outside (4478co): back from its page leaves with [onBack], as on the web (6050q); [onTasks] = it opens on its tasks (4477acy). [invite] = an invitation read elsewhere (the QR screen), looked up once (328d) and once more with each new [inviteTurn]. */
@Composable
fun HouseHost(list: HouseList, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, entered: String? = null, onTasks: Boolean = false, invite: String? = null, inviteTurn: Int = 0) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(list) {
        val stop = list.subscribe { tick++ }
        onDispose { stop() }
    }
    var search by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    var sort by rememberSaveable { mutableStateOf(HouseSort.ACTIVITY) }
    var view by remember { mutableStateOf<HouseListView?>(null) }
    Reread(list, search, tag, sort, tick = { tick }) {
        view = withContext(Dispatchers.Default) { list.read(search, tag, sort) }
    }
    var emergency by rememberSaveable { mutableStateOf(false) }
    var opened by rememberSaveable { mutableStateOf(entered) }
    var direct by rememberSaveable { mutableStateOf(entered != null) }
    var making by rememberSaveable { mutableStateOf<NewHouse?>(null) }
    val flow = rememberJoinFlow(list.join) {
        making = null
        opened = it
    }
    // Before every page that takes the list's place: below one of them it would leave with the list and ask again at each return (4478fw).
    var invited by rememberSaveable { mutableIntStateOf(-1) }
    var inviteRefused by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(invite, inviteTurn) {
        if (invite != null && invited < inviteTurn) {
            invited = inviteTurn
            inviteRefused = null
            emergency = false
            opened = null
            making = null
            flow.open(invite) { inviteRefused = it }
        }
    }
    if (emergency) {
        BackHandler { emergency = false }
        EmergencyPanel(onBack = { emergency = false })
        return
    }
    // A house without a server is not entered: every way into it ends at its window, over the list (4478fv).
    var shut by rememberSaveable { mutableStateOf<String?>(null) }
    var connecting by rememberSaveable { mutableStateOf(false) }
    val waits = view?.waiting
    val stands = opened
    LaunchedEffect(stands, waits) {
        if (stands != null && waits?.containsKey(stands) == true) {
            shut = stands
            opened = null
        }
    }
    // Its server came back: the window goes and does not open again by itself.
    LaunchedEffect(shut, waits) { if (waits != null && shut !in waits) shut = null }
    if (connecting) {
        val leave = { connecting = false }
        BackHandler(onBack = leave)
        ModulePlaceholderScreen(PlaceholderPage(label(R.string.spaces__pendingHouseConnect), R.drawable.ic_server, tone = null), leave, onMenu)
        return
    }
    opened?.takeUnless { waits == null || it in waits }?.let { what ->
        HousePageHost(list.page, list.tasks, list.events, list.points, what, { tick }, onTasks = direct && onTasks, onBack = { if (direct) onBack() else opened = null }, onMenu = onMenu, onSearch = {
            direct = false
            opened = null
            searching = true
        })
        return
    }
    if (stands != null && making == null) return // which page stands is not read yet
    shut?.let { id ->
        waits?.get(id)?.let { house ->
            WaitingHouseWindow(id, house, onConnect = { shut = null; connecting = true }, onClose = {
                shut = null
                if (direct) onBack()
            })
        }
    }
    flow.ask?.let { JoinSheet(list.join, it, flow::close) }
    var fromList by rememberSaveable { mutableStateOf(false) }
    making?.let { at ->
        NewHouseHost(at, fromList, list.join, list.scan, flow, { tick }, onAt = { making = it }, onMenu = onMenu, onEmergency = { emergency = true })
        return
    }
    val scope = rememberCoroutineScope()
    // Shut until it is known: a guardian may have closed the search (1129b).
    var discover by remember { mutableStateOf(false) }
    Reread(list, tick = { tick }) { discover = withContext(Dispatchers.Default) { runCatching { !list.join.searchHidden() }.getOrDefault(false) } }
    HouseListScreen(
        view, search, searching, tag, sort, discover, inviteRefused, onBack, onMenu,
        onSearch = { search = it },
        onSearching = {
            searching = it
            if (!it) {
                search = ""
                tag = null
            }
        },
        onTag = { tag = it },
        onSort = { sort = it },
        onEmergency = { emergency = true },
        onNew = {
            fromList = false
            making = NewHouse.WAYS
        },
        onDiscover = {
            fromList = true
            making = NewHouse.DISCOVER
        },
        onHouse = { opened = it.id },
        onPlace = { ids, refused -> scope.launch { if (withContext(Dispatchers.Default) { runCatching { list.place(ids) } }.isFailure) refused() } },
    )
}

/** The page itself; [view] null while the first read runs. */
@Composable
private fun HouseListScreen(
    view: HouseListView?,
    search: String,
    searching: Boolean,
    tag: String?,
    sort: HouseSort,
    /** „Häuser entdecken" stands in the menu. */
    discover: Boolean,
    /** Why an invitation from elsewhere opens nothing. */
    inviteRefused: String?,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSearch: (String) -> Unit,
    onSearching: (Boolean) -> Unit,
    onTag: (String?) -> Unit,
    onSort: (HouseSort) -> Unit,
    onEmergency: () -> Unit,
    onNew: () -> Unit,
    onDiscover: () -> Unit,
    onHouse: (HouseTile) -> Unit,
    onPlace: (List<String>, () -> Unit) -> Unit,
) {
    val scroll = rememberScrollState()
    var seen by remember { mutableStateOf<Rect?>(null) }
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.spaces__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { HouseMenu(view?.any == true, searching, sort, onMenu, onNew, onDiscover.takeIf { discover }, onSearching, onSort) },
                under = {
                    if (searching) SearchField(search, onSearch, placeholder = label(R.string.spaces__filterMine), spoken = label(R.string.spaces__filterMine))
                },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner)) {
            if (view == null) return@Column
            Column(
                Modifier.fillMaxWidth().weight(1f).onGloballyPositioned { seen = it.boundsInWindow() }.verticalScroll(scroll).padding(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) { inviteRefused?.let { ErrorLine(it) } }
                if (searching && view.tags.isNotEmpty()) TagRow(view.tags, tag, onTag)
                when {
                    view.crisis -> CrisisHelpCard(onEmergency)
                    view.tiles.isNotEmpty() -> {
                        // Only my own order can be changed, and only as a whole (6.18).
                        val own = sort == HouseSort.ACTIVITY && search.isBlank() && tag == null && view.tiles.size > 1
                        if (own) HouseOrder(view.tiles, scroll, { seen }, onHouse, onPlace) else view.tiles.forEach { h -> key(h.id) { HouseTileCard(h, onHouse) } }
                    }
                    !view.any && search.isBlank() && tag == null -> NoHouse()
                    else -> NothingFound()
                }
            }
        }
    }
}

/** The tiles in my own order, each with a grip (0.1.44). */
@Composable
private fun HouseOrder(tiles: List<HouseTile>, scroll: ScrollState, seen: () -> Rect?, onHouse: (HouseTile) -> Unit, onPlace: (List<String>, () -> Unit) -> Unit) {
    val byId = tiles.associateBy { it.id }
    SortColumn(
        ids = tiles.map { it.id },
        nameOf = { byId[it]?.name.orEmpty() },
        scroll = scroll,
        view = seen,
        gap = 12.dp,
        onMove = { id, to, refused -> onPlace((tiles.map { it.id } - id).toMutableList().apply { add(to, id) }, refused) },
        ink = { id -> byId[id]?.takeIf { it.waiting == null }?.let { if (it.lightInk) Color.White else Color.Black } },
    ) { id, _, grip -> byId[id]?.let { HouseTileCard(it, onHouse, grip) } }
}

/** The web's menu order: the avatar menu's entries, then what this page adds. */
@Composable
private fun HouseMenu(any: Boolean, searching: Boolean, sort: HouseSort, onMenu: (MenuEntry) -> Unit, onNew: () -> Unit, onDiscover: (() -> Unit)?, onSearching: (Boolean) -> Unit, onSort: (HouseSort) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var sorting by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Glyph(R.drawable.ic_user, label(R.string.common__menu)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            MenuEntry.entries.forEach { e -> MenuRow(e.label, e.glyph) { open = false; onMenu(e) } }
            HorizontalDivider(color = Aregoland.colors.line)
            MenuRow(R.string.spaces__newSpace, R.drawable.ic_plus) { open = false; onNew() }
            if (onDiscover != null) MenuRow(R.string.spaces__discoverLabel, R.drawable.ic_search) { open = false; onDiscover() }
            if (any) {
                MenuRow(R.string.spaces__filterMine, R.drawable.ic_funnel, on = searching) { open = false; onSearching(!searching) }
                MenuRow(R.string.spaces__sortMenu, R.drawable.ic_arrow_up_down) { open = false; sorting = true }
            }
        }
        DropdownMenu(expanded = sorting, onDismissRequest = { sorting = false }) {
            HouseSort.entries.forEach { s -> MenuRow(s.word, null, on = s == sort) { sorting = false; onSort(s) } }
        }
    }
}

private val HouseSort.word: Int
    @StringRes get() = when (this) {
        HouseSort.ACTIVITY -> R.string.spaces__sortModeActivity
        HouseSort.NAME -> R.string.spaces__sortModeName
        HouseSort.TAGS -> R.string.spaces__sortModeTags
        HouseSort.JOINED -> R.string.spaces__sortModeJoined
    }

/** [on] = an entry that is a choice, and whether it holds: the tick at its end (designer 7282n). */
@Composable
internal fun MenuRow(@StringRes word: Int, @DrawableRes glyph: Int?, on: Boolean? = null, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label(word)) },
        leadingIcon = glyph?.let { { Glyph(it, contentDescription = null) } },
        trailingIcon = if (on == true) { { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) } } else null,
        onClick = onClick,
        modifier = if (on != null) Modifier.semantics { selected = on } else Modifier,
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
    )
}

@Composable
private fun TagRow(tags: List<String>, chosen: String?, onTag: (String?) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (chosen != null) FilterChip(selected = false, onClick = { onTag(null) }, label = { Text(label(R.string.spaces__filterAll)) })
        tags.forEach { t -> FilterChip(selected = t == chosen, onClick = { onTag(if (t == chosen) null else t) }, label = { Text(t) }) }
    }
}

/** The web's `MEDIA_SURFACE`: the same dark ground with white lettering on every house colour. */
private val MEDIA_GROUND = Color.Black.copy(alpha = 0.6f)

/** A house's colour as a ground. */
@Composable
internal fun houseGround(p: DayPaint.Paint): Color = when (p) {
    is DayPaint.Paint.Tone -> Aregoland.colors.solid(toneOf(p.tone))
    is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb)
}

@Composable
private fun HouseTileCard(h: HouseTile, onOpen: (HouseTile) -> Unit, grip: (@Composable () -> Unit)? = null) {
    if (h.waiting != null) return WaitingHouseRow(h.id, h.waiting, { onOpen(h) }, grip)
    val shape = RoundedCornerShape(16.dp)
    val ink = if (h.lightInk) Color.White else Color.Black
    Row(
        Modifier.fillMaxWidth().clip(shape).background(houseGround(h.paint)).border(1.dp, Aregoland.colors.line, shape)
            .clickable(role = Role.Button) { onOpen(h) }.padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HouseSign(h.icon)
        Column(Modifier.weight(1f)) {
            val sign = h.state?.look
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    h.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold,
                    color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                if (sign != null && !sign.chip) Glyph(sign.glyph, contentDescription = null, tint = ink, size = 14.dp)
            }
            if (h.description.isNotEmpty()) {
                Text(h.description, style = MaterialTheme.typography.bodySmall, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (sign != null) StateLine(sign, ink)
        }
        if (h.unread > 0) {
            val spoken = label(R.string.spaces__unreadCountAria, h.unread)
            Badge(
                containerColor = Aregoland.colors.accent, contentColor = Aregoland.colors.accentFg,
                modifier = Modifier.semantics { contentDescription = spoken },
            ) { Text(if (h.unread > 9) "9+" else h.unread.toString()) }
        } else if (h.unseen) {
            val spoken = label(R.string.spaces__unseenDotLabel)
            Box(Modifier.size(10.dp).background(Aregoland.colors.accent, CircleShape).semantics { contentDescription = spoken })
        }
        grip?.invoke()
    }
}

@Composable
private fun HouseSign(icon: HouseIcon) {
    val shape = RoundedCornerShape(12.dp)
    val picture = remember(icon) { (icon as? HouseIcon.Picture)?.let { decodeDataImage(it.address) } }
    Box(Modifier.size(56.dp).clip(shape).background(MEDIA_GROUND), contentAlignment = Alignment.Center) {
        if (picture != null) {
            Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else if (icon is HouseIcon.Letter) {
            // Beside the name it says nothing of its own.
            Text(icon.text, Modifier.semantics { contentDescription = "" }, color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1)
        }
    }
}

/** One state on a tile (6.125): a line, its sign beside the house's name, or a [chip] on its own ground with the sign inside. */
private class StateLook(@DrawableRes val glyph: Int, @StringRes val word: Int, val chip: Boolean)

private val HouseState.look: StateLook
    get() = when (this) {
        HouseState.DEAD -> StateLook(R.drawable.ic_lock, R.string.spaces__deadListLabel, chip = false)
        HouseState.REFUSED -> StateLook(R.drawable.ic_lock, R.string.spaces__refusedListLabel, chip = false)
        HouseState.FOUNDER_GONE -> StateLook(R.drawable.ic_hourglass, R.string.spaces__founderGoneListLabel, chip = false)
        HouseState.AWAITING_FOUNDER -> StateLook(R.drawable.ic_cloud_download, R.string.spaces__awaitingFounderListLabel, chip = true)
        HouseState.ANCHOR_FOREIGN -> StateLook(R.drawable.ic_cloud_off, R.string.spaces__anchorListForeign, chip = true)
        HouseState.ANCHOR_PENDING -> StateLook(R.drawable.ic_cloud_off, R.string.spaces__anchorListPending, chip = false)
    }

@Composable
private fun StateLine(look: StateLook, ink: Color) {
    if (!look.chip) {
        Text(label(look.word), Modifier.padding(top = 2.dp), style = MaterialTheme.typography.labelSmall, color = ink)
        return
    }
    Row(
        Modifier.padding(top = 4.dp).background(MEDIA_GROUND, RoundedCornerShape(8.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(look.glyph, contentDescription = null, tint = Color.White, size = 12.dp)
        Text(label(look.word), style = MaterialTheme.typography.labelSmall, color = Color.White)
    }
}

@Composable
private fun NoHouse() {
    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.background(Aregoland.colors.surface, CircleShape).padding(16.dp)) {
            Glyph(R.drawable.ic_house, contentDescription = null, tint = Aregoland.colors.textMuted)
        }
        Text(
            label(R.string.spaces__emptyHeading), Modifier.padding(top = 12.dp, bottom = 4.dp).semantics { heading() },
            style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
        )
        Text(
            label(R.string.spaces__emptyDesc), Modifier.widthIn(max = 320.dp),
            style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun NothingFound() {
    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Glyph(R.drawable.ic_search, contentDescription = null, tint = Aregoland.colors.textMuted, size = 32.dp)
        Text(label(R.string.spaces__noSearchResults), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center)
    }
}
