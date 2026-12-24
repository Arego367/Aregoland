@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.solid
import eu.aregoland.tokens.AccentTone

/** 3b — actions and choices. */
@Composable
internal fun ActionsSection() {
    val c = Aregoland.colors
    Block("0.1.7", "Button · primary, secondary, danger, ghost, soft, warn") {
        Line {
            Button(onClick = {}) { Text(label(R.string.common__save)) }
            OutlinedButton(onClick = {}) { Text(label(R.string.common__cancel)) }
            Button(
                onClick = {},
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) { Text(label(R.string.common__confirmYesDelete)) }
            TextButton(onClick = {}) { Text(label(R.string.common__close)) }
            FilledTonalButton(onClick = {}) { Text(label(R.string.common__edit)) }
            Button(
                onClick = {},
                colors = ButtonDefaults.buttonColors(containerColor = c.warning, contentColor = c.warningFg),
            ) { Text(label(R.string.common__retry)) }
        }
    }
    Block("0.1.49", "Add button · own dashed outline (O1: frame stays)") {
        val line = c.lineStrong
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .drawBehind {
                    drawRoundRect(
                        color = line,
                        style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
                        cornerRadius = CornerRadius(12.dp.toPx()),
                    )
                }
                .clickable(role = Role.Button, onClick = {})
                .padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Glyph(R.drawable.ic_plus, contentDescription = null, tint = c.textMuted)
            Text(label(R.string.people__addContact), color = c.textMuted)
        }
    }
    Block("0.1.4 / 0.1.17", "Toggle / SettingRow · ListItem with Switch, the row toggles", padded = false) {
        var on by remember { mutableStateOf(true) }
        ListItem(
            headlineContent = { Text(label(R.string.settings__notifTypeReminders)) },
            supportingContent = { Text(label(R.string.settings__devicePrivacyOnlyDesc)) },
            trailingContent = { Switch(checked = on, onCheckedChange = null) },
            modifier = Modifier.toggleable(value = on, role = Role.Switch, onValueChange = { on = it }),
        )
    }
    Block("0.1.15", "ChoicePills · SingleChoiceSegmentedButtonRow") {
        var selected by remember { mutableIntStateOf(2) }
        val options = listOf(R.string.settings__appearanceLight, R.string.settings__appearanceDark, R.string.settings__appearanceSystem)
        EvenSegments(options, selected) { selected = it }
    }
    Block("0.1.16", "RadioCardGroup · rows with RadioButton and description", padded = false) {
        var selected by remember { mutableIntStateOf(0) }
        val options = listOf(
            R.string.settings__deviceKeepOptKeep to R.string.settings__deviceKeepOptKeepDesc,
            R.string.settings__deviceKeepOptPreview to R.string.settings__deviceKeepOptPreviewDesc,
        )
        Column(Modifier.selectableGroup()) {
            options.forEachIndexed { i, (title, description) ->
                ListItem(
                    headlineContent = { Text(label(title)) },
                    supportingContent = { Text(label(description)) },
                    leadingContent = { RadioButton(selected = i == selected, onClick = null) },
                    modifier = Modifier.selectable(selected = i == selected, role = Role.RadioButton, onClick = { selected = i }),
                )
            }
        }
    }
    Block("0.1.32", "Selection field · ExposedDropdownMenuBox") {
        var expanded by remember { mutableStateOf(false) }
        ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }) {
            OutlinedTextField(
                value = label(R.string.settings__appearanceSystem),
                onValueChange = {},
                readOnly = true,
                label = { Text(label(R.string.settings__themeAppearance)) },
                // Our chevron, not Material's arrow (O2: every glyph ours).
                trailingIcon = { Glyph(if (expanded) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null) },
                modifier = Modifier
                    .fillMaxWidth()
                    .menuAnchor(MenuAnchorType.PrimaryNotEditable),
            )
        }
    }
    Block("0.1.38", "Multi-select · FilterChip row") {
        var chosen by remember { mutableStateOf(setOf(0, 2)) }
        Line {
            Modules.take(4).forEachIndexed { i, module ->
                FilterChip(
                    selected = i in chosen,
                    onClick = { chosen = if (i in chosen) chosen - i else chosen + i },
                    label = { Text(label(module.label)) },
                    leadingIcon = if (i in chosen) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                    } else {
                        null
                    },
                )
            }
        }
    }
    Block("0.1.42", "Colour picker · own swatch row, our eight tones") {
        var chosen by remember { mutableStateOf(AccentTone.BLUE) }
        val names = mapOf(
            AccentTone.AMBER to R.string.common__colorAmber,
            AccentTone.GREEN to R.string.common__colorGreen,
            AccentTone.TEAL to R.string.common__colorTeal,
            AccentTone.CYAN to R.string.common__colorCyan,
            AccentTone.BLUE to R.string.common__colorBlue,
            AccentTone.INDIGO to R.string.common__colorIndigo,
            AccentTone.VIOLET to R.string.common__colorViolet,
            AccentTone.PINK to R.string.common__colorPink,
        )
        Line {
            AccentTone.entries.forEach { tone ->
                val name = label(names.getValue(tone))
                val isChosen = tone == chosen
                Box(
                    Modifier
                        .size(48.dp)
                        .selectable(selected = isChosen, role = Role.RadioButton, onClick = { chosen = tone })
                        .semantics { contentDescription = name },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        Modifier
                            .size(36.dp)
                            .background(c.solid(tone), CircleShape)
                            .then(if (isChosen) Modifier.border(3.dp, c.text, CircleShape) else Modifier),
                        contentAlignment = Alignment.Center,
                    ) {
                        // Chosen is said by the ring and the tick, never by colour alone.
                        if (isChosen) Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accentFg, size = 20.dp)
                    }
                }
            }
        }
    }
    Block("0.1.47", "Symbol picker · own grid") {
        var chosen by remember { mutableIntStateOf(2) }
        Line {
            Modules.forEachIndexed { i, module ->
                val name = label(module.label)
                Box(
                    Modifier
                        .size(48.dp)
                        .background(if (i == chosen) c.accentSoft else c.surface2, MaterialTheme.shapes.small)
                        .selectable(selected = i == chosen, role = Role.RadioButton, onClick = { chosen = i })
                        .semantics { contentDescription = name },
                    contentAlignment = Alignment.Center,
                ) {
                    Glyph(module.glyph, contentDescription = null, tint = if (i == chosen) c.accent else c.text)
                }
            }
        }
    }
    Block("0.1.45", "Slider · Slider") {
        var value by remember { mutableFloatStateOf(0.4f) }
        val name = label(R.string.settings__themeFontSize)
        Column {
            Text(name, style = MaterialTheme.typography.bodyMedium)
            Slider(
                value = value,
                onValueChange = { value = it },
                steps = 3,
                modifier = Modifier.semantics { contentDescription = name },
            )
        }
    }
    Block("0.1.44", "Drag and drop · own reorder, the handle is a named control", padded = false) {
        Column {
            Modules.take(3).forEach { module ->
                val name = label(module.label)
                ListItem(
                    headlineContent = { Text(name) },
                    leadingContent = { ModuleTile(module) },
                    trailingContent = {
                        IconButton(onClick = {}) {
                            Glyph(R.drawable.ic_grip_vertical, label(R.string.dragSort__handle, name))
                        }
                    },
                )
            }
        }
    }
    Block("0.1.55", "Swipe · SwipeToDismissBox, the action also a visible button", padded = false) {
        val module = Modules[2]
        SwipeToDismissBox(
            state = rememberSwipeToDismissBoxState(),
            backgroundContent = {
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(c.dangerSoft)
                        .padding(horizontal = 16.dp),
                    contentAlignment = Alignment.CenterEnd,
                ) { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) }
            },
        ) {
            ListItem(
                headlineContent = { Text(label(module.label)) },
                leadingContent = { ModuleTile(module) },
                trailingContent = {
                    IconButton(onClick = {}) { Glyph(R.drawable.ic_trash_2, label(R.string.common__delete)) }
                },
                colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
            )
        }
    }
    Block("0.1.83", "Count pill · own, value with less and more") {
        var count by remember { mutableIntStateOf(4) }
        val persons = label(R.string.cooking__persons)
        Surface(shape = CircleShape, color = c.surface2) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { count-- }) { Glyph(R.drawable.ic_minus, label(R.string.cooking__personsLess)) }
                Text(
                    "$count",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier
                        .padding(horizontal = 8.dp)
                        .semantics { stateDescription = "$persons $count" },
                )
                IconButton(onClick = { count++ }) { Glyph(R.drawable.ic_plus, label(R.string.cooking__personsMore)) }
            }
        }
    }
}

/**
 * ChoicePills (0.1.15) as Material's segmented row. At large text a label wraps
 * to two lines inside its segment — never cut (Native-Bausteine §4) — and every
 * segment takes the tallest one's height, so the row stays one pill (4075j).
 */
@Composable
internal fun EvenSegments(options: List<Int>, selected: Int, enabled: Boolean = true, onSelect: (Int) -> Unit) {
    SingleChoiceSegmentedButtonRow(
        Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min),
    ) {
        options.forEachIndexed { i, option ->
            SegmentedButton(
                selected = i == selected,
                onClick = { onSelect(i) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = options.size),
                enabled = enabled,
                modifier = Modifier.fillMaxHeight(),
            ) { Text(label(option), textAlign = TextAlign.Center) }
        }
    }
}
