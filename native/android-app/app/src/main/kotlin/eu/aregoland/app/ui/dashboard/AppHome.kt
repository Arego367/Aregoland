package eu.aregoland.app.ui.dashboard

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import eu.aregoland.app.cloud.CloudList
import eu.aregoland.app.dashboard.DashboardTiles
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.help.Diagnostics
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.LoadTimes
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.PublicWishes
import eu.aregoland.app.help.ReportSettings
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.help.SecurityStatus
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.account.ChildLink
import eu.aregoland.app.house.HouseList
import eu.aregoland.app.ui.account.RestoreChoice
import eu.aregoland.app.ui.circle.CircleHost
import eu.aregoland.app.ui.cloud.CloudHost
import eu.aregoland.app.people.MyCode
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.account.AddDevice
import eu.aregoland.app.account.RestoreQuestion
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.app.people.SharedIn
import eu.aregoland.app.settings.AppSettings
import eu.aregoland.app.settings.SettingsFacts
import eu.aregoland.app.ui.KeptPage
import eu.aregoland.app.ui.day.AlltagHost
import eu.aregoland.app.ui.day.CommentAt
import eu.aregoland.app.ui.help.HelpDesk
import eu.aregoland.app.ui.help.HelpHost
import eu.aregoland.app.ui.help.LocalHelpDesk
import eu.aregoland.app.ui.house.HouseHost
import eu.aregoland.app.ui.people.AddContactScreen
import eu.aregoland.app.ui.people.PeopleHost
import eu.aregoland.app.ui.people.PersonChatHost
import eu.aregoland.app.ui.people.PersonDetailHost
import eu.aregoland.app.ui.people.QrHost
import eu.aregoland.app.ui.people.SendToChatHost
import eu.aregoland.app.ui.settings.SettingsHost
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/*
 * The app's places after the first run (card 3, cover 4477f): the start page
 * at the bottom and above it what was opened from it — a module tile, an
 * avatar-menu entry, the weather. Back (the header's arrow and the system's
 * back) takes the top page off; on the start page the system's back leaves
 * the app as usual. The stack is kept over a rotation (rememberSaveable).
 *
 * Until a module's screen is native its place shows the placeholder page
 * (designer order 4477i); a native screen goes into [PlaceView] without
 * touching the stack — Menschen since 4477s, Hilfe since 6097b, Einstellungen
Haus (its list) since
 * 4478a, Kreis (its children) since 4478b. (its month view) since 4477ha, Haus (its list) since
 * 4478a. Each place keeps its own saved state while a place above it
 * stands (a settings page under the QR screen), and drops it when it is left.
 *
 * At the start of the app the stored start screen (cover 6417) is opened
 * above the start page when the gate lets it through.
 */

/** One place above the start page, as a saveable text: `module:<tile id>`, `menu:<entry>`, `weather`, `qr:scan`, `chat:<person id>`, `contact:<person id>`, `comment:<list id>|<message id>`, `house:<id>`, `house-tasks:<id>`, `invite:<code>`. */
sealed interface Place {
    val key: String

    data class Module(val id: String) : Place {
        override val key get() = "module:$id"
    }

    data class Menu(val entry: MenuEntry) : Place {
        override val key get() = "menu:${entry.name}"
    }

    data object Weather : Place {
        override val key get() = "weather"
    }

    /** The QR screen opened on its tab „Scannen" — from „Kontakt hinzufügen" (4477ew). */
    data object QrScan : Place {
        override val key get() = "qr:scan"
    }

    /** The 1:1 chat with [person] — from the small chat of a shared list (4477vq). */
    data class Chat(val person: String) : Place {
        override val key get() = "chat:$person"
    }

    /** The contact detail of [person] — from a birthday in Alltag (4477jk). */
    data class Contact(val person: String) : Place {
        override val key get() = "contact:$person"
    }

    /** Alltag on the comment [message] of the list [list] — from its pill in the 1:1 chat (4477ye); back leads to the chat. */
    data class Comment(val list: String, val message: String) : Place {
        override val key get() = "comment:$list|$message"
    }

    /** The house [id] — from its row in Menschen (4478co), with [tasks] on its tasks, from one of them in Alltag (4477acy); back leads there, not into a list never seen (6050q). */
    data class House(val id: String, val tasks: Boolean = false) : Place {
        override val key get() = if (tasks) "house-tasks:$id" else "house:$id"
    }

    /** The page „Haus" with an invitation read on the QR screen (4478dt). */
    data class Invite(val code: String) : Place {
        override val key get() = "invite:$code"
    }

    companion object {
        /** The place behind a saved key; null for a key no place has (an older app's). */
        fun of(key: String): Place? = when {
            key == "weather" -> Weather
            key == "qr:scan" -> QrScan
            key.startsWith("chat:") -> key.removePrefix("chat:").ifEmpty { null }?.let(::Chat)
            key.startsWith("contact:") -> key.removePrefix("contact:").ifEmpty { null }?.let(::Contact)
            key.startsWith("house:") -> key.removePrefix("house:").ifEmpty { null }?.let(::House)
            key.startsWith("house-tasks:") -> key.removePrefix("house-tasks:").ifEmpty { null }?.let { House(it, tasks = true) }
            key.startsWith("invite:") -> key.removePrefix("invite:").ifEmpty { null }?.let(::Invite)
            key.startsWith("comment:") && '|' in key -> Comment(key.removePrefix("comment:").substringBeforeLast('|'), key.substringAfterLast('|'))
            key.startsWith("module:") -> key.removePrefix("module:").takeIf { it in TILE_NAMES }?.let(::Module)
            key.startsWith("menu:") -> MenuEntry.entries.firstOrNull { it.name == key.removePrefix("menu:") }?.let(::Menu)
            else -> null
        }
    }
}

/** The back stack above the start page: plain rules, so the JVM tests check them without a screen. */
class PlaceStack(keys: List<String> = emptyList()) {
    private val places = keys.mapNotNull(Place::of).toMutableList()

    val top: Place? get() = places.lastOrNull()
    val keys: List<String> get() = places.map { it.key }

    fun open(place: Place) {
        // The same place twice in a row would need two backs to leave it.
        if (places.lastOrNull() != place) places += place
    }

    /** [place] on top, taken out from further down: a page stands in the stack once, so its kept state is one. */
    fun raise(place: Place) {
        places.remove(place)
        places += place
    }

    /** Takes the top page off; false on the start page (the system's back then leaves the app). */
    fun back(): Boolean = places.removeLastOrNull() != null

    /**
     * Drops every module place whose tile the gate no longer shows (a level
     * drop, the world switched off, the last house left) — the web's
     * `isTileReachable` for an open screen. True when something was dropped.
     */
    fun dropUnreachable(shown: (String) -> Boolean): Boolean = places.removeAll { (it is Place.Module && !shown(it.id)) || (it is Place.Comment && !shown("calendar")) || ((it is Place.House || it is Place.Invite) && !shown("community")) }
}

/** How long after the start „Vergangenes" deletes first, and how often it looks for a new day. */
private const val SWEEP_AFTER_MS = 60_000L
private const val SWEEP_LOOK_MS = 10 * 60_000L

@Composable
fun AppHome(
    model: DashboardTiles,
    people: PeopleList? = null,
    tickets: SupportTickets? = null,
    reportsLock: ReportsLock? = null,
    reportSettings: ReportSettings? = null,
    kept: KeptReports? = null,
    manual: Manual? = null,
    diagnostics: Diagnostics? = null,
    security: SecurityStatus? = null,
    myCode: MyCode? = null,
    settings: SettingsFacts? = null,
    redeem: ShortCodeRedeem? = null,
    scan: ScanClassify? = null,
    appSettings: AppSettings? = null,
    day: DayView? = null,
    dayPaint: DayPaint? = null,
    wishes: PublicWishes? = null,
    houses: HouseList? = null,
    family: ChildLink? = null,
    devices: AddDevice? = null,
    restore: RestoreQuestion? = null,
    cloud: CloudList? = null,
    /** 4478ei: a house invitation out of a tapped link; [onInvite] once its page stands. */
    invite: String? = null,
    onInvite: () -> Unit = {},
    /** 7428d: what another app shared; [onShared] once it was sent or cancelled. */
    shared: SharedIn? = null,
    onShared: () -> Unit = {},
) {
    var saved by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val held = rememberSaveableStateHolder()
    val stack = remember { PlaceStack(saved) }
    fun keep() {
        saved = stack.keys
    }

    // A change of level, guardian switch or house may close an open module place.
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(model) {
        val stop = model.subscribe { tick++ }
        onDispose { stop() }
    }
    LaunchedEffect(tick, saved) {
        val inputs = model.gateInputs()
        if (stack.dropUnreachable { model.tileShown(it, inputs) }) keep()
    }

    // 6417: the stored start screen (card 0 / card 3 `start`), once per start of the app — not after a
    // rotation or a language recreate, which keep the stack. Back from it leads to the start page.
    var booted by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(model) {
        if (booted) return@LaunchedEffect
        val tile = withContext(Dispatchers.IO) { model.startTile() }
        if (tile != null && tile in TILE_NAMES && saved.isEmpty()) {
            stack.open(Place.Module(tile))
            keep()
        }
        booted = true
    }

    // „Vergangenes" (5.89): deletes what is older than the person's period, once a
    // minute after the start and then with each new day.
    if (day != null) {
        LaunchedEffect(day) {
            var done = ""
            delay(SWEEP_AFTER_MS)
            while (true) {
                val today = DayView.today()
                // Still waiting for an own device: looked at again with the next round.
                if (today != done && withContext(Dispatchers.Default) { runCatching { day.past.sweepByItself() }.getOrDefault(true) }) done = today
                delay(SWEEP_LOOK_MS)
            }
        }
    }

    // The speed probe (6097ay): the start line once the first screen stands,
    // then each place from its tap to its first frame.
    LaunchedEffect(Unit) {
        withFrameMillis { }
        diagnostics?.let(LoadTimes::finishBoot)
    }
    val topKey = saved.lastOrNull()
    LaunchedEffect(topKey) {
        withFrameMillis { }
        // Whose chat and which comment stay on the device: the recording names only the kind of place.
        val named = topKey?.let { if (it.startsWith("chat:") || it.startsWith("contact:") || it.startsWith("comment:") || it.startsWith("house:") || it.startsWith("house-tasks:") || it.startsWith("invite:")) it.substringBefore(':') else it }
        LoadTimes.standing(named ?: "dashboard")
    }

    val back = {
        LoadTimes.asked()
        stack.top?.let { held.removeState(it.key) }
        stack.back()
        keep()
    }
    BackHandler(enabled = saved.isNotEmpty(), onBack = back)
    val open = { place: Place ->
        LoadTimes.asked()
        stack.open(place)
        keep()
    }
    val onMenu = { entry: MenuEntry -> open(Place.Menu(entry)) }

    // After the start screen, so the invitation stands over it (support #91). The same link tapped again asks again, wherever its page stands.
    var inviteTurn by rememberSaveable { mutableIntStateOf(0) }
    // Whose turn it is: the page of an older invitation below this one is not asked again when it comes back up.
    var turnOf by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(invite, booted) {
        if (invite == null || !booted) return@LaunchedEffect
        val at = Place.Invite(invite)
        inviteTurn++
        turnOf = at.key
        LoadTimes.asked()
        stack.raise(at)
        keep()
        onInvite()
    }

    when (val top = saved.lastOrNull()?.let(Place::of)) {
        null -> DashboardHome(
            model = model,
            onTile = { open(Place.Module(it)) },
            onMenu = onMenu,
            onWeather = { open(Place.Weather) },
        )
        else -> held.KeptPage(top.key) {
            // Every page may point into the manual (HelpLink.kt, 0.1.34).
            CompositionLocalProvider(LocalHelpDesk provides remember(manual, tickets) { manual?.let { HelpDesk(it, tickets) } }) {
                PlaceView(top, people, tickets, reportsLock, reportSettings, kept, manual, diagnostics, security, myCode, settings, redeem, scan, appSettings, day, dayPaint, wishes, houses, family, devices, if (top.key == turnOf) inviteTurn else 0, cloud, onBack = back, onMenu = onMenu, onOpen = open)
            }
        }
    }
    // 7428d: „An wen senden?" over whatever stands there; the chosen chat opens with the files in it.
    if (shared != null && booted && people != null) {
        key(shared) {
            SendToChatHost(people, shared, onSent = { who ->
                LoadTimes.asked()
                stack.raise(Place.Chat(who))
                keep()
                onShared()
            }, onCancel = onShared)
        }
    }
    // 869: over whatever stands there, until it is answered.
    restore?.let { RestoreChoice(it) }
}

/** What stands on a place: Menschen's native screen (4477s), Hilfe (6097b), the QR screen (4477dm), Einstellungen (4477el), Alltag (4477ha), else the placeholder page. */
@Composable
private fun PlaceView(
    place: Place,
    people: PeopleList?,
    tickets: SupportTickets?,
    reportsLock: ReportsLock?,
    reportSettings: ReportSettings?,
    kept: KeptReports?,
    manual: Manual?,
    diagnostics: Diagnostics?,
    security: SecurityStatus?,
    myCode: MyCode?,
    settings: SettingsFacts?,
    redeem: ShortCodeRedeem?,
    scan: ScanClassify?,
    appSettings: AppSettings?,
    day: DayView?,
    dayPaint: DayPaint?,
    wishes: PublicWishes?,
    houses: HouseList?,
    family: ChildLink?,
    devices: AddDevice?,
    inviteTurn: Int,
    cloud: CloudList?,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onOpen: (Place) -> Unit,
) {
    // 4477dm/4477ew: „QR-Code" shows my own code where I may show it and the scanner; below that age the scanner alone.
    val scanner = if (scan != null && redeem != null) scan to redeem else null
    if ((place == Place.Menu(MenuEntry.QR_CODE) || place == Place.QrScan) && myCode != null) {
        val showOwn = remember(myCode) { myCode.mayShow() }
        if (showOwn || scanner != null) {
            QrHost(myCode, showOwn, scanner, devices, startOnScan = place == Place.QrScan, onBack = onBack, onMenu = onMenu, onInvite = houses?.let { { code: String -> onOpen(Place.Invite(code)) } })
            return
        }
    }
    // 4477ye: a discussion's pill in a chat leads to its comment in Alltag.
    val onTask = { task: String, message: String -> onOpen(Place.Comment(task, message)) }
    if (place == Place.Module("menschen") && people != null) {
        PeopleHost(people, onBack, onMenu, onTask, onHouse = { onOpen(Place.House(it)) })
        return
    }
    if ((place == Place.Module("calendar") || place is Place.Comment) && day != null && dayPaint != null) {
        AlltagHost(day, dayPaint, onBack, onMenu, onChat = { onOpen(Place.Chat(it)) }, onContact = { onOpen(Place.Contact(it)) }, tasks = houses?.tasks, onHouse = { onOpen(Place.House(it, tasks = true)) }, focus = (place as? Place.Comment)?.let { CommentAt(it.list, it.message) })
        return
    }
    if (place == Place.Module("community") && houses != null) {
        HouseHost(houses, onBack, onMenu)
        return
    }
    if (place is Place.House && houses != null) {
        HouseHost(houses, onBack, onMenu, entered = place.id, onTasks = place.tasks)
        return
    }
    if (place is Place.Invite && houses != null) {
        HouseHost(houses, onBack, onMenu, invite = place.code, inviteTurn = inviteTurn)
        return
    }
    if (place == Place.Module("kreis") && family != null) {
        CircleHost(family, onBack, onMenu)
        return
    }
    if (place == Place.Module("cloud") && cloud != null) {
        CloudHost(cloud, onBack, onMenu)
        return
    }
    if (place is Place.Chat && people != null) {
        PersonChatHost(people, place.person, onBack, onMenu, onTask)
        return
    }
    if (place is Place.Contact && people != null) {
        PersonDetailHost(people, place.person, onBack, onMenu)
        return
    }
    if (place == Place.Menu(MenuEntry.SETTINGS) && settings != null) {
        SettingsHost(settings, appSettings, day, dayPaint, onBack, onMenu) { back ->
            // 4477eb: „Kontakt hinzufügen"; its scan button opens the QR screen on „Scannen" (4477ew).
            if (redeem != null) AddContactScreen(redeem, myCode, back, onMenu, onScan = { onOpen(Place.QrScan) })
        }
        return
    }
    if (place == Place.Menu(MenuEntry.HELP)) {
        HelpHost(onBack, onMenu, tickets, lock = reportsLock, reportSettings = reportSettings, kept = kept, manual = manual, diagnostics = diagnostics, security = security, wishes = wishes)
        return
    }
    val page = when (place) {
        is Place.Module -> placeholderFor(place.id)
        is Place.Menu -> placeholderFor(place.entry)
        Place.Weather -> weatherPlaceholder()
        Place.QrScan -> placeholderFor(MenuEntry.QR_CODE)
        is Place.Chat, is Place.Contact -> placeholderFor("menschen")
        is Place.Comment -> placeholderFor("calendar")
        is Place.House, is Place.Invite -> placeholderFor("community")
    }
    ModulePlaceholderScreen(page, onBack, onMenu)
}
