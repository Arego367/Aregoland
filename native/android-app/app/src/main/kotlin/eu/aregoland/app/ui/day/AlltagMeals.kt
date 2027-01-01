package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayMeal
import eu.aregoland.app.day.DayMealCard
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.MealName
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.keepInView
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.launch

/*
 * The card „Essen" of „Tag" (5.61, step 4477zi; the web's `MealsSection` and
 * `MealRow`): the day's meals, the field for a new one with the names of the
 * cookbook as suggestions, and the meal block when there are any. While
 * „Kochen nutzen" is off it is the day's own plain list.
 *
 * Not yet here: „Rezept" at a meal and „Ganze Woche in Kochen" — both open
 * Kochen, which the native app does not have yet (cover 4479).
 */

@Composable
internal fun MealsCard(day: DayView, card: DayMealCard, open: Boolean, onToggle: () -> Unit, onAdd: suspend (name: String, block: String?) -> Boolean, onRemove: (id: String) -> Unit) {
    val colors = Aregoland.colors
    val count = card.meals.size
    // Asked in the host of the rows: a re-read must not take the question away with its row's place.
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    FoldCard(
        title = label(R.string.day__mealsTitle),
        glyph = R.drawable.ic_utensils,
        tone = AccentTone.AMBER,
        open = open,
        onToggle = onToggle,
    ) {
        Column(Modifier.fillMaxWidth().padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            card.meals.forEach { m -> MealRow(m) { removing = m.id } }
            if (count == 0) {
                Text(
                    label(R.string.day__mealsEmpty),
                    modifier = Modifier.padding(8.dp),
                    style = MaterialTheme.typography.bodyMedium.copy(fontStyle = FontStyle.Italic),
                    color = colors.textMuted,
                )
            }
            NewMeal(day, card, onAdd)
        }
    }
    card.meals.firstOrNull { it.id == removing }?.let { m ->
        RemoveMealQuestion(
            m.name,
            onConfirm = {
                removing = null
                onRemove(m.id)
            },
            onDismiss = { removing = null },
        )
    }
}

@Composable
private fun MealRow(meal: DayMeal, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.line, shape).padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(32.dp).background(colors.iconAmberSoft, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_utensils, null, tint = colors.iconAmber, size = 16.dp)
        }
        Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}) {
            meal.meal?.let(::mealWord)?.let { (own, factory) ->
                val word = own ?: factory?.let { label(it) }
                if (!word.isNullOrEmpty()) Text(word, style = MaterialTheme.typography.bodySmall, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(
                meal.name,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            meal.block?.let {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Glyph(R.drawable.ic_clock_3, null, tint = colors.textMuted, size = glyphSize(11.sp))
                    Text(it, style = MaterialTheme.typography.bodySmall, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        val spoken = "${label(R.string.common__delete)}: ${meal.name}"
        IconButton(onClick = onRemove, modifier = Modifier.semantics { contentDescription = spoken }) {
            Glyph(R.drawable.ic_trash_2, null, tint = colors.textMuted, size = 16.dp)
        }
    }
}

/** `mealName` (`cooking-labels.ts`): the person's own word, else the factory one's text. */
private fun mealWord(meal: MealName): Pair<String?, Int?> = meal.name to when (meal.factory) {
    "breakfast" -> R.string.cooking__meal__breakfast
    "snack" -> R.string.cooking__meal__snack
    "lunch" -> R.string.cooking__meal__lunch
    "dinner" -> R.string.cooking__meal__dinner
    else -> null
}

/** The field for a new meal: typed freely, the cookbook only suggests; both fields are empty again afterwards, a refused meal comes back into them and the line below says why. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NewMeal(day: DayView, card: DayMealCard, onAdd: suspend (name: String, block: String?) -> Boolean) {
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    var name by rememberSaveable { mutableStateOf("") }
    var block by rememberSaveable { mutableStateOf("") }
    var suggesting by remember { mutableStateOf(false) }
    fun submit() {
        val said = name.trim().ifEmpty { return }
        // A block deleted meanwhile is no longer one.
        val at = block.takeIf { b -> card.blocks.any { it.first == b } }
        name = ""
        block = ""
        suggesting = false
        refusal.clear()
        scope.launch {
            if (onAdd(said, at)) return@launch
            if (name.isEmpty()) {
                name = said
                block = at.orEmpty()
            }
            refusal.tell(day)
        }
    }
    val typed = name.trim()
    val matching = card.recipes.filter { it.contains(typed, ignoreCase = true) && !it.equals(typed, ignoreCase = true) }
    val hint = label(R.string.day__mealPlaceholder)
    val add = label(R.string.day__mealAdd)
    Column(Modifier.fillMaxWidth().keepInView(card.meals.size).padding(horizontal = 4.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ExposedDropdownMenuBox(expanded = suggesting && matching.isNotEmpty(), onExpandedChange = { suggesting = it }, modifier = Modifier.weight(1f)) {
                    OutlinedTextField(
                        value = name,
                        onValueChange = {
                            name = it
                            suggesting = true
                        },
                        placeholder = { FieldHint(hint) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { submit() }),
                        modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryEditable, true).semantics { contentDescription = hint },
                    )
                    ExposedDropdownMenu(expanded = suggesting && matching.isNotEmpty(), onDismissRequest = { suggesting = false }) {
                        matching.forEach { r ->
                            DropdownMenuItem(
                                text = {
                                    Column {
                                        Text(r)
                                        Text(label(R.string.dashboard__cooking), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
                                    }
                                },
                                onClick = {
                                    suggesting = false
                                    name = r
                                },
                            )
                        }
                    }
                }
                FilledIconButton(onClick = { submit() }, enabled = name.isNotBlank(), modifier = Modifier.size(48.dp).semantics { contentDescription = add }) {
                    Glyph(R.drawable.ic_plus, null, size = 18.dp)
                }
            }
            RefusalLine(refusal, button = false)
        }
        if (card.blocks.isNotEmpty()) {
            PickSelect(
                listOf("" to label(R.string.day__mealSlotNone)) + card.blocks,
                block.takeIf { b -> card.blocks.any { it.first == b } }.orEmpty(),
                label(R.string.day__mealSlotLabel),
                Modifier.fillMaxWidth(),
            ) { block = it }
        }
    }
}

/** „Aus dem Plan nehmen" in two steps (0.1.8), with the week plan's own words (4979). */
@Composable
private fun RemoveMealQuestion(name: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val colors = Aregoland.colors
    var sure by rememberSaveable { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = colors.danger) },
        title = { Text(if (sure) label(R.string.common__confirmSureTitle) else label(R.string.cooking__week__removeConfirm, name)) },
        text = if (sure) {
            { Text(label(R.string.cooking__week__removeFinal)) }
        } else {
            null
        },
        confirmButton = {
            Button(
                onClick = { if (sure) onConfirm() else sure = true },
                colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
            ) {
                Glyph(R.drawable.ic_trash_2, contentDescription = null, size = 18.dp)
                Text(label(if (sure) R.string.cooking__week__removeYes else R.string.cooking__week__remove), modifier = Modifier.padding(start = 8.dp))
            }
        },
        dismissButton = {
            Button(onClick = onDismiss, colors = ButtonDefaults.buttonColors(containerColor = colors.safe, contentColor = colors.safeFg)) {
                Text(label(R.string.common__cancel))
            }
        },
    )
}

internal const val CARD_MEALS = "meals"
