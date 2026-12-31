@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.people.RequestAnswer
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The answer to an incoming contact request in the native app (card 4 4.28,
 * the web's `ContactRequestDialog`, cover 4477ar), drawn through the
 * Native-Bausteine mapping as the centred dialog (0.1.8 frame): the 80 dp
 * initials circle, the sender's name as the title, the AL-ID line (monospace;
 * „AL-ID unbekannt" for a stranger, 0.1.60), „{name} möchte sich mit dir
 * verbinden.", the accent hint card, then the answers stacked full width —
 * „Ablehnen" (secondary) and „Blockieren" (ghost in the danger tone). Every
 * value and every answer is [RequestAnswer]'s, i.e. the core's.
 *
 * „Annehmen" (primary, 4477as) saves the contact here at once and keeps the
 * sheet open with what came of it („… hinzugefügt — die Verbindung wird
 * hergestellt, sobald die Person online ist") and „Fertig".
 */

/**
 * The dialog with its request; closes itself when the request is gone
 * (answered on another device) — but not after its own „Annehmen": then it
 * stays and says what came of it until „Fertig" (0.1.56).
 */
@Composable
fun RequestDialogHost(answer: RequestAnswer, id: String, tick: Int, onClose: () -> Unit) {
    val unknown = label(R.string.menschen__unknownLabel)
    var shown by remember(id) { mutableStateOf<RequestAnswer.Shown?>(null) }
    var read by remember(id) { mutableStateOf(false) }
    var accepted by remember(id) { mutableStateOf<RequestAnswer.Accepted?>(null) }
    var busy by remember(id) { mutableStateOf(false) }
    // 6958k: the accept removes the request itself and so sets off a reread before it has said what came of it;
    // while an answer runs nothing is read, and an answer that was refused reads once more when it is through.
    LaunchedEffect(id, tick, busy) {
        if (busy || accepted != null) return@LaunchedEffect
        shown = withContext(Dispatchers.Default) { answer.read(id, unknown) }
        read = true
    }
    if (read && shown == null && accepted == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val scope = rememberCoroutineScope()
    shown?.let { s ->
        val run = { act: (RequestAnswer.Shown) -> Unit ->
            if (!busy) {
                busy = true
                scope.launch {
                    withContext(Dispatchers.Default) { act(s) }
                    busy = false
                    onClose()
                }
            }
        }
        val result = accepted?.let { a ->
            label(if (a.sent) R.string.contactRequest__acceptedToast else R.string.contactRequest__acceptedOfflineToast, a.name)
        }
        RequestDialog(
            s,
            busy = busy,
            result = result,
            onDismiss = { if (!busy) onClose() },
            onAccept = {
                if (!busy) {
                    busy = true
                    scope.launch {
                        // A refused accept (the store said no, a profile's request) leaves the sheet as it was, as on the web.
                        accepted = withContext(Dispatchers.Default) { answer.accept(s.request, unknown) }
                        busy = false
                    }
                }
            },
            onDecline = { run { answer.decline(it.request) } },
            onBlock = { run { answer.block(it.request) } },
        )
    }
}

/** The dialog itself. */
@Composable
fun RequestDialog(
    shown: RequestAnswer.Shown,
    busy: Boolean = false,
    result: String? = null,
    onDismiss: () -> Unit = {},
    onAccept: () -> Unit = {},
    onDecline: () -> Unit = {},
    onBlock: () -> Unit = {},
) {
    val c = Aregoland.colors
    val title = label(R.string.contactRequest__title)
    BasicAlertDialog(onDismissRequest = onDismiss, modifier = Modifier.semantics { paneTitle = title }) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                // The answer's area stands before there is one (0.1.64), so the result is announced when it comes.
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                    if (result != null) {
                        Row(
                            Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp)).border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Glyph(R.drawable.ic_user_check, contentDescription = null, tint = c.accent, size = 16.dp)
                            Text(result, style = MaterialTheme.typography.bodyMedium, color = c.accent)
                        }
                    }
                }
                if (result != null) {
                    Button(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text(label(R.string.common__done)) }
                    return@Column
                }
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(80.dp).background(c.iconBlueSolid, CircleShape), contentAlignment = Alignment.Center) {
                        Text(shown.initials, color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            shown.name,
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.semantics { heading() },
                        )
                        // 6958: without a name the title is the AL-ID; it does not stand there twice.
                        if (shown.alId != shown.name) Text(
                            shown.alId ?: label(R.string.profile__alIdUnknown),
                            style = MaterialTheme.typography.bodyMedium,
                            color = c.textMuted,
                            fontFamily = if (shown.alId != null) FontFamily.Monospace else null,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                        // 6958: only the device id is checked against the key; of the AL-ID only the shape is.
                        if (shown.alId != null) Text(
                            label(if (shown.senderNamed) R.string.contactRequest__uncheckedNameAndId else R.string.contactRequest__uncheckedId),
                            style = MaterialTheme.typography.bodySmall,
                            color = c.textMuted,
                            textAlign = TextAlign.Center,
                        )
                    }
                    Text(label(R.string.contactRequest__body, shown.name), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                }
                Row(
                    Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp)).border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.accent, size = 16.dp)
                    Text(label(R.string.contactRequest__hint), style = MaterialTheme.typography.bodySmall, color = c.accent)
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onAccept, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        if (busy) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
                        } else {
                            Glyph(R.drawable.ic_user_check, contentDescription = null, size = 18.dp)
                        }
                        Text(label(R.string.contactRequest__accept), modifier = Modifier.padding(start = 8.dp))
                    }
                    OutlinedButton(onClick = onDecline, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Glyph(R.drawable.ic_circle_x, contentDescription = null, size = 18.dp)
                        Text(label(R.string.contactRequest__reject), modifier = Modifier.padding(start = 8.dp))
                    }
                    TextButton(onClick = onBlock, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Glyph(R.drawable.ic_ban, contentDescription = null, tint = c.danger, size = 18.dp)
                        Text(label(R.string.contactRequest__block), color = c.danger, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
    }
}
