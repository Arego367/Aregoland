package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.BirthdayReminder
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Monatsansicht" (card 5 5.71, 4477ahe; the web's `BirthdaysRows` on
 * `CalendarSettingsTab`): one group „Geburtstage" with „Geburtstage in Alltag
 * zeigen" and the reminders that hold for every birthday. The gear of Monat
 * and the row under Einstellungen › Alltag open this same page.
 *
 * Not yet here: the birthdays entered by hand (4477ahf).
 */

private const val MAX_COUNT = 99

private val UNITS = listOf(
    "days" to R.plurals.daySettings__unit_days,
    "weeks" to R.plurals.daySettings__unit_weeks,
    "months" to R.plurals.daySettings__unit_months,
)

@Composable
internal fun AlltagMonthSettings(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val settings = rememberStoredSettings(day) { day.monthSettings.read() }
    val showRefusal = rememberRefusal(day)
    val reminderRefusal = rememberRefusal(day)
    BackHandler(onBack = onBack)

    HelpPageFrame(label(R.string.calendarSettings__pageMonth), onBack, onMenu, rememberScrollState()) {
        MenuGroup(R.string.daySettings__birthdaysTitle) {
            val s = settings.value ?: return@MenuGroup
            SettingPart(first = true) {
                SwitchLine(label(R.string.daySettings__birthdaysShow), null, s.birthdays) { on -> settings.write(showRefusal) { day.monthSettings.birthdays(on) } }
                RefusalLine(showRefusal)
            }
            SettingPart {
                BlockField(label(R.string.daySettings__remindersTitle)) {
                    if (s.reminders.isEmpty()) {
                        Text(label(R.string.daySettings__remindersNone), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                    }
                    s.reminders.forEachIndexed { i, r ->
                        ReminderLine(
                            r, settings.refused,
                            onCount = { n -> settings.write(reminderRefusal) { day.monthSettings.count(i, n) } },
                            onUnit = { u -> settings.write(reminderRefusal) { day.monthSettings.unit(i, u) } },
                            onRemove = { settings.write(reminderRefusal) { day.monthSettings.remove(i) } },
                        )
                    }
                    if (s.more) {
                        TextButton(onClick = { settings.write(reminderRefusal) { day.monthSettings.add() } }, modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(label(R.string.daySettings__remindAdd))
                        }
                    }
                }
                RefusalLine(reminderRefusal)
            }
        }
    }
}

/** „Erinnere mich 2 Wochen vorher" and the cross; two lines where one is too narrow. */
@Composable
private fun ReminderLine(r: BirthdayReminder, refused: Int, onCount: (Int) -> Unit, onUnit: (String) -> Unit, onRemove: () -> Unit) {
    val words = MaterialTheme.typography.bodyMedium
    val colors = Aregoland.colors
    val units = UNITS.map { (id, word) -> id to pluralStringResource(word, r.count) }
    val after = label(R.string.daySettings__remindAfter)
    val gap = Arrangement.spacedBy(8.dp)
    // The longest unit whole beside the word after it and the cross.
    val room = textRoom(units.maxBy { it.second.length }.second + after) + 88.dp
    FieldPair(room, { half ->
        Row(half, horizontalArrangement = gap, verticalAlignment = Alignment.CenterVertically) {
            Text(label(R.string.daySettings__remindBefore), Modifier.weight(1f, fill = false), style = words, color = colors.text)
            NumberBox(r.count, label(R.string.daySettings__remindCount), Modifier.width(maxOf(88.dp, textRoom("$MAX_COUNT"))), max = MAX_COUNT, refused = refused, onChange = onCount)
        }
    }) { half ->
        Row(half, horizontalArrangement = gap, verticalAlignment = Alignment.CenterVertically) {
            PickSelect(units, r.unit, label(R.string.daySettings__remindUnit), Modifier.weight(1f)) { u -> if (u != r.unit) onUnit(u) }
            Text(after, style = words, color = colors.text)
            IconButton(onClick = onRemove) { Glyph(R.drawable.ic_x, label(R.string.daySettings__remindRemove), size = 18.dp) }
        }
    }
}
