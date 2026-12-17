@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The Wiederholung part of the appointment form (card 5 5.5, `RepeatPart`;
 * a switch since 4115, 0.1.113), native 4477jt/ju: „Wiederholen", then
 * „Alle [n] [Einheit]" (Tag/Tage … Jahr/Jahre), for weeks the weekdays as
 * a 0.1.38 chip row (at least one; the start date's weekday is chosen when
 * the switch goes on), „Endet" as pills Nie / Nach Anzahl / Am Datum with the
 * count („Mal") or the end date and its red line. A stored rule the fields
 * cannot express stays locked: its words and „lässt sich hier nicht ändern".
 * The rule is read and built by the core (`rrule` `parse`/`build`/`editable`).
 */

/** The repeat fields (`RepeatValue`). [unit] is days/weeks/months/years, [end] never/count/until. */
data class RepeatValue(
    val on: Boolean,
    val n: Int,
    val unit: String,
    val weekdays: List<String>,
    val end: String,
    val count: Int,
    val until: String,
)

/** BYDAY codes Monday first (`BYDAY_ORDER`). */
internal val BYDAY_ORDER = listOf("MO", "TU", "WE", "TH", "FR", "SA", "SU")

/** The BYDAY code of a `YYYY-MM-DD` date (`weekdayCodeOf`), null for no date. */
internal fun weekdayCodeOf(date: String): String? {
    if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(date)) return null
    val dow = calendarOf(date).get(android.icu.util.Calendar.DAY_OF_WEEK) // 1 = Sunday
    return BYDAY_ORDER[(dow + 5) % 7]
}

private val UNITS = listOf("days", "weeks", "months", "years")
private val UNIT_ONE = mapOf(
    "days" to R.string.calendar__form__unitDay,
    "weeks" to R.string.calendar__form__unitWeek,
    "months" to R.string.calendar__form__unitMonth,
    "years" to R.string.calendar__form__unitYear,
)
private val UNIT_MANY = mapOf(
    "days" to R.string.calendar__unitDays,
    "weeks" to R.string.calendar__unitWeeks,
    "months" to R.string.calendar__unitMonths,
    "years" to R.string.calendar__unitYears,
)
private val ENDS = listOf("never", "count", "until")

@Composable
internal fun RepeatPart(v: RepeatValue, anchorDate: String, untilError: String?, onPickUntil: () -> Unit, onChange: (RepeatValue) -> Unit) {
    val colors = Aregoland.colors
    val preset = weekdayCodeOf(anchorDate)
    fun withPreset(next: RepeatValue) = if (next.weekdays.isEmpty() && preset != null) next.copy(weekdays = listOf(preset)) else next
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val repeatText = label(R.string.calendar__form__repeat)
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = v.on, role = Role.Switch) { next -> onChange(if (next) withPreset(v.copy(on = true)) else v.copy(on = false)) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(repeatText, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colors.text)
            Switch(checked = v.on, onCheckedChange = null)
        }
        if (!v.on) return@Column
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(label(R.string.calendar__form__every), style = MaterialTheme.typography.bodyMedium, color = colors.text)
            val intervalName = label(R.string.calendar__recurrenceIntervalValue)
            NumberBox(v.n, intervalName, Modifier.width(88.dp)) { onChange(v.copy(n = it)) }
            UnitSelect(v.unit, v.n, intervalName, Modifier.weight(1f)) { unit ->
                onChange(if (unit == "weeks") withPreset(v.copy(unit = unit)) else v.copy(unit = unit))
            }
        }
        if (v.unit == "weeks") {
            Text(label(R.string.calendar__recurWeekdays), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
            val short = stringArrayResource(R.array.calendar__weekdaysShort)
            val full = stringArrayResource(R.array.calendar__weekdaysFull)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BYDAY_ORDER.forEachIndexed { i, code ->
                    val chosen = code in v.weekdays
                    val name = full.getOrElse(i) { short.getOrElse(i) { code } }
                    FilterChip(
                        selected = chosen,
                        onClick = {
                            // At least one weekday stays (`requireOne`).
                            val next = if (chosen) v.weekdays - code else v.weekdays + code
                            if (next.isNotEmpty()) onChange(v.copy(weekdays = BYDAY_ORDER.filter { it in next }))
                        },
                        label = { Text(short.getOrElse(i) { code }) },
                        leadingIcon = if (chosen) {
                            { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                        } else {
                            null
                        },
                        modifier = Modifier.semantics { contentDescription = name },
                    )
                }
            }
        }
        Text(label(R.string.calendar__recurEnd), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
        EvenSegments(
            listOf(R.string.calendar__recurEndNever, R.string.calendar__recurEndAfter, R.string.calendar__recurEndOn),
            ENDS.indexOf(v.end).coerceAtLeast(0),
        ) { onChange(v.copy(end = ENDS[it])) }
        when (v.end) {
            "count" -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                NumberBox(v.count, label(R.string.calendar__recurEndCountLabel), Modifier.width(88.dp)) { onChange(v.copy(count = it)) }
                Text(label(R.string.calendar__recurEndCountSuffix), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
            }
            "until" -> DateField(label(R.string.calendar__recurEndUntilLabel), v.until, { onChange(v.copy(until = it)) }, onPickUntil, error = untilError, modifier = Modifier.fillMaxWidth())
        }
    }
}

/** A whole number 1–999 typed in a small field (`NumberField`). */
@Composable
internal fun NumberBox(value: Int, name: String, modifier: Modifier, onChange: (Int) -> Unit) {
    var text by remember { mutableStateOf(value.toString()) }
    LaunchedEffect(value) { if (text.toIntOrNull() != value) text = value.toString() }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            text = t.filter(Char::isDigit).take(3)
            text.toIntOrNull()?.let { onChange(it.coerceIn(1, 999)) }
        },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier.semantics { contentDescription = name },
    )
}

/** The unit after „Alle n" — singular at 1, plural else (0.1.32 select). */
@Composable
private fun UnitSelect(unit: String, n: Int, name: String, modifier: Modifier, onPick: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    fun word(u: String) = if (n == 1) UNIT_ONE.getValue(u) else UNIT_MANY.getValue(u)
    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }, modifier = modifier) {
        OutlinedTextField(
            value = label(word(unit)),
            onValueChange = {},
            readOnly = true,
            singleLine = true,
            trailingIcon = { Glyph(if (expanded) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null) },
            colors = ExposedDropdownMenuDefaults.outlinedTextFieldColors(),
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, true).semantics { contentDescription = name },
        )
        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            UNITS.forEach { u ->
                DropdownMenuItem(
                    text = { Text(label(word(u))) },
                    trailingIcon = if (u == unit) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) }
                    } else {
                        null
                    },
                    onClick = {
                        expanded = false
                        onPick(u)
                    },
                )
            }
        }
    }
}
