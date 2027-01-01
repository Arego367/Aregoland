@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.icu.text.DateFormat
import android.icu.util.Calendar
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.Clash
import eu.aregoland.app.day.CounterProposal
import eu.aregoland.app.day.DayDates
import eu.aregoland.app.day.DayEntry
import eu.aregoland.app.day.Dragged
import eu.aregoland.app.day.DaysConfig
import eu.aregoland.app.day.EventCard
import eu.aregoland.app.day.DayHouseTasks
import eu.aregoland.app.day.HousePress
import eu.aregoland.app.day.HouseTaskRow
import eu.aregoland.app.day.HouseTaskState
import eu.aregoland.app.house.HouseTaskPage
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DaySearchAsk
import eu.aregoland.app.day.DaySearchChoices
import eu.aregoland.app.day.DaySearchFound
import eu.aregoland.app.day.DaySource
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.PastTab
import eu.aregoland.app.day.OpenProposal
import eu.aregoland.app.day.WeekPlanTask
import eu.aregoland.app.day.WithdrawnEvent
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuAction
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.SearchToggle
import eu.aregoland.app.ui.start.EmergencyPanel
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.Locale

/*
 * Alltag in the native app (card 5, cover 4477ha): the month view (5.1)
 * with its bar (5.3) and the month choice, drawn through the Native-Bausteine
 * mapping — the 0.1.1 header (back, „Alltag", avatar menu), under it the bar
 * („Heute" and the date that grows with the room, ‹ › where they fit with
 * it), then the 7-column month (Monday first) whose days are tiles: today
 * accent-soft with an accent ring, a birthday day pink-soft, Saturday and
 * Sunday surface-2, the rest surface. Per day the birthdays first, then the
 * appointments by start time, all-day last; while the cell has room a name
 * wraps with its start time (above it in a narrow cell, before it in a wide
 * one), else one line each and „+N weitere". Everything that stands on a day
 * comes from [DayView] (the core's day map); the colours from [DayPaint].
 *
 * The bar's tabs switch to Woche (4477hb, [WeekView]); a tap on a day of
 * the month opens that one day in Woche for this visit (3382ce). The screen
 * opens on „Tag" (4477qw, [DayTab], 5.37): the day's cards.
 *
 * A tap on an appointment opens its card (4477hc, [AlltagEventPage]).
 *
 * The magnifier in the header opens the search (4477hg, [AlltagSearch]).
 *
 * A tap on a contact's birthday opens the contact, one on a deleted appointment's Nachklang its card (4477jk).
 *
 * The gear before the avatar opens the settings of the shown view: Woche
 * (4477ahd, [AlltagWeekSettings]), Monat (4477ahe, [AlltagMonthSettings]),
 * Tag (4477ahg, [AlltagDaySettings]).
 *
 * A birthday entered by hand opens the page of Monat (4477ahf), a house's
 * task, mine or a child's, the house on its tasks (4477acy).
 */

/** The comment [message] on the shared list [list] — where a pill in the 1:1 chat leads (4477ye). */
data class CommentAt(val list: String, val message: String)

/** The screen with its data; with [focus] it opens on that comment. The shown month's or days' entries are read off the main thread and again on every change. */
@Composable
fun AlltagHost(day: DayView, paint: DayPaint, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onChat: (person: String) -> Unit, onContact: (person: String) -> Unit, tasks: HouseTaskPage?, onHouse: (house: String) -> Unit, focus: CommentAt? = null, pastOnly: Boolean = false) {
    var view by rememberSaveable { mutableStateOf(VIEW_DAY) }
    var shown by rememberSaveable { mutableStateOf(DayView.today()) }
    // Tag: the shown day (`dayViewDate`).
    var shownDay by rememberSaveable { mutableStateOf(DayView.today()) }
    // Tag: which cards were folded by hand in this visit, and how far each day is scrolled — kept while a page stands over it.
    var folds by rememberSaveable { mutableStateOf(HashMap<String, Boolean>()) }
    // 4477ye: the comment the way from the chat led to, lit until its moment is over. A pill of a task has none here: „Tag" just opens.
    var lit by rememberSaveable { mutableStateOf(focus?.message) }
    fun leadsTo(read: DayRead): Boolean = focus != null && lit != null &&
        read.lists.any { l -> l.id == focus.list && l.chat?.last.orEmpty().any { it.id == focus.message } }
    // By input, never in a `key` group: this host leaves early for its pages, and a day picked on one (the group changes in the same pass
    // the page goes) shifted the slots behind it — the app ended (4477yk).
    val dayScroll = rememberSaveable(shownDay, saver = ScrollState.Saver) { ScrollState(0) }
    // Woche: the first shown day; null = from today on (`weekAnchor`).
    var anchor by rememberSaveable { mutableStateOf<String?>(null) }
    // 3382ce: a day tapped in Monat opens that ONE day — for this visit only; the tab and the gear bring the saved count back.
    var oneDay by rememberSaveable { mutableStateOf(false) }
    var picking by rememberSaveable { mutableStateOf(false) }
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    val today = DayView.today()
    var config by remember { mutableStateOf<DaysConfig?>(null) }
    Reread(day, view, tick = { tick }) {
        config = withContext(Dispatchers.Default) { runCatching { day.daysConfig() }.getOrNull() }
    }
    val cfg = config?.let { if (oneDay) it.copy(count = 1) else it }
    var weekShown by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(day, cfg, anchor, today) {
        if (cfg != null) weekShown = withContext(Dispatchers.Default) { runCatching { day.rolling(anchor ?: today, cfg) }.getOrDefault(emptyList()) }
    }
    val month = shown.take(7)
    var read by remember { mutableStateOf<MonthRead?>(null) }
    var weekRead by remember { mutableStateOf<WeekRead?>(null) }
    var dayRead by remember { mutableStateOf<DayRead?>(null) }
    Reread(day, view, month, weekShown, shownDay, tick = { tick }) {
        if (view == VIEW_DAY) {
            val now = withContext(Dispatchers.Default) { readDay(day, shownDay, focus?.message) }
            // Open before it is drawn: a card that unfolds would move the comment away from where it is brought to.
            if (now != null && leadsTo(now)) folds = HashMap(folds).apply { put(CARD_LISTS, true) }
            dayRead = now ?: dayRead
        } else if (view == VIEW_MONTH) {
            read = withContext(Dispatchers.Default) {
                val (first, last) = monthRange(month)
                val (days, birthdays, children) = readRange(day, first, last)
                MonthRead(month, days, birthdays, children)
            }
        } else if (weekShown.isNotEmpty()) {
            val key = weekShown.joinToString(",")
            weekRead = withContext(Dispatchers.Default) {
                val (days, birthdays, children) = readRange(day, weekShown.first(), weekShown.last())
                val all = runCatching { day.timeBlocks() }.getOrDefault(emptyList())
                val blocks = weekShown.associateWith { ds -> runCatching { day.blocksOn(ds, all) }.getOrDefault(emptyList()) }
                WeekRead(key, days, birthdays, children, blocks)
            }
        }
    }
    val leads = dayRead?.let(::leadsTo) == true
    LaunchedEffect(leads) {
        if (!leads) return@LaunchedEffect
        delay(LIT_MS)
        lit = null
    }
    // 4477hc: the appointment card of a tapped entry, read off the main thread and again on every change.
    var opened by remember { mutableStateOf<DayEntry?>(null) }
    val cardWork = rememberCoroutineScope()
    val context = LocalContext.current
    var card by remember { mutableStateOf<EventCard?>(null) }
    Reread(day, opened, tick = { tick }) {
        val e = opened
        card = if (e == null) null else withContext(Dispatchers.Default) { runCatching { day.card(e, e.event.optString("date")) }.getOrNull() }
        if (e != null && card == null) opened = null
    }
    // 4477jj: a sending's trying ends by the clock alone (`nextChangeAt`) — then the card is read again.
    LaunchedEffect(card) {
        val at = card?.nextChangeAt ?: return@LaunchedEffect
        delay((at - System.currentTimeMillis() + 1).coerceAtLeast(1_000L))
        tick++
    }
    // 4477vi: the same for the signs on „Tag".
    LaunchedEffect(dayRead) {
        val at = dayRead?.nextChangeAt ?: return@LaunchedEffect
        delay((at - System.currentTimeMillis() + 1).coerceAtLeast(1_000L))
        tick++
    }
    // 4477jk: the card of a deleted appointment's Nachklang, by its entry's id; it closes once the cancellation is over there.
    var withdrawnAt by rememberSaveable { mutableStateOf<String?>(null) }
    var withdrawn by remember { mutableStateOf<WithdrawnEvent?>(null) }
    Reread(day, withdrawnAt, tick = { tick }) {
        val id = withdrawnAt
        withdrawn = if (id == null) null else withContext(Dispatchers.Default) { runCatching { day.echoes.of(id) }.getOrNull() }
        if (id != null && withdrawn == null) withdrawnAt = null
    }
    // Its sign changes by the clock alone, too („Tag" waits for it above).
    LaunchedEffect(day, view, tick) {
        if (view == VIEW_DAY) return@LaunchedEffect
        val at = withContext(Dispatchers.Default) { runCatching { day.echoes.nextChangeAt() }.getOrNull() } ?: return@LaunchedEffect
        delay((at - System.currentTimeMillis() + 1).coerceAtLeast(1_000L))
        tick++
    }
    // 4477qy: what was tapped on the day's tasks. One after the other; a second tap on the same button waits for the first to be drawn,
    // so it cannot take the tick back, while every tap on a counter counts.
    val writing = remember { Mutex() }
    val inHand = remember { HashSet<String>() }
    var justFinished by remember(view, shownDay) { mutableStateOf(emptyList<JustFinished>()) }
    var puttingOff by rememberSaveable { mutableStateOf<String?>(null) }
    // 4477rc: the task whose done its creator confirms, on „Erledigung melden".
    var reporting by rememberSaveable { mutableStateOf<String?>(null) }
    // 4477wx: the report its creator checks — the task and the member who gave it.
    var checking by rememberSaveable { mutableStateOf<Pair<String, String>?>(null) }
    val write: (String, Boolean, () -> Unit) -> Unit = { id, once, change ->
        if (!once || inHand.add(id)) {
            cardWork.launch {
                try {
                    writing.withLock {
                        val at = shownDay
                        val read = withContext(Dispatchers.Default) {
                            runCatching(change)
                            readDay(day, at, focus?.message)
                        }
                        if (read != null && at == shownDay) dayRead = read
                    }
                } finally {
                    if (once) inHand.remove(id)
                }
            }
        }
    }
    // 4477afc: a typed text. Answers as soon as it is stored or refused; the line it was typed in may be gone by then, the write goes on.
    val keep: suspend (() -> Boolean) -> Boolean = { change ->
        val stored = CompletableDeferred<Boolean>()
        write("", false) {
            stored.complete(runCatching(change).getOrDefault(false))
        }
        stored.await()
    }
    // 4477xr: a press on a house's task, stored and sent by the house's own page. A second tap waits for the first to be drawn:
    // on a series it would finish the next day, too.
    val pressHouse: suspend (HouseTaskRow, (HouseTaskPage) -> Boolean) -> Boolean = { row, change ->
        if (tasks == null) {
            false
        } else if (row.key in inHand) {
            true
        } else {
            val stored = CompletableDeferred<Boolean>()
            write(row.key, true) { stored.complete(runCatching { change(tasks) }.getOrDefault(false)) }
            stored.await()
        }
    }
    // 4477jt: the form — a new appointment (free slot) or the own one from its card.
    var form by rememberSaveable(stateSaver = FormStartSaver) { mutableStateOf<FormStart?>(null) }
    // 4477acm: an occurrence of a series moved in Woche, waiting for its scope.
    var moving by rememberSaveable(stateSaver = DraggedSaver) { mutableStateOf<Dragged?>(null) }
    // 4477qz: the task page — a tapped task or a new one.
    var taskAt by rememberSaveable(stateSaver = TaskStartSaver) { mutableStateOf<TaskStart?>(null) }
    // 4477ra: the list page — a list's pencil or a new one.
    var listAt by rememberSaveable(stateSaver = ListStartSaver) { mutableStateOf<ListStart?>(null) }
    // 4477zl: „Woche planen" for the week of this day.
    var weekPlanAt by rememberSaveable { mutableStateOf<String?>(null) }
    // 4477ahd: the settings of this view, behind the gear.
    var settingsOf by rememberSaveable { mutableStateOf<String?>(null) }
    // 6791h: „Punkte · Privat", behind the reward card.
    var pointsOpen by rememberSaveable { mutableStateOf(false) }
    // 7048: „Vergangenes", behind the card at the bottom of „Tag"; [pastOnly] = opened from the settings, its back leaves this screen.
    var pastOpen by rememberSaveable { mutableStateOf(pastOnly) }
    var pastTab by rememberSaveable { mutableStateOf(PastTab.EVENTS) }
    // 4477zk: the shopping list's page.
    var shoppingOpen by rememberSaveable { mutableStateOf(false) }
    var proposing by rememberSaveable(stateSaver = ProposalStartSaver) { mutableStateOf<ProposalStart?>(null) }
    // null = not read yet: a free slot opens nothing until it is known who may create.
    var proposes by remember { mutableStateOf<Boolean?>(null) }
    Reread(day, tick = { tick }) { proposes = withContext(Dispatchers.Default) { runCatching { day.proposesToGuardian() }.getOrNull() } }
    // 4477hg: the search under the header; the text and the filters are kept while a page stands in front.
    var search by rememberSaveable(stateSaver = DaySearchSaver) { mutableStateOf(DaySearchAsk()) }
    var searchFocus by remember { mutableStateOf(false) }
    // The filter's date a day is picked for: `from` or `to`.
    var searchDate by rememberSaveable { mutableStateOf<String?>(null) }
    var emergency by rememberSaveable { mutableStateOf(false) }
    var choices by remember { mutableStateOf<DaySearchChoices?>(null) }
    var found by remember { mutableStateOf<DaySearchFound?>(null) }
    Reread(day, search.open, tick = { tick }) {
        choices = if (!search.open) null else withContext(Dispatchers.Default) { runCatching { day.search.choices() }.getOrNull() }
    }
    // Asked by what it asks for, not by the open filters; a person or label is matched once the choices are read.
    Reread(day, search.copy(filtersOpen = false), choices, tick = { tick }) {
        val c = choices
        found = if (!search.open || c == null) null else withContext(Dispatchers.Default) { runCatching { day.search.find(search, c) }.getOrNull() }
    }
    if (emergency) {
        BackHandler { emergency = false }
        EmergencyPanel(onBack = { emergency = false })
        return
    }
    val searchPick = searchDate
    if (searchPick != null) {
        BackHandler { searchDate = null }
        AlltagDatePage(
            value = (if (searchPick == SEARCH_TO) search.to.ifEmpty { search.from } else search.from).ifEmpty { today },
            pickMonth = false,
            onPick = { iso ->
                search = if (searchPick == SEARCH_TO) search.copy(to = iso) else search.copy(from = iso)
                searchDate = null
            },
            onBack = { searchDate = null },
            onMenu = onMenu,
        )
        return
    }
    if (settingsOf == VIEW_WEEK) {
        // Back from here the saved number of days stands, also when nothing was changed — as on the web, whose calendar starts anew after the gear.
        AlltagWeekSettings(day, paint, onBack = { oneDay = false; settingsOf = null }, onMenu = onMenu)
        return
    }
    if (settingsOf == VIEW_DAY) {
        AlltagDaySettings(day, paint, onBack = { settingsOf = null }, onMenu = onMenu)
        return
    }
    if (settingsOf == VIEW_PAST) {
        AlltagPastSettings(day, onBack = { settingsOf = null }, onMenu = onMenu)
        return
    }
    if (pointsOpen) {
        AlltagPoints(day, onBack = { pointsOpen = false }, onMenu = onMenu)
        return
    }
    if (settingsOf == VIEW_MONTH) {
        AlltagMonthSettings(day, onBack = { settingsOf = null }, onMenu = onMenu)
        return
    }
    val formStart = form
    if (formStart != null) {
        AlltagEventForm(day, paint, formStart, onDone = { form = null }, onMenu = onMenu)
        return
    }
    val taskStart = taskAt
    if (taskStart != null) {
        // A sub-task opened from its parent's page starts afresh.
        key(taskStart) { AlltagTaskForm(day, paint, taskStart, onDone = { taskAt = null }, onOpen = { taskAt = TaskStart(it) }, onMenu = onMenu) }
        return
    }
    val listStart = listAt
    if (listStart != null) {
        AlltagListForm(
            day, listStart, onSaved = { listAt = null }, onDone = { listAt = null }, onMenu = onMenu,
            onShopping = {
                listAt = null
                write(PLACING_SHOPPING, true) { day.shopping.stand(true) }
            },
        )
        return
    }
    val planAt = weekPlanAt
    if (planAt != null) {
        AlltagWeekPlanPage(
            day, planAt, paint,
            onAdd = { title, date, block ->
                var made: WeekPlanTask? = null
                keep {
                    made = day.weekPlan.add(title, date, block)
                    made != null
                }
                made
            },
            onCooking = { write(PLACING_COOKING, true) { day.weekPlan.useCooking() } },
            tick = { tick },
            onBack = { weekPlanAt = null },
            onMenu = onMenu,
        )
        return
    }
    val shoppingActs = ShoppingActs(
        day = day,
        onAdd = { name, store, amount ->
            keep { day.shopping.add(name, store, amount) }
        },
        onBuy = { id, bought -> write(id, true) { day.shopping.buy(id, bought) } },
        onRemove = { id -> write(id, true) { day.shopping.remove(id) } },
        onPage = { shoppingOpen = true },
    )
    if (shoppingOpen) {
        AlltagShoppingPage(
            day, { tick }, shoppingActs,
            HouseholdActs(
                onShare = { id -> write(id, true) { day.shopping.share(id) } },
                onUnshare = { id -> write(id, true) { day.shopping.unshare(id) } },
                onTidy = { write(TIDYING, true) { day.shopping.tidy() } },
                onHide = {
                    shoppingOpen = false
                    write(PLACING_SHOPPING, true) { day.shopping.stand(false) }
                },
            ),
            onBack = { shoppingOpen = false },
            onMenu = onMenu,
        )
        return
    }
    // 4477nx: a child not yet deciding for itself proposes instead (5.30).
    val wishStart = proposing
    if (wishStart != null) {
        AlltagProposalForm(day, wishStart, tick, onDone = { proposing = null }, onMenu = onMenu)
        return
    }
    // 4477ny: what the children of this guardian proposed, read again on every change.
    var wishes by remember { mutableStateOf<List<OpenProposal>>(emptyList()) }
    var wishesOpen by rememberSaveable { mutableStateOf(false) }
    var answering by remember { mutableStateOf(false) }
    Reread(day, tick = { tick }) { wishes = withContext(Dispatchers.Default) { runCatching { day.openProposals() }.getOrDefault(emptyList()) } }
    if (wishesOpen) {
        AlltagProposalsPage(
            day, wishes,
            busy = answering,
            onAnswer = { id, approved, note ->
                answering = true
                // Ends also when the page is left meanwhile.
                cardWork.async {
                    val stored = withContext(Dispatchers.Default) { runCatching { day.answerProposal(id, approved, note) }.isSuccess }
                    // Read again before the buttons are free: a second tap must not meet the answered one.
                    wishes = withContext(Dispatchers.Default) { runCatching { day.openProposals() }.getOrDefault(wishes) }
                    answering = false
                    stored
                }.await()
            },
            onBack = { wishesOpen = false },
            onMenu = onMenu,
        )
        return
    }
    // 4477acl: what clashes from today on and the counter-proposals that came in, read again on every change.
    var clashes by remember { mutableStateOf<List<Clash>>(emptyList()) }
    var counters by remember { mutableStateOf<List<CounterProposal>>(emptyList()) }
    var conflictsOpen by rememberSaveable { mutableStateOf(false) }
    var settling by remember { mutableStateOf(false) }
    suspend fun readConflicts() {
        val (c, p) = withContext(Dispatchers.Default) {
            runCatching { day.conflicts.open() }.getOrDefault(emptyList()) to runCatching { day.conflicts.inbox() }.getOrDefault(emptyList())
        }
        clashes = c
        counters = p
    }
    Reread(day, tick = { tick }) { readConflicts() }
    if (conflictsOpen) {
        AlltagConflictsPage(
            clashes,
            counters,
            busy = settling,
            onAct = { act ->
                if (!settling) {
                    settling = true
                    cardWork.launch {
                        withContext(Dispatchers.Default) { runCatching { act(day.conflicts) } }
                        // Read again before the buttons are free: a second tap must not meet the settled one.
                        readConflicts()
                        settling = false
                    }
                }
            },
            onBack = { conflictsOpen = false },
            onMenu = onMenu,
        )
        return
    }
    val moved = moving
    if (moved != null) {
        BackHandler { moving = null }
        ScopePage(
            onPick = { scope ->
                moving = null
                cardWork.launch(Dispatchers.Default) { runCatching { day.move(moved, scope) } }
            },
            onBack = { moving = null },
            onMenu = onMenu,
            title = label(R.string.calendar__dragMovePrompt),
        )
        return
    }
    val late = puttingOff
    if (late != null) {
        AlltagPutOffPage(
            onPick = { to ->
                val from = shownDay
                puttingOff = null
                write(late, true) { day.tasks.putOff(late, from, to) }
            },
            onBack = { puttingOff = null },
            onMenu = onMenu,
        )
        return
    }
    val told = reporting
    if (told != null) {
        AlltagReportPage(
            day, told,
            onSend = { photo ->
                keep {
                    day.tasks.report(told, photo)
                    true
                }
            },
            onBack = { reporting = null },
            onMenu = onMenu,
        )
        return
    }
    val checked = checking
    if (checked != null) {
        val (id, member) = checked
        AlltagCheckPage(
            day, id, member,
            onDecide = { approved, why ->
                keep {
                    day.tasks.decide(id, member, approved, why)
                    true
                }
            },
            onBack = { checking = null },
            onMenu = onMenu,
        )
        return
    }
    val shownCard = card
    if (opened != null && shownCard != null) {
        BackHandler { opened = null }
        val own = opened?.source == DaySource.OWN
        // Stored: the page closes, unless another one stands there by now. What is thrown is the store's refusal.
        val entry = opened
        suspend fun stored(change: () -> Boolean): Boolean = withContext(Dispatchers.Default) { runCatching(change).isSuccess }
        suspend fun storeAndClose(change: () -> Boolean): Boolean {
            val stored = stored(change)
            if (stored && opened === entry) opened = null
            return stored
        }
        AlltagEventPage(
            day, shownCard, paint, onBack = { opened = null }, onMenu = onMenu,
            onEdit = if (!own) null else {
                {
                    val ev = shownCard.event
                    // The occurrence, not the tapped day of a span instance (2944b #22).
                    val inst = if ((ev.member("rrule") as? String).orEmpty().isNotEmpty()) {
                        runCatching { day.occurrenceStart(ev, shownCard.date) }.getOrDefault(shownCard.date)
                    } else {
                        null
                    }
                    opened = null
                    form = FormStart(ev.optString("id"), ev.optString("date"), instanceDate = inst)
                }
            },
            // 4477mk: delete from the card; the day map follows the store's change.
            onDelete = if (!own) null else { scope ->
                val id = shownCard.event.optString("id")
                val at = shownCard.date
                storeAndClose { day.deleteEvent(id, scope, at) }
            },
            // 4477mm: skip the tapped span day (the card closes) or take a skipped one back (the card stays, re-read).
            onSkipDay = if (!own) null else { d ->
                val id = shownCard.event.optString("id")
                storeAndClose { day.setDayExcluded(id, d, true) }
            },
            onRestoreDay = if (!own) null else { d ->
                val id = shownCard.event.optString("id")
                stored { day.setDayExcluded(id, d, false) }
            },
            // 4477jj: the card stays after an answer, its line shows the answer going out.
            onAnswer = { status ->
                val id = shownCard.invitation?.eventId
                id == null || stored { day.answer(id, status) }
            },
            onKeep = {
                val id = shownCard.invitation?.eventId
                id == null || storeAndClose { day.keepWithdrawn(id) }
            },
            onDeleteWithdrawn = {
                val id = shownCard.invitation?.eventId
                id == null || storeAndClose { day.deleteWithdrawn(id) }
            },
            onResend = {
                val answered = shownCard.invitation?.eventId
                val mine = shownCard.event.optString("id")
                cardWork.launch(Dispatchers.Default) { runCatching { if (answered != null) day.resendAnswer(answered) else day.resendInvitation(mine) } }
            },
            // 4477ml: a copy from the tapped occurrence opens the form as a new appointment.
            onDuplicate = if (!own) null else {
                {
                    val id = shownCard.event.optString("id")
                    val at = shownCard.date
                    val suffix = context.getString(R.string.calendar__copySuffix)
                    cardWork.launch {
                        val copy = withContext(Dispatchers.Default) {
                            runCatching { day.duplicate(day.ownEvent(id) ?: shownCard.event, at, suffix) }.getOrNull()
                        }
                        if (copy != null) {
                            opened = null
                            form = FormStart(null, copy.optString("date", at), copy = copy.toString())
                        }
                    }
                }
            },
        )
        return
    }
    // Behind every page an entry of it opens: closing one shows it again.
    if (pastOpen) {
        AlltagPast(
            day, paint, pastTab,
            onTab = { pastTab = it },
            onBack = { if (pastOnly) onBack() else pastOpen = false },
            onMenu = onMenu,
            onSettings = { settingsOf = VIEW_PAST },
            onEvent = { row ->
                cardWork.launch {
                    val entry = withContext(Dispatchers.Default) { runCatching { day.past.entry(row) }.getOrNull() } ?: return@launch
                    card = null
                    opened = entry
                }
            },
            onTask = { id -> taskAt = TaskStart(id) },
            onList = { id -> listAt = ListStart(id) },
            onReopen = { id -> write(id, true) { day.tasks.reopen(id) } },
        )
        return
    }
    if (picking) {
        BackHandler { picking = false }
        AlltagDatePage(
            value = if (view == VIEW_MONTH) shown else if (view == VIEW_DAY) shownDay else anchor ?: today,
            pickMonth = view == VIEW_MONTH,
            onPick = { iso ->
                when (view) {
                    VIEW_MONTH -> shown = iso
                    VIEW_DAY -> shownDay = iso
                    else -> anchor = iso.takeUnless { it == today }
                }
                picking = false
            },
            onBack = { picking = false },
            onMenu = onMenu,
        )
        return
    }
    val newAt: (String, String?) -> Unit = { date, time ->
        when (proposes) {
            true -> proposing = ProposalStart(date, time)
            false -> form = FormStart(null, date, time)
            null -> Unit
        }
    }
    androidx.compose.runtime.CompositionLocalProvider(
        LocalOpenEntry provides { e ->
            when (e.source) {
                DaySource.WITHDRAWN -> withdrawnAt = e.event.optString("id")
                DaySource.ROOM_TASK, DaySource.CHILD_TASK -> day.houseOf(e)?.let(onHouse)
                else -> {
                    card = null
                    opened = e
                }
            }
        },
        LocalOpenContact provides onContact,
        LocalOpenBirthdays provides { settingsOf = VIEW_MONTH },
        LocalNewAt provides newAt,
        LocalMoveEntry provides { e, from, to, minute ->
            cardWork.launch {
                val goes = withContext(Dispatchers.Default) {
                    runCatching { day.dragged(e.event.optString("id"), from, e.event.optString("startTime"), to, minute) }.getOrNull()
                        ?.also { if (!it.asks) runCatching { day.move(it, null) } }
                }
                if (goes?.asks == true) moving = goes
            }
        },
    ) {
    AlltagScreen(
        view = view,
        ladder = { locale ->
            when (view) {
                VIEW_MONTH -> monthLadder(locale, shown)
                VIEW_DAY -> weekLadder(locale, listOf(shownDay))
                else -> weekLadder(locale, weekShown)
            }
        },
        ladderKey = if (view == VIEW_MONTH) month else if (view == VIEW_DAY) shownDay else weekShown.joinToString(","),
        showsToday = when (view) {
            VIEW_MONTH -> month == today.take(7)
            VIEW_DAY -> shownDay == today
            else -> anchor == null || anchor == today
        },
        onView = { v ->
            if (v == VIEW_WEEK) oneDay = false
            view = v
        },
        onToday = {
            when (view) {
                VIEW_MONTH -> shown = today
                VIEW_DAY -> shownDay = today
                else -> anchor = null
            }
        },
        onStep = { dir ->
            if (view == VIEW_MONTH) {
                shown = stepMonth(shown, dir)
            } else if (view == VIEW_DAY) {
                shownDay = stepDay(shownDay, dir)
            } else if (cfg != null && weekShown.isNotEmpty()) {
                if (dir > 0) {
                    anchor = DayDates.plus(weekShown.last(), 1)
                } else {
                    runCatching { day.rolling(anchor ?: today, cfg, before = true) }.getOrNull()?.firstOrNull()?.let { anchor = it }
                }
            }
        },
        onPickDate = { picking = true },
        onBack = onBack,
        onMenu = onMenu,
        action = if (proposes == true) {
            MenuAction(R.string.calendar__proposal__suggest, R.drawable.ic_plus) {
                proposing = ProposalStart(if (view == VIEW_MONTH) shown else if (view == VIEW_DAY) shownDay else anchor ?: today)
            }
        } else {
            null
        },
        proposals = wishes.size,
        onProposals = { wishesOpen = true },
        clashes = clashes.size,
        counters = counters.size,
        onConflicts = { conflictsOpen = true },
        // The settings of exactly this view (0.1.61).
        gear = MenuAction(
            when (view) {
                VIEW_WEEK -> R.string.calendar__gearWeek
                VIEW_MONTH -> R.string.calendar__gearMonth
                else -> R.string.calendar__gearDay
            },
            R.drawable.ic_settings,
        ) { settingsOf = view },
        searchOpen = search.open,
        onSearch = {
            search = DaySearchAsk(open = !search.open)
            searchFocus = search.open
        },
        search = {
            AlltagSearch(
                search, choices, found, paint,
                takeFocus = searchFocus,
                onFocused = { searchFocus = false },
                onAsk = { search = it },
                onPickFrom = { searchDate = SEARCH_FROM },
                onPickTo = { searchDate = SEARCH_TO },
                // The hit's day alone in Woche, for this visit (3382ce).
                onHit = { hit ->
                    search = DaySearchAsk()
                    oneDay = true
                    anchor = hit.date
                    view = VIEW_WEEK
                },
                onEmergency = { emergency = true },
                onClose = { search = DaySearchAsk() },
            )
        },
        notice = { room ->
            val place = Modifier.padding(horizontal = 16.dp).padding(top = 12.dp)
            Column {
                StorageNotice(day, room, place)
                HiddenHousesNotice(day, place)
            }
        },
    ) {
        if (view == VIEW_DAY) {
            DayTab(
                dayRead?.takeIf { it.date == shownDay }, dayScroll, folds, paint,
                onFold = { key, open -> folds = HashMap(folds).apply { put(key, open) } },
                onNewEvent = { newAt(shownDay, null) },
                onWeekPlan = { start ->
                    val at = shownDay
                    if (start) weekPlanAt = at
                    write(WEEK_HANDLED, true) { day.weekPlan.handled(at) }
                },
                onSettings = { settingsOf = VIEW_DAY },
                onPoints = { pointsOpen = true },
                onPast = {
                    pastTab = PastTab.EVENTS
                    pastOpen = true
                },
                acts = TaskActs(
                    day = day,
                    finished = justFinished,
                    onTick = { id -> write(id, true) { if (day.tasks.tick(id)) reporting = id } },
                    onDone = { mark ->
                        justFinished = justFinished.filter { it.id != mark.id } + mark
                        write(mark.id, true) {
                            if (day.tasks.tick(mark.id)) {
                                justFinished = justFinished.filter { it.id != mark.id }
                                reporting = mark.id
                            }
                        }
                    },
                    onCancel = { mark ->
                        justFinished = justFinished.filter { it.id != mark.id } + mark
                        write(mark.id, true) { day.tasks.callOff(mark.id) }
                    },
                    onPutOff = { id -> puttingOff = id },
                    onCheck = { id, member -> checking = id to member },
                    onMore = { id -> write(id, false) { day.tasks.more(id) } },
                    onLess = { id -> write(id, false) { day.tasks.less(id) } },
                    onReopen = { id -> write(id, true) { day.tasks.reopen(id) } },
                    onOpen = { id -> taskAt = TaskStart(id) },
                    // A new task is due on the shown day, today without a date (as on the web).
                    onNew = { taskAt = TaskStart(null, if (shownDay == today) "" else shownDay) },
                    onAddEntry = { list, title -> keep { day.lists.addEntry(list, title) != null } },
                    onComment = { list, text -> keep { day.listChats.comment(list, text) } },
                    lit = lit,
                    onChat = onChat,
                    house = HouseActs(
                        day = day,
                        onOpen = onHouse,
                        onPress = { row, press ->
                            pressHouse(row) { page ->
                                when (press) {
                                    HousePress.ACCEPT -> page.state(row.house.id, row.id, HouseTaskState.IN_PROGRESS)
                                    HousePress.DONE -> page.done(row.house.id, row.id)
                                    HousePress.REPORT -> page.report(row.house.id, row.id, true)
                                    HousePress.WITHDRAW -> page.report(row.house.id, row.id, false)
                                    HousePress.DECLINE -> false
                                }
                            }
                        },
                        onDecline = { row, reason -> pressHouse(row) { it.decline(row.house.id, row.id, reason) } },
                    ),
                    onList = { id -> listAt = ListStart(id) },
                    onKeepTask = { id -> write(id, false) { day.tasks.keepWithdrawn(id) } },
                    onDeleteTask = { id -> write(id, false) { day.tasks.deleteWithdrawn(id) } },
                    onKeepList = { id -> write(id, false) { day.lists.keepWithdrawn(id) } },
                    onDeleteList = { id -> write(id, false) { day.lists.deleteWithdrawn(id) } },
                    onAddMeal = { name, block ->
                        // The day it was typed for: the write may wait for another one while the person goes on.
                        val date = shownDay
                        val cooking = dayRead?.layout?.cooking == true
                        keep { day.meals.add(date, name, block, cooking) }
                    },
                    onRemoveMeal = { id -> write(id, true) { day.meals.remove(id) } },
                    shopping = shoppingActs,
                    onResend = { s -> write(s.of.id, true) { day.tasks.signs.resend(s.of) } },
                    onResendWithdrawal = { w -> write(w.id, true) { day.tasks.signs.resendWithdrawal(w) } },
                    picture = day.tasks.photos::bytes,
                ),
            )
        } else if (view == VIEW_MONTH) {
            MonthGrid(shown, today, read?.takeIf { it.month == month }, paint) { date ->
                oneDay = true
                anchor = date
                view = VIEW_WEEK
            }
        } else if (cfg != null) {
            WeekView(weekShown, today, cfg.startHour, cfg.endHour, weekRead?.takeIf { it.key == weekShown.joinToString(",") }, paint)
        }
    }
    }
    withdrawn?.let { gone ->
        WithdrawnEventDialog(
            gone,
            onResend = { withdrawnAt?.let { id -> cardWork.launch(Dispatchers.Default) { runCatching { day.echoes.resend(id) } } } },
            onClose = { withdrawnAt = null },
        )
    }
}

/** How long the comment a pill led to stays lit (the web's `MiniChat`). */
private const val LIT_MS = 1_800L

/** The settings of „Vergangenes", as [settingsOf] names them. */
private const val VIEW_PAST = "past"

/** Which end of the search's range a day is picked for. */
private const val SEARCH_FROM = "from"
private const val SEARCH_TO = "to"

/** Under what is written (`write`) what has no id: „Einkaufsliste anlegen" and „Aus Listen nehmen", „Erledigtes aufräumen". */
private const val PLACING_SHOPPING = "shopping"
private const val TIDYING = "tidy"

/** The same for „Woche planen" (4477zl). */
private const val WEEK_HANDLED = "weekPlan"
private const val PLACING_COOKING = "cooking"

/** What „Tag" shows of [date], a list's comments from [from] on when it is an older one; null when it could not be read. */
private fun readDay(day: DayView, date: String, from: String?): DayRead? =
    runCatching {
        val lists = day.lists.lists(date, from = from)
        val layout = day.cards.layout()
        DayRead(date, layout, day.cards.events(date), day.tasks.card(date), lists, day.tasks.signs.withdrawn(date, lists.map { it.id }), runCatching { day.reward.card(date) }.getOrNull(), runCatching { day.houses.read(date) }.getOrDefault(DayHouseTasks.NONE), runCatching { day.meals.read(date, layout) }.getOrNull(), runCatching { day.shopping.read() }.getOrNull(), runCatching { day.weekPlan.due(date) }.getOrDefault(false))
    }.getOrNull()

/** A range's entries in cell order, its birthdays and the names of the children's tasks. */
private fun readRange(day: DayView, first: String, last: String): Triple<Map<String, List<DayEntry>>, Map<String, List<JSONObject>>, Map<String, String>> {
    val days = runCatching { day.days(first, last) }.getOrDefault(emptyMap())
    val birthdays = runCatching { day.birthdays(first, last) }.getOrDefault(emptyMap())
    val children = days.values.flatten().filter { it.source == DaySource.CHILD_TASK }
        .associate { (it.event.optString("id")) to runCatching { day.childName(it) }.getOrDefault("") }
    return Triple(days.mapValues { (_, list) -> sortCell(list) }, birthdays, children)
}

/** What the month shows: its days' entries in cell order, its birthdays, the names of children's tasks. */
private data class MonthRead(
    val month: String,
    val days: Map<String, List<DayEntry>>,
    val birthdays: Map<String, List<JSONObject>>,
    val childNames: Map<String, String>,
)

@Composable
private fun AlltagScreen(
    view: String,
    ladder: (Locale) -> List<Rung>,
    ladderKey: String,
    showsToday: Boolean,
    onView: (String) -> Unit,
    onToday: () -> Unit,
    onStep: (Int) -> Unit,
    onPickDate: () -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    action: MenuAction?,
    proposals: Int,
    onProposals: () -> Unit,
    clashes: Int,
    counters: Int,
    onConflicts: () -> Unit,
    /** The settings of the shown view (5.3); null while it has no page yet. */
    gear: MenuAction,
    searchOpen: Boolean,
    onSearch: () -> Unit,
    search: @Composable () -> Unit,
    /** The card of the full storage, above the bar, told what room it has. */
    notice: @Composable (NoticeRoom) -> Unit,
    content: @Composable () -> Unit,
) {
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.calendar__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = {
                    SearchToggle(searchOpen, onSearch)
                    IconButton(onClick = gear.run) { Glyph(gear.glyph, label(gear.label)) }
                    AvatarMenu(onMenu, action = action)
                },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        var noticeHeight by remember { mutableIntStateOf(0) }
        var contentHeight by remember { mutableIntStateOf(0) }
        var windowHeight by remember { mutableIntStateOf(0) }
        Column(Modifier.fillMaxSize().padding(inner)) {
            if (proposals > 0) ProposalBand(proposals, onProposals)
            if (searchOpen) search()
            Box(Modifier.onSizeChanged { noticeHeight = it.height }) { notice(NoticeRoom(contentHeight + noticeHeight, windowHeight)) }
            AlltagBar(view, ladder, ladderKey, showsToday, onView, onToday, onStep, onPickDate)
            if (clashes > 0 || counters > 0) ConflictPill(clashes, counters, onConflicts)
            val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
            // 5.68: a horizontal swipe over the content pages one step, as ‹ ›.
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .onGloballyPositioned {
                        contentHeight = it.size.height
                        windowHeight = it.findRootCoordinates().size.height
                    }
                    .padding(horizontal = 8.dp)
                    .padding(bottom = 8.dp)
                    .pointerInput(ladderKey, view, rtl) {
                        var dragged = 0f
                        detectHorizontalDragGestures(
                            onDragStart = { dragged = 0f },
                            onHorizontalDrag = { _, x -> dragged += x },
                            onDragEnd = {
                                if (kotlin.math.abs(dragged) > SWIPE_PX) {
                                    val back = (dragged > 0) != rtl
                                    onStep(if (back) -1 else 1)
                                }
                            },
                        )
                    },
            ) {
                content()
            }
        }
    }
}

/* ------------------------------------------------------------------ the bar */

/**
 * The bar under the header (5.3, one line, 4111): the view tabs as symbols
 * (Monat · Woche · Tag; their name read out), „Heute" and the date, the date the
 * longest rung of the ladder that fits wholly in the row — with ‹ › first,
 * then without (`barLadder`). A tap on the date opens the date choice
 * (in Monat the month choice).
 */
@Composable
private fun AlltagBar(
    view: String,
    ladderOf: (Locale) -> List<Rung>,
    ladderKey: String,
    showsToday: Boolean,
    onView: (String) -> Unit,
    onToday: () -> Unit,
    onStep: (Int) -> Unit,
    onPickDate: () -> Unit,
) {
    val locale = appFormatLocale()
    val ladder = remember(ladderKey, view, locale) { ladderOf(locale) }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val dateStyle = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold)
    val todayText = label(R.string.calendar__today)
    val todayStyle = MaterialTheme.typography.labelLarge
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
        val room = constraints.maxWidth
        val rung = with(density) {
            val fixedW = measurer.measure(todayText, todayStyle).size.width + (BAR_TODAY_PAD * 2 + BAR_GAP + TAB_W * VIEWS.size + BAR_GAP).roundToPx()
            ladder.firstOrNull { r ->
                val dateW = measurer.measure(r.label, dateStyle).size.width + (BAR_DATE_PAD * 2).roundToPx()
                fixedW + dateW + (if (r.arrows) (BAR_ARROW * 2).roundToPx() else 0) <= room
            } ?: ladder.lastOrNull()
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            ViewTabs(view, onView)
            val todaySpoken = label(R.string.calendar__todayJump)
            TextButton(
                onClick = onToday,
                modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = todaySpoken },
            ) {
                Text(todayText, style = todayStyle, color = Aregoland.colors.accent, maxLines = 1)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (rung?.arrows == true) {
                    IconButton(onClick = { onStep(-1) }, modifier = Modifier.size(BAR_ARROW)) {
                        Glyph(R.drawable.ic_chevron_left, label(R.string.common__previous), modifier = Modifier.mirrorInRtl(), size = 18.dp)
                    }
                }
                val text = rung?.label.orEmpty()
                val spoken = label(R.string.calendar__pickDateFor, text)
                TextButton(
                    onClick = onPickDate,
                    modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = spoken },
                ) {
                    Text(
                        text,
                        style = dateStyle,
                        color = if (showsToday) Aregoland.colors.accent else Aregoland.colors.text,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
                if (rung?.arrows == true) {
                    IconButton(onClick = { onStep(1) }, modifier = Modifier.size(BAR_ARROW)) {
                        Glyph(R.drawable.ic_chevron_right, label(R.string.common__next), modifier = Modifier.mirrorInRtl(), size = 18.dp)
                    }
                }
            }
        }
    }
}

/** The view tabs as symbols (`Tabs` compact, symbolsOnly): the chosen one on accent-soft; the name is read out. */
@Composable
private fun ViewTabs(view: String, onView: (String) -> Unit) {
    val colors = Aregoland.colors
    val tabsLabel = label(R.string.calendar__viewTabs)
    Row(
        Modifier.background(colors.surface2, RoundedCornerShape(10.dp)).padding(2.dp).semantics { contentDescription = tabsLabel },
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        VIEWS.forEach { (v, icon, name) ->
            val on = v == view
            val spoken = label(name)
            Box(
                Modifier
                    .size(TAB_W, 40.dp)
                    .background(if (on) colors.surface else Color.Transparent, RoundedCornerShape(8.dp))
                    .selectable(selected = on, role = Role.Tab, onClick = { onView(v) })
                    .semantics { contentDescription = spoken },
                contentAlignment = Alignment.Center,
            ) {
                Glyph(icon, null, tint = if (on) colors.accent else colors.textMuted, size = 18.dp)
            }
        }
    }
}

/** One rung of the bar's ladder: a date, with or without ‹ › beside it. */
internal data class Rung(val label: String, val arrows: Boolean)

/**
 * The month's ladder (`barLadder` for Monat): „November 2026" · „November 26"
 * · „Nov. 26" with the arrows, then the same without; equal-looking steps
 * count once. Each step is the language's own date form (ICU skeletons, as
 * `Intl.DateTimeFormat` on the web).
 */
private fun monthLadder(locale: Locale, shown: String): List<Rung> {
    val at = calendarOf(shown)
    val growth = MONTH_SKELETONS.map { DateFormat.getInstanceForSkeleton(it, locale).format(at.time) }.filter { it.isNotEmpty() }.distinct()
    return growth.map { Rung(it, arrows = true) } + growth.map { Rung(it, arrows = false) }
}

/* ----------------------------------------------------------------- the grid */

/**
 * The month as a grid of even rows. They share the height; where that would
 * cut a cell (large font, a box above), every row takes the least height and
 * the month scrolls, the weekday names with it (4477aqb).
 */
@Composable
private fun MonthGrid(shown: String, today: String, read: MonthRead?, paint: DayPaint, onDay: (String) -> Unit) {
    val weekdays = stringArrayResource(R.array.calendar__weekdaysShort)
    val month = shown.take(7)
    val rows = remember(month) { monthGrid(shown) }
    // Another month starts at the top.
    val scroll = rememberSaveable(month, saver = ScrollState.Saver) { ScrollState(0) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val names = MaterialTheme.typography.labelSmall.lineHeight
        val least = with(LocalDensity.current) { names.toDp() } + WEEKDAY_PAD * 2 +
            (MonthMetrics.leastRow(LocalDensity.current) + CELL_GAP) * rows.size
        val scrolls = least > maxHeight
        Column(Modifier.fillMaxSize().verticalScroll(scroll, enabled = scrolls).height(if (scrolls) least else maxHeight), verticalArrangement = Arrangement.spacedBy(CELL_GAP)) {
            Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
                weekdays.forEach { wd ->
                    Text(
                        wd,
                        modifier = Modifier.weight(1f).padding(vertical = WEEKDAY_PAD),
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = Aregoland.colors.textMuted,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                        maxLines = 1,
                    )
                }
            }
            rows.forEach { row ->
                Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(CELL_GAP)) {
                    row.forEachIndexed { column, date ->
                        Box(Modifier.weight(1f).fillMaxSize()) {
                            if (date != null) {
                                DayCell(
                                    date = date,
                                    isToday = date == today,
                                    weekend = column >= 5,
                                    entries = read?.days?.get(date).orEmpty(),
                                    birthdays = read?.birthdays?.get(date).orEmpty(),
                                    childNames = read?.childNames.orEmpty(),
                                    paint = paint,
                                    onTap = { onDay(date) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DayCell(
    date: String,
    isToday: Boolean,
    weekend: Boolean,
    entries: List<DayEntry>,
    birthdays: List<JSONObject>,
    childNames: Map<String, String>,
    paint: DayPaint,
    onTap: () -> Unit,
) {
    val colors = Aregoland.colors
    val hasBirthday = birthdays.isNotEmpty()
    val ground = when {
        isToday -> colors.accentSoft
        hasBirthday -> colors.iconPinkSoft
        weekend -> colors.surface2
        else -> colors.surface
    }
    val locale = appFormatLocale()
    val spoken = remember(date, locale) { DateFormat.getInstanceForSkeleton("EEEEMMMMd", locale).format(calendarOf(date).time) }
    val shape = RoundedCornerShape(8.dp)
    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(ground, shape)
            .then(if (isToday) Modifier.border(1.dp, colors.accent, shape) else Modifier)
            .clickable(role = Role.Button, onClick = onTap)
            .semantics { contentDescription = spoken }
            .padding(CELL_PAD),
    ) {
        val density = LocalDensity.current
        val measurer = rememberTextMeasurer()
        val pill = pillStyle()
        val m = with(density) { MonthMetrics.of(this, maxWidth, maxHeight) }
        val plan = remember(entries, birthdays.size, m) { planCell(entries, birthdays.size, m, measurer, pill, density) }
        val total = birthdays.size + entries.size
        val allFit = plan != null || total <= m.slotsFit
        val cap = if (allFit) total else maxOf(1, m.slotsWithOverflow)
        val shownBirthdays = birthdays.take(cap)
        val shownEntries = entries.take(maxOf(0, cap - shownBirthdays.size))
        val overflow = total - shownBirthdays.size - shownEntries.size
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(PILL_GAP)) {
            Text(
                calendarOf(date).get(Calendar.DAY_OF_MONTH).toString(),
                modifier = Modifier.padding(start = 4.dp, bottom = 2.dp).clearAndSetSemantics { },
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold, lineHeight = 20.sp),
                color = when {
                    isToday -> colors.accent
                    hasBirthday -> colors.iconPink
                    else -> colors.textMuted
                },
                maxLines = 1,
            )
            shownBirthdays.forEach { bd -> BirthdayPill(bd, paint) }
            shownEntries.forEachIndexed { i, entry -> EntryPill(entry, plan?.getOrNull(i), childNames, paint) }
            if (overflow > 0) {
                Text(
                    label(R.string.calendar__moreEvents, overflow.toString()),
                    modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                    style = TextStyle(fontSize = 10.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold),
                    color = colors.textMuted,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun pillStyle(): TextStyle = TextStyle(fontSize = 11.sp, lineHeight = 12.sp, fontWeight = FontWeight.SemiBold)

/**
 * A name in one line, cut with „…". Where not even its first sign fits beside
 * the „…" (a symbol in front at a large font), the „…" alone would be left:
 * then the name runs to the edge instead (4477aqh).
 */
@Composable
private fun PillLine(text: String, style: TextStyle, color: Color) {
    val measurer = rememberTextMeasurer()
    var toEdge by remember(text, style.fontSize) { mutableStateOf(false) }
    Text(
        text,
        style = style,
        color = color,
        maxLines = 1,
        softWrap = false,
        overflow = if (toEdge) TextOverflow.Clip else TextOverflow.Ellipsis,
        onTextLayout = { laid ->
            val signs = java.text.BreakIterator.getCharacterInstance().apply { setText(text) }
            val first = signs.next()
            val room = laid.layoutInput.constraints.maxWidth
            val narrow = first in 1 until text.length &&
                measurer.measure(text, style, softWrap = false, maxLines = 1).size.width > room &&
                measurer.measure(text.substring(0, first) + "…", style, softWrap = false, maxLines = 1).size.width > room
            if (narrow != toEdge) toEdge = narrow
        },
    )
}

/** A birthday: the soft tint of its colour (pink when it has none), the border in the colour, its name. */
@Composable
internal fun BirthdayPill(bd: JSONObject, paint: DayPaint, text: String = bd.optString("name")) {
    val colors = Aregoland.colors
    val p = remember(bd) { paint.of(bd.member("color")?.takeUnless { it == "" } ?: "pink") }
    val (ground, edge, ink) = when (p) {
        is DayPaint.Paint.Tone -> {
            val (glyph, soft) = colors.tone(toneOf(p.tone))
            Triple(soft, glyph.copy(alpha = 0.3f), glyph)
        }
        is DayPaint.Paint.Free -> Triple(Color(0xFF000000.toInt() or p.rgb).copy(alpha = 0.3f), Color(0xFF000000.toInt() or p.rgb), colors.text)
    }
    // A contact's birthday opens the contact, where it is changed (3300f); one entered by hand the page that lists it (4477ahf).
    val contact = (bd.member("contactId") as? String)?.takeIf { it.isNotEmpty() && bd.optString("id").startsWith(CONTACT_BIRTHDAY) }
    val open = LocalOpenContact.current
    val list = LocalOpenBirthdays.current
    val go: (() -> Unit)? = if (contact != null && open != null) ({ open(contact) }) else list
    val tap = if (go != null) Modifier.clickable(role = Role.Button, onClick = go) else Modifier
    // A node of its own: the spoken date of the month's cell replaces every text merged into it (7088).
    Box(
        tap.semantics(mergeDescendants = true) {}.fillMaxWidth().heightIn(min = ONE_LINE_H).background(ground, RoundedCornerShape(4.dp)).border(1.dp, edge, RoundedCornerShape(4.dp)).padding(horizontal = 4.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        PillLine(text, pillStyle(), ink)
    }
}

/** An appointment, a task or a cancelled appointment's Nachklang in the cell. */
@Composable
internal fun EntryPill(
    entry: DayEntry,
    shape: PillShape?,
    childNames: Map<String, String>,
    paint: DayPaint,
    corner: androidx.compose.ui.graphics.Shape = RoundedCornerShape(4.dp),
) {
    val colors = Aregoland.colors
    val ev = entry.event
    val title = ev.optString("title")
    val withdrawal = ev.member("withdrawal") as? String
    val tap = openTap(entry)
    if (withdrawal != null) {
        val spoken = label(
            if (withdrawal == "not-delivered") R.string.calendar__withdrawnPillNotDelivered else R.string.calendar__withdrawnPillInDelivery,
            title,
        )
        Row(
            tap.fillMaxWidth().heightIn(min = ONE_LINE_H).background(colors.surface2, corner).padding(horizontal = 4.dp).semantics(mergeDescendants = true) { contentDescription = spoken },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Glyph(if (withdrawal == "in-delivery") R.drawable.ic_clock else R.drawable.ic_x, null, tint = colors.textMuted, size = glyphSize(10.sp))
            PillLine(title, pillStyle().copy(textDecoration = TextDecoration.LineThrough), colors.text)
        }
        return
    }
    val p = remember(ev) { paint.of(ev.member("color")) }
    val (ground, ink) = when (p) {
        is DayPaint.Paint.Tone -> colors.solid(toneOf(p.tone)) to Color.White
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb) to (if (p.whiteInk) Color.White else Color.Black)
    }
    val roomTask = entry.source == DaySource.ROOM_TASK
    val childTask = entry.source == DaySource.CHILD_TASK
    val time = ev.optString("startTime")
    if (shape != null && (shape.lines > 1 || shape.time != TimePlace.NONE)) {
        val nameLines = if (shape.time == TimePlace.ABOVE) shape.lines - 1 else shape.lines
        Column(tap.semantics(mergeDescendants = true) {}.fillMaxWidth().background(ground, corner).padding(horizontal = 4.dp, vertical = 2.dp)) {
            if (shape.time == TimePlace.ABOVE) {
                Text(time, style = pillStyle().let { it.copy(fontSize = it.fontSize * shape.timeScale) }, color = ink.copy(alpha = 0.8f), maxLines = 1, softWrap = false)
            }
            Row(verticalAlignment = Alignment.Top) {
                if (roomTask) LineGlyph(R.drawable.ic_clipboard_check, 10.sp, pillStyle(), ink.copy(alpha = 0.9f), modifier = Modifier.padding(end = 4.dp))
                val line = if (shape.time == TimePlace.BEFORE) "$time $title" else title
                if (nameLines > 1) {
                    Text(line, style = pillStyle(), color = ink, maxLines = nameLines, overflow = TextOverflow.Ellipsis)
                } else {
                    PillLine(line, pillStyle(), ink)
                }
            }
        }
        return
    }
    val childName = if (childTask) childNames[ev.optString("id")].orEmpty() else ""
    val spoken = when {
        childTask -> label(R.string.calendar__roomTaskChildTitle, childName, title)
        else -> title
    }
    Row(
        tap
            .fillMaxWidth()
            .heightIn(min = ONE_LINE_H)
            .background(ground, corner)
            .padding(horizontal = 4.dp)
            .semantics(mergeDescendants = true) { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (roomTask || childTask) Glyph(R.drawable.ic_clipboard_check, null, tint = ink.copy(alpha = 0.9f), size = glyphSize(10.sp))
        if (childTask) ChildMark(childName)
        PillLine(title, pillStyle(), ink)
    }
}

/**
 * Where a tap on an entry leads (`openDetail`): an appointment of the person,
 * a house or an invitation opens its card (4477hc), a Nachklang its card
 * (4477jk), a house's task the house on its tasks (4477acy).
 */
internal val LocalOpenEntry = androidx.compose.runtime.staticCompositionLocalOf<((DayEntry) -> Unit)?> { null }

/** Opens a contact — from a birthday that stands on one (4477jk). */
internal val LocalOpenContact = androidx.compose.runtime.staticCompositionLocalOf<((String) -> Unit)?> { null }

/** Opens the settings that list the birthdays entered by hand (`openBirthday`, 4477ahf). */
internal val LocalOpenBirthdays = androidx.compose.runtime.staticCompositionLocalOf<(() -> Unit)?> { null }

/** 4477jt: opens „Neuer Termin" at a day (`YYYY-MM-DD`) and a start time (`HH:mm`). */
internal val LocalNewAt = androidx.compose.runtime.staticCompositionLocalOf<((String, String?) -> Unit)?> { null }

/** Moves an own appointment (5.35): the entry, the day its piece stands on, the day and the minute it goes to. */
internal val LocalMoveEntry = androidx.compose.runtime.staticCompositionLocalOf<((DayEntry, String, String, Int) -> Unit)?> { null }

/** The moved occurrence across a turn of the phone; nothing saved = none. */
private val DraggedSaver = androidx.compose.runtime.saveable.listSaver<Dragged?, String>(
    save = { if (it == null) emptyList() else listOf(it.id, it.instanceDate, it.date, it.startTime) },
    restore = { l -> if (l.isEmpty()) null else Dragged(l[0], l[1], l[2], l[3], asks = true) },
)

/** How the id of a contact's birthday starts — the web's `CONTACT_BIRTHDAY_PREFIX`, a twin of the core's. */
private const val CONTACT_BIRTHDAY = "contact-"

/** The tap of an entry, read as a button. */
@Composable
internal fun openTap(entry: DayEntry): Modifier {
    val open = LocalOpenEntry.current
    return if (open != null) Modifier.clickable(role = Role.Button) { open(entry) } else Modifier
}

/** The child's mark on its task (`ChildAvatarPill`): the first letter of its name in a small circle. */
@Composable
private fun ChildMark(name: String) {
    Box(
        Modifier.sizeIn(minWidth = 12.dp, minHeight = 12.dp).background(Color.White.copy(alpha = 0.3f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(name.take(1).uppercase(), style = TextStyle(fontSize = 8.sp, lineHeight = 10.sp, fontWeight = FontWeight.Bold), color = Color.White, maxLines = 1)
    }
}

/* ----------------------------------------------------- the cell's fall-back ladder */

/** Where a pill's start time stands. */
internal enum class TimePlace { NONE, ABOVE, BEFORE }

/** How a pill is drawn: its lines and its time; [timeScale] below 1 = the time smaller than the name, to stand whole. */
internal data class PillShape(val lines: Int, val time: TimePlace, val timeScale: Float = 1f)

/** A cell's room in dp, from its measured size, and the web's budgets (5.1 `slotsFit`, `slotsWithOverflow`). */
private data class MonthMetrics(val available: Float, val textW: Float, val lineH: Float, val eventH: Float, val slotsFit: Int, val slotsWithOverflow: Int) {
    companion object {
        /** The least height of a row: the day's number, one entry in one line, „+N weitere", the gaps and the cell's padding. */
        fun leastRow(d: androidx.compose.ui.unit.Density): Dp = with(d) {
            val texts = 20.sp.toDp() + 12.sp.toDp() + 14.sp.toDp()
            // 1 dp for what the single heights are rounded up by.
            texts + 2.dp + (PILL_GAP + 4.dp) + PILL_GAP + CELL_PAD * 2 + 1.dp
        }

        fun of(d: androidx.compose.ui.unit.Density, width: Dp, height: Dp): MonthMetrics = with(d) {
            val lineH = 12.sp.toDp().value
            val eventH = lineH + 4f + PILL_GAP.value
            val dateH = 20.sp.toDp().value + 2f
            val overflowH = PILL_GAP.value + 14.sp.toDp().value
            val available = height.value - dateH
            val textW = width.value - 8f
            MonthMetrics(
                available = available,
                textW = textW,
                lineH = lineH,
                eventH = eventH,
                slotsFit = if (available <= 0) 0 else maxOf(0, (available / eventH).toInt()),
                slotsWithOverflow = if (available <= 0) 0 else maxOf(0, ((available - overflowH) / eventH).toInt()),
            )
        }
    }
}

/**
 * `planMonthCell` (calendar-pill-layout.ts, 4927): from three name lines down
 * to one, whether every pill of the cell fits with its start time — above
 * the name in a narrow cell, before it in a wide one; birthdays,
 * cancelled ones and a child's task stay one line. Null = the cell falls back
 * to one line each. The lines are measured in the pill's own font.
 */
private fun planCell(
    entries: List<DayEntry>,
    birthdays: Int,
    m: MonthMetrics,
    measurer: TextMeasurer,
    style: TextStyle,
    density: androidx.compose.ui.unit.Density,
): List<PillShape>? {
    if (m.available <= 0 || m.textW <= 0) return null
    val widthPx = with(density) { m.textW.dp.roundToPx() }.coerceAtLeast(1)
    val wide = m.textW >= WIDE_CELL_W
    val timeW = with(density) { measurer.measure("00:00 ", style).size.width.toDp().value }
    // At a large system font the time alone is wider than a narrow cell: drawn smaller, never cut (4477apo).
    val clockPx = measurer.measure("00:00", style).size.width
    val timeScale = if (clockPx > widthPx) widthPx.toFloat() / (clockPx + 1) else 1f
    fun lines(text: String, indent: Float): Int {
        val s = if (indent > 0) style.copy(textIndent = TextIndent(firstLine = with(density) { indent.dp.toSp() })) else style
        return measurer.measure(text, s, constraints = Constraints(maxWidth = widthPx)).lineCount
    }
    val measured = entries.map { e ->
        val ev = e.event
        val oneLine = ev.member("withdrawal") != null || e.source == DaySource.CHILD_TASK
        val icon = if (e.source == DaySource.ROOM_TASK) 14f else 0f
        val timed = ev.optString("duration") != "allday"
        Triple(oneLine, timed, if (oneLine) 1 else lines(ev.optString("title"), (if (timed && wide) timeW else 0f) + icon))
    }
    for (max in NAME_LINES_MAX downTo 1) {
        val shapes = measured.map { (oneLine, timed, natural) ->
            when {
                oneLine -> PillShape(1, TimePlace.NONE)
                timed && wide -> PillShape(minOf(max, natural), TimePlace.BEFORE)
                timed -> PillShape(1 + minOf(max, natural), TimePlace.ABOVE, timeScale)
                else -> PillShape(minOf(max, natural), TimePlace.NONE)
            }
        }
        val height = birthdays * m.eventH + shapes.sumOf { (it.lines * m.lineH + 4f + PILL_GAP.value).toDouble() }.toFloat()
        if (height <= m.available && shapes.any { it.lines > 1 || it.time != TimePlace.NONE }) return shapes
    }
    return null
}

/* ------------------------------------------------------------- dates (the device's clock) */

/**
 * The cell order (`sortMonthCellEvents`): one entry per appointment and day,
 * timed ones by start time, all-day last in the order they came.
 */
private fun sortCell(list: List<DayEntry>): List<DayEntry> {
    val seen = HashSet<String>()
    val once = list.filter { seen.add(it.event.optString("id")) }
    return once.withIndex().sortedWith { a, b ->
        val aAll = a.value.event.optString("duration") == "allday"
        val bAll = b.value.event.optString("duration") == "allday"
        when {
            aAll != bAll -> if (aAll) 1 else -1
            aAll -> a.index.compareTo(b.index)
            else -> a.value.event.optString("startTime").compareTo(b.value.event.optString("startTime")).takeIf { it != 0 } ?: a.index.compareTo(b.index)
        }
    }.map { it.value }
}

/** A `YYYY-MM-DD` as a calendar at local midnight (years 1..9999 kept). */
internal fun calendarOf(date: String): Calendar {
    val parts = date.split("-").mapNotNull { it.toIntOrNull() }
    return Calendar.getInstance().apply {
        clear()
        set(parts.getOrElse(0) { 2000 }, parts.getOrElse(1) { 1 } - 1, parts.getOrElse(2) { 1 })
    }
}

internal fun dateOf(c: Calendar): String =
    "%04d-%02d-%02d".format(Locale.ROOT, c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))

/** First and last day of the month `YYYY-MM`. */
private fun monthRange(month: String): Pair<String, String> {
    val c = calendarOf("$month-01")
    val first = dateOf(c)
    c.set(Calendar.DAY_OF_MONTH, c.getActualMaximum(Calendar.DAY_OF_MONTH))
    return first to dateOf(c)
}

/** `getMonthGrid`: rows of seven days, Monday first, the cells outside the month null. */
private fun monthGrid(shown: String): List<List<String?>> {
    val c = calendarOf("${shown.take(7)}-01")
    val pad = (c.get(Calendar.DAY_OF_WEEK) + 5) % 7
    val days = c.getActualMaximum(Calendar.DAY_OF_MONTH)
    val cells = ArrayList<String?>()
    repeat(pad) { cells += null }
    for (d in 1..days) {
        c.set(Calendar.DAY_OF_MONTH, d)
        cells += dateOf(c)
    }
    while (cells.size % 7 != 0) cells += null
    return cells.chunked(7)
}

/** One month on (`navigate` in Monat): the same day, held to the last day of a shorter month; years 1..9999. */
internal fun stepMonth(shown: String, dir: Int): String {
    val c = calendarOf(shown)
    val day = c.get(Calendar.DAY_OF_MONTH)
    c.set(Calendar.DAY_OF_MONTH, 1)
    c.add(Calendar.MONTH, dir)
    val year = c.get(Calendar.YEAR)
    if (c.get(Calendar.ERA) == 0 || year < YEAR_FIRST || year > YEAR_LAST) return shown
    c.set(Calendar.DAY_OF_MONTH, minOf(day, c.getActualMaximum(Calendar.DAY_OF_MONTH)))
    return dateOf(c)
}

/** One day on (`navigate` in Tag); years 1..9999. */
private fun stepDay(shown: String, dir: Int): String {
    val c = calendarOf(shown)
    c.add(Calendar.DAY_OF_MONTH, dir)
    val year = c.get(Calendar.YEAR)
    return if (c.get(Calendar.ERA) == 0 || year < YEAR_FIRST || year > YEAR_LAST) shown else dateOf(c)
}

internal fun toneOf(name: String): AccentTone = AccentTone.entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: AccentTone.BLUE

private val MONTH_SKELETONS = listOf("yMMMM", "yyMMMM", "yyMMM")
private const val VIEW_MONTH = "month"
private const val VIEW_WEEK = "week"
private const val VIEW_DAY = "day"
/** The tabs (4111 symbols): Monat · Woche · Tag. */
private val VIEWS = listOf(
    Triple(VIEW_MONTH, R.drawable.ic_calendar, R.string.calendar__month),
    Triple(VIEW_WEEK, R.drawable.ic_columns_3, R.string.calendar__viewWeek),
    Triple(VIEW_DAY, R.drawable.ic_sun, R.string.calendar__viewDay),
)
private val TAB_W = 40.dp
private val CELL_GAP = 4.dp
private val CELL_PAD = 2.dp
/** Above and below the weekday names. */
private val WEEKDAY_PAD = 4.dp
private val PILL_GAP = 2.dp
private val ONE_LINE_H = 16.dp
private val BAR_ARROW = 44.dp
private val BAR_DATE_PAD = 12.dp
private val BAR_TODAY_PAD = 12.dp
private val BAR_GAP = 8.dp
/** A cell from which the start time stands before the name (`MONTH_WIDE_CELL_W`). */
private const val WIDE_CELL_W = 72f
/** Most name lines a pill wraps over (`MONTH_NAME_LINES_MAX`). */
private const val NAME_LINES_MAX = 3
private const val SWIPE_PX = 120f
internal const val YEAR_FIRST = 1
internal const val YEAR_LAST = 9999
