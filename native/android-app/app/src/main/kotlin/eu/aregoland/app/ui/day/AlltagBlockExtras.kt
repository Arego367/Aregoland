@file:OptIn(ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.BlockQuiet
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.Reachable
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland

/*
 * What a time block can carry beside its name and hours (card 5 5.10.3–5.10.6,
 * 4477abf; the folds of the web's `TimeBlockEditor`): „Puffer", „Unterbrechbar",
 * „Urlaub / Auszeit" ([PausePart]), „Nicht stören" with who still gets through, „Erinnerung". Each fold says in
 * its line what is set; one that holds something is open when the block opens.
 */

internal const val FOLD_BUFFER = "buffer"
internal const val FOLD_INTERRUPT = "interrupt"
internal const val FOLD_PAUSE = "pause"
internal const val FOLD_QUIET = "quiet"
internal const val FOLD_REMIND = "remind"

private val MODES = listOf("silent", "vibration", "normal")

/** A block's own steps; the longer ones are typed (`TB_REMINDER_LABELS`). */
private val BLOCK_REMINDERS = listOf(
    "5min" to R.string.calendar__tbRem5min,
    "10min" to R.string.calendar__rem10min,
    "30min" to R.string.calendar__rem30min,
    "1h" to R.string.calendar__rem1h,
    "custom" to R.string.calendar__remCustom,
)

@Composable
internal fun BlockExtras(day: DayView, v: BlockForm, reach: List<Reachable>, pauses: @Composable () -> Unit, onChange: (BlockForm) -> Unit) {
    @Composable
    fun fold(id: String, title: String, summary: String, icon: Int, must: Boolean = false, content: @Composable () -> Unit) =
        InlineFold(title, summary, icon, must || id in v.folds, { onChange(v.copy(folds = if (id in v.folds) v.folds - id else v.folds + id)) }) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
        }

    Column {
        val buffers = listOf(v.beforeMinutes to label(R.string.calendar__bufferBeforeShort), v.afterMinutes to label(R.string.calendar__bufferAfterShort))
            .filter { it.first.isNotEmpty() }.joinToString(", ") { (n, side) -> "$n min $side" }
        fold(FOLD_BUFFER, label(R.string.calendar__bufferPill), buffers.ifEmpty { label(R.string.calendar__bufferNone) }, R.drawable.ic_timer) {
            BufferRow(label(R.string.calendar__bufferBefore), v.beforeMinutes, v.beforeName, { onChange(v.copy(beforeMinutes = it)) }) { onChange(v.copy(beforeName = it)) }
            BufferRow(label(R.string.calendar__bufferAfter), v.afterMinutes, v.afterName, { onChange(v.copy(afterMinutes = it)) }) { onChange(v.copy(afterName = it)) }
        }
        val interrupts = label(if (v.interruptible) R.string.calendar__interruptibleYesPill else R.string.calendar__interruptibleNoPill)
        fold(FOLD_INTERRUPT, label(R.string.calendar__interruptiblePill), interrupts, R.drawable.ic_clock) {
            SwitchLine(label(R.string.calendar__interruptible), null, v.interruptible) { onChange(v.copy(interruptible = it)) }
        }
        // Open as long as a holiday ends before it begins: it keeps the block from being stored.
        fold(
            FOLD_PAUSE, label(R.string.calendar__vacationPill), if (v.pauses.isEmpty()) label(R.string.calendar__noVacation) else v.pauses.size.toString(),
            R.drawable.ic_tree_palm, must = v.pauses.any { !it.valid }, pauses,
        )
        val quiet = v.quiet
        fold(FOLD_QUIET, label(R.string.calendar__dndLabel), label(if (quiet.on) R.string.calendar__dndActive else R.string.calendar__dndOff), if (quiet.on) R.drawable.ic_bell_off else R.drawable.ic_bell) {
            SwitchLine(label(R.string.calendar__dndLabel), null, quiet.on) { onChange(v.copy(quiet = quiet.copy(on = it))) }
            if (quiet.on) QuietPart(quiet, reach) { onChange(v.copy(quiet = it)) }
        }
        fold(FOLD_REMIND, label(R.string.calendar__reminder), reminderLine(day, v.reminders), R.drawable.ic_bell) {
            ReminderPart(day, v.reminders, BLOCK_REMINDERS, heading = false) { onChange(v.copy(reminders = it)) }
        }
        HorizontalDivider(color = Aregoland.colors.line)
    }
}

/** „Keine", the one lead time, or how many (`tbReminderSummary`). */
@Composable
private fun reminderLine(day: DayView, rows: List<ReminderRow>): String {
    val only = rows.singleOrNull()
    return when {
        rows.isEmpty() -> label(R.string.calendar__remNone)
        only == null -> "${rows.size} ${label(R.string.calendar__remMultiple)}"
        only.preset == "custom" -> {
            val (value, unit) = day.reminderUnits(only.minutes ?: 15)
            label(R.string.calendar__customReminderValue, value.toString(), label(reminderUnit(unit)))
        }
        else -> label(BLOCK_REMINDERS.firstOrNull { it.first == only.preset }?.second ?: R.string.calendar__remNone)
    }
}

/** The minutes of a buffer (empty = none) and what they are for. */
@Composable
private fun BufferRow(name: String, minutes: String, what: String, onMinutes: (String) -> Unit, onWhat: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(name, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = Aregoland.colors.textMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = minutes,
                onValueChange = { t -> onMinutes(t.filter(Char::isDigit).take(3)) },
                placeholder = { FieldHint("0") },
                suffix = { Text("min") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.weight(2f).padding(top = borderLabelRoom()).semantics { contentDescription = name },
            )
            OutlinedTextField(
                value = what,
                onValueChange = onWhat,
                label = { Text(label(R.string.calendar__bufferName)) },
                placeholder = { FieldHint(label(R.string.calendar__bufferNamePlaceholder)) },
                singleLine = true,
                modifier = Modifier.weight(3f),
            )
        }
    }
}

/** Who gets through all the same, as chips with a cross and a list to tick, and how the others are heard. */
@Composable
private fun QuietPart(quiet: BlockQuiet, reach: List<Reachable>, onChange: (BlockQuiet) -> Unit) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    var picking by rememberSaveable { mutableStateOf(false) }
    val rows = reach.map { r ->
        val said = r.text ?: r.key?.let { LegalPages.resId(context, it) }?.takeIf { it != 0 }?.let(context::getString) ?: r.id.substringAfter(':')
        PersonRow(r.id, said, said, icon = if (r.isList) R.drawable.ic_users else null)
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(R.string.calendar__dndAllowedContacts), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        val chosen = rows.filter { it.value in quiet.allowed }
        if (chosen.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                chosen.forEach { r -> ThroughChip(r) { onChange(quiet.copy(allowed = quiet.allowed - r.value)) } }
            }
        }
        TextButton(onClick = { picking = !picking }) {
            Glyph(if (picking) R.drawable.ic_check else R.drawable.ic_plus, contentDescription = null, size = 16.dp)
            Text(" " + label(if (picking) R.string.common__done else R.string.calendar__dndContactsPlaceholder))
        }
        if (picking) {
            Column(Modifier.fillMaxWidth().border(1.dp, colors.line, RoundedCornerShape(12.dp))) {
                PersonPicks(
                    rows, quiet.allowed, label(R.string.calendar__form__countOf, chosen.size.toString(), rows.size.toString()),
                    requireOne = false, enabled = true,
                ) { onChange(quiet.copy(allowed = it)) }
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(R.string.calendar__dndNotificationMode), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        EvenSegments(listOf(R.string.calendar__dndSilent, R.string.calendar__dndVibration, R.string.calendar__dndNormal), MODES.indexOf(quiet.mode)) {
            onChange(quiet.copy(mode = MODES[it]))
        }
    }
}

@Composable
private fun ThroughChip(row: PersonRow, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(50)
    Row(
        Modifier.background(colors.accentSoft, shape).border(1.dp, colors.line, shape).padding(start = 12.dp).heightIn(min = 36.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val style = MaterialTheme.typography.labelLarge
        Row(Modifier.weight(1f, fill = false), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (row.icon != null) LineGlyph(row.icon, 16.sp, style, colors.textMuted)
            Text(row.label, Modifier.weight(1f, fill = false), style = style, color = colors.text)
        }
        IconButton(onClick = onRemove) {
            Glyph(R.drawable.ic_x, label(R.string.calendar__dndEntryRemove, row.label), tint = colors.textMuted, size = 16.dp)
        }
    }
}
