package eu.aregoland.app.ui.day

import android.icu.text.DateFormat
import android.icu.text.DateIntervalFormat
import android.icu.util.DateInterval
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayDates
import eu.aregoland.app.day.DayEntry
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DaySource
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.app.ui.theme.tone
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.util.Locale

/*
 * Alltag's Woche view (card 5 5.2, „Tage"), native 4477hb: the shown days
 * side by side (how many, which weekdays and which hours: Settings → Alltag,
 * the core's `days` `config`; the days themselves the core's `grid`
 * `rolling`). Over the grid the day heads (today in an accent circle), the
 * birthdays' row and the all-day row (5.26: a span over several days runs
 * through, round only at its real start and end; a done task on its day,
 * 5.57, struck through and dimmed). The grid: the hours in their own column,
 * a line every half hour, the time blocks as bands with their name, the
 * appointments as pills on their minutes — overlapping ones side by side
 * (`assignLanes`) —, and the „jetzt" line over all days while today is shown.
 * The hour window grows so every appointment and block outside it shows
 * whole (`computeDaysWindow`). Pill shape: `weekPillShape` (4927).
 *
 * A tap on a pill opens its card (4477hc), on a free time the form (4477jt);
 * an own appointment is moved by drag, by key or by a screen reader's action
 * ([movable], 4477acm).
 */

/** What the shown days carry: their entries, birthdays, the children's names, the time blocks per day. */
internal data class WeekRead(
    val key: String,
    val days: Map<String, List<DayEntry>>,
    val birthdays: Map<String, List<JSONObject>>,
    val childNames: Map<String, String>,
    val blocks: Map<String, List<JSONObject>>,
)

@Composable
internal fun WeekView(shown: List<String>, today: String, startHour: Int, endHour: Int, read: WeekRead?, paint: DayPaint) {
    val colors = Aregoland.colors
    val weekdays = stringArrayResource(R.array.calendar__weekdaysShort)
    val oneDay = shown.size <= 1
    val perDay = shown.map { ds ->
        val timed = read?.days?.get(ds).orEmpty().filter { it.event.optString("duration") != "allday" }
        Triple(ds, timedOf(timed), read?.blocks?.get(ds).orEmpty())
    }
    val window = remember(perDay, startHour, endHour) {
        val bounds = ArrayList<Pair<Int, Int>>()
        perDay.forEach { (_, timed, blocks) ->
            timed.forEach { bounds += it.start to it.end }
            blocks.forEach { bounds += minutesOf(it.optString("startTime")) to minutesOf(it.optString("endTime")) }
        }
        daysWindow(startHour, endHour, bounds)
    }
    val moves = remember { WeekMoves() }
    // Today's circle takes its whole number at any font size (4477aho); beside it every day's number
    // stands centred in a box as tall, so all share one line (4477ahx).
    val circle = if (today in shown) circleFor(dayNumber(today)) else null
    Column(Modifier.fillMaxSize()) {
        // The day heads.
        Row(Modifier.fillMaxWidth()) {
            Box(Modifier.width(GUTTER_W))
            shown.forEach { ds ->
                val isToday = ds == today
                Column(Modifier.weight(1f).padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        weekdays.getOrElse(DayDates.weekdayMon(ds)) { "" }.uppercase(),
                        style = TextStyle(fontSize = 10.sp, fontWeight = FontWeight.Medium),
                        color = if (isToday) colors.accent else colors.textMuted,
                        maxLines = 1,
                    )
                    val day = dayNumber(ds)
                    if (circle == null) {
                        Text(day, style = DAY_NUMBER, color = colors.textMuted, maxLines = 1)
                    } else if (isToday) {
                        Box(Modifier.size(circle).background(colors.accent, CircleShape), contentAlignment = Alignment.Center) {
                            Text(day, style = TODAY_NUMBER, color = colors.accentFg, maxLines = 1)
                        }
                    } else {
                        Box(Modifier.height(circle), contentAlignment = Alignment.Center) {
                            Text(day, style = TODAY_NUMBER, color = colors.textMuted, maxLines = 1)
                        }
                    }
                }
            }
        }
        // The birthdays.
        if (shown.any { read?.birthdays?.get(it).orEmpty().isNotEmpty() }) {
            Row(Modifier.fillMaxWidth().background(colors.iconPinkSoft)) {
                Box(Modifier.width(GUTTER_W))
                shown.forEach { ds ->
                    val year = ds.take(4).toIntOrNull() ?: 0
                    Column(Modifier.weight(1f).padding(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        read?.birthdays?.get(ds).orEmpty().forEach { bd ->
                            val born = bd.optInt("year", 0)
                            val text = if (born > 0 && year >= born) "${bd.optString("name")} (${year - born})" else bd.optString("name")
                            BirthdayPill(bd, paint, text)
                        }
                    }
                }
            }
        }
        // The all-day row.
        if (shown.any { ds -> read?.days?.get(ds).orEmpty().any { it.event.optString("duration") == "allday" } }) {
            Row(Modifier.fillMaxWidth()) {
                Box(Modifier.width(GUTTER_W))
                shown.forEach { ds ->
                    Column(Modifier.weight(1f).padding(2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        read?.days?.get(ds).orEmpty().filter { it.event.optString("duration") == "allday" }.forEach { e ->
                            val seg = e.event.optJSONObject("segment")
                            val start = seg?.optBoolean("startsHere", true) ?: true
                            val end = seg?.optBoolean("endsHere", true) ?: true
                            val r = 4.dp
                            val corner = RoundedCornerShape(
                                topStart = if (start) r else 0.dp, bottomStart = if (start) r else 0.dp,
                                topEnd = if (end) r else 0.dp, bottomEnd = if (end) r else 0.dp,
                            )
                            EntryPill(e, null, read?.childNames.orEmpty(), paint, corner)
                        }
                    }
                }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.line))
        }
        // The grid.
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val height = maxHeight
            Row(Modifier.fillMaxSize()) {
                TimeGutter(window.first, window.second, height)
                perDay.forEachIndexed { i, (ds, timed, blocks) ->
                    Box(Modifier.weight(1f).fillMaxHeight()) {
                        DayColumn(ds, timed, blocks, window, height, compact = !oneDay, paint = paint, moves = moves, shown = shown)
                    }
                    if (i < perDay.size - 1) Box(Modifier.width(1.dp).fillMaxHeight().background(colors.line))
                }
            }
            if (shown.contains(today)) NowLine(window, height, (maxWidth - GUTTER_W - 1.dp * (shown.size - 1)) / shown.size)
            if (moves.said.isNotEmpty()) {
                Box(
                    Modifier.size(1.dp).semantics {
                        liveRegion = LiveRegionMode.Polite
                        contentDescription = moves.said
                    },
                )
            }
        }
    }
}

private fun dayNumber(ds: String): String = ds.takeLast(2).trimStart('0')

/** Today's circle: as wide as its number needs, never under [CIRCLE]. */
@Composable
private fun circleFor(day: String): Dp {
    val measurer = rememberTextMeasurer()
    val drawn = measurer.measure(day, TODAY_NUMBER, maxLines = 1).size
    return with(LocalDensity.current) { maxOf(CIRCLE, drawn.width.toDp() + 8.dp, drawn.height.toDp()) }
}

/**
 * The style so that one whole line stands in [room] dp (4477aho): the letters
 * shrink only as far as that needs and never below [least] dp, their size at
 * the normal font; still too tall, the line gets tighter, never under the letters.
 */
private fun TextStyle.inHeight(room: Float, least: Float, density: Density): TextStyle = with(density) {
    val own = fontSize.toDp().value
    val ratio = lineHeight.value / fontSize.value
    // At the normal font nothing changes; the hundredth is the rounding of the way there and back.
    if (own <= least + 0.01f || own * ratio <= room) return this@inHeight
    val letters = maxOf(least, room / ratio)
    val line = if (letters * ratio <= room) ratio else maxOf(1f, room / letters)
    val size = letters.dp.toSp()
    copy(fontSize = size, lineHeight = (size.value * line).sp)
}

/** An appointment of the grid on its minutes. */
private data class Timed(val entry: DayEntry, val start: Int, val end: Int)

/** `timedEventsOf`: the timed entries on their minutes, by start then end. */
private fun timedOf(entries: List<DayEntry>): List<Timed> = entries.map { e ->
    val start = minutesOf(e.event.optString("startTime"))
    val end = minOf(DAY_MIN, start + maxOf(1, durationMinutes(e.event)))
    Timed(e, start, end)
}.sortedWith(compareBy<Timed> { it.start }.thenBy { it.end })

/** `durationMinutes`: the presets, a custom length (60 when none), all-day 0. */
private fun durationMinutes(ev: JSONObject): Int = when (ev.optString("duration")) {
    "15min" -> 15
    "30min" -> 30
    "1h" -> 60
    "2h" -> 120
    "allday" -> 0
    "custom" -> (ev.member("customDurationMinutes") as? Number)?.toInt() ?: 60
    else -> 0
}

/** `toMinutes`: „HH:mm" → minute of the day. */
private fun minutesOf(t: String): Int {
    val p = t.split(":")
    return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
}

/** `computeDaysWindow`: the set window, grown over everything outside it, its edges on half hours. */
private fun daysWindow(startHour: Int, endHour: Int, bounds: List<Pair<Int, Int>>): Pair<Int, Int> {
    var s = startHour * 60
    var e = endHour * 60
    bounds.forEach { (a, b) ->
        if (a < s) s = a
        if (b > e) e = b
    }
    s = maxOf(0, Math.floorDiv(s, SLOT_MIN) * SLOT_MIN)
    e = minOf(DAY_MIN, ((e + SLOT_MIN - 1) / SLOT_MIN) * SLOT_MIN)
    return if (e <= s) 0 to DAY_MIN else s to e
}

/** `assignLanes`: overlapping appointments side by side — each its lane and its cluster's lane count. */
private fun lanesOf(timed: List<Timed>): List<Triple<Timed, Int, Int>> {
    val out = ArrayList<Triple<Timed, Int, Int>>()
    var cluster = ArrayList<Pair<Timed, Int>>()
    var clusterEnd = -1
    fun flush() {
        val lanes = cluster.maxOfOrNull { it.second + 1 } ?: 1
        cluster.forEach { out += Triple(it.first, it.second, lanes) }
        cluster = ArrayList()
        clusterEnd = -1
    }
    for (t in timed) {
        if (cluster.isNotEmpty() && t.start >= clusterEnd) flush()
        val used = cluster.filter { it.first.end > t.start }.map { it.second }.toSet()
        var lane = 0
        while (lane in used) lane++
        cluster += t to lane
        clusterEnd = maxOf(clusterEnd, t.end)
    }
    if (cluster.isNotEmpty()) flush()
    return out
}

/** The hours in their own column: each number centred on its line, the window's edges without one. */
@Composable
private fun TimeGutter(startMin: Int, endMin: Int, height: Dp) {
    val range = endMin - startMin
    val style = TextStyle(fontSize = 10.sp, lineHeight = 12.sp)
    val half = lineRoom(style) / 2
    Box(Modifier.width(GUTTER_W).fillMaxHeight().clearAndSetSemantics { }) {
        if (range <= 0 || height <= 0.dp) return@Box
        val perMin = height.value / range
        val step = maxOf(1, kotlin.math.ceil(LABEL_GAP / maxOf(1f, 60 * perMin)).toInt())
        val first = startMin / 60 + 1
        var h = first
        while (h * 60 < endMin) {
            if ((h - first) % step == 0) {
                Text(
                    "%02d".format(Locale.ROOT, h),
                    modifier = Modifier.align(Alignment.TopEnd).offset(y = ((h * 60 - startMin) * perMin).dp - half).padding(end = 4.dp),
                    style = style,
                    color = Aregoland.colors.textMuted,
                    maxLines = 1,
                )
            }
            h++
        }
    }
}

/** One day's column: the blocks' bands, the half-hour lines, the appointments in their lanes. */
@Composable
private fun DayColumn(date: String, timed: List<Timed>, blocks: List<JSONObject>, window: Pair<Int, Int>, height: Dp, compact: Boolean, paint: DayPaint, moves: WeekMoves, shown: List<String>) {
    val colors = Aregoland.colors
    val (startMin, endMin) = window
    val range = endMin - startMin
    if (range <= 0 || height <= 0.dp) return
    val perMin = height.value / range
    fun y(m: Int): Dp = ((m.coerceIn(startMin, endMin) - startMin) * perMin).dp
    var widthPx by remember { mutableStateOf(0) }
    val density = LocalDensity.current
    // 4477jt: a tap on a free spot of the day opens „Neuer Termin" at that day and full hour (`onClickFreeSlot`).
    val newAt = LocalNewAt.current
    val tap = if (newAt == null) Modifier else Modifier.pointerInput(date, startMin, perMin) {
        detectTapGestures { at ->
            val minute = startMin + (at.y / density.density / perMin).toInt()
            newAt(date, "%02d:00".format(Locale.ROOT, (minute / 60).coerceIn(0, 23)))
        }
    }
    val over = moves.over?.takeIf { it.first == date }?.second
    Box(
        Modifier.fillMaxSize()
            .onSizeChanged { widthPx = it.width }
            .onGloballyPositioned { moves.columns[date] = it }
            .then(if (over != null) Modifier.background(colors.accent.copy(alpha = 0.1f)) else Modifier)
            .then(tap),
    ) {
        // The bands: drawn in reverse, so the block that ranks first lies on top — what shows is what holds.
        blocks.asReversed().forEach { tb ->
            val s = maxOf(minutesOf(tb.optString("startTime")), startMin)
            val e = minOf(minutesOf(tb.optString("endTime")), endMin)
            if (e > s) {
                val (ground, ink) = blockPaint(paint, tb.member("color") as? String)
                val tall = (e - s) * perMin
                Box(Modifier.fillMaxWidth().offset(y = y(s)).height(tall.dp).background(ground)) {
                    Text(
                        tb.optString("name"),
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        style = TextStyle(fontSize = 10.sp, lineHeight = 10.sp).inHeight(tall - PILL_PAD_V, 10f, density),
                        color = ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        // The half-hour lines.
        Canvas(Modifier.fillMaxSize()) {
            var m = startMin
            while (m < endMin) {
                val py = (m - startMin) * perMin * density.density
                drawLine(colors.line, Offset(0f, py), Offset(size.width, py), strokeWidth = 1f)
                m += SLOT_MIN
            }
        }
        // The pills.
        lanesOf(timed).forEach { (t, lane, lanes) ->
            val s = maxOf(t.start, startMin)
            val e = minOf(t.end, endMin)
            val h = maxOf(MIN_PILL_H, ((e - s) * perMin))
            val w = if (widthPx > 0) with(density) { widthPx.toDp().value } / lanes - 2f else 0f
            val left = if (widthPx > 0) with(density) { widthPx.toDp().value } * lane / lanes else 0f
            // By the appointment, not by its place: a held one stays the same while the day around it changes.
            key(pillKey(date, t)) {
                GridPill(
                    t.entry, Modifier.offset(x = left.dp, y = y(s)).width(maxOf(0f, w).dp).height(h.dp), h, w, compact, paint,
                    movable(t, date, shown, window, moves),
                )
            }
        }
        // Where a held appointment would go.
        if (over != null) {
            Box(Modifier.fillMaxWidth().offset(y = y(over)).height(maxOf(MIN_BAND_H, SLOT_MIN * perMin).dp).background(colors.accent.copy(alpha = 0.3f), RoundedCornerShape(4.dp)))
        }
    }
}

/** A block's band: the soft tint of its colour, the name in the colour (`tbColor`). */
@Composable
internal fun blockPaint(paint: DayPaint, color: String?): Pair<Color, Color> {
    val colors = Aregoland.colors
    val p = remember(color) { paint.of(color) }
    return when (p) {
        is DayPaint.Paint.Tone -> colors.tone(toneOf(p.tone)).let { (glyph, soft) -> soft to glyph }
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb).copy(alpha = 0.3f) to colors.text
    }
}

/**
 * `weekPillShape` (4927, Q793): the time before the name where it fits, the
 * place as a second line where high enough, the name over the lines left.
 * Counted with the letters as they are really drawn (4477aho): a larger system
 * font drops first the place, then the time, and the name last.
 */
private data class GridShape(val time: Boolean, val place: Boolean, val fontSp: Int, val style: TextStyle, val lines: Int)

private fun gridShape(heightDp: Float, widthDp: Float, hasPlace: Boolean, compact: Boolean, density: Density): GridShape {
    /** How much larger than at the normal font a size is drawn. */
    fun grown(style: TextStyle, sp: Int): Float = maxOf(1f, with(density) { style.fontSize.toDp().value } / sp)
    val base = if (compact) 11 else 12
    val max = if (compact) 15 else 18
    val font = Math.round(minOf(max.toFloat(), maxOf(base.toFloat(), heightDp * 0.16f / grown(TextStyle(fontSize = base.sp), base))))
    val style = TextStyle(fontSize = font.sp, lineHeight = (font * 1.25f).sp, fontWeight = FontWeight.SemiBold)
        .inHeight(heightDp - PILL_PAD_V, base.toFloat(), density)
    val by = grown(style, font)
    val time = heightDp >= 26 && widthDp >= PILL_TIME_MIN_W * by
    val place = hasPlace && heightDp >= PILL_PAD_V + (PILL_PLACE_MIN_H - PILL_PAD_V) * by
    val placeLine = if (place) PILL_PLACE_LINE_H * grown(PLACE_LINE, 10) else 0f
    val lines = maxOf(1, ((heightDp - PILL_PAD_V - placeLine) / (font * 1.25f * by)).toInt())
    return GridShape(time, place, font, style, lines)
}

/** What is being moved in Woche (5.35): the held pill, where it would go, the shown columns, and what a screen reader hears. */
private class WeekMoves {
    var held by mutableStateOf<String?>(null)
    var byKey by mutableStateOf(false)
    var over by mutableStateOf<Pair<String, Int>?>(null)
    var said by mutableStateOf("")
    val columns = HashMap<String, LayoutCoordinates>()

    fun letGo() {
        held = null
        byKey = false
        over = null
    }

    /** The day and half hour under a point of the window (`snapPointerToWindow`: the nearest line); null beside the days. */
    fun at(point: Offset, shown: List<String>, window: Pair<Int, Int>): Pair<String, Int>? {
        for (ds in shown) {
            val box = columns[ds]?.takeIf { it.isAttached }?.boundsInWindow() ?: continue
            if (!box.contains(point) || box.height <= 0f) continue
            val raw = window.first + (point.y - box.top) / box.height * (window.second - window.first)
            return ds to (Math.round(raw / SLOT_MIN) * SLOT_MIN).coerceIn(0, DAY_MIN - SLOT_MIN)
        }
        return null
    }
}

private fun pillKey(date: String, t: Timed) = "$date|${t.entry.event.optString("id")}|${t.start}"

/**
 * Moving an own appointment (5.35, 4477acm). Held, it follows the finger: the
 * pill dims, the day under the finger is tinted, a band marks the half hour it
 * would start at; let go beside the days, nothing happens, and one held and let
 * go on the spot was a tap. With the keyboard Ctrl and an arrow takes it, the
 * arrows move the band, Enter or Space puts it there, Escape leaves it. A
 * screen reader gets the half hour before and after and the day before and
 * after as actions, each named by where it leads.
 */
@Composable
private fun movable(t: Timed, date: String, shown: List<String>, window: Pair<Int, Int>, moves: WeekMoves): Modifier {
    val move = LocalMoveEntry.current
    if (move == null || t.entry.source != DaySource.OWN) return Modifier
    val open by rememberUpdatedState(LocalOpenEntry.current)
    val days by rememberUpdatedState(shown)
    val hours by rememberUpdatedState(window)
    val piece by rememberUpdatedState(t)
    val drop by rememberUpdatedState(move)
    val pill = pillKey(date, t)
    val locale = appFormatLocale()
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val haptic = LocalHapticFeedback.current
    var at by remember { mutableStateOf<LayoutCoordinates?>(null) }
    DisposableEffect(pill) { onDispose { if (moves.held == pill) moves.letGo() } }
    fun placeText(day: String, minute: Int) = "${dayText(day, "EEEdMMM", locale)}, ${"%02d:%02d".format(Locale.ROOT, minute / 60, minute % 60)}"
    fun put(day: String, minute: Int) {
        moves.letGo()
        moves.said = placeText(day, minute)
        drop(piece.entry, date, day, minute)
    }
    fun step(by: Int, sideways: Int) {
        val (day, minute) = moves.over ?: (date to piece.start)
        val to = if (sideways != 0) {
            days.getOrElse(days.indexOf(day) + sideways) { day } to minute
        } else {
            day to halfHour(minute, by)
        }
        moves.held = pill
        moves.byKey = true
        moves.over = to
        moves.said = placeText(to.first, to.second)
    }
    val prompt = label(R.string.calendar__dragMovePrompt)
    val places = listOf(
        date to halfHour(t.start, -1), date to halfHour(t.start, 1),
        DayDates.plus(date, -1) to t.start, DayDates.plus(date, 1) to t.start,
    ).filter { it != date to t.start }.map { it to "$prompt: ${placeText(it.first, it.second)}" }
    return Modifier
        .onPreviewKeyEvent { e ->
            val mine = moves.byKey && moves.held == pill
            val down = e.type == KeyEventType.KeyDown
            val by = if (e.key == Key.DirectionUp) -1 else if (e.key == Key.DirectionDown) 1 else 0
            val sideways = (if (e.key == Key.DirectionLeft) -1 else if (e.key == Key.DirectionRight) 1 else 0) * (if (rtl) -1 else 1)
            when {
                (mine || e.isCtrlPressed) && (by != 0 || sideways != 0) -> {
                    if (down) step(by, sideways)
                    true
                }
                // On the way up: a press let go on the pill itself would open it.
                mine && (e.key == Key.Enter || e.key == Key.NumPadEnter || e.key == Key.Spacebar) -> {
                    if (!down) moves.over?.let { (day, minute) -> put(day, minute) }
                    true
                }
                mine && e.key == Key.Escape -> {
                    if (!down) moves.letGo()
                    true
                }
                else -> false
            }
        }
        .onFocusChanged { if (!it.hasFocus && moves.byKey && moves.held == pill) moves.letGo() }
        .then(openTap(t.entry))
        .semantics {
            customActions = places.map { (to, text) ->
                CustomAccessibilityAction(text) {
                    put(to.first, to.second)
                    true
                }
            }
        }
        .onGloballyPositioned { at = it }
        .pointerInput(pill) {
            var from = Offset.Zero
            var travelled = false
            detectDragGesturesAfterLongPress(
                onDragStart = {
                    from = it
                    travelled = false
                    moves.letGo()
                    moves.held = pill
                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                },
                onDragEnd = {
                    val to = moves.over
                    moves.letGo()
                    if (!travelled) open?.invoke(piece.entry) else if (to != null) put(to.first, to.second)
                },
                onDragCancel = { moves.letGo() },
            ) { change, _ ->
                change.consume()
                if ((change.position - from).getDistance() > viewConfiguration.touchSlop) travelled = true
                if (travelled) moves.over = at?.takeIf { it.isAttached }?.let { moves.at(it.localToWindow(change.position), days, hours) }
            }
        }
        .graphicsLayer { alpha = if (moves.held == pill) HELD_ALPHA else 1f }
}

/** The half hour before or after [minute], on the grid's lines and within the day. */
private fun halfHour(minute: Int, by: Int): Int {
    val line = if (by < 0) Math.floorDiv(minute - 1, SLOT_MIN) else minute / SLOT_MIN + 1
    return (line * SLOT_MIN).coerceIn(0, DAY_MIN - SLOT_MIN)
}

/** An appointment on the grid; [move] = how it is taken along ([movable]). */
@Composable
private fun GridPill(entry: DayEntry, modifier: Modifier, heightDp: Float, widthDp: Float, compact: Boolean, paint: DayPaint, move: Modifier) {
    val colors = Aregoland.colors
    val ev = entry.event
    val title = ev.optString("title")
    val place = ev.optString("address").trim()
    val withdrawal = ev.member("withdrawal") as? String
    val shape = gridShape(heightDp, widthDp, place.isNotEmpty(), compact, LocalDensity.current)
    val (ground, ink) = if (withdrawal != null) {
        colors.surface2 to colors.text
    } else {
        when (val p = remember(ev) { paint.of(ev.member("color")) }) {
            is DayPaint.Paint.Tone -> colors.solid(toneOf(p.tone)) to Color.White
            is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb) to (if (p.whiteInk) Color.White else Color.Black)
        }
    }
    // The spoken text replaces what the pill shows: time and place belong in it (7088).
    val named = if (withdrawal != null) {
        val word = label(if (withdrawal == "not-delivered") R.string.calendar__withdrawnPillNotDelivered else R.string.calendar__withdrawnPillInDelivery, title)
        "$word, ${ev.optString("startTime")}"
    } else {
        "${ev.optString("startTime")} $title"
    }
    val spoken = if (place.isEmpty()) named else "$named, $place"
    val style = shape.style
    Column(
        modifier
            .then(if (move === Modifier) openTap(entry) else move)
            .background(ground, RoundedCornerShape(6.dp))
            .padding(horizontal = if (compact) 4.dp else 6.dp, vertical = 2.dp)
            .semantics(mergeDescendants = true) { contentDescription = spoken },
    ) {
        Row(verticalAlignment = Alignment.Top) {
            if (withdrawal != null) {
                LineGlyph(if (withdrawal == "in-delivery") R.drawable.ic_clock else R.drawable.ic_x, (style.fontSize.value * maxOf(10, shape.fontSp - 1) / shape.fontSp).sp, style, colors.textMuted, modifier = Modifier.padding(end = 4.dp))
            }
            Text(
                if (shape.time) "${ev.optString("startTime")} $title" else title,
                style = style.copy(textDecoration = if (withdrawal != null) TextDecoration.LineThrough else null),
                color = ink,
                maxLines = shape.lines,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (shape.place) {
            Text("📍 $place", style = PLACE_LINE, color = ink.copy(alpha = 0.9f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The „jetzt" line over all days while today is shown and the time lies in the window: a dot at its start, the time in a box at its end, whole at any font size and never wider than the last day's [column] (4477aho). */
@Composable
private fun NowLine(window: Pair<Int, Int>, height: Dp, column: Dp) {
    val colors = Aregoland.colors
    var now by remember { mutableStateOf(nowMinute()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000L - System.currentTimeMillis() % 60_000L)
            now = nowMinute()
        }
    }
    val (startMin, endMin) = window
    val range = endMin - startMin
    if (range <= 0 || now < startMin || now >= endMin) return
    val top = ((now - startMin) * height.value / range).dp
    val time = "%02d:%02d".format(Locale.ROOT, now / 60, now % 60)
    val spoken = label(R.string.calendar__nowLineLabel, time)
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val own = TextStyle(fontSize = 10.sp, lineHeight = 11.sp, fontWeight = FontWeight.Bold)
    val style = with(density) {
        val wide = measurer.measure(time, own, maxLines = 1).size.width.toDp()
        val room = column - 8.dp
        // A little under the exact share, so rounding never cuts the last digit.
        if (wide <= room || room <= 0.dp) own else (own.fontSize.toDp() * (room / wide) * 0.97f).toSp().let { own.copy(fontSize = it, lineHeight = it * 1.1f) }
    }
    val tall = maxOf(NOW_H, lineRoom(style) + 2.dp)
    // The label's middle: on the line, near the grid's edge moved inwards so it stays whole.
    val middle = if (tall > NOW_H && height > tall) top.coerceIn(tall / 2, height - tall / 2) else top
    Box(Modifier.fillMaxWidth().padding(start = GUTTER_W).offset(y = middle - tall / 2).height(tall).semantics { contentDescription = spoken }) {
        Box(Modifier.fillMaxWidth().align(Alignment.CenterStart).offset(y = top - middle).height(2.dp).background(colors.accent))
        Box(Modifier.size(8.dp).align(Alignment.CenterStart).offset(x = (-4).dp, y = top - middle).background(colors.accent, CircleShape))
        Box(Modifier.align(Alignment.CenterEnd).background(colors.accent, RoundedCornerShape(4.dp)).padding(horizontal = 4.dp, vertical = 1.dp)) {
            Text(time, style = style, color = colors.accentFg, maxLines = 1)
        }
    }
}

private fun nowMinute(): Int {
    val c = android.icu.util.Calendar.getInstance()
    return c.get(android.icu.util.Calendar.HOUR_OF_DAY) * 60 + c.get(android.icu.util.Calendar.MINUTE)
}

/* ------------------------------------------------------------- the bar's dates for Woche */

/**
 * The Woche ladder (`barLadder` for Woche, 4927/4927o): the shown span in
 * every day step with ‹ ›, then the same without, the numeric span, the first
 * day short and numeric. One shown day is the day ladder. The language's own
 * forms (ICU skeletons and interval formats, as `Intl` `formatRange`).
 */
internal fun weekLadder(locale: Locale, shown: List<String>): List<Rung> {
    val a = shown.firstOrNull() ?: return emptyList()
    val b = shown.last()
    val at = calendarOf(a).time
    val to = calendarOf(b).time
    val numeric = DateFormat.getInstanceForSkeleton("ddMM", locale)
    if (a == b) {
        val growth = DAY_SKELETONS.map { DateFormat.getInstanceForSkeleton(it, locale).format(at) }.filter { it.isNotEmpty() }.distinct()
        return growth.map { Rung(it, true) } + (growth + numeric.format(at)).distinct().map { Rung(it, false) }
    }
    val growth = DAY_SKELETONS.map { sk ->
        DateIntervalFormat.getInstance(sk, locale).format(DateInterval(at.time, to.time), StringBuffer(), java.text.FieldPosition(0)).toString()
    }.filter { it.isNotEmpty() }.distinct()
    val first = numeric.format(at)
    val last = numeric.format(to)
    val span = if (first == last) first else "$first–$last"
    val firstShort = DateFormat.getInstanceForSkeleton(DAY_SKELETONS.last(), locale).format(at)
    return growth.map { Rung(it, true) } + (growth + span + firstShort + first).distinct().map { Rung(it, false) }
}

/** `DAY_STEPS` as ICU skeletons, longest first. */
private val DAY_SKELETONS = listOf("EEEEdMMMMy", "EdMMMMy", "dMMMMy", "dMMMMyy", "dMMMyy", "dMMM")

private val GUTTER_W = 28.dp
private val CIRCLE = 28.dp
private val NOW_H = 14.dp
private val TODAY_NUMBER = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold)
private val DAY_NUMBER = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold, lineHeight = 18.sp)
private val PLACE_LINE = TextStyle(fontSize = 10.sp, lineHeight = 13.sp)
private const val SLOT_MIN = 30
private const val DAY_MIN = 24 * 60
private const val MIN_PILL_H = 16f
private const val MIN_BAND_H = 8f
private const val HELD_ALPHA = 0.4f
private const val LABEL_GAP = 26f
private const val PILL_PAD_V = 4f
private const val PILL_TIME_MIN_W = 72f
private const val PILL_PLACE_MIN_H = 42f
private const val PILL_PLACE_LINE_H = 13f
