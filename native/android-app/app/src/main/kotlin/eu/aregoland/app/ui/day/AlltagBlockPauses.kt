package eu.aregoland.app.ui.day

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.BlockPause
import eu.aregoland.app.day.BlockRow
import eu.aregoland.app.day.BlockType
import eu.aregoland.app.day.DayBlocks
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.NewSubstitute
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Urlaub / Auszeit" of a time block (card 5 5.10.3, 4477abg; the web's
 * `VacationSection`): days on which the block does not hold, each from its
 * first to its last day, and what holds instead — nothing, another block, or
 * one made here. A block made here is stored together with the block it stands
 * in for; it has no weekdays of its own.
 */

internal const val PAUSE_FROM = "from"
internal const val PAUSE_TO = "to"

/** The choice under „Stattdessen gilt" that opens the form. */
private const val MAKE_NEW = "__new__"

/** The form for a block that stands in, open at the holiday [pause]. */
internal data class SubstituteDraft(val pause: String, val name: String = "", val type: String = "leisure", val color: String = "green", val interruptible: Boolean = true)

/** The day [iso] set as the first or last one; a first day behind the last takes that one along. */
internal fun BlockPause.dated(side: String, iso: String): BlockPause = if (side == PAUSE_FROM) copy(from = iso, to = maxOf(to, iso)) else copy(to = iso)

/** [blocks] = the others that can stand in; [onPickDate] opens the day grid for a holiday's first or last day. */
@Composable
internal fun PausePart(
    v: BlockForm,
    blocks: List<BlockRow>,
    types: List<BlockType>,
    paint: DayPaint,
    row: List<String>,
    onMore: () -> Unit,
    onPickDate: (String, String) -> Unit,
    onChange: (BlockForm) -> Unit,
) {
    Small(label(R.string.calendar__vacationHint))
    val others = blocks.map { it.id to it.name } + v.made.map { it.id to it.name }
    v.pauses.forEach { p ->
        key(p.id) {
            fun put(next: BlockPause, form: BlockForm = v) = onChange(form.copy(pauses = form.pauses.map { if (it.id == p.id) next else it }))
            val draft = v.draft?.takeIf { it.pause == p.id }
            Column(
                Modifier.fillMaxWidth().border(1.dp, Aregoland.colors.line, RoundedCornerShape(12.dp)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                DateField(label(R.string.calendar__exceptionFrom), p.from, { put(p.dated(PAUSE_FROM, it)) }, { onPickDate(p.id, PAUSE_FROM) }, null, Modifier.fillMaxWidth())
                DateField(
                    label(R.string.calendar__exceptionTo), p.to, { put(p.dated(PAUSE_TO, it)) }, { onPickDate(p.id, PAUSE_TO) },
                    if (p.to.isNotEmpty() && p.to < p.from) label(R.string.calendar__exceptionEndBeforeStart) else null, Modifier.fillMaxWidth(),
                )
                BlockField(label(R.string.calendar__substituteLabel)) { name ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        // A block that is gone by now reads „Nichts", and that is what holds on these days.
                        val instead = if (draft != null) MAKE_NEW else p.substitute?.takeIf { id -> others.any { it.first == id } }.orEmpty()
                        val options = listOf("" to label(R.string.calendar__substituteNone)) + others + (MAKE_NEW to label(R.string.calendar__substituteNew))
                        PickSelect(options, instead, name, Modifier.weight(1f)) { id ->
                            if (id == MAKE_NEW) onChange(v.copy(draft = draft ?: SubstituteDraft(p.id)))
                            else put(p.copy(substitute = id.ifEmpty { null }), if (draft != null) v.copy(draft = null) else v)
                        }
                        IconButton(onClick = { onChange(v.copy(pauses = v.pauses.filter { it.id != p.id }, draft = if (draft != null) null else v.draft)) }) {
                            Glyph(R.drawable.ic_x, label(R.string.common__delete), size = 18.dp)
                        }
                    }
                }
                if (draft != null) DraftPart(draft, types, paint, row, onMore, { onChange(v.copy(draft = it)) }) {
                    val made = NewSubstitute(DayBlocks.newId(), draft.name.trim(), draft.type, draft.color, draft.interruptible)
                    put(p.copy(substitute = made.id), v.copy(made = v.made + made, draft = null))
                }
            }
        }
    }
    TextButton(onClick = {
        val today = DayView.today()
        onChange(v.copy(pauses = v.pauses + BlockPause("exc-${System.currentTimeMillis()}", today, today)))
    }) {
        Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
        Text(" " + label(R.string.calendar__addVacation))
    }
}

/** Name, type, colour and „Unterbrechbar" of the block made here; [onChange] with null puts the form away. */
@Composable
private fun DraftPart(draft: SubstituteDraft, types: List<BlockType>, paint: DayPaint, row: List<String>, onMore: () -> Unit, onChange: (SubstituteDraft?) -> Unit, onMake: () -> Unit) {
    HorizontalDivider(color = Aregoland.colors.line)
    OutlinedTextField(
        value = draft.name,
        onValueChange = { onChange(draft.copy(name = it)) },
        label = { Text(label(R.string.calendar__blockName)) },
        placeholder = { FieldHint(label(R.string.calendar__substituteNamePlaceholder)) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        modifier = Modifier.fillMaxWidth(),
    )
    BlockField(label(R.string.calendar__blockType)) { name ->
        PickSelect(types.map { it.id to typeName(it) }, draft.type, name, Modifier.fillMaxWidth()) { id ->
            val brings = types.firstOrNull { it.id == id }?.color
            onChange(draft.copy(type = id, color = if (brings == null) draft.color else paint.valueOf(brings)))
        }
    }
    BlockField(label(R.string.calendar__color)) { ColourRow(paint, row, draft.color, onColor = { onChange(draft.copy(color = it)) }, onMore = onMore) }
    SwitchLine(label(R.string.calendar__interruptible), null, draft.interruptible) { onChange(draft.copy(interruptible = it)) }
    Small(label(R.string.calendar__substituteNewHint))
    ActionRow {
        OutlinedButton(onClick = { onChange(null) }, modifier = Modifier.heightIn(min = 44.dp)) { ButtonLabel(label(R.string.common__cancel)) }
        Button(onClick = onMake, enabled = draft.name.isNotBlank(), modifier = Modifier.heightIn(min = 44.dp)) { ButtonLabel(label(R.string.calendar__substituteCreate)) }
    }
}
