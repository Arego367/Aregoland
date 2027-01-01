@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.help

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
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
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.Diagnostics
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.PublicWishes
import eu.aregoland.app.help.ReportSettings
import eu.aregoland.app.help.SecurityStatus
import eu.aregoland.app.help.ReportsLock
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuAction
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPageScreen
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.start.ContactCard
import eu.aregoland.app.ui.start.EmergencyContacts
import eu.aregoland.app.ui.start.openOutside
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * Hilfe (card 2 2.3, cover 6097b) — the web's HelpScreen in variant C of the
 * designer's Hilfe-Fenster-3295, drawn with the Native-Bausteine pieces: the
 * 0.1.1 header (back, „Hilfe", the avatar menu), the help card „Wie können
 * wir helfen?" with „Neues Anliegen", then the groups „Selbst nachsehen",
 * „Für den Support", „Rechtliches" as 0.1.6 cards of 0.1.14 rows (soft glyph
 * tile, grey second line), „Notfall" in a card of its own at the bottom.
 *
 * Native so far: Datenschutz and Nutzungsbedingungen (the legal pages of
 * 4476ao) and Notfall (the emergency contacts of the start screen). Every
 * other row opens the placeholder page (designer order 4477i) until its own
 * step of 6097 swaps it in — Neues Anliegen since 6097d; Bedienung, Sicherheit,
 * Diagnose and Lizenzen (6097g; the Lizenzen page LicencesScreen.kt, 6097be). „Meine Anliegen" (6097c, SupportScreens.kt)
 * stands only when this device holds a request; the manual search in the help
 * card comes with 6097g.
 */

/** A page under Hilfe. */
enum class HelpPage(@StringRes val title: Int, @DrawableRes val glyph: Int) {
    MENU(R.string.help__title, R.drawable.ic_circle_help),
    NEW_REQUEST(R.string.help__newRequest, R.drawable.ic_plus),
    USAGE(R.string.help__usage, R.drawable.ic_book_open),
    SECURITY_FAQ(R.string.help__securityFaq, R.drawable.ic_shield),
    DIAGNOSTICS(R.string.help__diagnostics, R.drawable.ic_activity),
    PRIVACY(R.string.help__privacy, R.drawable.ic_file_text),
    TERMS(R.string.help__terms, R.drawable.ic_scroll_text),
    LICENCES(R.string.help__licences, R.drawable.ic_scale),
    EMERGENCY(R.string.help__emergency, R.drawable.ic_phone),
    REQUESTS(R.string.help__myRequests, R.drawable.ic_circle_help),
    THREAD(R.string.help__myRequests, R.drawable.ic_circle_help),
    MORE_GATE(R.string.help__moreRequests, R.drawable.ic_lock),
    MORE(R.string.help__moreRequests, R.drawable.ic_flag),
    KEPT(R.string.help__reportViewTitle, R.drawable.ic_flag),
    REPORT_SETTINGS(R.string.chat__report__settings, R.drawable.ic_settings),
    WISHES(R.string.publicWishes__title, R.drawable.ic_lightbulb),
}

/**
 * Hilfe with its pages. [start] is the page it was entered on: a page entered
 * straight (not from the menu) leaves Hilfe with its back, one step (6050p);
 * once the menu was shown, back from a page goes to the menu. A thread and
 * „Neues Anliegen" go back to the page they were opened from (the list or
 * the thread). [tickets] is null where the app has no core (the gallery):
 * then „Meine Anliegen" stays out, as on a device without a request.
 * [lock] stands in front of „Meine Meldungen" (6097e, MoreRequestsScreen.kt);
 * [reportSettings] is „Einstellungen fürs Melden" under it (6097m); [kept]
 * the reports kept on this device (6097o; they never go to us, 6137);
 * [manual] is the Bedienungsanleitung behind its row (6097g, ManualScreen.kt);
 * [diagnostics] the core's probes behind „Diagnose" (6097am, DiagnosticsScreen.kt);
 * [security] the status block on „Sicherheit & Datenschutz" (6097at, SecurityStatus.kt);
 * [wishes] the wishes for Aregoland behind „Mitreden" (7240, WishesScreens.kt).
 */
@Composable
fun HelpHost(
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    tickets: SupportTickets? = null,
    start: HelpPage = HelpPage.MENU,
    startThread: String? = null,
    lock: ReportsLock? = null,
    reportSettings: ReportSettings? = null,
    kept: KeptReports? = null,
    manual: Manual? = null,
    diagnostics: Diagnostics? = null,
    security: SecurityStatus? = null,
    wishes: PublicWishes? = null,
) {
    var page by rememberSaveable { mutableStateOf(start) }
    var enteredDirect by rememberSaveable { mutableStateOf(start != HelpPage.MENU) }
    var thread by rememberSaveable { mutableStateOf(startThread) }
    var threadFrom by rememberSaveable { mutableStateOf(HelpPage.MENU) }
    var requestFrom by rememberSaveable { mutableStateOf(HelpPage.MENU) }
    // The thread opened by its own send shows the arrival sentence.
    var justSent by rememberSaveable { mutableStateOf(false) }
    var report by rememberSaveable { mutableStateOf<String?>(null) }
    // A chapter opened from the Help card or the hints of „Neues Anliegen", with the search word it was found by.
    var chapter by rememberSaveable { mutableStateOf<String?>(null) }
    var chapterQuery by rememberSaveable { mutableStateOf<String?>(null) }
    val pageBack: () -> Unit = {
        if (enteredDirect) {
            onBack()
        } else {
            page = HelpPage.MENU
        }
    }
    val open: (HelpPage) -> Unit = { next ->
        enteredDirect = false
        if (next == HelpPage.NEW_REQUEST) requestFrom = page
        if (next == HelpPage.USAGE) {
            chapter = null
            chapterQuery = null
        }
        page = next
    }
    val openChapter: (String, String?) -> Unit = { file, query ->
        enteredDirect = false
        chapter = file
        chapterQuery = query
        page = HelpPage.USAGE
    }
    val openThread: (String) -> Unit = { id ->
        justSent = false
        threadFrom = page
        thread = id
        page = HelpPage.THREAD
    }
    val backTo: (HelpPage) -> Unit = { to ->
        if (to == HelpPage.MENU) {
            pageBack()
        } else {
            page = to
        }
    }
    // The avatar menu's „Hilfe" on a Hilfe page leads to the menu, as on the web.
    val menu: (MenuEntry) -> Unit = { entry -> if (entry == MenuEntry.HELP) open(HelpPage.MENU) else onMenu(entry) }

    // Hilfe opened: the waiting answers are fetched (the web does it at login and at every knock).
    if (tickets != null) {
        LaunchedEffect(tickets) { withContext(Dispatchers.IO) { runCatching { tickets.fetchAnswers() } } }
    }

    when (page) {
        HelpPage.MENU -> HelpMenuScreen(onBack, menu, open, tickets, openThread, kept, manual, openChapter, wishes)
        HelpPage.MORE_GATE -> if (tickets != null && lock != null) {
            BackHandler(onBack = pageBack)
            MoreRequestsGate(lock, onOpen = { page = HelpPage.MORE }, onCancel = pageBack)
        } else {
            LaunchedEffect(Unit) { page = HelpPage.MENU }
        }
        // Back from the list leads to the menu, never into the lock again.
        HelpPage.MORE -> if (tickets != null) {
            BackHandler(onBack = pageBack)
            MoreRequestsScreen(
                kept,
                pageBack,
                menu,
                onOpen = { id ->
                    report = id
                    page = HelpPage.KEPT
                },
                onSettings = if (reportSettings != null && lock != null) ({ page = HelpPage.REPORT_SETTINGS }) else null,
            )
        } else {
            LaunchedEffect(Unit) { page = HelpPage.MENU }
        }
        HelpPage.REPORT_SETTINGS -> if (reportSettings != null && lock != null) {
            val back = { page = HelpPage.MORE }
            BackHandler(onBack = back)
            ReportSettingsScreen(reportSettings, lock, back, menu, onNewRequest = { open(HelpPage.NEW_REQUEST) })
        } else {
            LaunchedEffect(Unit) { page = HelpPage.MENU }
        }
        HelpPage.KEPT -> {
            val id = report
            if (kept != null && id != null) {
                val back = { page = HelpPage.MORE }
                BackHandler(onBack = back)
                KeptReportScreen(kept, tickets, id, back, menu)
            } else {
                LaunchedEffect(Unit) { page = HelpPage.MENU }
            }
        }
        HelpPage.WISHES -> if (wishes != null) {
            BackHandler(onBack = pageBack)
            WishesHost(wishes, pageBack, menu)
        } else {
            LaunchedEffect(Unit) { page = HelpPage.MENU }
        }
        HelpPage.PRIVACY -> LegalPageScreen(LegalPages.Which.PRIVACY, onBack = pageBack)
        HelpPage.TERMS -> LegalPageScreen(LegalPages.Which.TERMS, onBack = pageBack)
        HelpPage.EMERGENCY -> {
            BackHandler(onBack = pageBack)
            EmergencyScreen(pageBack, menu)
        }
        HelpPage.REQUESTS -> if (tickets != null) {
            BackHandler(onBack = pageBack)
            RequestsScreen(tickets, pageBack, menu, openThread)
        } else {
            LaunchedEffect(Unit) { page = HelpPage.MENU }
        }
        HelpPage.THREAD -> {
            val id = thread
            if (tickets != null && id != null) {
                val back = { backTo(threadFrom) }
                BackHandler(onBack = back)
                ThreadScreen(tickets, id, back, menu, onNewRequest = { open(HelpPage.NEW_REQUEST) }, justSent = justSent)
            } else {
                LaunchedEffect(Unit) { page = HelpPage.MENU }
            }
        }
        HelpPage.NEW_REQUEST -> {
            val back = { backTo(requestFrom) }
            BackHandler(onBack = back)
            if (tickets != null) {
                // After a send the new request's thread opens; its back leads to the menu (the field is gone).
                NewRequestScreen(tickets, back, menu, onSent = { ticket ->
                    threadFrom = HelpPage.MENU
                    thread = ticket
                    justSent = true
                    page = HelpPage.THREAD
                }, manual = manual, onOpenChapter = { file -> openChapter(file, null) })
            } else {
                ModulePlaceholderScreen(PlaceholderPage(label(page.title), page.glyph, tone = null), back, menu)
            }
        }
        HelpPage.DIAGNOSTICS -> {
            BackHandler(onBack = pageBack)
            if (diagnostics != null) {
                DiagnosticsScreen(diagnostics, pageBack, menu)
            } else {
                ModulePlaceholderScreen(PlaceholderPage(label(page.title), page.glyph, tone = null), pageBack, menu)
            }
        }
        HelpPage.LICENCES -> {
            BackHandler(onBack = pageBack)
            LicencesScreen(pageBack, menu)
        }
        HelpPage.SECURITY_FAQ -> {
            BackHandler(onBack = pageBack)
            SecurityFaqScreen(pageBack, menu, security)
        }
        HelpPage.USAGE -> {
            BackHandler(onBack = pageBack)
            if (manual != null) {
                ManualScreen(
                    manual,
                    pageBack,
                    menu,
                    tickets,
                    onNewRequest = { open(HelpPage.NEW_REQUEST) },
                    startChapter = chapter,
                    startQuery = chapterQuery,
                )
            } else {
                ModulePlaceholderScreen(PlaceholderPage(label(page.title), page.glyph, tone = null), pageBack, menu)
            }
        }
        else -> {
            BackHandler(onBack = pageBack)
            ModulePlaceholderScreen(PlaceholderPage(label(page.title), page.glyph, tone = null), pageBack, menu)
        }
    }
}

/** The menu (HelpScreen.tsx, variant C). */
@Composable
fun HelpMenuScreen(
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    open: (HelpPage) -> Unit,
    tickets: SupportTickets? = null,
    openThread: (String) -> Unit = {},
    kept: KeptReports? = null,
    manual: Manual? = null,
    openChapter: (String, String?) -> Unit = { _, _ -> },
    wishes: PublicWishes? = null,
) {
    val c = Aregoland.colors
    HelpPageFrame(label(R.string.help__title), onBack, onMenu) {
        HelpCard(manual, tickets, openChapter, onNewRequest = { open(HelpPage.NEW_REQUEST) })
        tickets?.let { MyRequestsGroup(it, openThread, onAll = { open(HelpPage.REQUESTS) }, onMore = { open(HelpPage.MORE_GATE) }, kept = kept) }

        MenuGroup(R.string.help__groupSelf) {
            MenuRow(HelpPage.USAGE, c.accent to c.accentSoft, R.string.help__usageSub, open)
            MenuRow(HelpPage.SECURITY_FAQ, c.warning to c.warningSoft, R.string.help__securityFaqSub, open)
        }
        wishes?.let { HaveYourSayGroup(it) { open(HelpPage.WISHES) } }
        MenuGroup(R.string.help__groupSupport) {
            MenuRow(HelpPage.DIAGNOSTICS, c.warning to c.warningSoft, R.string.help__diagnosticsSub, open)
        }
        MenuGroup(R.string.help__groupLegal) {
            MenuRow(HelpPage.PRIVACY, c.tone(AccentTone.GREEN), null, open)
            MenuRow(HelpPage.TERMS, c.tone(AccentTone.CYAN), null, open)
            MenuRow(HelpPage.LICENCES, c.tone(AccentTone.INDIGO), null, open)
        }
        MenuCard {
            MenuRow(HelpPage.EMERGENCY, c.danger to c.dangerSoft, R.string.help__emergencySub, open)
        }
    }
}

/** A Hilfe page's frame: the 0.1.1 header and a scrolling column of at most 512 dp. */
@Composable
internal fun HelpPageFrame(title: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, scroll: ScrollState = rememberScrollState(), onSeen: (Rect) -> Unit = {}, content: @Composable () -> Unit) {
    PageFrame(title, onBack, onMenu) { inner ->
        Box(
            Modifier.fillMaxSize().padding(inner).onGloballyPositioned { onSeen(it.boundsInWindow()) }.verticalScroll(scroll),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) { content() }
        }
    }
}

/** The same header over a page that scrolls by itself; [bottom] stays in sight under it, [gear] leads to the page's settings. */
@Composable
internal fun PageFrame(title: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, gear: MenuAction? = null, bottom: @Composable () -> Unit = {}, page: @Composable (PaddingValues) -> Unit) {
    val c = Aregoland.colors
    Scaffold(
        containerColor = c.background,
        topBar = {
            PageTop(
                title = { BarTitle(title) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = {
                    if (gear != null) IconButton(onClick = gear.run) { Glyph(gear.glyph, label(gear.label)) }
                    AvatarMenu(onMenu)
                },
            )
        },
        bottomBar = bottom,
        content = page,
    )
}

/**
 * „Wie können wir helfen?" (6097ap, the web's HelpCard): the line, the
 * manual's search — from two characters the three best chapters (title first,
 * [Manual.ranked]), a tap opens the chapter with the word, „Hast du gefunden"
 * under the hits, „Nichts gefunden" without one — and „Neues Anliegen".
 * Without a [manual] (the gallery) the search stays out.
 */
@Composable
private fun HelpCard(
    manual: Manual?,
    tickets: SupportTickets?,
    openChapter: (String, String?) -> Unit,
    onNewRequest: () -> Unit,
) {
    val c = Aregoland.colors
    var query by rememberSaveable { mutableStateOf("") }
    val searching = query.trim().length > 1
    var chapters by remember(manual) { mutableStateOf<List<Manual.Chapter>?>(null) }
    if (manual != null && searching) {
        LaunchedEffect(manual) {
            if (chapters == null) {
                chapters = withContext(Dispatchers.Default) { runCatching { manual.chapters().map(manual::readable) }.getOrDefault(emptyList()) }
            }
        }
    }
    val list = chapters
    val hits = remember(list, query) { if (list != null && searching) Manual.ranked(list, query).take(MENU_HITS) else emptyList() }
    MenuCard {
        Column(Modifier.padding(16.dp)) {
            Text(
                label(R.string.help__helpCardTitle),
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                label(R.string.help__helpCardLine),
                Modifier.padding(top = 4.dp, bottom = 12.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
            )
            if (manual != null) {
                ManualSearchField(query) { query = it }
                Column(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                    if (searching && hits.isNotEmpty()) {
                        Column(Modifier.padding(top = 8.dp)) {
                            for (h in hits) {
                                Row(
                                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                        .clickable(role = Role.Button) { openChapter(h.file, query.trim()) },
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Glyph(R.drawable.ic_book_open, contentDescription = null, tint = c.accent, size = 16.dp)
                                    Spacer(Modifier.size(8.dp))
                                    Text(h.title, color = c.accent, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        // Did the hits help? Asked anew for every search word (FoundFeedback keys on it).
                        if (tickets != null) FoundFeedback(tickets, null, query.trim(), onNewRequest)
                    }
                    if (searching && hits.isEmpty() && list != null) {
                        Text(
                            label(R.string.help__helpCardNothing),
                            Modifier.padding(top = 8.dp),
                            style = MaterialTheme.typography.bodyMedium,
                            color = c.textMuted,
                        )
                    }
                }
            }
            Button(onClick = onNewRequest, Modifier.fillMaxWidth().padding(top = if (manual != null) 12.dp else 0.dp).heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_plus, contentDescription = null, size = 18.dp)
                Spacer(Modifier.size(8.dp))
                Text(label(R.string.help__newRequest))
            }
        }
    }
}

/** The Help card shows this many hits (the web's MENU_HITS). */
private const val MENU_HITS = 3

/** A group: its heading above, its rows in one card (the settings screen's look). */
@Composable
internal fun MenuGroup(@StringRes title: Int, rows: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            label(title).uppercase(),
            Modifier.padding(horizontal = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = Aregoland.colors.textMuted,
        )
        MenuCard(rows)
    }
}

/** A card of the settings and help pages, bordered like a form's group (Vision rule 176; the web's SettingsCard). */
@Composable
internal fun MenuCard(content: @Composable () -> Unit) {
    Card(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Aregoland.colors.surface),
        border = BorderStroke(1.dp, Aregoland.colors.line),
        modifier = Modifier.fillMaxWidth(),
    ) { Column { content() } }
}

/** One row: the page's glyph on its soft tile, its name, an optional grey line, the chevron. */
@Composable
private fun MenuRow(page: HelpPage, tone: Pair<Color, Color>, @StringRes sub: Int?, open: (HelpPage) -> Unit) {
    val c = Aregoland.colors
    val (ink, ground) = tone
    ListItem(
        headlineContent = { Text(label(page.title)) },
        supportingContent = sub?.let { { Text(label(it), color = c.textMuted) } },
        leadingContent = {
            Box(Modifier.background(ground, RoundedCornerShape(8.dp)).padding(8.dp)) {
                Glyph(page.glyph, contentDescription = null, tint = ink, size = 20.dp)
            }
        },
        trailingContent = {
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { open(page) },
    )
}

/** Notfall (EmergencyContactsTab.tsx): the intro and the country's helplines by topic. */
@Composable
private fun EmergencyScreen(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val categories = remember { EmergencyContacts.categories(context) }
    val c = Aregoland.colors
    HelpPageFrame(label(R.string.help__emergency), onBack, onMenu) {
        Text(label(R.string.help__emergencyIntro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        for (cat in categories) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    cat.title.uppercase(),
                    Modifier.semantics { heading() },
                    style = MaterialTheme.typography.labelMedium,
                    color = c.textMuted,
                )
                for (contact in cat.contacts) ContactCard(contact) { uri -> openOutside(context, uri) }
            }
        }
    }
}
