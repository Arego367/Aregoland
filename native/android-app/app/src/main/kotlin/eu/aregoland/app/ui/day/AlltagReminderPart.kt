@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import org.json.JSONArray
import org.json.JSONObject

/*
 * „Weitere Angaben" of the appointment form (0.1.113, Aras 4115a): what is
 * rarely touched in ONE card that opens, its line naming what is set. Native
 * 4477jv holds its first part, the Erinnerung rows (5.7, 5.10): several at
 * once, each a select of 10 Min / 30 Min / 1 Std / 1 Tag vorher and „Eigene"
 * — Eigene with a number 1–999 and Minuten/Stunden/Tage/Wochen (core
 * `reminders` `unitsToMinutes`/`unitsFromMinutes`) —, a cross to remove one,
 * „Erinnerung hinzufügen" adds one at 10 Min. Farbe & Label (4477jw) and the
 * priority (4477jx) join the card.
 */

/** One reminder row (`EventReminder`): [preset] 10min/30min/1h/1day/custom, [minutes] for custom. */
data class ReminderRow(val preset: String, val minutes: Int? = null)

private val PRESETS = listOf(
    "10min" to R.string.calendar__rem10min,
    "30min" to R.string.calendar__rem30min,
    "1h" to R.string.calendar__rem1h,
    "1day" to R.string.calendar__rem1day,
    "custom" to R.string.calendar__remCustom,
)
private val UNITS = listOf(
    "minutes" to R.string.calendar__unitMinutes,
    "hours" to R.string.calendar__unitHours,
    "days" to R.string.calendar__unitDays,
    "weeks" to R.string.calendar__unitWeeks,
)

/** The reminders as stored (`reminders`, plus the legacy `reminder` / `customReminderMinutes` of the first). */
internal fun putReminders(ev: JSONObject, rows: List<ReminderRow>) {
    ev.put("reminders", JSONArray(rows.map { r -> JSONObject().put("preset", r.preset).apply { if (r.minutes != null) put("customMinutes", r.minutes) } }))
    val first = rows.firstOrNull()
    ev.put("reminder", first?.preset ?: "none")
    if (first?.preset == "custom") ev.put("customReminderMinutes", first.minutes ?: 15) else ev.remove("customReminderMinutes")
}

/** The card „Weitere Angaben": a head with its line, opening onto [content]. */
@Composable
internal fun MoreCard(summary: String, open: Boolean, onToggle: () -> Unit, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    val (ink, ground) = colors.tone(AccentTone.INDIGO)
    val title = label(R.string.calendar__form__more)
    Column(
        Modifier
            .fillMaxWidth()
            .background(colors.surface, RoundedCornerShape(16.dp))
            .border(1.dp, colors.line, RoundedCornerShape(16.dp)),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .clickable(role = Role.Button, onClick = onToggle)
                .padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).background(ground, RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_sliders_horizontal, contentDescription = null, tint = ink, size = 22.dp)
            }
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold), color = colors.text)
                if (summary.isNotEmpty()) Text(summary, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
            }
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null)
        }
        if (open) {
            HorizontalDivider(color = colors.line)
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
        }
    }
}

/** The word of a unit the core names (`reminderUnitKey`). */
internal fun reminderUnit(unit: String): Int = UNITS.firstOrNull { it.first == unit }?.second ?: R.string.calendar__unitMinutes

/** The Erinnerung rows (5.7, 5.10) with the steps [presets]; without [heading] inside a fold that carries the name. */
@Composable
internal fun ReminderPart(day: DayView, rows: List<ReminderRow>, presets: List<Pair<String, Int>> = PRESETS, heading: Boolean = true, onChange: (List<ReminderRow>) -> Unit) {
    val colors = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (heading) Text(label(R.string.calendar__reminder), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        val name = label(R.string.calendar__reminder)
        val customName = label(R.string.calendar__reminderCustomValue)
        rows.forEachIndexed { i, r ->
            fun put(next: ReminderRow) = onChange(rows.toMutableList().also { it[i] = next })
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    PickSelect(presets.map { it.first to label(it.second) }, r.preset, name, Modifier.weight(1f)) { preset ->
                        // The number field shows 15 for an untouched „Eigene" — stored, or the reminder fires at the start.
                        put(if (preset == "custom" && r.minutes == null) ReminderRow(preset, 15) else r.copy(preset = preset))
                    }
                    IconButton(onClick = { onChange(rows.filterIndexed { j, _ -> j != i }) }) {
                        Glyph(R.drawable.ic_x, label(R.string.common__delete), size = 18.dp)
                    }
                }
                if (r.preset == "custom") {
                    val (value, unit) = day.reminderUnits(r.minutes ?: 15)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        NumberBox(value, customName, Modifier.width(88.dp)) { v -> put(r.copy(minutes = day.reminderMinutes(v, unit))) }
                        PickSelect(UNITS.map { it.first to label(it.second) }, unit, customName, Modifier.weight(1f)) { u ->
                            put(r.copy(minutes = day.reminderMinutes(value, u)))
                        }
                    }
                }
            }
        }
        TextButton(onClick = { onChange(rows + ReminderRow("10min")) }) {
            Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
            Text(" " + label(R.string.calendar__bdAddReminder))
        }
    }
}

/**
 * The closed face of a select: the chosen [text] whole and a chevron. No text
 * field: that one cuts a long choice mid-word on its single line (4477yn),
 * while here it goes on in a second line, parted at a syllable.
 */
@Composable
internal fun SelectFace(text: String, name: String, expanded: Boolean, enabled: Boolean, modifier: Modifier) {
    val scheme = MaterialTheme.colorScheme
    val line = when {
        !enabled -> scheme.onSurface.copy(alpha = 0.12f)
        expanded -> scheme.primary
        else -> scheme.outline
    }
    Row(
        modifier
            .focusable(enabled)
            // The menu's anchor already says open or closed, so the choice is read with the name.
            .semantics(mergeDescendants = true) { contentDescription = if (text.isEmpty()) name else "$name: $text" }
            .heightIn(min = 56.dp)
            .border(if (expanded) 2.dp else 1.dp, line, OutlinedTextFieldDefaults.shape)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyLarge,
            color = if (enabled) scheme.onSurface else scheme.onSurface.copy(alpha = 0.38f),
        )
        Glyph(if (expanded) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null)
    }
}

/** A plain select (0.1.32) of [options] (id to shown text). */
@Composable
internal fun PickSelect(options: List<Pair<String, String>>, value: String, name: String, modifier: Modifier, onPick: (String) -> Unit) {
    val enabled = !LocalLookOnly.current
    var expanded by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it && enabled }, modifier = modifier) {
        SelectFace(
            options.firstOrNull { it.first == value }?.second.orEmpty(), name, expanded, enabled,
            Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, enabled),
        )
        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (id, text) ->
                DropdownMenuItem(
                    text = { Text(text) },
                    trailingIcon = if (id == value) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) }
                    } else {
                        null
                    },
                    onClick = {
                        expanded = false
                        onPick(id)
                    },
                )
            }
        }
    }
}
