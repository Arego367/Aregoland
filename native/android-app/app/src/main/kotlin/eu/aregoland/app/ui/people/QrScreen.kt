@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import android.content.Intent
import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalContext
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.people.MyCode
import eu.aregoland.app.people.OwnContactCode
import eu.aregoland.app.account.AddDevice
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.app.qr.QrEncode
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.RoundButton
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The native QR screen, tab „Mein Code" (card 4 adding a contact, Vision
 * 1B.2A.3W; cover 4477dm, designer order 4477df) — the web's QRCodeScreen.tsx
 * display mode with OwnQrCodeCard.tsx through the Native-Bausteine mapping:
 * the 0.1.1 header („QR-Code", back, the avatar menu); two collapsible cards
 * (0.1.5), one open at a time, the QR card open first:
 *
 *  * „QR-Code zum Scannen": the timer pill (accent, amber under a minute,
 *    danger „Abgelaufen" when over), the QR of the short code on white
 *    (0.1.19, drawn from [QrEncode] — the web's own generator), a spinner
 *    while it registers, the error in fixed dark red on the white tile with
 *    „Neu erstellen", the expired overlay with „Code abgelaufen" and „Neu
 *    erstellen"; under it my name and my AL-ID („Wird geladen …" while it is
 *    missing; without a name only the AL-ID), the scan hint and the
 *    five-minute line;
 *  * „Kurzcode zum Vorlesen" — only from 12 (`contact:code-show`, 1349e):
 *    the timer line, the code as the 0.1.70 readout with copy (dimmed when
 *    expired), „Einmalig gültig …", the ghost button „Neue Codes generieren".
 *
 * QR and short code are one code (599d): one registration feeds both; at
 * the end both renew together. The code registers when the screen opens.
 * „Teilen" and „Als Bild speichern" (4477dt), only from 12 and not while
 * expired: „Teilen" hands the Android share sheet „Aregoland", the line
 * „{name} auf Aregoland hinzufügen" and the link `?qr=` with my full payload,
 * drawn fresh for five minutes at each tap ([OwnContactCode.shareEncoded];
 * the web's handleShare); „Als Bild speichern" asks Android where to put
 * `Aregoland-QR-<AL-ID>.png` (the system's „save as", no storage
 * permission) and writes the QR there on white with a 24-pixel margin, as the
 * web's downloadQrTilePng. Both leave the device only at the person's own
 * tap, to the place they pick. The tab „Scannen" (4477ew) is [ScanPane]; the
 * tab bar stands only when both tabs do (a single tab is a choice without a
 * choice).
 */

internal sealed interface CodeState {
    data object Loading : CodeState
    data class Ready(val code: OwnContactCode.Code, val qr: Array<BooleanArray>) : CodeState
    data class Failed(val retryLater: Boolean) : CodeState
}

/** What the own-code card shows and does: the registration, my facts, renew, share and save. */
internal class OwnCodeUi(
    val state: CodeState,
    val facts: Triple<String, String?, Boolean>?,
    val onRenew: () -> Unit,
    val onShare: () -> Unit,
    val onSave: () -> Unit,
)

/**
 * My own code with its data, for the QR screen and the page „Kontakt
 * hinzufügen" (4477eb, the web's `useOwnContactCode` + OwnQrCodeCard): the
 * code registers off the main thread when the card first stands; my name and
 * AL-ID follow a change while the page is open (4476gs).
 */
@Composable
internal fun rememberOwnCode(my: MyCode): OwnCodeUi {
    var state by remember { mutableStateOf<CodeState>(CodeState.Loading) }
    var round by remember { mutableStateOf(0) }
    var facts by remember { mutableStateOf<Triple<String, String?, Boolean>?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(my) {
        val stop = my.subscribe { tick++ }
        onDispose { stop() }
    }
    Reread(my, tick = { tick }) {
        facts = withContext(Dispatchers.IO) { runCatching { Triple(my.name(), my.alId(), my.mayPassOn()) }.getOrNull() }
    }
    LaunchedEffect(round) {
        state = CodeState.Loading
        state = withContext(Dispatchers.IO) {
            try {
                val code = my.code.register()
                CodeState.Ready(code, QrEncode.encode(my.code.qrText(code)))
            } catch (e: OwnContactCode.RegisterError) {
                CodeState.Failed(e.retryLater)
            } catch (_: Exception) {
                CodeState.Failed(false)
            }
        }
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val shareTitle = facts?.first?.ifEmpty { null } ?: facts?.second ?: ""
    val shareLine = label(R.string.qrScreen__shareText, shareTitle)
    val pending = remember { mutableStateOf<Array<BooleanArray>?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
        val matrix = pending.value
        pending.value = null
        if (uri == null || matrix == null) return@rememberLauncherForActivityResult
        scope.launch(Dispatchers.IO) {
            runCatching { context.contentResolver.openOutputStream(uri)?.use { qrPng(matrix).compress(Bitmap.CompressFormat.PNG, 100, it) } }
        }
    }
    return OwnCodeUi(
        state, facts,
        onRenew = { round++ },
        onShare = {
            scope.launch {
                val encoded = withContext(Dispatchers.IO) { runCatching { my.code.shareEncoded() }.getOrNull() } ?: return@launch
                val url = SHARE_LINK_BASE + "?qr=" + java.net.URLEncoder.encode(encoded, "UTF-8")
                val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, "Aregoland")
                    .putExtra(Intent.EXTRA_TEXT, "$shareLine\n$url")
                runCatching { context.startActivity(Intent.createChooser(send, "Aregoland")) }
            }
        },
        onSave = {
            val ready = state as? CodeState.Ready
            if (ready != null) {
                pending.value = ready.qr
                runCatching { save.launch("Aregoland-QR-${facts?.second ?: "code"}.png") }
            }
        },
    )
}

/**
 * The QR screen with its data. The own code registers off the main thread
 * when it opens — only where it may be shown ([showOwn]); below that age the
 * screen is the scanner alone, without a tab bar (1057d). [scanner] is the
 * tab „Scannen" (4477ew), [devices] brings a scanned device into the account (4476bw); [startOnScan] opens on it (the scan button on
 * „Kontakt hinzufügen").
 */
@Composable
fun QrHost(
    my: MyCode,
    showOwn: Boolean,
    scanner: Pair<ScanClassify, ShortCodeRedeem>?,
    devices: AddDevice?,
    startOnScan: Boolean,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    /** A scanned house invitation (4478dt). */
    onInvite: ((String) -> Unit)? = null,
) {
    val own = if (showOwn) rememberOwnCode(my) else null
    QrScreen(own, scanner, devices, startOnScan, onBack, onMenu, onInvite)
}

/** `SHARE_LINK_BASE` (share-link.ts): the share link always points at the live app. */
private const val SHARE_LINK_BASE = "https://app.aregoland.eu/"

/** The QR as a picture: [MODULE_PX] per module, black on white, a 24-pixel white margin (downloadQrTilePng). */
private fun qrPng(matrix: Array<BooleanArray>): Bitmap {
    val n = matrix.size
    val side = n * MODULE_PX + 2 * MARGIN_PX
    val bmp = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
    bmp.eraseColor(android.graphics.Color.WHITE)
    val px = IntArray(MODULE_PX * MODULE_PX) { android.graphics.Color.BLACK }
    for (y in 0 until n) for (x in 0 until n) {
        if (matrix[y][x]) bmp.setPixels(px, 0, MODULE_PX, MARGIN_PX + x * MODULE_PX, MARGIN_PX + y * MODULE_PX, MODULE_PX, MODULE_PX)
    }
    return bmp
}

private const val MODULE_PX = 10
private const val MARGIN_PX = 24

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QrScreen(
    ui: OwnCodeUi?,
    scanner: Pair<ScanClassify, ShortCodeRedeem>?,
    devices: AddDevice?,
    startOnScan: Boolean,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onInvite: ((String) -> Unit)? = null,
) {
    // Each visit starts with the QR card open, as the web (4477fq).
    var open by remember { mutableStateOf<String?>("qr") }
    var scanning by rememberSaveable { mutableStateOf(ui == null || (startOnScan && scanner != null)) }
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.qrScreen__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner), horizontalAlignment = Alignment.CenterHorizontally) {
            // 1057d: a single tab would be a choice without a choice — the bar stands only with both.
            if (ui != null && scanner != null) {
                PrimaryTabRow(
                    selectedTabIndex = if (scanning) 1 else 0,
                    containerColor = Aregoland.colors.surface,
                    modifier = Modifier.widthIn(max = 576.dp).padding(horizontal = 16.dp).padding(top = 16.dp),
                ) {
                    Tab(selected = !scanning, onClick = { scanning = false }, text = { Text(label(R.string.qrScreen__myCode)) })
                    Tab(selected = scanning, onClick = { scanning = true }, text = { Text(label(R.string.qrScreen__scan)) })
                }
            }
            if (scanning && scanner != null) {
                Box(Modifier.widthIn(max = 576.dp).fillMaxWidth()) { ScanPane(scanner.first, scanner.second, devices, onInvite) }
            } else if (ui != null) {
                OwnCodeCards(ui, open) { open = it }
            }
        }
    }
}

/** „Mein Code": the QR card and, from 12, the short code card; one open at a time. */
@Composable
private fun OwnCodeCards(ui: OwnCodeUi, open: String?, onOpen: (String?) -> Unit) {
    val state = ui.state
    val left = rememberLeft(state)
    val expired = state is CodeState.Ready && left <= 0L
    Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 576.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OwnQrFold(ui, open == "qr") { onOpen(if (open == "qr") null else "qr") }
            if (ui.facts?.third == true) {
                FoldCard(
                    title = label(R.string.qrScreen__shortCodeBoxTitle),
                    glyph = R.drawable.ic_hash,
                    tone = AccentTone.CYAN,
                    open = open == "short",
                    onToggle = { onOpen(if (open == "short") null else "short") },
                ) { ShortCodeCard(state, left, expired, ui.onRenew) }
            }
        }
    }
}

/** The milliseconds left of a ready code, counted down each second; 0 otherwise. */
@Composable
private fun rememberLeft(state: CodeState): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(state) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
    }
    return (state as? CodeState.Ready)?.let { maxOf(0L, it.code.until - now) } ?: 0L
}

/** The card „QR-Code zum Scannen" (OwnQrCodeCard): on the QR screen and on „Kontakt hinzufügen". */
@Composable
internal fun OwnQrFold(ui: OwnCodeUi, open: Boolean, onToggle: () -> Unit) {
    val left = rememberLeft(ui.state)
    val expired = ui.state is CodeState.Ready && left <= 0L
    FoldCard(
        title = label(R.string.qrScreen__qrBoxTitle),
        glyph = R.drawable.ic_qr_code,
        tone = AccentTone.BLUE,
        open = open,
        onToggle = onToggle,
    ) { QrCard(ui.state, left, expired, ui.facts, ui.onRenew, ui.onShare, ui.onSave) }
}

/** 0.1.11 SectionTile: the glyph in white on a tile in the full colour of [tone], as on the web. */
@Composable
internal fun SectionTile(glyph: Int, tone: AccentTone) {
    Box(Modifier.size(40.dp).background(Aregoland.colors.solid(tone), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
        Glyph(glyph, contentDescription = null, tint = Color.White, size = 20.dp)
    }
}

/** 0.1.5 CollapsibleSection as a card: its [SectionTile], the title on at most two lines, the chevron, nothing under the title; the row toggles. */
@Composable
internal fun FoldCard(
    title: String,
    glyph: Int,
    tone: AccentTone,
    open: Boolean,
    onToggle: () -> Unit,
    onUnfolded: () -> Unit = {},
    content: @Composable () -> Unit,
) {
    val c = Aregoland.colors
    val unfold = remember { MutableTransitionState(open) }
    unfold.targetState = open
    // Only once the card has its full height can something in it be brought into view (4477aih).
    LaunchedEffect(unfold.isIdle, unfold.currentState) { if (unfold.isIdle && unfold.currentState) onUnfolded() }
    Card(colors = CardDefaults.cardColors(containerColor = c.surface), modifier = Modifier.fillMaxWidth().border(1.dp, c.line, MaterialTheme.shapes.large)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle)
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SectionTile(glyph, tone)
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted)
        }
        AnimatedVisibility(unfold) { Box(Modifier.fillMaxWidth()) { content() } }
    }
}

/** „m:ss" (`formatCodeTime`). */
private fun clock(ms: Long): String {
    val s = ((ms + 999) / 1000).toInt()
    return "%d:%02d".format(s / 60, s % 60)
}

@Composable
private fun QrCard(
    state: CodeState,
    left: Long,
    expired: Boolean,
    facts: Triple<String, String?, Boolean>?,
    onRenew: () -> Unit,
    onShare: () -> Unit,
    onSave: () -> Unit,
) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        // The timer pill; its seconds stay out of the reading queue, the end is said once below.
        val (ink, ground) = when {
            expired -> c.danger to c.dangerSoft
            left < 60_000 -> c.warning to c.warningSoft
            else -> c.accent to c.accentSoft
        }
        Row(
            Modifier.padding(bottom = 24.dp).background(ground, RoundedCornerShape(50)).border(1.dp, ink.copy(alpha = 0.3f), RoundedCornerShape(50))
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Glyph(R.drawable.ic_clock, contentDescription = null, tint = ink, size = 14.dp)
            Text(
                if (expired) label(R.string.qrScreen__expired) else label(R.string.qrScreen__validFor, clock(left)),
                color = ink, fontFamily = FontFamily.Monospace, fontSize = 14.sp, fontWeight = FontWeight.Medium,
            )
        }
        val ended = label(R.string.qrScreen__codeExpired)
        Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }.clearAndSetSemantics { if (expired) contentDescription = ended }) {}

        Box(contentAlignment = Alignment.Center) {
            when (state) {
                CodeState.Loading -> WhiteTile { CircularProgressIndicator(color = Color.Gray, modifier = Modifier.size(32.dp)) }
                is CodeState.Failed -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    // Fixed dark red on the fixed white tile (1172m): the tile does not turn with the theme.
                    WhiteTile(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
                        ErrorLine(
                            label(if (state.retryLater) R.string.addContact__serverRetryLater else R.string.addContact__serverUnreachable),
                            color = Color(0xFFB91C1C),
                        )
                    }
                    RenewButton(onRenew, Modifier.padding(bottom = 24.dp))
                }
                is CodeState.Ready -> {
                    val alt = label(R.string.qrScreen__myCodeQrAlt)
                    WhiteTile(Modifier.semantics { contentDescription = alt }.then(if (expired) Modifier.alpha(0.5f) else Modifier)) {
                        QrPicture(state.qr)
                    }
                    if (expired) {
                        Column(
                            Modifier.background(c.background, RoundedCornerShape(16.dp)).border(1.dp, c.line, RoundedCornerShape(16.dp)).padding(16.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Text(ended, color = c.textMuted, fontWeight = FontWeight.Medium)
                            RenewButton(onRenew)
                        }
                    }
                }
            }
        }

        // Name and AL-ID (961: no empty heading; 1101a: never the device id).
        val alId = facts?.second ?: label(R.string.profile__idPending)
        val name = facts?.first.orEmpty()
        if (name.isNotEmpty()) {
            Text(name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = c.text, textAlign = TextAlign.Center, modifier = Modifier.padding(bottom = 4.dp))
        }
        Text(
            alId,
            color = c.accent, fontFamily = FontFamily.Monospace, fontSize = 18.sp, textAlign = TextAlign.Center,
            modifier = Modifier.padding(bottom = 24.dp).background(c.accentSoft, RoundedCornerShape(8.dp)).border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(8.dp))
                .padding(horizontal = 12.dp, vertical = 4.dp),
        )
        Text(label(R.string.qrScreen__scanHint), color = c.textMuted, fontSize = 14.sp, textAlign = TextAlign.Center)
        Text(label(R.string.qrScreen__autoRenew), color = c.textMuted, fontSize = 12.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(bottom = 8.dp))
        // 1349e: share and save only from 12 — both make something that leaves the room; hidden below, not greyed.
        if (facts?.third == true) {
            val usable = state is CodeState.Ready && !expired
            Row(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Button(
                    onClick = onShare,
                    enabled = usable,
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
                ) {
                    Glyph(R.drawable.ic_share_2, contentDescription = null, size = 20.dp)
                    Text(label(R.string.common__share), modifier = Modifier.padding(start = 8.dp))
                }
                RoundButton(onClick = onSave, enabled = usable) {
                    Glyph(R.drawable.ic_download, label(R.string.qrScreen__saveAsImage), size = 20.dp)
                }
            }
        }
    }
}

/** The white ground a QR needs (0.1.19 exception: it does not turn with the theme). */
@Composable
internal fun WhiteTile(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(
        modifier.padding(bottom = 24.dp).widthIn(max = 280.dp).fillMaxWidth().aspectRatio(1f)
            .clip(RoundedCornerShape(24.dp)).background(Color.White).padding(24.dp),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** The module matrix drawn black on white, edge to edge of its square. */
@Composable
internal fun QrPicture(matrix: Array<BooleanArray>) {
    Canvas(Modifier.fillMaxSize().clearAndSetSemantics {}) {
        val n = matrix.size
        if (n == 0) return@Canvas
        val cell = size.minDimension / n
        for (y in 0 until n) for (x in 0 until n) {
            if (matrix[y][x]) drawRect(Color.Black, Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}

@Composable
private fun RenewButton(onRenew: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aregoland.colors
    Button(onClick = onRenew, modifier = modifier, colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg)) {
        Glyph(R.drawable.ic_rotate_ccw, contentDescription = null, tint = c.accentFg, size = 16.dp)
        Text(label(R.string.qrScreen__recreate), fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 8.dp))
    }
}

/** The short code to read out: timer line, the 0.1.70 readout with copy, single use, new codes. */
@Composable
private fun ShortCodeCard(state: CodeState, left: Long, expired: Boolean, onRenew: () -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        val ink = when {
            expired -> c.danger
            left < 60_000 -> c.warning
            else -> c.textMuted
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Glyph(R.drawable.ic_clock, contentDescription = null, tint = ink, size = 12.dp)
            Text(if (expired) label(R.string.addContact__expired) else label(R.string.qrScreen__validFor, clock(left)), color = ink, fontSize = 12.sp, fontWeight = FontWeight.Medium)
        }
        when (state) {
            CodeState.Loading -> CircularProgressIndicator(color = c.accent, modifier = Modifier.size(22.dp))
            is CodeState.Failed -> ErrorLine(
                label(if (state.retryLater) R.string.addContact__serverRetryLater else R.string.addContact__serverUnreachable),
                Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
            )
            is CodeState.Ready -> CodeReadout(state.code.code, label(R.string.qrScreen__shortCodeBoxTitle), dimmed = expired, copy = true)
        }
        Text(label(R.string.addContact__singleUse), color = c.textMuted, fontSize = 12.sp, textAlign = TextAlign.Center)
        TextButton(onClick = onRenew, enabled = state !is CodeState.Loading, modifier = Modifier.fillMaxWidth()) {
            Glyph(R.drawable.ic_refresh_cw, contentDescription = null, tint = c.textMuted, size = 14.dp)
            Text(label(R.string.addContact__generateNewCodes), color = c.textMuted, modifier = Modifier.padding(start = 8.dp))
        }
    }
}

/**
 * 0.1.70 CodeReadout: the code large and spaced, read out letter by letter.
 * With [hint] its [name] stands above it and the hint below; [copy] only where
 * the code leaves this phone another way; [dimmed] (expired) is not copyable.
 */
@Composable
internal fun CodeReadout(code: String, name: String, dimmed: Boolean = false, copy: Boolean = false, hint: String? = null) {
    val c = Aregoland.colors
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val spelled = code.toList().joinToString(" ")
    Row(
        Modifier.fillMaxWidth().background(c.surface2, RoundedCornerShape(12.dp)).border(1.dp, c.line, RoundedCornerShape(12.dp)).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).then(if (dimmed) Modifier.alpha(0.4f) else Modifier), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (hint != null) {
                Text(name, Modifier.fillMaxWidth(), style = MaterialTheme.typography.labelMedium, color = c.textMuted, textAlign = TextAlign.Center)
            }
            SelectionContainer {
                Text(
                    code,
                    fontFamily = FontFamily.Monospace, fontSize = 30.sp, fontWeight = FontWeight.Bold, letterSpacing = 8.sp,
                    color = c.text, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().semantics { contentDescription = if (hint != null) spelled else "$name: $spelled" },
                )
            }
            if (hint != null) {
                Text(hint, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
            }
        }
        if (copy) {
            IconButton(
                enabled = !dimmed,
                onClick = {
                    clipboard.setText(AnnotatedString(code))
                    copied = true
                    scope.launch {
                        delay(2_000)
                        copied = false
                    }
                },
            ) {
                Glyph(if (copied) R.drawable.ic_check else R.drawable.ic_copy, label(if (copied) R.string.common__copied else R.string.common__copy), tint = c.textMuted, size = 18.dp)
            }
        }
    }
}
