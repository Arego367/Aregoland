@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDefaults
import androidx.compose.material3.DatePickerState
import androidx.compose.material3.DisplayMode
import androidx.compose.material3.DockedSearchBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SearchBarDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TimeInput
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.WithAppFormatLocale
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.theme.Aregoland

/** A fixed day, so every run draws the same month (14.10.2026, 12:00 UTC). */
private const val GALLERY_DAY_MILLIS = 1_791_979_200_000L

/** 3c — text entry. */
@Composable
internal fun EntrySection() {
    Block("0.1.37", "Input field · OutlinedTextField (text, password, search, code)") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            var name by remember { mutableStateOf("Aras") }
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text(label(R.string.passwords__cardName)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            var password by remember { mutableStateOf("aregoland") }
            var shown by remember { mutableStateOf(false) }
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text(label(R.string.passwords__fieldPassword)) },
                singleLine = true,
                visualTransformation = if (shown) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                trailingIcon = {
                    IconButton(onClick = { shown = !shown }) {
                        Glyph(
                            if (shown) R.drawable.ic_eye_off else R.drawable.ic_eye,
                            label(if (shown) R.string.common__hidePassword else R.string.common__showPassword),
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            var query by remember { mutableStateOf("") }
            DockedSearchBar(
                inputField = {
                    SearchBarDefaults.InputField(
                        query = query,
                        onQueryChange = { query = it },
                        onSearch = {},
                        expanded = false,
                        onExpandedChange = {},
                        placeholder = { Text(label(R.string.common__search)) },
                        leadingIcon = { Glyph(R.drawable.ic_search, contentDescription = null) },
                    )
                },
                expanded = false,
                onExpandedChange = {},
                modifier = Modifier.fillMaxWidth(),
            ) {}
            var code by remember { mutableStateOf("482913") }
            OutlinedTextField(
                value = code,
                onValueChange = { code = it },
                label = { Text(label(R.string.onboarding__deviceCodeTextLabel)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
    Block("0.1.37", "Date and time · typing, DatePicker, TimeInput") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            var date by remember { mutableStateOf("14.10.2026") }
            val mask = listOf(R.string.common__dateMaskDay, R.string.common__dateMaskMonth, R.string.common__dateMaskYear)
                .map { label(it) }.joinToString(".")
            OutlinedTextField(
                value = date,
                onValueChange = { date = it },
                label = { Text(label(R.string.passwords__ticketDate)) },
                placeholder = { Text(mask) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                trailingIcon = {
                    IconButton(onClick = {}) { Glyph(R.drawable.ic_calendar, label(R.string.common__pickDate)) }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            // The app language's week start and digits (0.1.84); no mode toggle — it is
            // Material's pencil glyph (O2: every glyph ours), and typing is the field above.
            WithAppFormatLocale {
                val locale = appFormatLocale()
                val state = remember(locale) {
                    DatePickerState(
                        locale = locale,
                        initialSelectedDateMillis = GALLERY_DAY_MILLIS,
                        initialDisplayedMonthMillis = GALLERY_DAY_MILLIS,
                        yearRange = DatePickerDefaults.YearRange,
                        initialDisplayMode = DisplayMode.Picker,
                        selectableDates = DatePickerDefaults.AllDates,
                    )
                }
                DatePicker(state = state, showModeToggle = false)
            }
            TimeInput(state = rememberTimePickerState(initialHour = 8, initialMinute = 30, is24Hour = true))
        }
    }
    Block("0.1.31 / 0.1.18", "NumberField / DurationInput · number field with unit; field plus segmented unit") {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            var minutes by remember { mutableStateOf("15") }
            OutlinedTextField(
                value = minutes,
                onValueChange = { minutes = it },
                label = { Text(label(R.string.calendar__duration)) },
                suffix = { Text(label(R.string.common__minutes)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            // DurationInput: the number, its unit chosen beside it — „2 Stunden".
            var amount by remember { mutableStateOf("2") }
            OutlinedTextField(
                value = amount,
                onValueChange = { amount = it },
                label = { Text(label(R.string.calendar__proposal__fieldDuration)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            var chosen by remember { mutableIntStateOf(1) }
            val units = listOf(R.string.common__durationUnitMinutes, R.string.common__durationUnitHours, R.string.common__durationUnitDays)
            EvenSegments(units, chosen) { chosen = it }
        }
    }
    Block("0.1.25 / 0.1.28", "FormatToolbar · own toolbar, each tool named, state on/off") {
        val group = label(R.string.format__groupAria)
        var on by remember { mutableStateOf(setOf(0)) }
        val tools = listOf(
            R.drawable.ic_bold to R.string.format__bold,
            R.drawable.ic_italic to R.string.format__italic,
            R.drawable.ic_heading to R.string.format__heading,
            R.drawable.ic_list to R.string.format__list,
            R.drawable.ic_quote to R.string.format__quote,
        )
        Surface(color = Aregoland.colors.surface2, shape = MaterialTheme.shapes.medium) {
            Row(Modifier.semantics { contentDescription = group }.selectableGroup()) {
                tools.forEachIndexed { i, (glyph, name) ->
                    IconToggleButton(checked = i in on, onCheckedChange = { on = if (it) on + i else on - i }) {
                        Glyph(glyph, label(name))
                    }
                }
            }
        }
    }
    Block("0.1.46 / 0.1.70", "Readout / Code · SelectionContainer, monospace, copy") {
        Surface(color = Aregoland.colors.surface2, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
            Row(Modifier.padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                SelectionContainer(Modifier.weight(1f)) {
                    Text("AL-7F3K-29QX-M4", fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyLarge)
                }
                IconButton(onClick = {}) { Glyph(R.drawable.ic_copy, label(R.string.common__copy)) }
            }
        }
    }
}
