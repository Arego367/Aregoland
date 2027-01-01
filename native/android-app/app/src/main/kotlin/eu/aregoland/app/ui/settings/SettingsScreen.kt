@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.settings

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.people.RequestPolicy
import eu.aregoland.app.settings.AppSettings
import eu.aregoland.app.settings.SettingsFacts
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.day.AlltagDaySettings
import eu.aregoland.app.ui.day.AlltagEventSettings
import eu.aregoland.app.ui.day.AlltagHost
import eu.aregoland.app.ui.day.AlltagMonthSettings
import eu.aregoland.app.ui.day.AlltagPastSettings
import eu.aregoland.app.ui.day.AlltagWeekSettings
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.ManualSearchField
import eu.aregoland.app.ui.help.MenuCard
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.ModuleTones
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * Einstellungen on native (designer answer 4477el, the web's SettingsScreen.tsx
 * list as it stands): the 0.1.1 header „Einstellungen" with back, the search
 * toggle and the avatar menu; the search field under it filters the rows by
 * their names; the groups Konto (Altersstufe with its grey line, Profile,
 * Geräte, Sicherheit, Konto-Rettung), App (App-Einstellungen, Darstellung,
 * Benachrichtigungen) and Module (one row per module whose tile the level
 * reaches, in the start page's order); the version line under them.
 *
 * „App Einstellungen" opens its page of language and start screen (6422f,
 * AppSettingsPage). Every other row whose page is not native yet opens the placeholder page with its
 * name, glyph and tone (as 4477i); 4476b swaps them. „Profile" leads to Mein
 * Profil, as on the web. „Menschen" opens its list of five pages (5812bw):
 * Liste, Chat, Kontakte, Profil-Sichtbarkeit, Anrufe in the Menschen tone; of
 * them only Kontakte is native — its group „Kontakte" holds the button
 * „Kontakt hinzufügen" (a locked child: the disabled line, wrapping), which
 * opens the page of [addContact] (4477eb) — and below it the switch
 * the two switches for contact requests (6515, 6660w, not for a child below 12). The
 * rest of that group and the other groups come with 4476b.
 *
 * Back: a page → the list it came from → Einstellungen → where it came from.
 * The avatar menu's „Einstellungen" on a settings page leads to the list.
 */

/** One row of the list: its name, glyph, tone and — for a module row — its tile. */
private enum class SettingsRow(@StringRes val label: Int, @DrawableRes val glyph: Int, val tone: AccentTone?, val tile: String? = null) {
    LEVEL(R.string.settings__fskSection, R.drawable.ic_shield, ModuleTones["discover"]),
    PROFILES(R.string.settings__profilesTitle, R.drawable.ic_users, ModuleTones["calendar"]),
    DEVICES(R.string.settings__devicesEntry, R.drawable.ic_monitor_smartphone, ModuleTones["cloud"]),
    SECURITY(R.string.settings__securityLockTitle, R.drawable.ic_shield_alert, AccentTone.AMBER),
    RESCUE(R.string.settings__nestRecoveryTitle, R.drawable.ic_life_buoy, AccentTone.AMBER),
    APP(R.string.settings__appSettings, R.drawable.ic_smartphone, AccentTone.BLUE),
    APPEARANCE(R.string.settings__appearanceSection, R.drawable.ic_palette, AccentTone.VIOLET),
    NOTIFICATIONS(R.string.settings__notifications, R.drawable.ic_bell, ModuleTones["calendar"]),
    MENSCHEN(R.string.dashboard__menschen, R.drawable.ic_users, ModuleTones["menschen"], "menschen"),
    CALENDAR(R.string.dashboard__calendar, R.drawable.ic_calendar, ModuleTones["calendar"], "calendar"),
    COOKING(R.string.dashboard__cooking, R.drawable.ic_cooking_pot, ModuleTones["cooking"], "cooking"),
    KREIS(R.string.dashboard__kreis, R.drawable.ic_circle_of_people, ModuleTones["kreis"], "kreis"),
    SPACES(R.string.dashboard__spacesLabel, R.drawable.ic_layout_grid, ModuleTones["community"], "community"),
    WORLD(R.string.dashboard__world, R.drawable.ic_globe, ModuleTones["world"], "world"),
    DISCOVER(R.string.dashboard__discover, R.drawable.ic_heart_handshake, ModuleTones["discover"], "discover"),
    MONEY(R.string.dashboard__pay, R.drawable.ic_euro, ModuleTones["money"], "money"),
    CLOUD(R.string.dashboard__cloud, R.drawable.ic_file_text, ModuleTones["cloud"], "cloud"),
}

private val ACCOUNT_ROWS = listOf(SettingsRow.LEVEL, SettingsRow.PROFILES, SettingsRow.DEVICES, SettingsRow.SECURITY, SettingsRow.RESCUE)
private val APP_ROWS = listOf(SettingsRow.APP, SettingsRow.APPEARANCE, SettingsRow.NOTIFICATIONS)
private val MODULE_ROWS = SettingsRow.entries.filter { it.tile != null }

/** The pages of Einstellungen › Menschen, in the web's order (MENSCHEN_SETTINGS_PAGES). */
private enum class MenschenPage(@StringRes val label: Int, @DrawableRes val glyph: Int) {
    LIST(R.string.settings__menschenPage__pageList, R.drawable.ic_list),
    CHAT(R.string.settings__menschenPage__pageChat, R.drawable.ic_message_square),
    CONTACTS(R.string.settings__menschenPage__pageContacts, R.drawable.ic_users),
    VISIBILITY(R.string.settings__menschenPage__pageVisibility, R.drawable.ic_eye),
    CALLS(R.string.settings__menschenPage__pageCalls, R.drawable.ic_phone),
}

/** The pages of Einstellungen › Alltag that exist natively, in the web's order (ALLTAG_SETTINGS_PAGES); the others come with their own page (4477acs). */
private enum class AlltagPage(@StringRes val label: Int, @DrawableRes val glyph: Int) {
    DAY(R.string.calendarSettings__pageDay, R.drawable.ic_calendar_1),
    WEEK(R.string.calendarSettings__pageWeek, R.drawable.ic_calendar_range),
    MONTH(R.string.calendarSettings__pageMonth, R.drawable.ic_calendar_days),
    NEW_EVENT(R.string.calendarSettings__pageNewEvent, R.drawable.ic_calendar_plus),
    PAST(R.string.past__title, R.drawable.ic_history),
}

/** What the settings list knows when it opens (read off the main thread); [requestsRow] as [SettingsFacts.requestsRow]. */
private class ListFacts(val modules: Set<SettingsRow>, val levelLine: SettingsFacts.LevelLine, val childLocked: Boolean, val requestsRow: Boolean?)

/**
 * Einstellungen with its pages. The open pages are a saveable stack of keys:
 * `row:<row>`, `menschen`, `menschen:<page>`, `alltag`, `alltag:<page>`, `past`, `add`.
 */
@Composable
fun SettingsHost(
    facts: SettingsFacts,
    app: AppSettings? = null,
    day: DayView? = null,
    paint: DayPaint? = null,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    addContact: @Composable (onBack: () -> Unit) -> Unit,
) {
    var pages by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val back: () -> Unit = { if (pages.isEmpty()) onBack() else pages = pages.dropLast(1) }
    val open: (String) -> Unit = { pages = pages + it }
    // The avatar menu's „Einstellungen" leads to the list, the other entries go on.
    val menu: (MenuEntry) -> Unit = { entry -> if (entry == MenuEntry.SETTINGS) pages = emptyList() else onMenu(entry) }
    if (pages.isNotEmpty()) BackHandler(onBack = back)

    var known by remember { mutableStateOf<ListFacts?>(null) }
    LaunchedEffect(facts) {
        known = withContext(Dispatchers.IO) {
            ListFacts(
                MODULE_ROWS.filter { row -> facts.moduleAllowed(row.tile!!) }.toSet(),
                facts.levelLine(),
                facts.childLocked(),
                facts.requestsRow(),
            )
        }
    }

    val top = pages.lastOrNull()
    when {
        top == null -> SettingsList(known, onBack, menu) { row ->
            when (row) {
                SettingsRow.PROFILES -> onMenu(MenuEntry.PROFILE)
                SettingsRow.MENSCHEN -> open("menschen")
                SettingsRow.CALENDAR -> open(if (day != null && paint != null) "alltag" else "row:${row.name}")
                else -> open("row:${row.name}")
            }
        }
        top == "menschen" -> MenschenList(back, menu) { page -> open("menschen:${page.name}") }
        top == "menschen:${MenschenPage.CONTACTS.name}" -> ContactsPage(known?.childLocked ?: true, facts.requests?.takeIf { known?.requestsRow != null }, known?.requestsRow == true, back, menu) { open("add") }
        top == "alltag" -> AlltagList(back, menu) { page -> open("alltag:${page.name}") }
        top == "alltag:${AlltagPage.DAY.name}" && day != null && paint != null -> AlltagDaySettings(day, paint, onBack = back, onMenu = menu)
        top == "alltag:${AlltagPage.WEEK.name}" && day != null && paint != null -> AlltagWeekSettings(day, paint, onBack = back, onMenu = menu)
        top == "alltag:${AlltagPage.MONTH.name}" && day != null -> AlltagMonthSettings(day, onBack = back, onMenu = menu)
        top == "alltag:${AlltagPage.NEW_EVENT.name}" && day != null && paint != null -> AlltagEventSettings(day, paint, onBack = back, onMenu = menu)
        top == "alltag:${AlltagPage.PAST.name}" && day != null -> AlltagPastSettings(day, onBack = back, onMenu = menu, onOpen = { open("past") })
        // 7048: the page in Alltag, where its entries open; its back leads here again.
        top == "past" && day != null && paint != null -> AlltagHost(day, paint, onBack = back, onMenu = menu, onChat = {}, onContact = {}, tasks = null, onHouse = {}, pastOnly = true)
        top == "add" -> addContact(back)
        // 6422f: „App Einstellungen" — the language and the start screen.
        top == "row:${SettingsRow.APP.name}" && app != null -> AppSettingsPage(app, back, menu)
        top.startsWith("menschen:") -> {
            val page = MenschenPage.entries.firstOrNull { it.name == top.removePrefix("menschen:") } ?: MenschenPage.LIST
            ModulePlaceholderScreen(PlaceholderPage(label(page.label), page.glyph, ModuleTones["menschen"]), back, menu)
        }
        else -> {
            val row = SettingsRow.entries.firstOrNull { it.name == top.removePrefix("row:") } ?: SettingsRow.APP
            ModulePlaceholderScreen(PlaceholderPage(label(row.label), row.glyph, row.tone, paused = row == SettingsRow.MONEY), back, menu)
        }
    }
}

/** The list: groups of rows, the search, the version line. */
@Composable
private fun SettingsList(known: ListFacts?, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, open: (SettingsRow) -> Unit) {
    val c = Aregoland.colors
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val q = if (searching) query.trim().lowercase() else ""
    val names = SettingsRow.entries.associateWith { label(it.label) }
    val shown: (SettingsRow) -> Boolean = { row -> q.isEmpty() || names.getValue(row).lowercase().contains(q) }
    val modules = MODULE_ROWS.filter { it in (known?.modules ?: emptySet()) }
    val version = rememberVersion()
    Scaffold(
        containerColor = c.background,
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.settings__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = {
                    IconButton(onClick = {
                        searching = !searching
                        if (!searching) query = ""
                    }) {
                        Glyph(R.drawable.ic_search, label(R.string.settings__searchToggle), tint = if (searching) c.accent else c.text)
                    }
                    AvatarMenu(onMenu)
                },
                under = {
                    if (searching) {
                        Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), contentAlignment = Alignment.TopCenter) {
                            Box(Modifier.widthIn(max = 512.dp)) {
                                ManualSearchField(query, label(R.string.settings__searchPlaceholder)) { query = it }
                            }
                        }
                    }
                },
            )
        },
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                val account = ACCOUNT_ROWS.filter(shown)
                if (account.isNotEmpty()) {
                    MenuGroup(R.string.settings__groupAccount) {
                        account.forEach { row ->
                            val sub = if (row != SettingsRow.LEVEL) null else when (known?.levelLine) {
                                SettingsFacts.LevelLine.PARENT -> R.string.settings__fskMethodParent
                                SettingsFacts.LevelLine.UNCONFIRMED -> R.string.settings__fskMethodNone
                                else -> null
                            }
                            ListRowOf(row, sub, open)
                        }
                    }
                }
                val app = APP_ROWS.filter(shown)
                if (app.isNotEmpty()) {
                    MenuGroup(R.string.settings__groupApp) { app.forEach { ListRowOf(it, null, open) } }
                }
                val mods = modules.filter(shown)
                if (mods.isNotEmpty()) {
                    MenuGroup(R.string.settings__groupModules) { mods.forEach { ListRowOf(it, null, open) } }
                }
                if (q.isEmpty() && version.isNotEmpty()) {
                    Text(
                        "Version: $version",
                        Modifier.fillMaxWidth().padding(top = 8.dp),
                        style = MaterialTheme.typography.bodySmall,
                        color = c.textMuted,
                        textAlign = TextAlign.Center,
                    )
                }
            }
        }
    }
}

/** The app's version and the build's commit (the web's `__GIT_HASH__`). */
@Composable
private fun rememberVersion(): String {
    val context = LocalContext.current
    return remember(context) {
        val name = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull().orEmpty()
        val commit = runCatching { context.getString(R.string.aregoland_build_commit) }.getOrDefault("")
        listOf(name, commit).filter { it.isNotEmpty() }.joinToString("+")
    }
}

@Composable
private fun ListRowOf(row: SettingsRow, @StringRes sub: Int?, open: (SettingsRow) -> Unit) {
    ToneRow(label(row.label), row.glyph, row.tone, sub) { open(row) }
}

/** One row: the glyph on its soft tile, the name, an optional grey line, the chevron (ListRow). */
@Composable
internal fun ToneRow(name: String, @DrawableRes glyph: Int, tone: AccentTone?, @StringRes sub: Int?, onClick: () -> Unit) {
    val c = Aregoland.colors
    val (ink, ground) = tone?.let { c.tone(it) } ?: (c.accent to c.accentSoft)
    ListItem(
        headlineContent = { Text(name) },
        supportingContent = sub?.let { { Text(label(it), color = c.textMuted) } },
        leadingContent = {
            Box(Modifier.background(ground, RoundedCornerShape(8.dp)).padding(8.dp)) {
                Glyph(glyph, contentDescription = null, tint = ink, size = 20.dp)
            }
        },
        trailingContent = {
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick),
    )
}

/** Einstellungen › Menschen: one card of the five page rows (5812bw). */
@Composable
private fun MenschenList(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, open: (MenschenPage) -> Unit) {
    HelpPageFrame(label(R.string.dashboard__menschen), onBack, onMenu) {
        MenuCard {
            MenschenPage.entries.forEach { page -> ToneRow(label(page.label), page.glyph, ModuleTones["menschen"], null) { open(page) } }
        }
    }
}

/** Einstellungen › Alltag: one card of the page rows (5812), each the page its gear in Alltag opens. */
@Composable
private fun AlltagList(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, open: (AlltagPage) -> Unit) {
    HelpPageFrame(label(R.string.dashboard__calendar), onBack, onMenu) {
        MenuCard {
            AlltagPage.entries.forEach { page -> ToneRow(label(page.label), page.glyph, ModuleTones["calendar"], null) { open(page) } }
        }
    }
}

/**
 * Menschen › Kontakte: the group „Kontakte" with „Kontakt hinzufügen" at its
 * top and below it the two switches for contact requests (6515, 6660w) —
 * [requests] null: not shown (a child below 12, the guardian decides).
 */
@Composable
private fun ContactsPage(
    childLocked: Boolean,
    requests: RequestPolicy?,
    requestsEnabled: Boolean,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onAdd: () -> Unit,
) {
    HelpPageFrame(label(R.string.settings__menschenPage__pageContacts), onBack, onMenu) {
        MenuGroup(R.string.settings__menschenPage__groupContacts) {
            Box(Modifier.padding(12.dp)) {
                OutlinedButton(
                    onClick = onAdd,
                    enabled = !childLocked,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) {
                    Glyph(R.drawable.ic_user_plus, contentDescription = null, size = 18.dp)
                    Spacer(Modifier.size(8.dp))
                    Text(
                        label(if (childLocked) R.string.menschen__addContactDisabled else R.string.menschen__addContactBtn),
                        textAlign = TextAlign.Center,
                    )
                }
            }
            if (requests != null) RequestsSwitchRows(requests, requestsEnabled)
        }
    }
}

/**
 * The two switches for contact requests (card 4 4.30, the web's SwitchRows on
 * MenschenSettingsTab; 6660w): out of a house, and by recommendation or link.
 * The stored values at once, the server's when it answers (the source of
 * truth, also on a fresh device). A tap flips the switch, then the signed
 * push; when it fails, the inline error stands under that row until the next
 * try succeeds (0.1.56) and the switch goes back to the stored value, which a
 * refused tap leaves alone (4477ajq), then to the server's if it answers. No
 * success toast.
 */
@Composable
private fun RequestsSwitchRows(requests: RequestPolicy, enabled: Boolean) {
    val scope = rememberCoroutineScope()
    var values by remember(requests) { mutableStateOf<Map<RequestPolicy.Which, String>?>(null) }
    var failed by remember(requests) { mutableStateOf<RequestPolicy.Which?>(null) }
    LaunchedEffect(requests) {
        values = withContext(Dispatchers.IO) { RequestPolicy.Which.entries.associateWith { requests.load(it) } }
        withContext(Dispatchers.IO) { requests.fetch() }?.let { values = it }
    }
    val now = values ?: return
    for (which in RequestPolicy.Which.entries) {
        val text = when (which) {
            RequestPolicy.Which.HOUSE -> label(R.string.settings__menschenPage__requestsSwitch)
            RequestPolicy.Which.LINK -> label(R.string.settings__menschenPage__requestsLinkSwitch)
        }
        RequestsSwitchRow(text, now[which] == RequestPolicy.ALLOW, enabled, failed == which) { next ->
            val p = if (next) RequestPolicy.ALLOW else RequestPolicy.BLOCK
            values = now + (which to p)
            failed = null
            scope.launch {
                val ok = withContext(Dispatchers.IO) { requests.set(which, p) }
                if (!ok) values = withContext(Dispatchers.IO) { RequestPolicy.Which.entries.associateWith { requests.load(it) } }
                failed = if (ok) null else which
                if (!ok) withContext(Dispatchers.IO) { requests.fetch() }?.let { values = it }
            }
        }
    }
}

@Composable
private fun RequestsSwitchRow(text: String, on: Boolean, enabled: Boolean, failed: Boolean, onChange: (Boolean) -> Unit) {
    ListItem(
        headlineContent = { Text(text) },
        supportingContent = if (failed) {
            { ErrorLine(label(R.string.settings__contactRequestPolicySyncFailed), Modifier.refusalInView(failed).semantics { liveRegion = LiveRegionMode.Polite }) }
        } else null,
        trailingContent = { Switch(checked = on, onCheckedChange = null, enabled = enabled) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange),
    )
}
