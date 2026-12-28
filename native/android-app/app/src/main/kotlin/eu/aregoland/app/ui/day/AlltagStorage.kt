package eu.aregoland.app.ui.day

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.wrapContentHeight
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
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The full device storage in Alltag (card 5, card 0 0.48; the web's
 * `StorageFailureNotice` on `dayStorageKeys`, 4477aeq): one card for all of
 * Alltag, above its bar. A state, no message: it stands until something goes
 * through again. Whether that is so the core answers (`frame` `storage`),
 * which tries it; asked again with every change and when the person comes back
 * from making room. The pages have no card: there a refused press is said
 * directly under its button ([RefusalLine], 4477afl).
 */

/** What the tab has below the card while it is not there, and the window it stands in, in px; 0 until laid out. */
internal data class NoticeRoom(val below: Int = 0, val window: Int = 0) {
    /** The card stays out of the way: with it the content keeps half of the window. Asked with the whole card's height, so its form never swings. */
    fun takes(card: Int): Boolean = window == 0 || (below - card) * 2 >= window
}

/** From this font size on a sentence and its button both need the whole width. */
private const val LARGE_FONT = 1.3f

/** The place stands always, empty while everything is stored, so the card is read out when it comes. */
@Composable
internal fun StorageNotice(day: DayView, room: NoticeRoom, modifier: Modifier = Modifier) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    var refusal by remember { mutableStateOf<String?>(null) }
    val inFront = LocalWindowInfo.current.isWindowFocused
    Reread(day, inFront, tick = { tick }) { refusal = withContext(Dispatchers.Default) { runCatching { day.storageRefusal() }.getOrNull() } }
    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        when (refusal) {
            null -> Unit
            DayView.STORAGE_FULL -> WholeOrShort(room, whole = { StorageCard(full = true, modifier) }, short = { ShortStorageCard(modifier) })
            else -> StorageCard(full = false, modifier)
        }
    }
}

/** [whole] where it leaves the content enough of the window ([NoticeRoom.takes]), else [short]. */
@Composable
private fun WholeOrShort(room: NoticeRoom, whole: @Composable () -> Unit, short: @Composable () -> Unit) {
    SubcomposeLayout { constraints ->
        val all = subcompose("whole", whole).map { it.measure(constraints) }
        val shown = if (room.takes(all.maxOfOrNull { it.height } ?: 0)) all else subcompose("short", short).map { it.measure(constraints) }
        layout(shown.maxOfOrNull { it.width } ?: 0, shown.maxOfOrNull { it.height } ?: 0) { shown.forEach { it.place(0, 0) } }
    }
}

/** What is wrong and the way out; the sentence between them falls away. On a turned phone always in one row. */
@Composable
private fun ShortStorageCard(modifier: Modifier) {
    val place = modifier.storageBox().padding(horizontal = 16.dp, vertical = 8.dp)
    val title: @Composable (Modifier) -> Unit = { StorageTitle(it) }
    val wide = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    if (!wide && LocalDensity.current.fontScale > LARGE_FONT) {
        Column(place, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            title(Modifier.fillMaxWidth())
            StorageButton()
        }
    } else {
        Row(place, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            title(Modifier.weight(1f))
            StorageButton()
        }
    }
}

@Composable
private fun Modifier.storageBox(): Modifier {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    return fillMaxWidth().background(colors.dangerSoft, shape).border(1.dp, colors.danger.copy(alpha = 0.3f), shape)
}

@Composable
private fun StorageTitle(modifier: Modifier = Modifier) {
    val style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        LineGlyph(R.drawable.ic_hard_drive, 18.sp, style)
        Text(label(R.string.calendar__storageFullTitle), style = style, color = Aregoland.colors.text)
    }
}

/**
 * How tall one line of [style] stands. By the font size and not by the line
 * height itself: Android enlarges big sizes less than small ones, and a text
 * keeps its line in proportion to its letters.
 */
@Composable
internal fun lineRoom(style: TextStyle): Dp = with(LocalDensity.current) { style.fontSize.toDp() * (style.lineHeight.value / style.fontSize.value) }

/** A sign beside a text: it grows with the font and stands level with the first line of [beside]. */
@Composable
internal fun LineGlyph(id: Int, size: TextUnit, beside: TextStyle, tint: Color = Aregoland.colors.danger, spoken: String? = null, modifier: Modifier = Modifier) {
    val line = lineRoom(beside)
    // A sign taller than the line keeps its size and reaches over it evenly.
    Box(modifier.height(line), contentAlignment = Alignment.Center) {
        Glyph(id, spoken, Modifier.wrapContentHeight(unbounded = true), tint = tint, size = glyphSize(size))
    }
}

/**
 * A bare sign and the text beside it ([LineGlyph]; designer 4477ahc). Every
 * such pair in this folder grows with the font; signs in a coloured tile, in
 * the header, in the view switch and in a button with its word keep their size.
 * One line that is never wrapped needs only [glyphSize] in a centred row.
 */
@Composable
internal fun SignLine(id: Int, size: TextUnit, beside: TextStyle, tint: Color, gap: Dp, modifier: Modifier = Modifier, text: @Composable RowScope.() -> Unit) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.Top) {
        LineGlyph(id, size, beside, tint)
        text()
    }
}

@Composable
private fun StorageCard(full: Boolean, modifier: Modifier) {
    Column(modifier.storageBox().padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        StorageTitle()
        // Making room helps only where there is none left.
        if (full) {
            Column(Modifier.padding(start = glyphSize(18.sp) + 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label(R.string.calendar__storageFullBody), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
                StorageButton()
            }
        }
    }
}

/** „Speicher": where the person makes room. */
@Composable
private fun StorageButton() {
    val context = LocalContext.current
    OutlinedButton(onClick = { openDeviceStorage(context) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.storage__writeFullAction)) }
}

/** What fills this device is the device's own: its page „Speicher", or the settings where it has none. */
private fun openDeviceStorage(context: Context) {
    for (page in listOf(Settings.ACTION_INTERNAL_STORAGE_SETTINGS, Settings.ACTION_SETTINGS)) {
        if (runCatching { context.startActivity(Intent(page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
    }
}

/**
 * What a refused press left at its button (0.1.56): one per button that stores.
 * It comes with the press and goes when a press went through, when the place
 * asks for something else, or when the device's storage takes something again.
 */
internal class Refusal(reason: String? = null) {
    /** `frame` `storage` ([DayView.STORAGE_FULL] or another), [NOT_THE_STORAGE] or [NO_GUARDIAN]. */
    var reason by mutableStateOf(reason)
        private set

    /** Not kept: a line that stands when its page opens moves nothing. */
    val press = RefusedPress()

    fun clear() {
        reason = null
    }

    /** The press was refused: what was typed stays, the line at the button says why. */
    suspend fun tell(day: DayView) {
        reason = storage(day) ?: NOT_THE_STORAGE
        press.tell()
    }

    /** A wish went to nobody: no guardian is linked. */
    fun noGuardian() {
        reason = NO_GUARDIAN
        press.tell()
    }

    /** Whether the reason still holds; one that was not the storage stays until the next press. */
    suspend fun again(day: DayView) {
        when (reason) {
            null, NOT_THE_STORAGE -> return
            NO_GUARDIAN -> if (withContext(Dispatchers.Default) { runCatching { day.hasGuardian() }.getOrDefault(false) }) reason = null
            else -> reason = storage(day)
        }
    }

    private suspend fun storage(day: DayView): String? = withContext(Dispatchers.Default) { runCatching { day.storageRefusal() }.getOrNull() }

    companion object {
        const val NOT_THE_STORAGE = "error"
        const val NO_GUARDIAN = "noGuardian"
        val Kept = Saver<Refusal, String>(save = { it.reason.orEmpty() }, restore = { Refusal(it.ifEmpty { null }) })
    }
}

/** Kept while a page stands in front and over a turn of the device. */
@Composable
internal fun rememberRefusal(day: DayView): Refusal {
    val refusal = rememberSaveable(saver = Refusal.Kept) { Refusal() }
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    Reread(day, LocalWindowInfo.current.isWindowFocused, tick = { tick }) { refusal.again(day) }
    return refusal
}

/**
 * The web's `InlineError` directly under the button that was pressed. The place
 * stands always, empty while nothing was refused, so the sentence is read out
 * when it comes. A full device brings the button „Speicher" along; beside the
 * sentence, at a large font below it, where both need the whole width. After a
 * press it brings itself into view.
 */
@Composable
internal fun RefusalLine(refusal: Refusal, modifier: Modifier = Modifier) {
    val reason = refusal.reason
    val full = reason == DayView.STORAGE_FULL
    val sentence: @Composable (Modifier) -> Unit = { place ->
        Box(place.semantics { liveRegion = LiveRegionMode.Assertive }) {
            if (reason != null) RefusalText(
                label(
                    when (reason) {
                        Refusal.NOT_THE_STORAGE -> R.string.common__didNotWork
                        Refusal.NO_GUARDIAN -> R.string.calendar__proposal__noGuardian
                        else -> R.string.calendar__storageFullTitle
                    },
                ),
            )
        }
    }
    val gap = if (reason != null) 8.dp else 0.dp
    if (LocalDensity.current.fontScale > LARGE_FONT) {
        Column(modifier.refusalInView(refusal.press).fillMaxWidth().padding(top = gap), verticalArrangement = Arrangement.spacedBy(gap)) {
            sentence(Modifier.fillMaxWidth())
            if (full) StorageButton()
        }
    } else {
        Row(modifier.refusalInView(refusal.press).fillMaxWidth().padding(top = gap), horizontalArrangement = Arrangement.spacedBy(gap), verticalAlignment = Alignment.CenterVertically) {
            sentence(Modifier.weight(1f))
            if (full) StorageButton()
        }
    }
}

@Composable
private fun RefusalText(sentence: String) {
    val danger = Aregoland.colors.danger
    val kind = label(R.string.common__noticeKindError)
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LineGlyph(R.drawable.ic_circle_alert, 14.sp, MaterialTheme.typography.bodySmall)
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(kind) }
                append(" ")
                append(sentence)
            },
            style = MaterialTheme.typography.bodySmall,
            color = danger,
        )
    }
}
