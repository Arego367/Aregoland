package eu.aregoland.app.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import kotlin.math.roundToInt

/** The parts of a long text by their key, as they stand laid out now. */
internal class ReadParts {
    var page: LayoutCoordinates? = null
    val at = HashMap<String, LayoutCoordinates>()

    /** Top and height of a part within the page; null while it does not stand there. */
    fun span(key: String): Pair<Float, Int>? {
        val p = page?.takeIf { it.isAttached } ?: return null
        val c = at[key]?.takeIf { it.isAttached } ?: return null
        return p.localPositionOf(c, Offset.Zero).y to c.size.height
    }
}

private val LocalReadParts = staticCompositionLocalOf<ReadParts?> { null }

/**
 * A long text that keeps the place read to when it wraps anew — the phone is
 * turned, the window or the text size changes (4477adf). [scroll] alone keeps
 * a distance in pixels, and at another width that is another passage. Kept
 * instead: the part at the upper edge (each named by [readPart]) and how far
 * into it the edge stands. At an unchanged width and text size nothing scrolls.
 */
@Composable
internal fun ReadPlace(scroll: ScrollState, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val parts = remember { ReadParts() }
    var width by remember { mutableIntStateOf(0) }
    val size = LocalDensity.current.fontScale
    // What was read to, and the width and text size it was read at.
    var readAt by rememberSaveable { mutableStateOf("") }
    var part by rememberSaveable { mutableStateOf<String?>(null) }
    var share by rememberSaveable { mutableFloatStateOf(0f) }
    LaunchedEffect(width, size) {
        if (width == 0) return@LaunchedEffect
        val now = "$width/$size"
        val key = part
        if (readAt.isNotEmpty() && readAt != now && key != null) {
            // The next frame: only then do the parts stand at their new places.
            withFrameNanos {}
            parts.span(key)?.let { (top, height) -> scroll.scrollTo((top + share * height).roundToInt()) }
        }
        readAt = now
        snapshotFlow { scroll.value }.collect { y ->
            // A new width clamps the old distance before the place is found again: that is no reading.
            if (parts.page?.takeIf { it.isAttached }?.size?.width != width) return@collect
            if (y == 0) {
                part = null
                return@collect
            }
            val top = parts.at.keys.mapNotNull { k -> parts.span(k)?.let { k to it } }.filter { it.second.first <= y }.maxByOrNull { it.second.first }
            part = top?.first
            share = top?.second?.let { (from, height) -> if (height == 0) 0f else ((y - from) / height).coerceIn(0f, 1f) } ?: 0f
        }
    }
    CompositionLocalProvider(LocalReadParts provides parts) {
        Box(modifier.onSizeChanged { width = it.width }.onPlaced { parts.page = it }) { content() }
    }
}

/** One part of the text around it, a paragraph or a bullet, under a [key] of its own; outside a [ReadPlace] nothing. */
internal fun Modifier.readPart(key: String): Modifier = composed {
    val parts = LocalReadParts.current ?: return@composed Modifier
    DisposableEffect(parts, key) { onDispose { parts.at.remove(key) } }
    Modifier.onPlaced { parts.at[key] = it }
}
