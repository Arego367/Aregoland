@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.house.HouseShut
import eu.aregoland.app.house.HouseWaiting
import eu.aregoland.app.house.houseBanNotice
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.day.LineGlyph
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The houses that cannot be entered (card 6 6.73, covers 4478fv and 4478gb),
 * the web's `ServerlessHouse.tsx`, `RefusedHouseCard.tsx` and
 * `LeaveHouse.tsx`: a house without a server has a plain row and a window that
 * says who opens it again; one whose server refuses me shows a card in place
 * of its content, with the way out.
 */

/** `circleTone` (0.1.63): the eight solid tones, by the house's id. */
private val CIRCLE = listOf(AccentTone.AMBER, AccentTone.GREEN, AccentTone.TEAL, AccentTone.CYAN, AccentTone.BLUE, AccentTone.INDIGO, AccentTone.VIOLET, AccentTone.PINK)

@Composable
private fun LettersCircle(id: String, letters: String, size: Dp) {
    val tone = CIRCLE[id.fold(0) { sum, ch -> (sum + ch.code) % 997 } % CIRCLE.size]
    // Beside the name it says nothing of its own.
    Box(Modifier.size(size).background(Aregoland.colors.solid(tone), CircleShape).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
        Text(letters, color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

/** The clock and „Wartet auf seinen Server". */
@Composable
private fun WaitingLine(modifier: Modifier = Modifier) {
    val style = MaterialTheme.typography.bodySmall
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        LineGlyph(R.drawable.ic_clock, 12.sp, style, Aregoland.colors.textMuted)
        Text(label(R.string.spaces__pendingHouseState), style = style, color = Aregoland.colors.textMuted)
    }
}

/** The row of a house without a server: nothing of the house itself but its name. */
@Composable
internal fun WaitingHouseRow(id: String, house: HouseWaiting, onOpen: () -> Unit, grip: (@Composable () -> Unit)? = null) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(c.surface).border(1.dp, c.line, shape).clickable(role = Role.Button, onClick = onOpen).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LettersCircle(id, house.letters, 56.dp)
        Column(Modifier.weight(1f)) {
            Text(house.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            WaitingLine(Modifier.padding(top = 4.dp))
        }
        grip?.invoke()
    }
}

/** What every way into a house without a server ends at. [onConnect] = „Server verbinden", for who may. */
@Composable
internal fun WaitingHouseWindow(id: String, house: HouseWaiting, onConnect: () -> Unit, onClose: () -> Unit) {
    val c = Aregoland.colors
    BasicAlertDialog(onDismissRequest = onClose, modifier = Modifier.semantics { paneTitle = house.name }) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                LettersCircle(id, house.letters, 64.dp)
                Text(house.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = c.text, textAlign = TextAlign.Center)
                WaitingLine()
                Text(
                    label(if (house.runs) R.string.spaces__serverlessHouseBody else R.string.spaces__serverlessHouseBodyMember),
                    style = MaterialTheme.typography.bodyMedium, color = c.text, textAlign = TextAlign.Center,
                )
                if (house.runs) Button(onClick = onConnect, modifier = Modifier.padding(top = 4.dp)) { Text(label(R.string.spaces__pendingHouseConnect), textAlign = TextAlign.Center) }
                OutlinedButton(onClick = onClose, modifier = Modifier.fillMaxWidth()) { Text(label(R.string.common__close)) }
            }
        }
    }
}

/**
 * In place of a house's content when its server refuses me: the server is named
 * as the source, a ban with its own notice and never a reason. [onLeave] answers
 * the core's word; the house is gone from here at `left`.
 */
@Composable
internal fun RefusedHouse(name: String, refused: HouseShut.Refused, onLeave: suspend () -> String) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    val context = LocalContext.current
    var stage by rememberSaveable { mutableIntStateOf(0) }
    Column(
        Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.textMuted, size = 40.dp)
        Text(label(R.string.spaces__refusedTitle), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, color = c.text, textAlign = TextAlign.Center)
        Text(
            if (refused.banned) context.houseBanNotice(refused.until, null) else label(R.string.spaces__refusedDesc),
            style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center,
        )
        Text(label(R.string.spaces__refusedKeepHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
        TextButton(onClick = { stage = 1 }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).background(c.dangerSoft, RoundedCornerShape(12.dp))) {
            Glyph(R.drawable.ic_log_out, contentDescription = null, tint = c.danger, size = 18.dp)
            Text(label(R.string.hausSettings__leave), Modifier.padding(start = 8.dp), color = c.danger, textAlign = TextAlign.Center)
        }
    }
    if (stage > 0) LeaveConfirm(name, refused, stage, onStage = { stage = it }, onLeave)
}

/** Leaving asks twice (0.1.8); a refusal of the signing says so and leaves the house where it is. */
@Composable
private fun LeaveConfirm(name: String, refused: HouseShut.Refused, stage: Int, onStage: (Int) -> Unit, onLeave: suspend () -> String) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf<Int?>(null) }
    val leave = label(R.string.hausSettings__leave)
    val close = { if (!busy) onStage(0) }
    AlertDialog(
        onDismissRequest = close,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(if (stage == 1) label(R.string.hausSettings__leaveTitle, name) else label(R.string.common__confirmSureTitle)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    when {
                        stage > 1 -> label(R.string.hausSettings__leaveFinal, name)
                        refused.banned -> label(R.string.hausSettings__leaveRefusedDesc)
                        else -> "${label(R.string.hausSettings__leaveRefusedDesc)} ${label(R.string.hausSettings__leaveRefusedBack)}"
                    },
                )
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) { failed?.let { ErrorLine(label(it)) } }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    if (stage == 1) onStage(2)
                    else if (!busy) {
                        busy = true
                        failed = null
                        scope.launch {
                            val word = withContext(Dispatchers.Default) { runCatching { onLeave() }.getOrDefault("not-signed") }
                            busy = false
                            when (word) {
                                "left" -> onStage(0)
                                "not-member" -> failed = R.string.hausSettings__leaveNotMember
                                else -> failed = R.string.hausSettings__leaveFailed
                            }
                        }
                    }
                },
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) { Text(if (stage == 1) leave else label(R.string.common__confirmYes, leave)) }
        },
        dismissButton = {
            Button(onClick = close, enabled = !busy, colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg)) { Text(label(R.string.common__cancel)) }
        },
    )
}
