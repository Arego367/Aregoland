@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HouseholdPerson
import eu.aregoland.app.day.ShoppingPage
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The shopping list's own page (card 5 5.62, 4477zk; the web's
 * `ShoppingListManager`), behind the pencil at the list under „Listen": who
 * shares it, its lines, „Eintrag hinzufügen", „Erledigtes aufräumen" and „Aus
 * Listen nehmen".
 *
 * Not yet here: the way to Kochen › Vorräte, which native has no page for
 * (4479c).
 */

/** The changes only this page makes. */
internal class HouseholdActs(
    val onShare: (id: String) -> Unit,
    val onUnshare: (id: String) -> Unit,
    val onTidy: () -> Unit,
    /** „Aus Listen nehmen": what is on the list stays. */
    val onHide: () -> Unit,
)

@Composable
internal fun AlltagShoppingPage(day: DayView, tick: () -> Int, acts: ShoppingActs, household: HouseholdActs, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    var page by remember { mutableStateOf<ShoppingPage?>(null) }
    Reread(day, tick = tick) { withContext(Dispatchers.Default) { runCatching { day.shopping.page() }.getOrNull() }?.let { page = it } }
    BackHandler { onBack() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.shopping__title)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val p = page ?: return@Scaffold
        Box(Modifier.fillMaxSize().padding(inner).imePadding().verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                HouseholdPart(p.others, p.addable, household)
                if (p.card.total == 0) EmptyList() else ShoppingLines(p.card, acts)
                Small(label(R.string.shopping__hint))
                NewShoppingItem(p.card.total, acts.onAdd) { onOpen -> AddRow(label(R.string.shopping__addItem), onOpen) }
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (p.bought) {
                        OutlinedButton(onClick = household.onTidy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.shopping__clearBought)) }
                    }
                    TextButton(onClick = household.onHide, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(label(R.string.shopping__hideFromLists)) }
                }
            }
        }
    }
}

@Composable
private fun EmptyList() {
    val muted = Aregoland.colors.textMuted
    Column(
        Modifier.fillMaxWidth().padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(R.drawable.ic_shopping_cart, null, tint = muted, size = 28.dp)
        Text(
            label(R.string.shopping__empty),
            style = MaterialTheme.typography.bodyMedium.copy(textAlign = TextAlign.Center),
            color = muted,
        )
    }
}

/** „Mit dem Haushalt teilen" (`ShareSection`): who shares the list, each with an X, and the contacts to take in. */
@Composable
private fun HouseholdPart(others: List<HouseholdPerson>, addable: List<HouseholdPerson>, acts: HouseholdActs) {
    val colors = Aregoland.colors
    var picking by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().semantics(mergeDescendants = true) { heading() },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Glyph(R.drawable.ic_users, null, tint = colors.textMuted, size = 14.dp)
            Text(label(R.string.shopping__shareTitle), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        }
        Small(label(R.string.shopping__shareHint))
        if (others.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                others.forEach { PersonChip(it) { acts.onUnshare(it.id) } }
            }
        } else if (!picking) {
            Small(label(R.string.shopping__shareNobody))
        }
        OutlinedButton(onClick = { picking = !picking }, modifier = Modifier.heightIn(min = 48.dp)) {
            Glyph(R.drawable.ic_user_plus, null, size = 16.dp)
            Text(" " + label(R.string.shopping__shareAdd))
        }
        if (picking) {
            if (addable.isEmpty()) Small(label(R.string.shopping__shareNoContacts))
            addable.forEach { person ->
                val shape = RoundedCornerShape(12.dp)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape)
                        .clickable(role = Role.Button) { acts.onShare(person.id) }.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_plus, null, tint = colors.accent, size = 16.dp)
                    Text(person.name, style = MaterialTheme.typography.bodyMedium, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun PersonChip(person: HouseholdPerson, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    Row(
        Modifier.heightIn(min = 48.dp).background(colors.surface, CircleShape).border(1.dp, colors.line, CircleShape).padding(start = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(person.name, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        IconButton(onClick = onRemove) {
            Glyph(R.drawable.ic_x, label(R.string.shopping__shareRemove, person.name), tint = colors.textMuted, size = 16.dp)
        }
    }
}
