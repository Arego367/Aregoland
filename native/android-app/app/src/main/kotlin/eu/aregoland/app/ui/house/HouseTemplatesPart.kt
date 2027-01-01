@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.house.HouseTemplate
import eu.aregoland.app.house.HouseTemplateItem
import eu.aregoland.app.house.HouseTemplates
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.SelectField
import eu.aregoland.app.ui.SelectOption
import eu.aregoland.app.ui.day.AddRow
import eu.aregoland.app.ui.day.CardButton
import eu.aregoland.app.ui.day.DateField
import eu.aregoland.app.ui.day.PageDeleteQuestion
import eu.aregoland.app.ui.day.Refusal
import eu.aregoland.app.ui.day.RefusalLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch

/*
 * „Vorlagen" of a house under its tasks (card 6 6.34g; cover 4478es), the web's
 * `RoomTaskTemplatesSection`: a folded section with a card per template, the
 * form in its place, and the window that makes a template's tasks. Who may make
 * tasks may do all of it; the others see the names.
 */

/** The taps on the templates; each answers false when it was not stored. */
internal class TemplateActs(
    val onSave: suspend (HouseTemplate) -> Boolean,
    val onRemove: suspend (id: String) -> Boolean,
    val onApply: (HouseTemplate) -> Unit,
)

/** A template about to make its tasks: [anchor] = the day its days count from, [people] = who gets each task. */
internal data class TemplateRun(val template: HouseTemplate, val anchor: String, val people: List<List<String>>, val picking: Boolean = false) {
    companion object {
        /** Everybody with a task's role is chosen for it. */
        fun of(template: HouseTemplate, from: HouseTemplates): TemplateRun = TemplateRun(
            template, DayView.today(),
            template.items.map { i -> if (i.role.isEmpty()) emptyList() else from.members.filter { it.role == i.role }.map { it.id } },
        )
    }
}

private val NO_ITEM = HouseTemplateItem("", "", null, "", null)

/** What is typed outlives a turn of the phone; null = no form stands. */
private val FormKept = Saver<HouseTemplate?, List<String>>(
    save = { f -> f?.let { listOf(it.id, it.name, it.description) + it.items.flatMap { i -> listOf(i.title, i.description, i.days?.toString().orEmpty(), i.role, i.points?.toString().orEmpty()) } } ?: emptyList() },
    restore = { l -> if (l.isEmpty()) null else HouseTemplate(l[0], l[1], l[2], l.drop(3).chunked(5).map { HouseTemplateItem(it[0], it[1], it[2].toIntOrNull(), it[3], it[4].toIntOrNull()) }) },
)

@Composable
internal fun Templates(all: HouseTemplates, may: Boolean, refusal: Refusal, acts: TemplateActs) {
    if (all.list.isEmpty() && !may) return
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf(false) }
    var form by rememberSaveable(stateSaver = FormKept) { mutableStateOf(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Glyph(R.drawable.ic_list_plus, contentDescription = null, tint = c.textMuted, size = glyphSize(14.sp))
            Text(label(R.string.spaces__taskTemplates__heading, all.list.size.toString()), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.labelLarge, color = c.textMuted)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted, size = glyphSize(16.sp))
        }
        if (!open) return@Column
        if (all.list.isEmpty()) {
            Text(label(R.string.spaces__taskTemplates__empty), style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic), color = c.textMuted)
        }
        all.list.forEach { t ->
            key(t.id) {
                TemplateCard(
                    t, may, asked = deleting == t.id, refusal,
                    onApply = { acts.onApply(t) },
                    onEdit = { form = t },
                    onDelete = { deleting = if (it) t.id else null },
                    onSure = { scope.launch { if (acts.onRemove(t.id)) deleting = null } },
                )
            }
        }
        if (!may) return@Column
        when (val f = form) {
            null -> AddRow(label(R.string.spaces__taskTemplates__create)) { form = HouseTemplate("", "", "", listOf(NO_ITEM)) }
            else -> TemplateForm(f, all, refusal, onForm = { form = it }, onCancel = { form = null }, onSave = { scope.launch { if (acts.onSave(f)) form = null } })
        }
    }
}

@Composable
private fun Block(content: @Composable ColumnScope.() -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.fillMaxWidth().background(c.surface, shape).border(1.dp, c.line, shape).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

@Composable
private fun TemplateCard(t: HouseTemplate, may: Boolean, asked: Boolean, refusal: Refusal, onApply: () -> Unit, onEdit: () -> Unit, onDelete: (Boolean) -> Unit, onSure: () -> Unit) {
    val c = Aregoland.colors
    Block {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(t.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (t.description.isNotEmpty()) Text(t.description, style = MaterialTheme.typography.bodySmall, color = c.textMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(pluralStringResource(R.plurals.spaces__taskTemplates__itemCount, t.items.size, t.items.size), style = MaterialTheme.typography.labelSmall, color = c.textMuted)
        }
        if (!may) return@Block
        if (asked) {
            PageDeleteQuestion(
                question = label(R.string.spaces__taskTemplates__deleteTitle, t.name),
                final = label(R.string.spaces__taskTemplates__deleteFinal, t.name),
                refusal = refusal, onCancel = { onDelete(false) }, onConfirm = onSure, about = t.id,
            ) { Text(label(R.string.spaces__taskTemplates__deleteDesc), style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
        } else {
            // Which template a button belongs to is said with it.
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CardButton(R.string.spaces__taskTemplates__apply, "${label(R.string.spaces__taskTemplates__apply)}: ${t.name}", c.accent, onApply)
                CardButton(R.string.spaces__taskTemplates__edit, "${label(R.string.spaces__taskTemplates__edit)}: ${t.name}", c.text, onEdit)
                CardButton(R.string.spaces__taskTemplates__delete, "${label(R.string.spaces__taskTemplates__delete)}: ${t.name}", c.danger) { onDelete(true) }
            }
        }
    }
}

@Composable
private fun TemplateForm(form: HouseTemplate, all: HouseTemplates, refusal: Refusal, onForm: (HouseTemplate) -> Unit, onCancel: () -> Unit, onSave: () -> Unit) {
    val c = Aregoland.colors
    val new = form.id.isEmpty()
    fun put(at: Int, item: HouseTemplateItem) = onForm(form.copy(items = form.items.mapIndexed { i, old -> if (i == at) item else old }))
    Block {
        Text(label(if (new) R.string.spaces__taskTemplates__createHeading else R.string.spaces__taskTemplates__editHeading), Modifier.semantics { heading() }, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        Words(label(R.string.spaces__taskTemplates__name), form.name, hint = label(R.string.spaces__taskTemplates__namePlaceholder)) { onForm(form.copy(name = it)) }
        Words(label(R.string.spaces__taskTemplates__description), form.description, hint = label(R.string.spaces__taskTemplates__descriptionPlaceholder), lines = 2) { onForm(form.copy(description = it)) }
        Text(label(R.string.spaces__taskTemplates__items), Modifier.semantics { heading() }, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.textMuted)
        form.items.forEachIndexed { i, item ->
            val shape = RoundedCornerShape(8.dp)
            Column(Modifier.fillMaxWidth().background(c.background, shape).border(1.dp, c.line, shape).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Words(label(R.string.spaces__taskTemplates__itemTitle), item.title, Modifier.weight(1f)) { put(i, item.copy(title = it)) }
                    if (form.items.size > 1) {
                        IconButton(onClick = { onForm(form.copy(items = form.items.filterIndexed { at, _ -> at != i })) }) {
                            Glyph(R.drawable.ic_x, label(R.string.spaces__taskTemplates__removeItem), tint = c.danger)
                        }
                    }
                }
                Words(label(R.string.spaces__taskTemplates__itemDescription), item.description) { put(i, item.copy(description = it)) }
                Count(label(R.string.spaces__taskTemplates__itemDueDays), item.days, hint = "—", below = true) { put(i, item.copy(days = it)) }
                val none = label(R.string.spaces__taskTemplates__itemDefaultRoleNone)
                SelectField(
                    name = label(R.string.spaces__taskTemplates__itemDefaultRole), value = if (item.role.isEmpty()) none else roleWord(item.role), leading = null, enabled = true,
                    options = listOf(SelectOption("", none, null)) + all.roles.map { SelectOption(it, roleWord(it), null) },
                    chosen = item.role, modifier = Modifier.fillMaxWidth(),
                ) { put(i, item.copy(role = it)) }
                Count(label(R.string.spaces__roomTasks__fieldReward), item.points, hint = all.points?.toString() ?: "—") { put(i, item.copy(points = it)) }
            }
        }
        AddRow(label(R.string.spaces__taskTemplates__addItem)) { onForm(form.copy(items = form.items + NO_ITEM)) }
        RefusalLine(refusal)
        ActionRow {
            OutlinedButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
            Button(onClick = onSave, enabled = form.name.isNotBlank() && form.items.any { it.title.isNotBlank() }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(label(if (new) R.string.spaces__taskTemplates__saveNew else R.string.spaces__taskTemplates__saveEdit))
            }
        }
    }
}

@Composable
private fun Words(name: String, value: String, modifier: Modifier = Modifier.fillMaxWidth(), hint: String? = null, lines: Int = 1, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(name) }, placeholder = hint?.let { { Text(it) } }, singleLine = lines == 1, minLines = lines,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences), modifier = modifier,
    )
}

/** A whole number or none; [below] = it may lie before the day it counts from. */
@Composable
private fun Count(name: String, value: Int?, hint: String, below: Boolean = false, onChange: (Int?) -> Unit) {
    // A lone sign is no number yet, but it stands while one types on.
    var sign by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value?.toString() ?: if (sign) "-" else "",
        onValueChange = { t ->
            val digits = t.filter { it in '0'..'9' }.take(COUNT_DIGITS)
            val minus = below && t.trimStart().startsWith("-")
            sign = minus && digits.isEmpty()
            onChange(digits.toIntOrNull()?.let { if (minus) -it else it })
        },
        label = { Text(name) }, placeholder = { FieldHint(hint) }, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth(),
    )
}

/** „„…“ anwenden": the day, and who gets each task that names a role. */
@Composable
internal fun TemplateSheet(run: TemplateRun, from: HouseTemplates, refusal: Refusal, onRun: (TemplateRun?) -> Unit, onApply: () -> Unit) {
    val c = Aregoland.colors
    ModalBottomSheet(onDismissRequest = { onRun(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.surface) {
        Column(Modifier.weight(1f, fill = false).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(label(R.string.spaces__taskTemplates__applyHeading, run.template.name), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(pluralStringResource(R.plurals.spaces__taskTemplates__itemCount, run.template.items.size, run.template.items.size), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
                IconButton(onClick = { onRun(null) }) { Glyph(R.drawable.ic_x, label(R.string.common__cancel), tint = c.textMuted) }
            }
            DateField(label(R.string.spaces__taskTemplates__anchorDate), run.anchor, { onRun(run.copy(anchor = it)) }, { onRun(run.copy(picking = true)) }, error = null, modifier = Modifier.fillMaxWidth())
            Text(label(R.string.spaces__taskTemplates__anchorDateHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            Text(label(R.string.spaces__taskTemplates__assignmentTitle), Modifier.semantics { heading() }, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.textMuted)
            run.template.items.forEachIndexed { i, item ->
                Block {
                    Text(item.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                    if (item.role.isEmpty()) {
                        Text(label(R.string.spaces__taskTemplates__assignmentNoneNote), style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic), color = c.textMuted)
                        return@Block
                    }
                    Text(label(R.string.spaces__taskTemplates__assignmentRoleNote, roleWord(item.role)), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    val chosen = run.people[i]
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        from.members.forEach { m ->
                            val on = m.id in chosen
                            FilterChip(
                                selected = on, label = { Text(m.name) },
                                onClick = { onRun(run.copy(people = run.people.mapIndexed { at, p -> if (at != i) p else if (on) p - m.id else p + m.id })) },
                                leadingIcon = if (on) { { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) } } else null,
                            )
                        }
                    }
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp).navigationBarsPadding()) {
            RefusalLine(refusal)
            ActionRow {
                OutlinedButton(onClick = { onRun(null) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
                Button(onClick = onApply, enabled = run.anchor.isNotEmpty(), modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.spaces__taskTemplates__applyConfirm)) }
            }
        }
    }
}

private const val COUNT_DIGITS = 4
