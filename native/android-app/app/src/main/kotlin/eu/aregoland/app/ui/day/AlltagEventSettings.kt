package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.EventLabel
import eu.aregoland.app.day.EventSettings
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Neuer Termin" of the settings (card 5 5.4, 4477ahk; the web's
 * `CalendarSettingsTab` page `newEvent`): the own duration suggestions and the
 * saved labels. The form only picks them (0.1.32); they are managed here. The
 * gear of a new appointment and the row under Einstellungen › Alltag open this
 * same page.
 */

/** 1440 minutes, a whole day, has four digits. */
private const val MAX_DIGITS = 4

@Composable
internal fun AlltagEventSettings(day: DayView, paint: DayPaint, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val settings = rememberStoredSettings(day) { day.eventSettings.read() }
    val durationRefusal = rememberRefusal(day)
    val labelRefusal = rememberRefusal(day)
    BackHandler(onBack = onBack)

    HelpPageFrame(label(R.string.calendarSettings__pageNewEvent), onBack, onMenu, rememberScrollState()) {
        MenuGroup(R.string.calendarSettings__groupEvents) {
            val s = settings.value ?: return@MenuGroup
            SettingPart(first = true) {
                BlockField(label(R.string.settings__durationPresets)) {
                    Column {
                        s.durations.forEachIndexed { i, d ->
                            if (i > 0) HorizontalDivider(color = Aregoland.colors.line)
                            DurationLine(day, d.minutes, d.builtin) { settings.write(durationRefusal) { day.eventSettings.removeDuration(d.minutes) } }
                        }
                    }
                    NewDuration(day, settings, s, durationRefusal)
                }
                RefusalLine(durationRefusal)
            }
            SettingPart {
                BlockField(label(R.string.calendar__savedLabels)) {
                    if (s.labels.isEmpty()) {
                        Text(label(R.string.settings__eventLabelsEmpty), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                    }
                    Column {
                        s.labels.forEachIndexed { i, l ->
                            if (i > 0) HorizontalDivider(color = Aregoland.colors.line)
                            LabelLine(paint, l) { settings.write(labelRefusal) { day.eventSettings.removeLabel(l.id) } }
                        }
                    }
                }
                RefusalLine(labelRefusal)
            }
        }
    }
}

/** A suggestion as „1 Std 30 Min": „Eingebaut" beside a built-in one, the bin beside an own one. */
@Composable
private fun DurationLine(day: DayView, minutes: Int, builtin: Boolean, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val words = MaterialTheme.typography.bodyMedium
    val hour = label(R.string.calendar__hourShort)
    val min = label(R.string.calendar__minShort)
    val shown = remember(minutes, hour, min) { day.eventSettings.label(minutes, hour, min) }
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        LineGlyph(R.drawable.ic_timer, 16.sp, words, colors.textMuted)
        Text(shown, Modifier.weight(1f), style = words, color = colors.text)
        if (builtin) {
            Text(
                label(R.string.settings__durationPresetBuiltinBadge),
                Modifier.background(colors.surface2, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 2.dp),
                style = MaterialTheme.typography.labelSmall,
                color = colors.textMuted,
            )
        } else {
            IconButton(onClick = onRemove) { Glyph(R.drawable.ic_trash_2, label(R.string.settings__durationPresetRemove), tint = colors.textMuted, size = 18.dp) }
        }
    }
}

/** The minutes of a new suggestion and the tick, which waits for a duration that is not there yet. */
@Composable
private fun NewDuration(day: DayView, settings: StoredSettings<EventSettings>, shown: EventSettings, refusal: Refusal) {
    var typed by rememberSaveable { mutableStateOf("") }
    val colors = Aregoland.colors
    val name = label(R.string.settings__durationPresetAdd)
    val minutes = remember(typed, shown) {
        typed.toIntOrNull()?.takeIf { day.eventSettings.valid(it) && shown.durations.none { d -> d.minutes == it } }
    }

    fun enter() {
        val m = minutes ?: return
        settings.write(refusal, onStored = { if (typed.toIntOrNull() == m) typed = "" }) { day.eventSettings.addDuration(m) }
    }

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = typed,
            onValueChange = { typed = it.filter(Char::isDigit).take(MAX_DIGITS) },
            placeholder = { FieldHint(label(R.string.settings__durationPresetPlaceholder)) },
            suffix = { Text(label(R.string.calendar__minShort)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { enter() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = name },
        )
        FilledIconButton(
            onClick = { enter() },
            enabled = minutes != null,
            modifier = Modifier.size(48.dp),
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = colors.accent, contentColor = colors.accentFg),
        ) { Glyph(R.drawable.ic_check, name, size = 20.dp) }
    }
}

/** A saved label: its colour, its name and the bin. */
@Composable
private fun LabelLine(paint: DayPaint, l: EventLabel, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val (fill, _) = colourFill(paint, l.color)
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(12.dp).background(fill, CircleShape))
        Text(l.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colors.text)
        IconButton(onClick = onRemove) { Glyph(R.drawable.ic_trash_2, label(R.string.settings__eventLabelRemove, l.name), tint = colors.textMuted, size = 18.dp) }
    }
}
