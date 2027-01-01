package eu.aregoland.app.ui.onboarding

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.account.JoinAccount
import eu.aregoland.app.account.JoinDoor
import eu.aregoland.app.qr.QrEncode
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.CodeField
import eu.aregoland.app.ui.people.QrPicture
import eu.aregoland.app.ui.people.WhiteTile
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandShape
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The code as text and as the QR matrix. */
private class ShownCode(val text: String, val matrix: Array<BooleanArray>)

/**
 * „Vorhandenes Konto hinzufügen" (card 2 2.4.13a door C, cover 4476bv) — the
 * web's device door of `OnboardingScreen` 1:1: back to the choice, the teal
 * tile with title and hint, the reason in its place, what a waiting device
 * waits for, this phone's code as QR and as text to copy. Once the other
 * device sent the account's anchor, the short code field stands above the QR
 * (the QR stays: a stranger's anchor may have come first, 1301ab). While it
 * joins only the spinner line stands. „Kein anderes Gerät mehr?" comes with the
 * account rescue (7353a). The steps themselves are [JoinAccount]'s.
 */
@Composable
internal fun JoinScreen(door: JoinDoor, onBack: () -> Unit, onDone: () -> Unit) {
    var code by remember { mutableStateOf<ShownCode?>(null) }
    var seen by remember { mutableStateOf<JoinAccount.Seen?>(null) }
    var typed by remember { mutableStateOf("") }
    var codeError by remember { mutableStateOf<String?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var joining by remember { mutableStateOf(false) }
    var arrived by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val join = door.join
    val generalError = label(R.string.onboarding__deviceAddError)
    val held = label(R.string.deviceHold__joinHeld)
    val wrong = label(R.string.onboarding__deviceCodeWrong)

    LaunchedEffect(door) {
        join.onSeen = { s -> scope.launch { seen = s } }
        try {
            val made = withContext(Dispatchers.IO) { runCatching { door.open()?.let { ShownCode(it, QrEncode.encode(it)) } }.getOrNull() }
            if (made == null) failure = generalError else code = made
            awaitCancellation()
        } finally {
            join.onSeen = {}
            withContext(NonCancellable + Dispatchers.IO) { runCatching { door.close() } }
        }
    }
    BackHandler { if (!joining) onBack() }

    val submit: () -> Unit = submit@{
        if (joining || typed.length != PAIR_CODE_LENGTH) return@submit
        joining = true
        codeError = null
        failure = null
        scope.launch {
            val out = withContext(Dispatchers.IO) { runCatching { join.join(typed) }.getOrElse { JoinAccount.Outcome.Failed(it.javaClass.simpleName) } }
            when (out) {
                is JoinAccount.Outcome.Joined -> {
                    onDone()
                    return@launch
                }
                JoinAccount.Outcome.WrongCode -> codeError = wrong
                JoinAccount.Outcome.Held -> failure = held
                is JoinAccount.Outcome.Failed -> failure = generalError
                JoinAccount.Outcome.OnlyLegacy, JoinAccount.Outcome.Empty -> Unit
            }
            joining = false
        }
    }

    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        TextButton(onClick = onBack, enabled = !joining, modifier = Modifier.heightIn(min = 48.dp)) {
            Glyph(R.drawable.ic_arrow_left, contentDescription = null, size = 18.dp, modifier = Modifier.mirrorInRtl())
            Text(label(R.string.onboarding__backToChoice), Modifier.padding(start = 8.dp))
        }
        // One group: the places for what comes later stand from the start, so it
        // is read out when it comes (0.1.64), and add no gap while they are empty.
        Column {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                DoorTile(R.drawable.ic_smartphone, c.iconTealSolid, Color.White)
                Column(Modifier.weight(1f)) {
                    Text(label(R.string.onboarding__doorDeviceTitle), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = c.text)
                    Text(label(R.string.onboarding__deviceShowHint), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
            Box(Modifier.refusalInView(failure, standing = true).semantics { liveRegion = LiveRegionMode.Assertive }) {
                failure?.let { ErrorLine(it, Modifier.padding(top = 16.dp)) }
            }
            DeviceHoldNotice(join, Modifier.padding(top = 16.dp))
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                if (joining) {
                    Column(
                        Modifier.fillMaxWidth().padding(vertical = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        CircularProgressIndicator(Modifier.size(28.dp), color = c.accent)
                        Text(label(R.string.onboarding__deviceJoining), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                    }
                } else if (seen?.legacy == true) {
                    NoticeBox(NoticeKind.WARNING, label(R.string.onboarding__deviceCodeOldDevice), Modifier.padding(top = 16.dp))
                }
            }
        }
        if (!joining) {
            if (seen?.coded == true) {
                CodeEntry(
                    typed,
                    refusal = codeError,
                    arrived = arrived,
                    onArrived = { arrived = true },
                    onChange = {
                        typed = join.normalize(it)
                        codeError = null
                    },
                    onSubmit = submit,
                )
            }
            val shown = code
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                if (shown != null) {
                    val alt = label(R.string.onboarding__deviceQrAlt)
                    WhiteTile(Modifier.semantics { contentDescription = alt }) { QrPicture(shown.matrix) }
                } else if (failure == null) {
                    WhiteTile { CircularProgressIndicator(color = Color.Gray, modifier = Modifier.size(24.dp)) }
                }
            }
            NoticeBox(NoticeKind.INFO, label(R.string.onboarding__deviceWaiting))
            if (shown != null) {
                Readout(shown.text, label(R.string.onboarding__deviceCodeTextLabel))
                Text(label(R.string.onboarding__deviceCodeTextHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
    }
}

/** Where the parts of [CodeEntry] stand, in px from its top; read only after layout. */
private class EntryPlaces {
    var boxesTop = 0
    var boxesBottom = 0
    var lineBottom = 0
    var bottom = 0
}

/**
 * The short code field with its button, kept in sight (4476cn). Each time by the
 * smallest scroll, and none when it is in view already:
 *  - it comes for the first time: label and boxes, once ([arrived]), without focus;
 *  - it comes back with a refusal (it is gone while the phone joins): the reason;
 *  - while somebody writes: boxes, line and button together above the keyboard.
 *    Where that is too tall, the boxes, and with the last character the button.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CodeEntry(typed: String, refusal: String?, arrived: Boolean, onArrived: () -> Unit, onChange: (String) -> Unit, onSubmit: () -> Unit) {
    val requester = remember { BringIntoViewRequester() }
    val places = remember { EntryPlaces() }
    var writing by remember { mutableStateOf(false) }
    val length by rememberUpdatedState(typed.length)
    val view = LocalView.current
    val density = LocalDensity.current
    val insets = WindowInsets.safeDrawing
    // What [FirstRunPage] leaves to its scrolling page: the window without bars and keyboard.
    fun room(): Int = view.height - insets.getTop(density) - insets.getBottom(density)
    suspend fun show(top: Int, bottom: Int) = requester.bringIntoView(Rect(0f, top.toFloat(), 1f, bottom.toFloat()))

    LaunchedEffect(Unit) {
        if (refusal == null && arrived) return@LaunchedEffect
        onArrived()
        // The next frame: only then are the places known.
        withFrameNanos {}
        if (refusal == null) show(0, places.boxesBottom) else show(maxOf(0, places.lineBottom - room()), places.lineBottom)
    }
    LaunchedEffect(Unit) {
        snapshotFlow { if (writing) room() to length else null }.collectLatest { now ->
            if (now == null) return@collectLatest
            withFrameNanos {}
            val (room, count) = now
            val end = places.bottom + with(density) { 8.dp.roundToPx() }
            when {
                end - places.boxesTop <= room -> show(places.boxesTop, end)
                count == PAIR_CODE_LENGTH -> show(end - room, end)
                else -> show(places.boxesTop, places.boxesTop + room)
            }
        }
    }
    Column(
        Modifier.bringIntoViewRequester(requester).onSizeChanged { places.bottom = it.height }.onFocusChanged { writing = it.hasFocus },
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.onSizeChanged { places.lineBottom = it.height }) {
            CodeField(
                typed,
                name = label(R.string.onboarding__deviceCodeLabel),
                hint = label(R.string.onboarding__deviceCodeHint),
                enabled = true,
                refusal = refusal,
                onChange = onChange,
                onDone = onSubmit,
                fieldModifier = Modifier.onPlaced {
                    places.boxesTop = it.positionInParent().y.roundToInt()
                    places.boxesBottom = places.boxesTop + it.size.height
                },
            )
        }
        Button(onClick = onSubmit, enabled = typed.length == PAIR_CODE_LENGTH, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(label(R.string.onboarding__deviceCodeButton))
        }
    }
}

/** 0.1.46 ReadoutField: the label and „Kopieren" above, the value on ONE line that scrolls sideways and can be marked. */
@Composable
private fun Readout(value: String, name: String) {
    val c = Aregoland.colors
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableIntStateOf(0) }
    var refused by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied > 0) {
            delay(2_000)
            copied = 0
        }
    }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f), style = MaterialTheme.typography.labelMedium, color = c.textMuted)
            TextButton(
                onClick = {
                    refused = runCatching { clipboard.setText(AnnotatedString(value)) }.isFailure
                    if (!refused) copied++
                },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Glyph(if (copied > 0) R.drawable.ic_check else R.drawable.ic_copy, contentDescription = null, size = 16.dp)
                Text(label(if (copied > 0) R.string.common__copied else R.string.common__copy), Modifier.padding(start = 6.dp).semantics { liveRegion = LiveRegionMode.Polite })
            }
        }
        Box(
            Modifier.fillMaxWidth().background(c.surface2, RoundedCornerShape(AregolandShape.radiusLg))
                .border(1.dp, c.line, RoundedCornerShape(AregolandShape.radiusLg)).heightIn(min = 44.dp)
                .horizontalScroll(rememberScrollState()).padding(12.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            SelectionContainer {
                Text(value, fontFamily = FontFamily.Monospace, fontSize = 13.sp, color = c.text, maxLines = 1, softWrap = false)
            }
        }
        Box(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
            if (refused) ErrorLine(label(R.string.common__copyFailedByHand), Modifier.padding(top = 6.dp))
        }
    }
}

/**
 * What this phone waits for and for whom (1951b; the web's
 * `DeviceHoldWaitingNotice`): kept in the core, so it stands after a restart
 * too; asked at the server when shown. Ended without a yes, it says so once.
 * Draws nothing while the phone waits for nobody.
 */
@Composable
internal fun DeviceHoldNotice(join: JoinAccount, modifier: Modifier = Modifier) {
    var waiting by remember { mutableStateOf<Waiting?>(null) }
    var declined by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    suspend fun reload() {
        val now = withContext(Dispatchers.IO) { runCatching { join.waiting() }.getOrNull() }
        val names = now?.optJSONArray("guardianNames")
        if (now == null && waiting != null && join.declined) declined = true
        waiting = now?.let { w -> Waiting(names?.let { a -> List(a.length()) { a.getString(it) } }.orEmpty(), w.optBoolean("approved")) }
    }
    DisposableEffect(join) {
        join.onHold = { scope.launch { reload() } }
        onDispose { join.onHold = {} }
    }
    LaunchedEffect(join) {
        reload()
        withContext(Dispatchers.IO) { runCatching { join.refreshHold() } }
        reload()
    }
    Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        val w = waiting
        if (w != null) {
            val name = if (w.names.size > 1) label(R.string.deviceTrust__guardianEither, w.names[0], w.names[1]) else w.names.firstOrNull()
            NoticeBox(
                if (w.approved) NoticeKind.HINT else NoticeKind.INFO,
                when {
                    w.approved && name != null -> label(R.string.deviceHold__waitingApproved, name)
                    w.approved -> label(R.string.deviceHold__waitingApprovedNoName)
                    name != null -> label(R.string.deviceHold__waiting, name)
                    else -> label(R.string.deviceHold__waitingNoName)
                },
                modifier,
            )
        } else if (declined) {
            NoticeBox(NoticeKind.WARNING, label(R.string.deviceHold__waitingDeclined), modifier)
        }
    }
}

private class Waiting(val names: List<String>, val approved: Boolean)

/** The core's `PAIR_CODE_LENGTH`. */
private const val PAIR_CODE_LENGTH = 6
