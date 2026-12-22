@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import android.widget.Toast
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.people.ShareConsent
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Mit dir geteilt" in the native app (card 4 4.81, the web's
 * `PendingShareDialog`, 4477pi), drawn like the request's answer
 * ([RequestDialog]): who wants to share what, the hint that nothing shows
 * before a yes, „Annehmen" and „Ablehnen". What the answers do is
 * [ShareConsent]'s, i.e. the core's.
 */

/**
 * The dialog over [person]'s waiting shares, oldest first: after an answer
 * the next one of the same person stands, after the last it closes — also
 * when the sharer withdrew it meanwhile.
 */
@Composable
fun ShareDialogHost(consent: ShareConsent, person: String, tick: Int, onClose: () -> Unit) {
    val context = LocalContext.current
    val unknown = label(R.string.menschen__unknownLabel)
    var shown by remember(person) { mutableStateOf<ShareConsent.Shown?>(null) }
    var read by remember(person) { mutableStateOf(false) }
    var busy by remember(person) { mutableStateOf(false) }
    LaunchedEffect(person, tick) {
        shown = withContext(Dispatchers.Default) { consent.next(person, unknown) }
        read = true
    }
    if (read && shown == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val scope = rememberCoroutineScope()
    val failed = label(R.string.common__notChecked__failed)
    val answer = { act: () -> Boolean ->
        if (!busy) {
            busy = true
            scope.launch {
                val done = withContext(Dispatchers.Default) { runCatching(act).getOrDefault(false) }
                if (!done) Toast.makeText(context.applicationContext, failed, Toast.LENGTH_LONG).show()
                // The next one stands before the buttons work again: no tap can hit the answered one.
                shown = withContext(Dispatchers.Default) { consent.next(person, unknown) }
                busy = false
            }
        }
    }
    shown?.let { s ->
        ShareDialog(
            ShareConsent.text(context, s),
            busy = busy,
            onDismiss = { if (!busy) onClose() },
            onAccept = { answer { consent.accept(s.id) } },
            onDecline = { answer { consent.decline(s.id); true } },
        )
    }
}

/** The dialog itself; [body] is the one sentence (`pendingShareText`). */
@Composable
fun ShareDialog(body: String, busy: Boolean = false, onDismiss: () -> Unit = {}, onAccept: () -> Unit = {}, onDecline: () -> Unit = {}) {
    val c = Aregoland.colors
    val title = label(R.string.shareConsent__title)
    BasicAlertDialog(onDismissRequest = onDismiss, modifier = Modifier.semantics { paneTitle = title }) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 6.dp) {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(64.dp).background(c.iconGreenSoft, CircleShape), contentAlignment = Alignment.Center) {
                        Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.iconGreen, size = 28.dp)
                    }
                    Text(
                        title,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(body, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                }
                Row(
                    Modifier.fillMaxWidth().background(c.iconGreenSoft, RoundedCornerShape(12.dp))
                        .border(1.dp, c.iconGreen.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.iconGreen, size = 16.dp)
                    Text(label(R.string.shareConsent__hint), style = MaterialTheme.typography.bodySmall, color = c.iconGreen)
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onAccept, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        if (busy) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
                        } else {
                            Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp)
                        }
                        Text(label(R.string.common__accept), modifier = Modifier.padding(start = 8.dp))
                    }
                    OutlinedButton(onClick = onDecline, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                        Glyph(R.drawable.ic_circle_x, contentDescription = null, size = 18.dp)
                        Text(label(R.string.common__reject), modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }
    }
}
