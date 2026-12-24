@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import org.json.JSONObject

/*
 * Farbe & Label in „Weitere Angaben" (card 5 5.27, 0.1.42; native 4477jw):
 * the person's own colour row with each colour's name under its swatch
 * (`EventColorField`, card 0 `colorRow`/`colorFacts`; a colour the
 * appointment has but the row lost stands at the end, so one is always
 * chosen), then the label field with the saved labels as suggestions
 * (0.1.37, core `labels` `load`) — picking a saved label takes its colour
 * along. The „+" opens „Farbe wählen" ([ColourPage], 4477ld).
 */

/** One saved label (`CalendarLabel`). */
data class SavedLabel(val name: String, val color: String)

/** The shown name of a colour (`shortColorName` with [short], else `readyName`). */
@Composable
internal fun colourName(n: DayPaint.Name, short: Boolean = true): String {
    val context = LocalContext.current
    fun t(key: String, vararg args: Any): String {
        val id = LegalPages.resId(context, key)
        return if (id == 0) "" else context.getString(id, *args)
    }
    val word = t(n.word)
    val base = n.of?.let { t(it, word) } ?: word
    return if (short) n.wrap?.let { t(it, base) } ?: base else base
}

/** `colorLabelSummary`: the label, else the colour's ready name, a free one „Eigene Farbe". */
@Composable
internal fun colourLabelSummary(paint: DayPaint, color: String, labelText: String): String {
    labelText.trim().takeIf { it.isNotEmpty() }?.let { return it }
    val n = remember(color) { paint.name(color) }
    return if (n.ready) colourName(n, short = false) else label(R.string.common__colors__own)
}

@Composable
internal fun ColourLabelPart(
    paint: DayPaint,
    row: List<String>,
    labels: List<SavedLabel>,
    color: String,
    labelText: String,
    onColor: (String) -> Unit,
    onLabel: (String) -> Unit,
    onMore: () -> Unit,
) {
    val colors = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val heading = label(R.string.calendar__colorAndLabel)
        Text(heading, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        ColourRow(paint, row, color, onColor, onMore)
        LabelField(labels, labelText, heading) { next ->
            // Picking a saved label (a suggestion, 0.1.37) takes its colour along.
            val saved = labels.firstOrNull { it.name.equals(next.trim(), ignoreCase = true) }
            if (saved != null && !saved.name.equals(labelText.trim(), ignoreCase = true)) onColor(paint.valueOf(saved.color))
            onLabel(next)
        }
    }
}

/** The person's colour row with „+"; a colour the row lost stands at the end, an empty [color] chooses none. */
@Composable
internal fun ColourRow(paint: DayPaint, row: List<String>, color: String, onColor: (String) -> Unit, onMore: () -> Unit) {
    val colors = Aregoland.colors
    val shown = if (color.isEmpty() || color in row) row else row + color
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        shown.forEach { value ->
            val name = colourName(remember(value) { paint.name(value) })
            ColourSwatch(paint, value, name, value == color) { onColor(value) }
        }
        // „+" opens „Farbe wählen" (`common.colors.more`).
        val more = label(R.string.common__colors__more)
        Box(
            Modifier
                .size(48.dp)
                .clickable(enabled = !LocalLookOnly.current, role = Role.Button, onClickLabel = more, onClick = onMore)
                .semantics { contentDescription = more },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                Modifier.size(32.dp).border(1.dp, colors.line, CircleShape),
                contentAlignment = Alignment.Center,
            ) { Glyph(R.drawable.ic_plus, contentDescription = null, tint = colors.textMuted, size = 16.dp) }
        }
    }
}

/** The fill and the lettering of a colour value (`eventColorPaint`). */
@Composable
internal fun colourFill(paint: DayPaint, value: String): Pair<Color, Color> {
    val colors = Aregoland.colors
    return when (val p = remember(value) { paint.of(value) }) {
        is DayPaint.Paint.Tone -> colors.solid(toneOf(p.tone)) to Color.White
        is DayPaint.Paint.Free -> Color(0xFF000000.toInt() or p.rgb) to (if (p.whiteInk) Color.White else Color.Black)
    }
}

/** One colour swatch with its name under it (`ColorPicker` `showLabels`); the chosen one ringed with a tick. */
@Composable
internal fun ColourSwatch(paint: DayPaint, value: String, name: String, chosen: Boolean, onClick: () -> Unit) {
    val colors = Aregoland.colors
    val (fill, ink) = colourFill(paint, value)
    Column(
        Modifier
            .widthIn(min = 48.dp)
            .selectable(selected = chosen, enabled = !LocalLookOnly.current, role = Role.RadioButton, onClick = onClick)
            .semantics { contentDescription = name }
            .padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier
                .size(32.dp)
                .then(if (chosen) Modifier.border(2.dp, colors.text, CircleShape) else Modifier)
                .padding(if (chosen) 3.dp else 0.dp)
                .background(fill, CircleShape)
                .border(1.dp, colors.line, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (chosen) Glyph(R.drawable.ic_check, contentDescription = null, tint = ink, size = 16.dp)
        }
        Text(name, style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp), color = colors.textMuted, textAlign = TextAlign.Center, maxLines = 2)
    }
}

/** The label field with the saved labels as suggestions (0.1.37). */
@Composable
private fun LabelField(labels: List<SavedLabel>, text: String, name: String, onChange: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    val matching = labels.filter { it.name.contains(text.trim(), ignoreCase = true) && !it.name.equals(text.trim(), ignoreCase = true) }
    ExposedDropdownMenuBox(expanded = expanded && matching.isNotEmpty(), onExpandedChange = { expanded = it }) {
        OutlinedTextField(
            value = text,
            onValueChange = {
                onChange(it)
                expanded = true
            },
            placeholder = { Text(label(R.string.calendar__labelNamePlaceholder)) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryEditable, true).semantics { contentDescription = name },
        )
        ExposedDropdownMenu(expanded = expanded && matching.isNotEmpty(), onDismissRequest = { expanded = false }) {
            matching.forEach { l ->
                DropdownMenuItem(
                    text = { Text(l.name) },
                    onClick = {
                        expanded = false
                        onChange(l.name)
                    },
                )
            }
        }
    }
}

/** The saved labels as the form reads them. */
internal fun savedLabels(list: List<JSONObject>): List<SavedLabel> =
    list.mapNotNull { o -> o.optString("name").takeIf { it.isNotEmpty() }?.let { SavedLabel(it, o.optString("color")) } }
