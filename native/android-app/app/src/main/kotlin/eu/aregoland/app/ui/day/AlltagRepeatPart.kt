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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import org.json.JSONObject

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

/** The fields for a stored [rule] (`repeatFromRRule`; none = the switch off) at the day [base], and — where they cannot express it — the rule's words, shown locked. */
internal fun ruleRepeat(day: DayView, rule: String, base: String): Pair<RepeatValue, List<Pair<String, String?>>?> {
    val preset = listOfNotNull(weekdayCodeOf(base))
    val off = RepeatValue(false, 1, "weeks", preset, "never", 10, "")
    if (rule.isEmpty()) return off to null
    // A rule the core cannot read at all stays as it is, shown locked.
    val p = day.parseRule(rule) ?: return off to day.ruleLabel(rule)
    val byday = p.optJSONArray("byday")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
    val value = RepeatValue(
        on = true,
        n = maxOf(1, p.optInt("interval", 1)),
        unit = DayView.UNIT_FREQ.entries.firstOrNull { it.value == p.optString("freq") }?.key ?: "weeks",
        weekdays = byday.ifEmpty { preset },
        end = if (p.has("count")) "count" else if (p.has("until")) "until" else "never",
        count = if (p.has("count")) p.optInt("count") else 10,
        until = p.optString("until"),
    )
    return value to (if (day.ruleEditable(rule)) null else day.ruleLabel(rule))
}

/** The rule the fields mean (`repeatToRRule`: BYDAY only for weeks, Monday first); null with the switch off. */
internal fun repeatRule(day: DayView, v: RepeatValue): String? = if (!v.on) {
    null
} else {
    day.buildRule(
        DayView.UNIT_FREQ.getValue(v.unit),
        v.n,
        v.count.coerceAtLeast(1).takeIf { v.end == "count" },
        v.until.takeIf { v.end == "until" && it.isNotEmpty() },
        if (v.unit == "weeks") BYDAY_ORDER.filter { it in v.weekdays } else emptyList(),
    )
}

/** The anchor day moved from [before] to [after]: the weekday follows while it is still only the preset (`repeatFollowAnchor`). */
internal fun repeatFollow(v: RepeatValue, before: String, after: String): RepeatValue {
    val was = weekdayCodeOf(before)
    val now = weekdayCodeOf(after) ?: return v
    return if (v.weekdays == listOfNotNull(was)) v.copy(weekdays = listOf(now)) else v
}

/** Series end „am Datum" (2944b #21): without a date an endless series, before the [anchor] one without any occurrence — the line for its field ([before] in the page's words), or null. */
@Composable
internal fun repeatUntilError(v: RepeatValue, anchor: String, before: Int): String? = when {
    !v.on || v.end != "until" -> null
    !isDate(v.until) -> label(R.string.calendar__recurEndUntilMissing)
    isDate(anchor) && v.until < anchor -> label(before)
    else -> null
}

/** The repeat fields across a configuration change, as one line of text. */
internal val RepeatSaver = androidx.compose.runtime.saveable.Saver<RepeatValue, String>(
    save = { v -> JSONObject().put("on", v.on).put("n", v.n).put("unit", v.unit).put("wd", org.json.JSONArray(v.weekdays)).put("end", v.end).put("count", v.count).put("until", v.until).toString() },
    restore = { t ->
        val o = JSONObject(t)
        val wd = o.optJSONArray("wd")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
        RepeatValue(o.optBoolean("on"), o.optInt("n", 1), o.optString("unit", "weeks"), wd, o.optString("end", "never"), o.optInt("count", 10), o.optString("until"))
    },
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

/** [stopped]: the presses on „Speichern" the wrong „bis" stopped (4477aih). [blockedBy] = why it cannot repeat yet (a task without a due date): the switch stands grey with that line. */
@Composable
internal fun RepeatPart(v: RepeatValue, anchorDate: String, untilError: String?, onPickUntil: () -> Unit, blockedBy: String? = null, stopped: RefusedPress? = null, onChange: (RepeatValue) -> Unit) {
    val colors = Aregoland.colors
    val preset = weekdayCodeOf(anchorDate)
    val on = v.on && blockedBy == null
    val enabled = blockedBy == null && !LocalLookOnly.current
    fun withPreset(next: RepeatValue) = if (next.weekdays.isEmpty() && preset != null) next.copy(weekdays = listOf(preset)) else next
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val repeatText = label(R.string.calendar__form__repeat)
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .toggleable(value = on, enabled = enabled, role = Role.Switch) { next -> onChange(if (next) withPreset(v.copy(on = true)) else v.copy(on = false)) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(repeatText, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colors.text)
            Switch(checked = on, onCheckedChange = null, enabled = enabled)
        }
        if (blockedBy != null) Text(blockedBy, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        if (!on) return@Column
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
                        enabled = enabled,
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
            enabled,
        ) { onChange(v.copy(end = ENDS[it])) }
        when (v.end) {
            "count" -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                NumberBox(v.count, label(R.string.calendar__recurEndCountLabel), Modifier.width(88.dp)) { onChange(v.copy(count = it)) }
                Text(label(R.string.calendar__recurEndCountSuffix), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
            }
            "until" -> DateField(label(R.string.calendar__recurEndUntilLabel), v.until, { onChange(v.copy(until = it)) }, onPickUntil, error = untilError, modifier = (if (stopped != null) Modifier.refusalInView(stopped) else Modifier).fillMaxWidth())
        }
    }
}

/**
 * A whole number 1–[max] typed in a small field (`NumberField`). Left empty,
 * and where a change is stored at once and was refused ([refused] grew), it
 * shows [value] again.
 */
@Composable
internal fun NumberBox(value: Int, name: String, modifier: Modifier, max: Int = 999, refused: Int = 0, onChange: (Int) -> Unit) {
    var text by remember { mutableStateOf(value.toString()) }
    // Compared as drawn, like [DateField]: else fast typing loses a digit.
    val drawn = text
    LaunchedEffect(value, refused) { if (drawn.toIntOrNull() != value) text = value.toString() }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            text = t.filter(Char::isDigit).take(max.toString().length)
            text.toIntOrNull()?.let { onChange(it.coerceIn(1, max)) }
        },
        enabled = !LocalLookOnly.current,
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier.onFocusChanged { if (!it.isFocused && text.isEmpty()) text = value.toString() }.semantics { contentDescription = name },
    )
}

/** The unit after „Alle n" — singular at 1, plural else (0.1.32 select). */
@Composable
private fun UnitSelect(unit: String, n: Int, name: String, modifier: Modifier, onPick: (String) -> Unit) {
    val enabled = !LocalLookOnly.current
    var expanded by remember { mutableStateOf(false) }
    fun word(u: String) = if (n == 1) UNIT_ONE.getValue(u) else UNIT_MANY.getValue(u)
    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it && enabled }, modifier = modifier) {
        SelectFace(label(word(unit)), name, expanded, enabled, Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, enabled))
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
