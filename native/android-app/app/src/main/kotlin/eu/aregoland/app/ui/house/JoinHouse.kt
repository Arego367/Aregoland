@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.house

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.house.HouseJoin
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.people.CameraField
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Neues Haus" and joining by invitation (card 6 6.7 and 6.14, cover 4478dt),
 * the web's `newMenu`, `scanInvite` and `renderJoinConfirm` (SpacesScreen.tsx)
 * through the Native-Bausteine mapping: three ways (founding only from the
 * level that may, discovering unless a guardian shut it), the camera with the
 * typed code under it, and the sheet that says what the house asks before the
 * request goes. Discovering is DiscoverHouses.kt; founding leads to the
 * placeholder until it is native.
 */

/** Where „Neues Haus" stands. */
internal enum class NewHouse { WAYS, INVITE, FOUND, DISCOVER }

/** An invitation on its way: looked up, then asked about in [JoinSheet]. */
internal class JoinFlow(private val join: HouseJoin, private val scope: CoroutineScope, private val onHouse: (String) -> Unit) {
    var ask by mutableStateOf<HouseJoin.Ask?>(null)
        private set
    var looking by mutableStateOf(false)
        private set

    /** [typed] looked up: the sheet, the house I am in already, or [refused] with why not. */
    fun open(typed: String, refused: (String) -> Unit) {
        if (looking || typed.isBlank()) return
        looking = true
        scope.launch {
            val out = withContext(Dispatchers.IO) { join.open(typed) }
            looking = false
            when (out) {
                is HouseJoin.Opened.Asks -> ask = out.ask
                is HouseJoin.Opened.Here -> onHouse(out.house)
                is HouseJoin.Opened.Refused -> refused(out.text)
            }
        }
    }

    /** A house found in the search: its sheet, nothing to look up. */
    fun show(found: HouseJoin.Ask) {
        ask = found
    }

    fun close() {
        ask = null
    }
}

@Composable
internal fun rememberJoinFlow(join: HouseJoin, onHouse: (String) -> Unit): JoinFlow {
    val scope = rememberCoroutineScope()
    return remember(join) { JoinFlow(join, scope, onHouse) }
}

/** The pages under „Neues Haus"; [onAt] null = back to the list. [direct] = opened from the list's menu, so back leads there. [tick] moves on when a card the rows read changed. */
@Composable
internal fun NewHouseHost(at: NewHouse, direct: Boolean, join: HouseJoin, scan: ScanClassify, flow: JoinFlow, tick: () -> Int, onAt: (NewHouse?) -> Unit, onMenu: (MenuEntry) -> Unit, onEmergency: () -> Unit) {
    val back: () -> Unit = { onAt(if (direct || at == NewHouse.WAYS) null else NewHouse.WAYS) }
    BackHandler(onBack = back)
    when (at) {
        NewHouse.WAYS -> Ways(join, back, onMenu, onAt)
        NewHouse.INVITE -> InvitePage(scan, flow, back, onMenu)
        NewHouse.FOUND -> ModulePlaceholderScreen(PlaceholderPage(label(R.string.spaces__createSpace), R.drawable.ic_plus, tone = null), back, onMenu)
        NewHouse.DISCOVER -> DiscoverHouses(join, flow, tick, back, onMenu, onEmergency)
    }
}

@Composable
internal fun Page(@StringRes title: Int, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl()) }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Column(
            Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
        }
    }
}

@Composable
private fun Ways(join: HouseJoin, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onAt: (NewHouse?) -> Unit) {
    val c = Aregoland.colors
    var may by remember { mutableStateOf<Pair<Boolean, Boolean>?>(null) }
    LaunchedEffect(join) { may = withContext(Dispatchers.Default) { runCatching { join.mayFound() to !join.searchHidden() }.getOrDefault(false to false) } }
    Page(R.string.spaces__newSpace, onBack, onMenu) {
        val (found, discover) = may ?: return@Page
        if (found) Way(R.drawable.ic_plus, c.iconBlueSolid, R.string.spaces__createSpace, R.string.spaces__createSpaceMenuHint) { onAt(NewHouse.FOUND) }
        if (discover) Way(R.drawable.ic_search, c.iconVioletSolid, R.string.spaces__discoverLabel, R.string.spaces__discoverCardDesc) { onAt(NewHouse.DISCOVER) }
        Way(R.drawable.ic_qr_code, c.iconAmberSolid, R.string.spaces__joinInviteTitle, R.string.spaces__joinInviteDesc) { onAt(NewHouse.INVITE) }
    }
}

@Composable
private fun Way(@DrawableRes glyph: Int, ground: Color, @StringRes title: Int, @StringRes hint: Int, onClick: () -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).clickable(role = Role.Button, onClick = onClick).padding(20.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(48.dp).background(ground, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Glyph(glyph, contentDescription = null, tint = Color.White, size = 22.dp)
        }
        Column(Modifier.weight(1f)) {
            Text(label(title), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = c.text)
            Text(label(hint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl(), size = 18.dp)
    }
}

/** „Einladung annehmen": the camera, and the code typed instead. */
@Composable
private fun InvitePage(scan: ScanClassify, flow: JoinFlow, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var round by remember { mutableIntStateOf(0) }
    var reading by remember { mutableStateOf(false) }
    var scanRefused by remember { mutableStateOf<String?>(null) }
    var elsewhere by remember { mutableStateOf<ScanClassify.Scan?>(null) }
    var typed by rememberSaveable { mutableStateOf("") }
    var typedRefused by remember { mutableStateOf<String?>(null) }
    val again: () -> Unit = {
        scanRefused = null
        elsewhere = null
        reading = false
        round++
    }
    // The sheet closed again: the camera stands anew, and a code that went out is not offered twice (5386).
    var asked by remember { mutableStateOf(false) }
    LaunchedEffect(flow.ask != null) {
        if (flow.ask != null) {
            asked = true
        } else if (asked) {
            asked = false
            typed = ""
            again()
        }
    }
    val redeem: () -> Unit = {
        typedRefused = null
        scanRefused = null
        flow.open(typed) { typedRefused = it }
    }
    Page(R.string.spaces__joinInviteTitle, onBack, onMenu) {
        if (flow.ask == null && scanRefused == null && elsewhere == null) key(round) {
            Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = 288.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                CameraField(
                    onText = { raw ->
                        if (!reading) {
                            reading = true
                            scope.launch {
                                when (val r = withContext(Dispatchers.IO) { scan.classify(raw) }) {
                                    is ScanClassify.Scan.SpaceInvite -> flow.open(r.raw) { scanRefused = it }
                                    else -> elsewhere = r
                                }
                            }
                        }
                    },
                    modifier = Modifier.border(1.dp, c.line, RoundedCornerShape(24.dp)),
                )
            }
        }
        if (reading && flow.looking) CircularProgressIndicator(color = c.accent, modifier = Modifier.align(Alignment.CenterHorizontally).size(24.dp))
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
            scanRefused?.let { why ->
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    ErrorLine(why)
                    OutlinedButton(onClick = again, modifier = Modifier.heightIn(min = 48.dp)) {
                        Glyph(R.drawable.ic_rotate_ccw, contentDescription = null, size = 16.dp)
                        Text(label(R.string.common__retry), Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) { elsewhere?.let { Elsewhere(it, again) } }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            HorizontalDivider(Modifier.weight(1f), color = c.line)
            Text(label(R.string.spaces__scanOrEnterCode), Modifier.weight(2f, fill = false), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            HorizontalDivider(Modifier.weight(1f), color = c.line)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = typed,
                onValueChange = {
                    typed = it
                    typedRefused = null
                },
                label = { Text(label(R.string.spaces__scanInputAria)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { redeem() }),
                modifier = Modifier.weight(1f),
            )
            FilledIconButton(onClick = redeem, enabled = typed.isNotBlank() && !flow.looking, modifier = Modifier.size(48.dp)) {
                Glyph(R.drawable.ic_check, label(R.string.common__confirm), size = 18.dp)
            }
        }
        Box(Modifier.refusalInView(typedRefused, standing = true).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
            typedRefused?.let { ErrorLine(it) }
        }
    }
}

/** `ScannedElsewhereNotice` (1349g): a code that belongs somewhere else is named, never called invalid. */
@Composable
private fun Elsewhere(scan: ScanClassify.Scan, again: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val shape = RoundedCornerShape(16.dp)
    val unknown = scan is ScanClassify.Scan.Unknown || scan is ScanClassify.Scan.ContactFailed
    val kind = LegalPages.resId(context, scan.kindKey).let { if (it != 0) label(it) else "" }
    Column(Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(48.dp).background(c.surface2, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_qr_code, contentDescription = null, tint = c.textMuted, size = 22.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(if (unknown) label(R.string.scan__unknownHere) else label(R.string.scan__otherTitle, kind), style = MaterialTheme.typography.titleSmall, color = c.text)
                if (!unknown) Text(label(R.string.scan__otherHere), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
        OutlinedButton(onClick = again, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.scan__again)) }
    }
}

/** `renderJoinConfirm`: what the house asks, agreed to before anything leaves; then the quiet confirmation in the same sheet (5386). */
@Composable
internal fun JoinSheet(join: HouseJoin, first: HouseJoin.Ask, onClose: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var ask by remember(first) { mutableStateOf(first) }
    var fullName by rememberSaveable(first.house) { mutableStateOf("") }
    var allow by rememberSaveable(first.house) { mutableStateOf(first.requests == true) }
    var sending by remember(first) { mutableStateOf(false) }
    var sent by remember(first) { mutableStateOf<HouseJoin.Sent.Asked?>(null) }
    var refused by remember(first) { mutableStateOf<String?>(null) }
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { !sending })
    ModalBottomSheet(onDismissRequest = { if (!sending) onClose() }, sheetState = sheet, containerColor = c.surface) {
        Column(
            Modifier.fillMaxWidth().weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.ic_user_plus, contentDescription = null, tint = c.text, size = 20.dp)
                Text(
                    label(R.string.spaces__joinConfirmTitle, ask.name), Modifier.weight(1f).semantics { heading() },
                    style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text,
                )
            }
            if (sent == null) {
                if (ask.requests != null) RequestsRow(allow) { allow = it }
                Asked(ask, fullName) { fullName = it }
                // 7042: a house that asks nothing gets no detail, so there is nothing to agree to.
                if (ask.wants != "none") Text(label(R.string.spaces__joinConsentNote), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                sent?.let { NoticeBox(NoticeKind.SAFE, label(if (it.guardian) R.string.spaces__joinSentGuardianConfirm else R.string.spaces__joinSentConfirm, ask.name)) }
            }
            if (sent != null) {
                Button(onClick = onClose, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.common__close)) }
            } else {
                ActionRow(Modifier.fillMaxWidth()) {
                    TextButton(onClick = onClose, enabled = !sending, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
                    Button(
                        onClick = {
                            sending = true
                            refused = null
                            scope.launch {
                                val out = withContext(Dispatchers.IO) { join.send(ask, fullName.trim(), allow) }
                                sending = false
                                when (out) {
                                    is HouseJoin.Sent.Asked -> if (ask.found) onClose() else sent = out
                                    is HouseJoin.Sent.Changed -> {
                                        ask = out.ask
                                        refused = out.text
                                    }
                                    is HouseJoin.Sent.Refused -> refused = out.text
                                }
                            }
                        },
                        enabled = !sending && (ask.wants != "fullName" || fullName.isNotBlank()),
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text(label(R.string.spaces__joinConfirmButton)) }
                }
            }
            Box(Modifier.refusalInView(refused, standing = true).fillMaxWidth().navigationBarsPadding().semantics { liveRegion = LiveRegionMode.Assertive }) {
                refused?.let { ErrorLine(it) }
            }
        }
    }
}

/** What the house asks for, and what it gets. */
@Composable
private fun Asked(ask: HouseJoin.Ask, fullName: String, onFullName: (String) -> Unit) {
    val c = Aregoland.colors
    val words = when (ask.wants) {
        "none" -> R.string.spaces__joinReqNone
        "fullName" -> R.string.spaces__joinReqFullName
        else -> R.string.spaces__joinReqDisplayName
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(words), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        when (ask.wants) {
            "none" -> Unit
            "fullName" -> OutlinedTextField(
                value = fullName,
                onValueChange = { onFullName(it.take(FULL_NAME_MAX)) },
                label = { Text(label(R.string.spaces__joinFullNameLabel)) },
                placeholder = { FieldHint(label(R.string.spaces__joinFullNamePlaceholder)) },
                supportingText = { Text(label(R.string.spaces__joinReqFullNameHint)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth(),
            )
            else -> {
                val shape = RoundedCornerShape(12.dp)
                Column(Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(horizontal = 12.dp, vertical = 8.dp).semantics(mergeDescendants = true) {}) {
                    Text(label(R.string.spaces__joinReqDisplayNameLabel), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = c.textMuted)
                    Text(ask.ownName, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
                }
            }
        }
    }
}

/** 6660w: contact requests out of this house, the same choice as in its settings. */
@Composable
private fun RequestsRow(on: Boolean, onChange: (Boolean) -> Unit) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).toggleable(value = on, role = Role.Switch, onValueChange = onChange),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label(R.string.spaces__requestsFromHouse), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = c.text)
            Text(label(if (on) R.string.spaces__requestsFromHouseOn else R.string.spaces__requestsFromHouseOff), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Switch(checked = on, onCheckedChange = null)
    }
}

/** The web's `maxLength` of the full name field. */
private const val FULL_NAME_MAX = 100
