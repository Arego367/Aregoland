package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ShoppingCard
import eu.aregoland.app.day.ShoppingLine
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.keepInView
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch

/*
 * The shopping list as a list under „Listen" (card 5 5.62, 4477zj; the web's
 * `ShoppingListBlock`, `ShoppingRow`, `AddItemForm`): its lines by shop, each
 * with its own „gekauft" tick and who bought it, the bin at what was typed by
 * hand, and „+ Eintrag" with shop and amount.
 *
 * The pencil opens the list's page (4477zk, AlltagShoppingPage.kt).
 */

@Composable
internal fun ShoppingBlock(card: ShoppingCard, acts: ShoppingActs) {
    val colors = Aregoland.colors
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SignLine(
                R.drawable.ic_shopping_cart, 18.sp, MaterialTheme.typography.bodyMedium, colors.warning, 8.dp,
                Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 10.dp).semantics(mergeDescendants = true) { heading() },
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        label(R.string.shopping__title),
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Small(label(R.string.day__bubbleCount, card.open.toString(), card.total.toString()))
                }
            }
            IconButton(onClick = acts.onPage) {
                Glyph(R.drawable.ic_pencil, label(R.string.day__shoppingEdit), tint = colors.textMuted, size = 16.dp)
            }
        }
        Column(Modifier.fillMaxWidth().padding(start = 8.dp, end = 8.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (card.total == 0) Hint(label(R.string.shopping__empty))
            ShoppingLines(card, acts)
            NewShoppingItem(card.total, acts, onPage = false) { onOpen ->
                TextButton(onClick = onOpen, modifier = Modifier.heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_plus, contentDescription = null, size = 14.dp)
                    Text(" " + label(R.string.day__addItem))
                }
            }
            Column(Modifier.padding(horizontal = 8.dp)) { Small(label(R.string.day__shoppingFromMeals)) }
        }
    }
}

/** The lines by shop, and the question of the bin. */
@Composable
internal fun ShoppingLines(card: ShoppingCard, acts: ShoppingActs) {
    // Asked in the host of the lines: a re-read must not take the question away with its line's place.
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        card.stores.forEach { s ->
            key(s.store) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    StoreHead(s.store.ifEmpty { label(R.string.shopping__storeAny) })
                    s.lines.forEach { line -> key(line.id) { ShoppingRow(line, { acts.onBuy(line.id, !line.mine) }) { removing = line.id } } }
                }
            }
        }
    }
    card.stores.flatMap { it.lines }.firstOrNull { it.id == removing }?.let { line ->
        RemoveItemQuestion(
            line.name,
            onConfirm = {
                removing = null
                acts.onRemove(line.id)
            },
            onDismiss = { removing = null },
        )
    }
}

/** The taps on the shopping list. */
internal class ShoppingActs(
    val day: DayView,
    /** False = refused: the form stays with what was typed (4477afc). */
    val onAdd: suspend (name: String, store: String, amount: String) -> Boolean,
    val onBuy: (id: String, bought: Boolean) -> Unit,
    val onRemove: (id: String) -> Unit,
    /** The pencil: the list's page. */
    val onPage: () -> Unit,
)

@Composable
private fun StoreHead(name: String) {
    val colors = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp).semantics(mergeDescendants = true) { heading() },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Glyph(R.drawable.ic_store, null, tint = colors.textMuted, size = glyphSize(12.sp))
        Text(
            name.uppercase(),
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = colors.textMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ShoppingRow(line: ShoppingLine, onBuy: () -> Unit, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val bought = line.buyers.isNotEmpty()
    Row(
        Modifier.fillMaxWidth().alpha(if (bought) 0.6f else 1f).background(colors.surface, shape).border(1.dp, colors.line, shape).padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val spoken = "${line.name}: ${label(if (line.mine) R.string.shopping__undoBought else R.string.shopping__markBought)}"
        val box = RoundedCornerShape(8.dp)
        Box(
            Modifier.size(48.dp).then(if (line.mine) Modifier.background(colors.accent, box) else Modifier.border(1.dp, colors.line, box))
                .toggleable(value = line.mine, role = Role.Checkbox) { onBuy() }.semantics { contentDescription = spoken },
            contentAlignment = Alignment.Center,
        ) { if (line.mine) Glyph(R.drawable.ic_check, null, tint = colors.accentFg, size = 20.dp) }
        Column(Modifier.weight(1f).heightIn(min = 48.dp).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.Center) {
            Text(
                line.name,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold, textDecoration = if (bought) TextDecoration.LineThrough else null),
                color = colors.text,
            )
            if (line.amount.isNotEmpty()) Small(line.amount)
            if (line.planned.isNotEmpty()) {
                val parts = line.planned.map { (n, recipe) -> label(R.string.shopping__recipeTimes, n.toString(), recipe) }
                Small(label(R.string.shopping__recipeHint, parts.joinToString(" · ")))
            }
            if (bought) {
                val by = label(R.string.shopping__boughtBy, line.buyers.joinToString(", "))
                val twice = label(R.string.shopping__doubleBuy)
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(color = colors.iconGreen)) { append(by) }
                        if (line.twice) withStyle(SpanStyle(color = colors.warning, fontWeight = FontWeight.SemiBold)) { append(" · $twice") }
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        if (line.removable) {
            val bin = "${label(R.string.shopping__deleteItem)}: ${line.name}"
            IconButton(onClick = onRemove, modifier = Modifier.semantics { contentDescription = bin }) {
                Glyph(R.drawable.ic_trash_2, null, tint = colors.textMuted, size = 18.dp)
            }
        }
    }
}

/** A new line (`AddItemForm`) behind its [button]: what is missing, where to get it and how much of it; only the first is needed. It closes once the line is stored. [onPage] = no card of the full storage stands above. */
@Composable
internal fun NewShoppingItem(above: Any, acts: ShoppingActs, onPage: Boolean, button: @Composable (onOpen: () -> Unit) -> Unit) {
    var adding by rememberSaveable { mutableStateOf(false) }
    if (!adding) {
        button { adding = true }
        return
    }
    var name by rememberSaveable { mutableStateOf("") }
    var store by rememberSaveable { mutableStateOf("") }
    var amount by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    BackHandler { adding = false }
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(acts.day)
    var writing by remember { mutableStateOf(false) }
    fun submit() {
        if (name.isBlank() || writing) return
        writing = true
        refusal.clear()
        scope.launch {
            if (acts.onAdd(name, store, amount)) {
                adding = false
                return@launch
            }
            writing = false
            refusal.tell(acts.day)
        }
    }
    Column(Modifier.fillMaxWidth().keepInView(above).padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ItemField(name, { name = it }, R.string.shopping__namePlaceholder, Modifier.fillMaxWidth().focusRequester(focus), ::submit)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ItemField(store, { store = it }, R.string.shopping__storePlaceholder, Modifier.weight(1f), ::submit)
            ItemField(amount, { amount = it }, R.string.shopping__amountPlaceholder, Modifier.width(112.dp), ::submit)
        }
        Column {
            ActionRow {
                OutlinedButton(onClick = { adding = false }) { ButtonLabel(label(R.string.common__cancel)) }
                Button(onClick = { submit() }, enabled = name.isNotBlank()) { ButtonLabel(label(R.string.shopping__addSubmit)) }
            }
            RefusalLine(refusal, button = onPage)
        }
    }
}

@Composable
private fun ItemField(value: String, onChange: (String) -> Unit, hint: Int, modifier: Modifier, onDone: () -> Unit) {
    val said = label(hint)
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        placeholder = { Text(said, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
        modifier = modifier.semantics { contentDescription = said },
    )
}

/** The bin asks twice (0.1.8). */
@Composable
private fun RemoveItemQuestion(name: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val colors = Aregoland.colors
    var sure by rememberSaveable { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = colors.danger) },
        title = { Text(if (sure) label(R.string.common__confirmSureTitle) else label(R.string.shopping__deleteTitle, name)) },
        text = if (sure) {
            { Text(label(R.string.shopping__deleteFinal, name)) }
        } else {
            null
        },
        confirmButton = {
            Button(
                onClick = { if (sure) onConfirm() else sure = true },
                colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
            ) {
                Glyph(R.drawable.ic_trash_2, contentDescription = null, size = 18.dp)
                Text(label(R.string.common__delete), modifier = Modifier.padding(start = 8.dp))
            }
        },
        dismissButton = {
            Button(onClick = onDismiss, colors = ButtonDefaults.buttonColors(containerColor = colors.safe, contentColor = colors.safeFg)) {
                Text(label(R.string.common__cancel))
            }
        },
    )
}
