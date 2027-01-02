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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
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
import eu.aregoland.app.people.ShareAnswer
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The answer to a recommendation in the native app (card 4 4.29, the web's
 * `ContactShareDialog`, cover 7109), drawn as the contact request's dialog
 * ([RequestDialog]): the initials circle, the recommended person's name as the
 * title, the AL-ID where one is known, who recommends, the cyan hint card,
 * then „Anfragen" and „Verwerfen". After „Anfragen" the sheet stays and says
 * what came of it (0.1.56). Every value and every answer is [ShareAnswer]'s.
 */

/** The dialog with its recommendation; closes itself when it is gone, but not after its own „Anfragen". */
@Composable
fun RecommendDialogHost(answer: ShareAnswer, id: String, tick: Int, onClose: () -> Unit) {
    val unknown = label(R.string.menschen__unknownLabel)
    var shown by remember(id) { mutableStateOf<ShareAnswer.Shown?>(null) }
    var read by remember(id) { mutableStateOf(false) }
    var outcome by remember(id) { mutableStateOf<ShareAnswer.Outcome?>(null) }
    var busy by remember(id) { mutableStateOf(false) }
    // While a request runs nothing is read: it takes the recommendation away before it has said what came of it.
    LaunchedEffect(id, tick, busy) {
        if (busy || outcome != null) return@LaunchedEffect
        shown = withContext(Dispatchers.Default) { answer.read(id, unknown) }
        read = true
    }
    if (read && shown == null && outcome == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val scope = rememberCoroutineScope()
    shown?.let { s ->
        RecommendDialog(
            s,
            busy = busy,
            outcome = outcome,
            onDismiss = { if (!busy) onClose() },
            onRequest = {
                if (!busy) {
                    busy = true
                    scope.launch {
                        outcome = withContext(Dispatchers.IO) { runCatching { answer.request(s) }.getOrDefault(ShareAnswer.Outcome.FAILED) }
                        busy = false
                    }
                }
            },
            onDrop = {
                if (!busy) {
                    busy = true
                    scope.launch {
                        withContext(Dispatchers.Default) { answer.dismiss(s) }
                        onClose()
                    }
                }
            },
        )
    }
}

/** The dialog itself. */
@Composable
fun RecommendDialog(
    shown: ShareAnswer.Shown,
    busy: Boolean = false,
    outcome: ShareAnswer.Outcome? = null,
    onDismiss: () -> Unit = {},
    onRequest: () -> Unit = {},
    onDrop: () -> Unit = {},
) {
    val c = Aregoland.colors
    val title = label(R.string.contactShare__title)
    BasicAlertDialog(onDismissRequest = onDismiss, modifier = Modifier.semantics { paneTitle = title }) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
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
                        // An older recommendation brings no AL-ID: the line is left out.
                        if (shown.alId != null && shown.alId != shown.name) Text(
                            shown.alId,
                            style = MaterialTheme.typography.bodyMedium,
                            color = c.textMuted,
                            fontFamily = FontFamily.Monospace,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                    }
                    Text(label(R.string.contactShare__body, shown.fromName, shown.name), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                }
                Row(
                    Modifier.fillMaxWidth().background(c.iconCyanSoft, RoundedCornerShape(12.dp)).border(1.dp, c.iconCyan.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
                        .padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.iconCyan, size = 16.dp)
                    Text(label(R.string.contactShare__hint), style = MaterialTheme.typography.bodySmall, color = c.iconCyan)
                }
                // The result's area stands before there is one (0.1.64), so it is announced when it comes.
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                    when (outcome) {
                        ShareAnswer.Outcome.SENT -> NoticeBox(NoticeKind.SAFE, label(R.string.contactRequest__sentToast))
                        ShareAnswer.Outcome.WAITS -> NoticeBox(NoticeKind.INFO, label(R.string.contactShare__noKeyToast, shown.fromName, shown.name))
                        ShareAnswer.Outcome.REFUSED -> NoticeBox(NoticeKind.INFO, label(R.string.contactRequest__refusedLink, shown.name))
                        ShareAnswer.Outcome.FAILED -> NoticeBox(NoticeKind.WARNING, label(R.string.spaces__insertContactFailed, shown.name))
                        null -> Unit
                    }
                }
                if (outcome != null) {
                    Button(onClick = onDismiss, modifier = Modifier.fillMaxWidth()) { Text(label(R.string.common__done)) }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onRequest, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            if (busy) {
                                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
                            } else {
                                Glyph(R.drawable.ic_user_plus, contentDescription = null, size = 18.dp)
                            }
                            Text(label(R.string.contactShare__request), modifier = Modifier.padding(start = 8.dp))
                        }
                        OutlinedButton(onClick = onDrop, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                            Glyph(R.drawable.ic_circle_x, contentDescription = null, size = 18.dp)
                            Text(label(R.string.contactShare__dismiss), modifier = Modifier.padding(start = 8.dp))
                        }
                    }
                }
            }
        }
    }
}
