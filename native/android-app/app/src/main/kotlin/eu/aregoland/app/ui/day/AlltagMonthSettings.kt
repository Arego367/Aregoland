package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.BirthdayReminder
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.MonthSettings
import eu.aregoland.app.day.OwnBirthday
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import java.util.Locale

/*
 * „Monatsansicht" (card 5 5.71, 4477ahe; the web's `BirthdaysRows` on
 * `CalendarSettingsTab`): one group „Geburtstage" with „Geburtstage in Alltag
 * zeigen", the reminders that hold for every birthday and the birthdays
 * entered by hand (4477ahf). The gear of Monat, the row under Einstellungen ›
 * Alltag and a tap on a birthday entered by hand open this same page.
 */

private const val MAX_COUNT = 99

private val PROBLEMS = mapOf(
    "name" to R.string.daySettings__birthdayNameMissing,
    "date" to R.string.daySettings__birthdayDateInvalid,
    "store" to R.string.daySettings__birthdaySaveFailed,
)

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
    val removeRefusal = rememberRefusal(day)
    // The birthday whose bin was tapped.
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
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
            SettingPart {
                BlockField(label(R.string.daySettings__ownTitle)) {
                    val asked = s.own.firstOrNull { it.id == asking }
                    s.own.forEach { b ->
                        OwnLine(b) {
                            removeRefusal.clear()
                            asking = b.id
                        }
                        if (b == asked) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                PageDeleteQuestion(
                                    question = label(R.string.daySettings__ownRemoveTitle, b.name),
                                    final = label(R.string.common__confirmSureBody),
                                    refusal = removeRefusal,
                                    onCancel = { asking = null },
                                    onConfirm = { settings.write(removeRefusal, onStored = { asking = null }) { day.monthSettings.forget(b.id) } },
                                    about = b.id,
                                )
                            }
                        }
                    }
                    NewBirthday(day, settings)
                }
            }
        }
    }
}

/** A birthday entered by hand: its name, its day and the bin. */
@Composable
private fun OwnLine(b: OwnBirthday, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val name = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium)
    val locale = LocalConfiguration.current.locales[0]
    // A leap year stands in for an unknown one, so 29 February stays itself.
    val shown = remember(b, locale) { dateText("%04d-%s".format(Locale.ROOT, b.year ?: 2000, b.date), if (b.year == null) "ddMM" else "ddMMyyyy", locale) }
    Row(
        Modifier.fillMaxWidth().background(colors.surface2, shape).border(1.dp, colors.line, shape).padding(start = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).padding(vertical = 8.dp).semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LineGlyph(R.drawable.ic_cake, 16.sp, name, colors.iconPink)
            Column(Modifier.weight(1f)) {
                Text(b.name, style = name, color = colors.text)
                Text(shown, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
            }
        }
        IconButton(onClick = onRemove) { Glyph(R.drawable.ic_trash_2, label(R.string.daySettings__ownRemove, b.name), tint = colors.textMuted, size = 18.dp) }
    }
}

/** Name, date and the tick, always open, the fields without a visible name (4947f); why it was not entered stands under the date. */
@Composable
private fun NewBirthday(day: DayView, settings: StoredSettings<MonthSettings>) {
    var name by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable { mutableStateOf("") }
    var problem by rememberSaveable { mutableStateOf<String?>(null) }
    var entering by remember { mutableStateOf(false) }
    val press = remember { RefusedPress() }
    val refusal = rememberRefusal(day)
    val colors = Aregoland.colors
    val nameField = label(R.string.daySettings__ownName)
    val dateField = label(R.string.daySettings__ownDate)
    val reason: (@Composable () -> Unit)? = PROBLEMS[problem]?.let { why ->
        { ErrorLine(label(why), Modifier.refusalInView(press).semantics { liveRegion = LiveRegionMode.Assertive }) }
    }

    fun enter() {
        // A second tap while the first is written would enter it twice.
        if (entering) return
        entering = true
        problem = null
        val (typedName, typedDate) = name to date
        var found: String? = null
        settings.write(
            refusal,
            onStored = {
                problem = found
                if (found == null) {
                    name = ""
                    date = ""
                } else {
                    press.tell()
                }
            },
            onEnd = { entering = false },
        ) { found = day.monthSettings.enter(typedName, typedDate) }
    }

    OutlinedTextField(
        value = name,
        onValueChange = {
            name = it
            problem = null
        },
        placeholder = { FieldHint(label(R.string.daySettings__ownNamePlaceholder)) },
        singleLine = true,
        isError = problem == "name",
        supportingText = reason.takeIf { problem == "name" },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Next),
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = nameField },
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
        OutlinedTextField(
            value = date,
            onValueChange = {
                date = it
                problem = null
            },
            placeholder = { FieldHint(label(R.string.daySettings__ownDatePlaceholder)) },
            singleLine = true,
            isError = problem != null && problem != "name",
            supportingText = reason.takeIf { problem != "name" },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { enter() }),
            modifier = Modifier.weight(1f).semantics { contentDescription = dateField },
        )
        // Level with the field, not with the reason under it.
        FilledIconButton(
            onClick = { enter() },
            modifier = Modifier.padding(top = 4.dp).size(48.dp),
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = colors.accent, contentColor = colors.accentFg),
        ) { Glyph(R.drawable.ic_check, label(R.string.daySettings__ownSave), size = 20.dp) }
    }
    RefusalLine(refusal)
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
