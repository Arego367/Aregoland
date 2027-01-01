@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.PlainPageBar
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland
import kotlin.math.roundToInt

/*
 * „Farbe wählen" natively (card 0 0.1.42, 0.1.124 the page pattern; the web's
 * `EventColorSheet` in `EventColorField.tsx`; 4477ld): a page of its own under
 * one header (back closes without taking), each group a card under its
 * heading — „Farben Auswahl" (the own row as chips, each with a cross to take
 * it out of the row; the last one cannot go), „Eigene Farbe" (saturation and
 * brightness field, hue bar, Farbcode), the ready colours not yet in the row
 * in Hell / Kräftig / Dunkel / Grautöne, „Vorschau" (the appointment's line
 * painted, the colour's sentence) — and „Übernehmen" in the bar: the picked
 * colour joins the row (stored through the core, `colorRow` `save`) and is
 * the appointment's. A tone name stays a tone name, so the eight palette
 * tones keep moving with light and dark.
 */

/** `hexToHsv`: hue 0–359, saturation and value 0–1. */
private fun hexToHsv(hex: String): Triple<Float, Float, Float> {
    val n = hex.removePrefix("#").toIntOrNull(16) ?: 0
    val r = ((n shr 16) and 255) / 255f
    val g = ((n shr 8) and 255) / 255f
    val b = (n and 255) / 255f
    val mx = maxOf(r, g, b)
    val mn = minOf(r, g, b)
    val d = mx - mn
    var h = 0f
    if (d != 0f) {
        h = when (mx) {
            r -> ((g - b) / d) % 6f
            g -> (b - r) / d + 2f
            else -> (r - g) / d + 4f
        } * 60f
        if (h < 0f) h += 360f
    }
    return Triple(h.roundToInt().toFloat(), if (mx != 0f) d / mx else 0f, mx)
}

/** `hsvToHex`: `#RRGGBB`. */
private fun hsvToHex(h: Float, s: Float, v: Float): String {
    fun f(n: Int): Int {
        val k = (n + h / 60f) % 6f
        return ((v - v * s * maxOf(0f, minOf(k, 4f - k, 1f))) * 255f).roundToInt().coerceIn(0, 255)
    }
    return String.format(java.util.Locale.ROOT, "#%02X%02X%02X", f(5), f(3), f(1))
}

private fun hueColour(h: Float): Color = Color.hsv(h.coerceIn(0f, 359.99f), 1f, 1f)

private val SHADES = listOf(
    "light" to R.string.common__colors__groupLight,
    "strong" to R.string.common__colors__groupStrong,
    "dark" to R.string.common__colors__groupDark,
    "gray" to R.string.common__colors__groupGray,
)

@Composable
fun ColourPage(
    paint: DayPaint,
    row: List<String>,
    current: String,
    previewTitle: String,
    onRemove: (String) -> Unit,
    onTake: (String) -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val start = remember(current) { hexToHsv(paint.hexOf(current)) }
    var picked by rememberSaveable { mutableStateOf(current) }
    var hue by rememberSaveable { mutableFloatStateOf(start.first) }
    var sat by rememberSaveable { mutableFloatStateOf(start.second) }
    var bright by rememberSaveable { mutableFloatStateOf(start.third) }
    var code by rememberSaveable { mutableStateOf(paint.hexOf(current)) }
    val ready = remember { paint.ready() }

    fun fromHsv(h: Float, s: Float, v: Float) {
        hue = h
        sat = s.coerceIn(0f, 1f)
        bright = v.coerceIn(0f, 1f)
        val hex = hsvToHex(hue, sat, bright)
        code = hex
        picked = hex
    }
    fun fromHex(hex: String) {
        val (h, s, v) = hexToHsv(hex)
        hue = h
        sat = s
        bright = v
    }
    fun typeCode(raw: String) {
        code = raw
        val hex = paint.normalizeHex(raw) ?: return
        picked = ready.firstOrNull { it.hex.equals(hex, ignoreCase = true) }?.value ?: hex
        fromHex(hex)
    }
    fun t(key: String, vararg args: Any): String {
        val id = LegalPages.resId(context, key)
        return if (id == 0) "" else context.getString(id, *args)
    }

    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.common__colors__sheetTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PlainPageBar {
                Button(
                    onClick = { onTake(if (!picked.startsWith("#")) picked else (paint.normalizeHex(code) ?: picked)) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                ) { ButtonLabel(label(R.string.common__colors__take), fontWeight = FontWeight.Bold) }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                // „Farben Auswahl": the row as chips; the last one cannot go.
                PageGroup(label(R.string.common__colors__selection)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.forEach { v ->
                            val name = colourName(remember(v) { paint.name(v) })
                            RowChip(paint, v, name, removable = row.size > 1) { onRemove(v) }
                        }
                    }
                }
                // „Eigene Farbe": field, hue bar, code.
                PageGroup(label(R.string.common__colors__own)) {
                    val sentence = t(paint.sentenceKey(picked), colourName(remember(picked) { paint.name(picked) }, short = false))
                    SvField(hue, sat, bright, label(R.string.common__colors__field), sentence) { s, v -> fromHsv(hue, s, v) }
                    HueBar(hue, label(R.string.common__colors__hue)) { h -> fromHsv(h, sat, bright) }
                    OutlinedTextField(
                        value = code,
                        onValueChange = { typeCode(it) },
                        label = { Text(label(R.string.common__colors__code)) },
                        placeholder = { FieldHint("#RRGGBB") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                // The ready colours — what already stands in the row is not offered again.
                SHADES.forEach { (shade, heading) ->
                    val offered = ready.filter { it.shade == shade && it.value !in row }
                    if (offered.isNotEmpty()) {
                        PageGroup(label(heading)) {
                            FlowRow(maxItemsInEachRow = 4, modifier = Modifier.fillMaxWidth()) {
                                offered.forEach { c ->
                                    val name = if (shade == "gray") colourName(c.name, short = false) else t(c.baseKey)
                                    Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) {
                                        ColourSwatch(paint, c.value, name, picked == c.value) {
                                            picked = c.value
                                            code = c.hex
                                            fromHex(c.hex)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                // „Vorschau": the appointment's line painted, and the colour's sentence.
                PageGroup(label(R.string.common__colors__preview)) {
                    val (fill, ink) = colourFill(paint, picked)
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(32.dp).background(fill, CircleShape).border(1.dp, colors.line, CircleShape))
                        Surface(color = fill, contentColor = ink, shape = RoundedCornerShape(4.dp), modifier = Modifier.weight(1f)) {
                            Text(
                                previewTitle,
                                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            )
                        }
                    }
                    val sentence = t(paint.sentenceKey(picked), colourName(remember(picked) { paint.name(picked) }, short = false))
                    Text(sentence, style = MaterialTheme.typography.bodyMedium, color = colors.text, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
            }
        }
    }
}

/** A heading over one card (the page pattern, 0.1.124). */
@Composable
private fun PageGroup(title: String, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    Column {
        Text(
            title.uppercase(),
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = colors.textMuted,
        )
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.surface, RoundedCornerShape(16.dp))
                .border(1.dp, colors.line, RoundedCornerShape(16.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) { content() }
    }
}

/** One colour of the own row as a chip, with a cross to take it out of the row (`Badge` `onRemove`). */
@Composable
private fun RowChip(paint: DayPaint, value: String, name: String, removable: Boolean, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val (fill, _) = colourFill(paint, value)
    Surface(color = colors.surface, shape = RoundedCornerShape(50), modifier = Modifier.border(1.dp, colors.line, RoundedCornerShape(50))) {
        Row(Modifier.padding(start = 10.dp, end = if (removable) 0.dp else 10.dp).heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(Modifier.size(16.dp).background(fill, CircleShape).border(1.dp, colors.line, CircleShape))
            Text(name, style = MaterialTheme.typography.labelLarge, color = colors.text)
            if (removable) {
                IconButton(onClick = onRemove) {
                    Glyph(R.drawable.ic_x, label(R.string.common__colors__remove, name), tint = colors.textMuted, size = 16.dp)
                }
            }
        }
    }
}

/** The saturation (across) and brightness (up) field over the hue, by finger. */
@Composable
private fun SvField(hue: Float, sat: Float, bright: Float, name: String, valueText: String, onChange: (Float, Float) -> Unit) {
    val ltr = LocalLayoutDirection.current == LayoutDirection.Ltr
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .height(170.dp)
            .clip(RoundedCornerShape(12.dp))
            .drawBehind {
                drawRect(Brush.horizontalGradient(if (ltr) listOf(Color.White, hueColour(hue)) else listOf(hueColour(hue), Color.White)))
                drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)))
            }
            .pointerInput(ltr) {
                fun at(p: Offset) {
                    val x = (p.x / size.width).coerceIn(0f, 1f)
                    onChange(if (ltr) x else 1f - x, 1f - (p.y / size.height).coerceIn(0f, 1f))
                }
                detectTapGestures { at(it) }
            }
            .pointerInput(ltr) {
                fun at(p: Offset) {
                    val x = (p.x / size.width).coerceIn(0f, 1f)
                    onChange(if (ltr) x else 1f - x, 1f - (p.y / size.height).coerceIn(0f, 1f))
                }
                detectDragGestures(onDragStart = { at(it) }) { change, _ -> at(change.position) }
            }
            .semantics {
                contentDescription = name
                stateDescription = valueText
                setProgress { target ->
                    onChange(target.coerceIn(0f, 1f), bright)
                    true
                }
            },
    ) {
        val x = if (ltr) sat else 1f - sat
        Knob(maxWidth * x, maxHeight * (1f - bright), 24.dp, Color(android.graphics.Color.parseColor(hsvToHex(hue, sat, bright))))
    }
}

/** The hue bar (0–359°), by finger; mirrored right to left like the web's. */
@Composable
private fun HueBar(hue: Float, name: String, onChange: (Float) -> Unit) {
    val ltr = LocalLayoutDirection.current == LayoutDirection.Ltr
    val stops = listOf(Color.Red, Color.Yellow, Color.Green, Color.Cyan, Color.Blue, Color.Magenta, Color.Red)
    BoxWithConstraints(
        Modifier
            .fillMaxWidth()
            .height(28.dp)
            .clip(RoundedCornerShape(50))
            .drawBehind { drawRect(Brush.horizontalGradient(if (ltr) stops else stops.reversed())) }
            .pointerInput(ltr) {
                fun at(p: Offset) {
                    val x = (p.x / size.width).coerceIn(0f, 1f)
                    onChange(((if (ltr) x else 1f - x) * 360f).roundToInt() % 360f)
                }
                detectTapGestures { at(it) }
            }
            .pointerInput(ltr) {
                fun at(p: Offset) {
                    val x = (p.x / size.width).coerceIn(0f, 1f)
                    onChange(((if (ltr) x else 1f - x) * 360f).roundToInt() % 360f)
                }
                detectDragGestures(onDragStart = { at(it) }) { change, _ -> at(change.position) }
            }
            .semantics {
                contentDescription = name
                stateDescription = hue.roundToInt().toString()
                setProgress { target ->
                    onChange(target.coerceIn(0f, 359f))
                    true
                }
            },
    ) {
        val x = (hue / 360f).let { if (ltr) it else 1f - it }
        Knob(maxWidth * x, maxHeight / 2, 28.dp, hueColour(hue))
    }
}

/** The round knob at a point, white-ringed. */
@Composable
private fun Knob(x: Dp, y: Dp, size: Dp, fill: Color) {
    Box(
        Modifier
            .offset { IntOffset((x - size / 2).roundToPx(), (y - size / 2).roundToPx()) }
            .size(size)
            .border(3.dp, Color.White, CircleShape)
            .padding(3.dp)
            .background(fill, CircleShape),
    )
}
