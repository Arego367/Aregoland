@file:OptIn(ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.house

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.house.HouseMember
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.house.HouseEventPage
import eu.aregoland.app.house.HouseEventsView
import eu.aregoland.app.house.HousePage
import eu.aregoland.app.house.HousePoints
import eu.aregoland.app.house.HousePointsPage
import eu.aregoland.app.house.HousePointsView
import eu.aregoland.app.house.HouseTaskPage
import eu.aregoland.app.house.HouseTasksView
import eu.aregoland.app.house.HouseView
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.HeadPaint
import eu.aregoland.app.ui.KeptPage
import eu.aregoland.app.ui.LocalHeadPaint
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.RoundButton
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.day.AlltagDatePage
import eu.aregoland.app.ui.day.AlltagEventForm
import eu.aregoland.app.ui.day.AlltagPutOffPage
import eu.aregoland.app.ui.day.AlltagTaskForm
import eu.aregoland.app.ui.day.FormStart
import eu.aregoland.app.ui.day.FormStartSaver
import eu.aregoland.app.ui.day.HouseEventEdit
import eu.aregoland.app.ui.day.HouseTaskEdit
import eu.aregoland.app.ui.day.LineGlyph
import eu.aregoland.app.ui.day.TaskStart
import eu.aregoland.app.ui.day.rememberRefusal
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/*
 * The page of one house (card 6, cover 4478aq), the web's detail view: the
 * header in the house's colour, the states above it all, „Übersicht" with the
 * house's lines and its tiles, „Aufgaben" ([HouseTasks]), „Punkte"
 * ([HousePointsScreen]), „Termine" ([HouseEvents]), and „Mitglieder", read
 * only. A tile stands only for a page that is native; the others come with
 * their parts.
 */

private enum class HousePart { OVERVIEW, TASKS, POINTS, EVENTS, MEMBERS }

/** A new task has no id yet; the editor is not native. */
private const val NEW_TASK = ""

/** [id] = the house; [onTasks] = it opens on its tasks, and back from there leaves (6050q); [onSearch] = back to the list with its search open. [tick] says that a card changed. */
@Composable
internal fun HousePageHost(page: HousePage, tasks: HouseTaskPage, events: HouseEventPage, points: HousePoints, id: String, tick: () -> Int, onTasks: Boolean, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onSearch: () -> Unit) {
    var view by remember(id) { mutableStateOf<HouseView?>(null) }
    var gone by remember(id) { mutableStateOf(false) }
    var collected by remember(id) { mutableStateOf<HousePointsView?>(null) }
    Reread(page, id, tick = tick) {
        val read = withContext(Dispatchers.Default) { page.read(id) }
        if (read == null) gone = true else view = read
        collected = if (read == null || read.dead) null else withContext(Dispatchers.Default) { runCatching { points.read(id, page.namesIn(id)) }.getOrNull() }
    }
    // Cleared here (a removal arrived, or taken off my list): back to the list.
    LaunchedEffect(gone) { if (gone) onBack() }
    DisposableEffect(page, id) {
        page.opened(id)
        onDispose { page.closed(id) }
    }
    var chosen by rememberSaveable(id) { mutableStateOf(if (onTasks) HousePart.TASKS else HousePart.OVERVIEW) }
    // Switched off or closed while it stood open: the page falls back by itself.
    val off = view?.let { (chosen == HousePart.TASKS && it.tasks == null) || (chosen == HousePart.EVENTS && it.events == null) } == true
    val part = if (off) HousePart.OVERVIEW else chosen
    val back: () -> Unit = { if (part != HousePart.OVERVIEW && !(onTasks && part == HousePart.TASKS) && view?.dead != true && view?.refused == null) chosen = HousePart.OVERVIEW else onBack() }
    BackHandler(onBack = back)
    val scope = rememberCoroutineScope()
    var later by rememberSaveable(id) { mutableStateOf<String?>(null) }
    var making by remember(id) { mutableStateOf<TemplateRun?>(null) }
    var editor by rememberSaveable(id) { mutableStateOf<String?>(null) }
    val refusal = rememberRefusal(tasks.day)
    val context = LocalContext.current
    var pressed by remember(id) { mutableIntStateOf(0) }
    var list by remember(id) { mutableStateOf<HouseTasksView?>(null) }
    if (part == HousePart.TASKS) Reread(tasks, id, tick = { tick() + pressed }) { list = withContext(Dispatchers.Default) { tasks.read(id) } }
    var dates by remember(id) { mutableStateOf<HouseEventsView?>(null) }
    // The appointment window over the tab, and whether the house has a web page (the rows' sign).
    var dated by rememberSaveable(id, stateSaver = FormStartSaver) { mutableStateOf<FormStart?>(null) }
    var onWeb by remember(id) { mutableStateOf(false) }
    if (part == HousePart.EVENTS) {
        Reread(events, id, tick = { tick() + pressed }) { dates = withContext(Dispatchers.Default) { events.read(id) } }
        LaunchedEffect(id) { onWeb = withContext(Dispatchers.IO) { events.hasPage(id) } }
    }
    /** One press: stored and sent off the main thread; a refusal says why. */
    suspend fun act(what: () -> Boolean): Boolean {
        refusal.clear()
        val done = withContext(Dispatchers.Default) { runCatching(what).getOrDefault(false) }
        pressed++
        if (!done) refusal.tell(tasks.day)
        return done
    }
    // What was typed and where the page stood is kept while one of its pages is open.
    val kept = rememberSaveableStateHolder()
    when {
        part == HousePart.TASKS && editor != null -> {
            val start = TaskStart(editor?.ifEmpty { null })
            key(start) {
                AlltagTaskForm(tasks.day, tasks.paint, start, onDone = { editor = null; pressed++ }, onOpen = { editor = it }, onMenu = onMenu, house = remember(tasks, id) { HouseTaskEdit(tasks, id) })
            }
        }
        part == HousePart.EVENTS && dated != null -> dated?.let { start ->
            key(start) {
                AlltagEventForm(
                    events.day, events.paint, start, onDone = { dated = null; pressed++ }, onMenu = onMenu,
                    house = remember(events, id) { HouseEventEdit(events, id) { dated = it } },
                )
            }
        }
        part == HousePart.TASKS && making?.picking == true -> {
            val stay = { iso: String? -> making = making?.let { it.copy(anchor = iso ?: it.anchor, picking = false) } }
            BackHandler { stay(null) }
            AlltagDatePage(value = making?.anchor?.ifEmpty { null } ?: DayView.today(), pickMonth = false, onPick = { stay(it) }, onBack = { stay(null) }, onMenu = onMenu)
        }
        part == HousePart.TASKS && later != null -> {
            val task = later
            AlltagPutOffPage(onPick = { to ->
                later = null
                val due = list?.tasks?.firstOrNull { it.id == task }?.due
                scope.launch { act { tasks.putOff(id, task.orEmpty(), due, to) } }
            }, onBack = { later = null }, onMenu)
        }
        // A page of its own, as on the web: „Punkte · <house>".
        part == HousePart.POINTS -> {
            val head = view?.let { HeadPaint(houseGround(it.paint), if (it.lightInk) Color.White else Color.Black) }
            CompositionLocalProvider(LocalHeadPaint provides head) {
                HousePointsScreen(points, { page.namesIn(id) }, tasks.day, id, view?.name.orEmpty(), onBack = { chosen = HousePart.OVERVIEW }, onMenu)
            }
        }
        else -> kept.KeptPage(part.name) {
            HousePageScreen(
                view, collected, part, back, onMenu, onSearch,
                onPart = { chosen = it },
                onRemove = { scope.launch { withContext(Dispatchers.Default) { runCatching { page.remove(id) } } } },
                onLeave = { page.leave(id, refused = true) },
            ) {
                if (part == HousePart.EVENTS) {
                    HouseEvents(dates, onWeb) { dated = FormStart(it, DayView.today()) }
                    return@HousePageScreen
                }
                HouseTasks(
                    list, refusal,
                    HouseTaskActs(
                        onState = { t, to -> scope.launch { act { if (to == HouseTaskState.DONE) tasks.done(id, t) else tasks.state(id, t, to) } } },
                        onDecline = { t, reason -> act { tasks.decline(id, t, reason) } },
                        onReport = { t, on -> scope.launch { act { tasks.report(id, t, on) } } },
                        onComment = { t, text -> act { tasks.comment(id, t, text) } },
                        onLater = { later = it },
                        onOpen = { editor = it },
                        onNew = { editor = NEW_TASK },
                        onStage = { to -> scope.launch { act { tasks.stage(id, to) } } },
                        picture = tasks::picture,
                        templates = TemplateActs(
                            onSave = { t -> act { tasks.saveTemplate(id, t) } },
                            onRemove = { t -> act { tasks.removeTemplate(id, t) } },
                            onApply = { t ->
                                refusal.clear()
                                list?.let { making = TemplateRun.of(t, it.templates) }
                            },
                        ),
                    ),
                )
                val run = making
                val from = list?.templates
                if (run != null && from != null) {
                    val made = pluralStringResource(R.plurals.spaces__taskTemplates__applied, run.template.items.size, run.template.items.size)
                    TemplateSheet(run, from, refusal, onRun = { making = it }) {
                        scope.launch {
                            if (act { tasks.applyTemplate(id, run.template.id, run.anchor, run.people) }) {
                                making = null
                                Toast.makeText(context, made, Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HousePageScreen(
    view: HouseView?,
    points: HousePointsView?,
    part: HousePart,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSearch: () -> Unit,
    onPart: (HousePart) -> Unit,
    onRemove: () -> Unit,
    onLeave: suspend () -> String,
    /** „Aufgaben" and „Termine". */
    inner: @Composable () -> Unit,
) {
    val ink = if (view == null) MaterialTheme.colorScheme.onSurface else if (view.lightInk) Color.White else Color.Black
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(view?.name.orEmpty()) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl()) }
                },
                actions = { PageMenu(onMenu, onSearch) },
                ground = view?.let { houseGround(it.paint) },
                ink = ink,
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { room ->
        Box(Modifier.fillMaxSize().padding(room).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            if (view == null) return@Box
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                // Under a closed house neither line stands: nothing they promise comes any more (designer 4478do).
                if (view.awaitsFounder && !view.dead) Line(R.drawable.ic_cloud_download, label(R.string.spaces__awaitingFounderBanner))
                if (view.guest && !view.dead && view.refused == null) Line(R.drawable.ic_user_plus, label(R.string.spaces__guestBanner))
                if (view.founderGone && view.refused == null) NoticeBox(NoticeKind.WARNING, view.goneAt?.let { label(R.string.spaces__founderGoneNotice, longDate(it)) } ?: label(R.string.spaces__founderGoneNoticeNoDate))
                when {
                    view.dead -> Closed(onRemove)
                    view.refused != null -> RefusedHouse(view.name, view.refused, onLeave)
                    part == HousePart.TASKS || part == HousePart.EVENTS -> inner()
                    part == HousePart.MEMBERS -> Members(view.members)
                    else -> Overview(view, points, onPart)
                }
            }
        }
    }
}

/** The avatar menu's entries, then the way back to the list's search. */
@Composable
private fun PageMenu(onMenu: (MenuEntry) -> Unit, onSearch: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Glyph(R.drawable.ic_user, label(R.string.common__menu)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            MenuEntry.entries.forEach { e -> MenuRow(e.label, e.glyph) { open = false; onMenu(e) } }
            HorizontalDivider(color = Aregoland.colors.line)
            MenuRow(R.string.spaces__searchHouseList, R.drawable.ic_search) { open = false; onSearch() }
        }
    }
}

private val CARD = RoundedCornerShape(12.dp)

/** A state of the house in one quiet line. */
@Composable
private fun Line(@DrawableRes glyph: Int, text: String) {
    val c = Aregoland.colors
    val style = MaterialTheme.typography.bodySmall
    Row(
        Modifier.fillMaxWidth().background(c.surface, CARD).border(1.dp, c.line, CARD).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineGlyph(glyph, 14.sp, style, c.textMuted)
        Text(text, style = style, color = c.textMuted)
    }
}

/** 1097: the founder closed the house — nothing of it works any more; what lies here goes when I say so. */
@Composable
private fun Closed(onRemove: () -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.textMuted, size = 40.dp)
        Text(label(R.string.spaces__deadTitle), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, color = c.text, textAlign = TextAlign.Center)
        Text(label(R.string.spaces__deadDesc), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        Text(label(R.string.spaces__deadKeepHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
        TextButton(onClick = onRemove, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).background(c.dangerSoft, CARD)) {
            Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger, size = 18.dp)
            Text(label(R.string.spaces__deadRemoveLocal), Modifier.padding(start = 8.dp), color = c.danger, textAlign = TextAlign.Center)
        }
    }
}

@Composable
private fun Overview(view: HouseView, points: HousePointsView?, onPart: (HousePart) -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().background(c.surface, CARD).border(1.dp, c.line, CARD).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (view.description.isNotEmpty()) Text(view.description, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Fact(R.drawable.ic_users, pluralStringResource(R.plurals.spaces__organigram__memberCount, view.members.size, view.members.size))
            Fact(R.drawable.ic_message_circle, pluralStringResource(R.plurals.spaces__tileChatsDesc, view.channels, view.channels))
            if (view.tags.isNotEmpty()) Fact(R.drawable.ic_tag, view.tags.take(2).joinToString(", "))
        }
        view.alId?.let { id ->
            HorizontalDivider(Modifier.padding(vertical = 4.dp), color = c.line)
            Text(label(R.string.spaces__houseAlIdLabel), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = c.textMuted)
            val spoken = label(R.string.spaces__houseAlIdAria, id)
            Text(id, Modifier.clearAndSetSemantics { contentDescription = spoken }, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace, color = c.text)
            Text(label(R.string.spaces__houseAlIdHint), style = MaterialTheme.typography.labelSmall, color = c.textMuted)
        }
    }
    view.tasks?.let { (open, total) ->
        Tile(
            R.drawable.ic_list_checks, c.solid(AccentTone.TEAL), label(R.string.spaces__tab_tasks),
            if (total > 0) label(R.string.spaces__roomTasks__tileActivity, open.toString(), total.toString()) else label(R.string.spaces__roomTasks__tileDesc),
        ) { onPart(HousePart.TASKS) }
    }
    points?.let { p ->
        Tile(R.drawable.ic_award, c.solid(AccentTone.AMBER), label(R.string.kreis__areaPoints), pointsLine(p.page)) { onPart(HousePart.POINTS) }
    }
    view.events?.let { (upcoming, total) ->
        Tile(
            R.drawable.ic_calendar, c.solid(AccentTone.VIOLET), label(R.string.spaces__tab_events),
            if (total > 0) label(R.string.spaces__events__tileActivity, upcoming.toString(), total.toString()) else label(R.string.spaces__events__tileDesc),
        ) { onPart(HousePart.EVENTS) }
    }
    Tile(
        R.drawable.ic_users, c.solid(AccentTone.GREEN), label(R.string.spaces__tab_members),
        pluralStringResource(R.plurals.spaces__tileMembersDesc, view.members.size, view.members.size),
    ) { onPart(HousePart.MEMBERS) }
}

/** What the tile „Punkte" says: what I have, and how many redemptions wait for my yes. */
@Composable
private fun pointsLine(page: HousePointsPage?): String {
    if (page == null) return label(R.string.points__notSetUp)
    val mine = page.mine.points.let { pluralStringResource(R.plurals.points__have, it, it.toString()) }
    val waiting = page.requests.size
    return if (waiting == 0) mine else "$mine · ${pluralStringResource(R.plurals.points__waitingYou, waiting, waiting.toString())}"
}

@Composable
private fun Fact(@DrawableRes glyph: Int, text: String) {
    val style = MaterialTheme.typography.bodySmall
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        LineGlyph(glyph, 12.sp, style, Aregoland.colors.textMuted)
        Text(text, style = style, color = Aregoland.colors.textMuted)
    }
}

/** One page of the house: its sign on its tone, name and line, the chevron. */
@Composable
private fun Tile(@DrawableRes glyph: Int, ground: Color, name: String, line: String, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).clickable(role = Role.Button, onClick = onOpen).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(48.dp).background(ground, CARD), contentAlignment = Alignment.Center) { Glyph(glyph, contentDescription = null, tint = Color.White, size = 22.dp) }
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = c.text)
            Text(line, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = 16.dp, modifier = Modifier.mirrorInRtl())
    }
}

/** „Mitglieder" (6.46): who waits for a role above, the others in the chosen order. */
@Composable
private fun Members(members: List<HouseMember>) {
    val c = Aregoland.colors
    var byName by rememberSaveable { mutableStateOf(true) }
    var up by rememberSaveable { mutableStateOf(true) }
    var waitingOpen by rememberSaveable { mutableStateOf(true) }
    val (waiting, others) = remember(members, byName, up) {
        val (guests, rest) = members.partition { it.role == "guest" }
        HousePage.sorted(guests, byName = false, up = false) to HousePage.sorted(rest, byName, up)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Segments(listOf(label(R.string.spaces__sortByName), label(R.string.spaces__sortByDate)), if (byName) 0 else 1, modifier = Modifier.weight(1f), least = 48.dp) {
            byName = it == 0
            up = true
        }
        RoundButton(onClick = { up = !up }) {
            Glyph(if (up) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, label(if (up) R.string.spaces__sortDescending else R.string.spaces__sortAscending), size = 16.dp)
        }
    }
    if (waiting.isNotEmpty()) {
        val shape = RoundedCornerShape(16.dp)
        Column(Modifier.fillMaxWidth().background(c.warningSoft, shape).border(1.dp, c.warning.copy(alpha = 0.3f), shape).padding(horizontal = 12.dp, vertical = 4.dp)) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { waitingOpen = !waitingOpen },
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                LineGlyph(R.drawable.ic_user_plus, 16.sp, MaterialTheme.typography.labelLarge, c.warning)
                Text("${label(R.string.spaces__pendingMembersSection)} (${waiting.size})", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = c.warning)
                Glyph(if (waitingOpen) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.warning)
            }
            AnimatedVisibility(waitingOpen) { Column(Modifier.padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { waiting.forEach { MemberRow(it) } } }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { others.forEach { MemberRow(it) } }
}

/** A member's sign: the first letter of the name. */
@Composable
internal fun MemberSign(name: String) {
    Box(Modifier.size(36.dp).background(Aregoland.colors.solid(AccentTone.BLUE), CircleShape), contentAlignment = Alignment.Center) {
        val first = if (name.isEmpty()) "?" else name.substring(0, name.offsetByCodePoints(0, 1)).uppercase()
        Text(first, Modifier.clearAndSetSemantics {}, color = Color.White, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
    }
}

/** One member; a tap shows since when it is here. */
@Composable
private fun MemberRow(m: HouseMember) {
    val c = Aregoland.colors
    var open by rememberSaveable(m.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().background(c.surface, CARD).border(1.dp, c.line, CARD)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { open = !open }.padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MemberSign(m.name)
            FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.Center, itemVerticalAlignment = Alignment.CenterVertically) {
                Text(named(m), Modifier.weight(1f, fill = true).widthIn(min = 96.dp), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                RoleSign(m.role)
            }
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted, size = 16.dp)
        }
        AnimatedVisibility(open) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(label(R.string.spaces__joinedAt), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                Text(m.joined?.let { shortDate(it) }.orEmpty(), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
    }
}

/** My own row says so beside the name, small. */
@Composable
private fun named(m: HouseMember): AnnotatedString {
    val you = label(R.string.spaces__you)
    val quiet = MaterialTheme.typography.labelSmall.toSpanStyle().copy(color = Aregoland.colors.textMuted)
    return remember(m, you, quiet) {
        buildAnnotatedString {
            append(m.name)
            if (m.me) withStyle(quiet) { append(" ($you)") }
        }
    }
}

/** A role as it is called here; one the house made itself keeps its name. */
@Composable
internal fun roleWord(role: String): String = when (role) {
    "founder" -> label(R.string.spaces__role_founder)
    "admin" -> label(R.string.spaces__role_admin)
    "guest" -> label(R.string.spaces__role_guest)
    else -> role
}

/** The role's word on its colour. */
@Composable
private fun RoleSign(role: String) {
    val c = Aregoland.colors
    val (ground, ink) = when (role) {
        "founder" -> c.warningSoft to c.warning
        "admin" -> c.dangerSoft to c.danger
        else -> c.surface2 to c.textMuted
    }
    Text(roleWord(role), Modifier.background(ground, RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 2.dp), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = ink)
}

@Composable
private fun locale(): Locale = LocalConfiguration.current.locales[0]

@Composable
private fun longDate(at: Long): String {
    val locale = locale()
    return remember(at, locale) { DateFormat.getDateInstance(DateFormat.LONG, locale).format(Date(at)) }
}

@Composable
private fun shortDate(at: Long): String {
    val locale = locale()
    return remember(at, locale) { SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(Date(at)) }
}
