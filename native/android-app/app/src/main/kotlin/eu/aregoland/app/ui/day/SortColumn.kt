package eu.aregoland.app.ui.day

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/**
 * A list whose order the person changes (0.1.44, the web's `SortableList`):
 * each row has a grip. Dragged, the row follows the finger and the others make
 * room; near the edge of [view] — what is seen of [scroll], in the window —
 * the page scrolls along. With the keyboard Space or Enter takes the row, the
 * arrows move it, Space or Enter lets it go, Escape puts it back; a screen
 * reader gets the neighbouring places as actions. Each step is read out.
 *
 * [onMove] hears the row and its new place once it is let go, and calls its
 * last argument when the order was not stored: the rows then stand as before.
 * [ink] = the grip's colour on a row with a ground of its own.
 */
@Composable
internal fun SortColumn(
    ids: List<String>,
    nameOf: (String) -> String,
    scroll: ScrollState,
    view: () -> Rect?,
    gap: Dp,
    onMove: (String, Int, () -> Unit) -> Unit,
    ink: (String) -> Color? = { null },
    row: @Composable (id: String, place: Int, grip: @Composable () -> Unit) -> Unit,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val gapPx = with(density) { gap.toPx() }
    // As shown: a new order stands at once, the stored one follows. One state for good — a running drag holds on to it.
    var stored by remember { mutableStateOf(ids) }
    var order by remember { mutableStateOf(ids) }
    if (stored != ids) {
        stored = ids
        order = ids
    }
    val heights = remember { mutableStateMapOf<String, Int>() }
    var dragged by remember { mutableStateOf<String?>(null) }
    var shift by remember { mutableFloatStateOf(0f) }
    var finger by remember { mutableFloatStateOf(0f) }
    var taken by remember { mutableStateOf<String?>(null) }
    var said by remember { mutableStateOf("") }
    val move by rememberUpdatedState(onMove)

    fun say(res: Int, place: Int) {
        said = context.getString(res, (place + 1).toString(), order.size.toString())
    }

    /** Where the dragged row would be let go: it passes a row once its edge is over that row's middle. */
    fun target(): Int {
        val from = order.indexOf(dragged)
        if (from < 0) return -1
        val tops = order.runningFold(0f) { y, id -> y + (heights[id] ?: 0) + gapPx }
        val top = tops[from] + shift
        val bottom = top + (heights[order[from]] ?: 0)
        fun middle(i: Int) = tops[i] + (heights[order[i]] ?: 0) / 2f
        return ((from + 1..order.lastIndex).lastOrNull { bottom > middle(it) }) ?: ((0 until from).firstOrNull { top < middle(it) }) ?: from
    }

    fun put(id: String, to: Int) {
        val before = order
        if (to < 0 || order.indexOf(id) == to) return
        order = (order - id).toMutableList().apply { add(to, id) }
        move(id, to) { order = before }
    }

    /** One step with the keyboard: only shown, stored when the row is let go. */
    fun step(id: String, by: Int) {
        val to = order.indexOf(id) + by
        if (to !in order.indices) return
        order = (order - id).toMutableList().apply { add(to, id) }
        say(R.string.dragSort__moved, to)
    }

    fun letGo(id: String, keep: Boolean) {
        taken = null
        val to = order.indexOf(id)
        order = stored
        if (keep) {
            say(R.string.dragSort__dropped, to)
            put(id, to)
        } else {
            said = context.getString(R.string.dragSort__cancelled)
        }
    }

    if (dragged != null) {
        LaunchedEffect(Unit) {
            val edge = with(density) { EDGE.toPx() }
            val most = with(density) { MOST.toPx() }
            var last = withFrameNanos { it }
            while (true) {
                val now = withFrameNanos { it }
                val seen = view()
                val pull = when {
                    seen == null -> 0f
                    finger < seen.top + edge -> -(seen.top + edge - finger) / edge
                    finger > seen.bottom - edge -> (finger - seen.bottom + edge) / edge
                    else -> 0f
                }.coerceIn(-1f, 1f)
                // The row stays under the finger while the page moves.
                if (pull != 0f) shift += scroll.scrollBy(pull * most * ((now - last) / FRAME))
                last = now
            }
        }
    }

    val from = order.indexOf(dragged)
    val goal = if (from < 0) -1 else target()
    Box(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(gap)) {
            order.forEachIndexed { i, id ->
                key(id) {
                    val room = (dragged?.let { heights[it] } ?: 0) + gapPx
                    val aside = when {
                        from < 0 || i == from -> 0f
                        i in (from + 1)..goal -> -room
                        i in goal until from -> room
                        else -> 0f
                    }
                    val slid by animateFloatAsState(aside, label = "aside")
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .zIndex(if (id == dragged) 1f else 0f)
                            .onSizeChanged { heights[id] = it.height }
                            .graphicsLayer {
                                // Let go, every row stands in its new place at once.
                                translationY = if (id == dragged) shift else if (dragged != null) slid else 0f
                                alpha = if (id == dragged) LIFTED else 1f
                            },
                    ) {
                        row(id, i) {
                            var at by remember { mutableStateOf<LayoutCoordinates?>(null) }
                            var focused by remember { mutableStateOf(false) }
                            val name = label(R.string.dragSort__handle, nameOf(id))
                            val places = listOf(i - 1, i + 1).filter { it in order.indices }.map { it to label(R.string.dragSort__moved, (it + 1).toString(), order.size.toString()) }
                            val ring = Aregoland.colors.accent
                            Box(
                                Modifier
                                    .size(48.dp)
                                    .onGloballyPositioned { at = it }
                                    .onFocusChanged {
                                        focused = it.isFocused
                                        if (!it.isFocused && taken == id) letGo(id, keep = false)
                                    }
                                    .onKeyEvent { e ->
                                        val held = taken == id
                                        val by = when (e.key) {
                                            Key.DirectionUp -> -1
                                            Key.DirectionDown -> 1
                                            else -> 0
                                        }
                                        when {
                                            e.key == Key.Spacebar || e.key == Key.Enter || e.key == Key.NumPadEnter -> {
                                                if (e.type == KeyEventType.KeyDown) {
                                                    if (held) {
                                                        letGo(id, keep = true)
                                                    } else {
                                                        taken = id
                                                        say(R.string.dragSort__picked, i)
                                                    }
                                                }
                                                true
                                            }
                                            held && by != 0 -> {
                                                if (e.type == KeyEventType.KeyDown) step(id, by)
                                                true
                                            }
                                            held && e.key == Key.Escape -> {
                                                if (e.type == KeyEventType.KeyDown) letGo(id, keep = false)
                                                true
                                            }
                                            else -> false
                                        }
                                    }
                                    .focusable()
                                    .then(if (focused) Modifier.border(2.dp, ring, RoundedCornerShape(8.dp)) else Modifier)
                                    .semantics {
                                        contentDescription = name
                                        customActions = places.map { (place, text) ->
                                            CustomAccessibilityAction(text) {
                                                say(R.string.dragSort__dropped, place)
                                                put(id, place)
                                                true
                                            }
                                        }
                                    }
                                    // A tap on the grip does not open the row.
                                    .pointerInput(id) { detectTapGestures {} }
                                    .pointerInput(id) {
                                        fun track(p: Offset) {
                                            at?.takeIf { it.isAttached }?.let { finger = it.localToWindow(p).y }
                                        }
                                        detectDragGestures(
                                            onDragStart = {
                                                track(it)
                                                shift = 0f
                                                dragged = id
                                            },
                                            onDragEnd = {
                                                val place = target()
                                                dragged = null
                                                put(id, place)
                                            },
                                            onDragCancel = { dragged = null },
                                        ) { change, by ->
                                            change.consume()
                                            shift += by.y
                                            track(change.position)
                                        }
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Glyph(R.drawable.ic_grip_vertical, null, tint = ink(id) ?: if (taken == id) ring else Aregoland.colors.textMuted, size = 16.dp)
                            }
                        }
                    }
                }
            }
        }
        if (said.isNotEmpty()) {
            Box(
                Modifier.size(1.dp).semantics {
                    liveRegion = LiveRegionMode.Polite
                    contentDescription = said
                },
            )
        }
    }
}

/** So near the edge the page scrolls along, at most so far per [FRAME] (`AUTOSCROLL_*`). */
private val EDGE = 60.dp
private val MOST = 14.dp
private const val FRAME = 16_666_667f
private const val LIFTED = 0.9f
