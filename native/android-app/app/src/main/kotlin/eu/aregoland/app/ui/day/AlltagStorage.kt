package eu.aregoland.app.ui.day

import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.widget.Toast
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The full device storage in Alltag (card 5, card 0 0.48; the web's
 * `StorageFailureNotice` on `dayStorageKeys`, 4477aeq): one card for all of
 * Alltag, above its bar and at the top of its forms. A state, no message: it
 * stands until something goes through again. Whether that is so the core
 * answers (`frame` `storage`), which tries it; asked again with every change
 * and when the person comes back from making room.
 */

/** The place stands always, empty while everything is stored, so the card is read out when it comes. */
@Composable
internal fun StorageNotice(day: DayView, modifier: Modifier = Modifier) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    var refusal by remember { mutableStateOf<String?>(null) }
    val inFront = LocalWindowInfo.current.isWindowFocused
    Reread(day, inFront, tick = { tick }) { refusal = withContext(Dispatchers.Default) { runCatching { day.storageRefusal() }.getOrNull() } }
    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        refusal?.let { StorageCard(full = it == DayView.STORAGE_FULL, modifier) }
    }
}

@Composable
private fun StorageCard(full: Boolean, modifier: Modifier) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.fillMaxWidth().background(colors.dangerSoft, shape).border(1.dp, colors.danger.copy(alpha = 0.3f), shape).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Glyph(R.drawable.ic_hard_drive, null, tint = colors.danger, size = 18.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(label(R.string.calendar__storageFullTitle), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
            // Making room helps only where there is none left.
            if (full) {
                Text(label(R.string.calendar__storageFullBody), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
                OutlinedButton(onClick = { openDeviceStorage(context) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.storage__writeFullAction)) }
            }
        }
    }
}

/** What fills this device is the device's own: its page „Speicher", or the settings where it has none. */
private fun openDeviceStorage(context: Context) {
    for (page in listOf(Settings.ACTION_INTERNAL_STORAGE_SETTINGS, Settings.ACTION_SETTINGS)) {
        if (runCatching { context.startActivity(Intent(page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
    }
}

/**
 * A save that did not go through: the form stays with what was typed, and its
 * top, where [StorageNotice] stands, comes into view. When it was not the
 * storage, a short word says so.
 */
internal suspend fun notKept(day: DayView, context: Context, scroll: ScrollState) {
    val storage = withContext(Dispatchers.Default) { runCatching { day.storageRefusal() }.getOrNull() }
    if (storage == null) Toast.makeText(context, R.string.common__error, Toast.LENGTH_LONG).show() else scroll.animateScrollTo(0)
}
