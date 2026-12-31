@file:OptIn(ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.os.ConfigurationCompat
import eu.aregoland.app.R
import eu.aregoland.app.house.HouseJoin
import eu.aregoland.app.house.HouseReport
import eu.aregoland.app.house.HouseSearch
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.SelectField
import eu.aregoland.app.ui.SelectOption
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.day.Pill
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.CrisisHelpCard
import eu.aregoland.app.ui.people.SearchField
import eu.aregoland.app.ui.start.openOutside
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Häuser entdecken" (card 6 6.15, cover 4478at), the web's view `discover`
 * (SpacesScreen.tsx) through the Native-Bausteine mapping: the search field,
 * four selection fields (0.1.32), and a card per house with what I have to do
 * with it. Joining opens the sheet of JoinHouse.kt, reporting a house the one of
 * HouseReportSheet.kt.
 */

/** [tick] moves on when a card the rows read changed. */
@Composable
internal fun DiscoverHouses(join: HouseJoin, flow: JoinFlow, tick: () -> Int, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onEmergency: () -> Unit) {
    val find = join.search
    val scope = rememberCoroutineScope()
    val showing = ConfigurationCompat.getLocales(LocalConfiguration.current)[0]
    val languages = remember(find) { find.languages() }
    var typed by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var language by rememberSaveable { mutableStateOf(find.ownLanguage(showing)) }
    var sort by rememberSaveable { mutableStateOf(HouseSearch.Sort.NAME) }
    var tag by rememberSaveable { mutableStateOf<String?>(null) }
    // Null = never touched: it follows the own level, up or down.
    var chosen by rememberSaveable { mutableStateOf<Int?>(null) }
    var levels by remember { mutableStateOf(emptyList<Int>()) }
    var tags by remember { mutableStateOf(emptyList<String>()) }
    var found by remember { mutableStateOf<String?>(null) }
    var rows by remember { mutableStateOf<List<HouseSearch.Row>?>(null) }
    var refused by remember { mutableStateOf<Pair<String, String>?>(null) }
    var reporting by remember { mutableStateOf<HouseReport.Open?>(null) }
    // The house whose page is being fetched from its node.
    var fetching by remember { mutableStateOf<String?>(null) }
    val most = levels.lastOrNull()
    val upTo = chosen?.let { c -> most?.let { minOf(c, it) } ?: c }

    // The list is asked after a pause in typing, not per letter.
    LaunchedEffect(typed) {
        delay(TYPING_PAUSE_MS)
        query = typed.trim()
    }
    Reread(find, tick = tick) { levels = withContext(Dispatchers.Default) { find.levels() } }
    LaunchedEffect(find) { tags = withContext(Dispatchers.IO) { find.tags() } }
    LaunchedEffect(find) { withContext(Dispatchers.IO) { find.compare() } }
    LaunchedEffect(find, query, language, sort, tag, upTo, most) {
        found = null
        rows = null
        if (most != null) found = withContext(Dispatchers.IO) { find.find(language, sort, tag, query, upTo) }
    }
    // The same houses again whenever something here changed: an answer came, a request went.
    val listed = found
    Reread(find, listed, flow.ask == null, tick = tick) {
        if (listed != null) rows = withContext(Dispatchers.Default) { find.rows(listed) }
    }
    val crisis = remember(typed) { find.crisis(typed) }
    val noAccount = label(R.string.spaces__joinNoIdentity)
    val notWithdrawn = label(R.string.spaces__joinWishWithdrawFailed)

    Page(R.string.spaces__discoverLabel, onBack, onMenu) {
        SearchField(typed, { typed = it }, placeholder = label(R.string.spaces__searchPlaceholder), spoken = label(R.string.spaces__searchPlaceholder), autoFocus = false, modifier = Modifier.fillMaxWidth())
        Filters(
            listOf(
                Filter(R.string.spaces__discoverLangAria, listOf(SelectOption("", label(R.string.spaces__discoverLangAll), null)) + languages.map { SelectOption(it.code, it.name, null) }, language) { language = it },
                Filter(R.string.spaces__sortMenu, HouseSearch.Sort.entries.map { SelectOption(it.name, label(it.word), null) }, sort.name) { sort = HouseSearch.Sort.valueOf(it) },
                Filter(R.string.spaces__discoverTagAria, listOf(SelectOption("", label(R.string.spaces__discoverTagAll), null)) + tags.map { SelectOption(it, it, null) }, tag.orEmpty()) { t -> tag = t.ifEmpty { null } },
                Filter(R.string.spaces__discoverFskFilterAria, levels.map { SelectOption(it.toString(), label(R.string.spaces__discoverFskUpTo, it.toString()), null) }, (upTo ?: most)?.toString().orEmpty()) { chosen = it.toInt() },
            ),
        )
        val shown = rows
        when {
            crisis -> CrisisHelpCard(onEmergency)
            shown == null -> Text(
                label(R.string.spaces__discoverLoading), Modifier.fillMaxWidth().padding(vertical = 48.dp),
                style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center,
            )
            shown.isEmpty() -> NoneFound()
            else -> shown.forEach { row ->
                key(row.id) {
                    Found(
                        row,
                        ban = row.ban?.let(join::banned),
                        refused = refused?.takeIf { it.first == row.id }?.second,
                        onJoin = {
                            refused = null
                            scope.launch {
                                val ask = withContext(Dispatchers.Default) { join.asked(row) }
                                if (ask != null) flow.show(ask) else refused = row.id to noAccount
                            }
                        },
                        onWithdraw = {
                            refused = null
                            scope.launch { if (!withContext(Dispatchers.Default) { find.withdraw(row.id) }) refused = row.id to notWithdrawn }
                        },
                        reports = fetching == null,
                        onReport = {
                            fetching = row.id
                            scope.launch {
                                reporting = withContext(Dispatchers.IO) { join.report.open(row) }
                                fetching = null
                            }
                        },
                    )
                }
            }
        }
    }
    reporting?.let { open -> HouseReportSheet(join.report, open) { reporting = null } }
}

private val HouseSearch.Sort.word: Int
    get() = when (this) {
        HouseSearch.Sort.NAME -> R.string.spaces__discoverSortName
        HouseSearch.Sort.MEMBERS -> R.string.spaces__discoverSortMembers
        HouseSearch.Sort.NEWEST -> R.string.spaces__discoverSortNewest
        HouseSearch.Sort.ACTIVITY -> R.string.spaces__discoverSortActivity
    }

private class Filter(val name: Int, val options: List<SelectOption>, val chosen: String, val onPick: (String) -> Unit)

/** Two beside each other, under each other in large lettering. */
@Composable
private fun Filters(all: List<Filter>) {
    val beside = if (LocalDensity.current.fontScale > 1.3f) 1 else 2
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        all.chunked(beside).forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                line.forEach { f ->
                    SelectField(
                        name = label(f.name), value = f.options.firstOrNull { it.id == f.chosen }?.text.orEmpty(), leading = null,
                        enabled = f.options.isNotEmpty(), options = f.options, chosen = f.chosen, modifier = Modifier.weight(1f), onPick = f.onPick,
                    )
                }
            }
        }
    }
}

/** One found house. */
@Composable
private fun Found(row: HouseSearch.Row, ban: String?, refused: String?, reports: Boolean, onJoin: () -> Unit, onWithdraw: () -> Unit, onReport: () -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    // Which house a button belongs to is said with it, as on the web.
    val named = Modifier.heightIn(min = 48.dp).semantics { stateDescription = row.name }
    Column(Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(40.dp).background(c.iconVioletSolid, RoundedCornerShape(12.dp)).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                Text(firstLetter(row.name), color = Color.White, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, maxLines = 1)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(row.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val levels = row.levels.joinToString(", ")
                val ages = label(R.string.spaces__discoverFskAria, levels)
                Pill("FSK $levels", null, c.warning, c.warningSoft, Modifier.clearAndSetSemantics { contentDescription = ages })
                row.alId?.let { id ->
                    val spoken = label(R.string.spaces__discoverAlIdAria, id)
                    Text(
                        id, Modifier.semantics { contentDescription = spoken }, style = MaterialTheme.typography.labelSmall, fontFamily = FontFamily.Monospace,
                        color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                row.page?.let { (url, host) -> PageLink(url, host) }
            }
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val middle = Modifier.align(Alignment.CenterVertically)
            TextButton(onClick = onReport, enabled = reports, modifier = named) {
                Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.textMuted, size = 16.dp)
                Text(label(R.string.spaces__discoverReport), Modifier.padding(start = 6.dp), color = c.textMuted)
            }
            when (row.state) {
                HouseSearch.State.BANNED -> Pill(label(R.string.spaces__discoverBanned), null, c.danger, c.dangerSoft, middle)
                HouseSearch.State.IN -> Pill(label(R.string.spaces__discoverJoined), null, c.accent, c.accentSoft, middle)
                HouseSearch.State.ASKED -> Pill(label(R.string.spaces__discoverRequested), null, c.warning, c.warningSoft, middle)
                HouseSearch.State.GUARDIAN -> {
                    Pill(label(R.string.spaces__joinWaitingGuardian), null, c.textMuted, c.surface2, middle)
                    OutlinedButton(onClick = onWithdraw, modifier = named) { Text(label(R.string.spaces__joinWishWithdraw)) }
                }
                HouseSearch.State.FREE -> Button(
                    onClick = onJoin, modifier = named, colors = ButtonDefaults.buttonColors(containerColor = c.accentSoft, contentColor = c.accent),
                ) { Text(label(R.string.spaces__discoverJoin), fontWeight = FontWeight.Bold) }
            }
        }
        // Why it did not go stands where it was waited for, and stays (P14).
        ban?.let { NoticeBox(NoticeKind.WARNING, it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
        if (row.closed) NoticeBox(NoticeKind.WARNING, label(R.string.spaces__joinRequestClosed))
        if (row.unanswered) {
            NoticeBox(NoticeKind.WARNING, label(R.string.spaces__joinWishUnanswered))
            OutlinedButton(onClick = onWithdraw, modifier = named) { Text(label(R.string.spaces__joinWishWithdraw)) }
        }
        if (refused != null) Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) { ErrorLine(refused) }
    }
}

/** The house's own page on its node (3400), opened in the browser. */
@Composable
private fun PageLink(url: String, host: String) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val outside = label(R.string.spaces__discoverPageOpens)
    Row(
        Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) { openOutside(context, url) }.semantics(mergeDescendants = true) { contentDescription = "$host $outside" },
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(R.drawable.ic_globe, contentDescription = null, tint = c.accent, size = 14.dp)
        Text(host, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodySmall, color = c.accent, textDecoration = TextDecoration.Underline)
        Glyph(R.drawable.ic_external_link, contentDescription = null, tint = c.accent, size = 12.dp)
    }
}

@Composable
private fun NoneFound() {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Glyph(R.drawable.ic_globe, contentDescription = null, tint = c.textMuted, size = 32.dp)
        Text(label(R.string.spaces__noSearchResults), Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        Text(label(R.string.spaces__discoverEmptyHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
    }
}

/** The first letter as a whole, however many units it takes. */
private fun firstLetter(name: String): String {
    val at = name.trim()
    return if (at.isEmpty()) "" else at.substring(0, at.offsetByCodePoints(0, 1)).uppercase()
}

private const val TYPING_PAUSE_MS = 300L
