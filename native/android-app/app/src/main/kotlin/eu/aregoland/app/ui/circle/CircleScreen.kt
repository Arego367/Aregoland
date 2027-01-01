package eu.aregoland.app.ui.circle

import androidx.activity.compose.BackHandler
import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.ChildLink
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.dashboard.placeholderFor
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * The page „Kreis" (card 11 11.1, 11.10, 11.16; cover 4478b), the web's
 * KreisScreen drawn through the Native-Bausteine mapping: one row per area,
 * then the ways to add. Native so far are the children of a guardian: the row
 * „Kinder" with its window, „+ Kind", the page „Familie & Kinder"
 * ([FamilyPage]) and the page of one child ([ChildPage]). The groups (4478bz) and a child's own view (4478by) stand
 * as rows to the placeholder page, so nobody takes the page for empty.
 */

private const val KIDS = "kids"
private const val FAMILY = "family"
private const val ADD_CHILD = "add"
private const val GROUPS = "groups"
/** The page of one child, its device id behind the colon. */
private const val ONE_CHILD = "child:"
/** A part of that page that is not native yet, its name behind the colon. */
private const val CHILD_SOON = "soon:"
private const val OWN_FAMILY = "own"

@Composable
fun CircleHost(family: ChildLink, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(family) {
        val stop = family.subscribe { tick++ }
        onDispose { stop() }
    }
    var view by remember { mutableStateOf<ChildLink.View?>(null) }
    Reread(family, tick = { tick }) { view = withContext(Dispatchers.IO) { family.read() } }

    // The pages above the list, the uppermost last.
    var above by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val open = { page: String -> above = above + page }
    val back = { above = above.dropLast(1) }
    BackHandler(enabled = above.isNotEmpty(), onBack = back)
    val shown = view
    val top = above.lastOrNull()
    when {
        top == null -> CirclePage(shown, onBack, onMenu, open)
        top == KIDS -> KidsPage(shown, back, onMenu, open)
        top == FAMILY || top == ADD_CHILD -> FamilyPage(family, shown, adding = top == ADD_CHILD, onBack = back, onMenu = onMenu, onChild = { open(ONE_CHILD + it) })
        top == GROUPS -> ModulePlaceholderScreen(PlaceholderPage(label(R.string.menschen__kinds__group), R.drawable.ic_users, tone = null), back, onMenu)
        top == OWN_FAMILY -> ModulePlaceholderScreen(PlaceholderPage(label(R.string.kreis__childrenTitleOwn), R.drawable.ic_baby, tone = null), back, onMenu)
        top.startsWith(ONE_CHILD) -> ChildPage(family, shown, top.removePrefix(ONE_CHILD), back, onMenu) { open(CHILD_SOON + it.name) }
        top.startsWith(CHILD_SOON) -> ChildSoon.valueOf(top.removePrefix(CHILD_SOON)).let { ModulePlaceholderScreen(PlaceholderPage(label(it.title), it.glyph, tone = null), back, onMenu) }
        else -> ModulePlaceholderScreen(placeholderFor("kreis"), back, onMenu)
    }
}

/** One page of the Circle: header ([sign] before its title, [under] below it), and its cards in one scrolling column. */
@Composable
internal fun CircleFrame(
    title: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    sign: (@Composable () -> Unit)? = null,
    under: @Composable () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    Scaffold(
        topBar = {
            PageTop(
                title = {
                    if (sign == null) {
                        BarTitle(title)
                    } else {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            sign()
                            BarTitle(title)
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
                under = under,
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 672.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                content = content,
            )
        }
    }
}

@Composable
private fun CirclePage(view: ChildLink.View?, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onOpen: (String) -> Unit) {
    CircleFrame(label(R.string.dashboard__kreis), onBack, onMenu) {
        if (view == null) return@CircleFrame
        RowCard(R.drawable.ic_users, label(R.string.menschen__kinds__group), null, soon = true) { onOpen(GROUPS) }
        if (view.childAccount) {
            RowCard(R.drawable.ic_baby, label(R.string.kreis__childrenTitleOwn), null, soon = true) { onOpen(OWN_FAMILY) }
            return@CircleFrame
        }
        if (view.children.isNotEmpty()) {
            val n = view.children.size
            RowCard(R.drawable.ic_baby, label(R.string.kreis__childrenTitle), pluralStringResource(R.plurals.kreis__childrenSummary, n, "$n")) { onOpen(KIDS) }
        }
        AddCard(label(R.string.kreis__plusChild), label(R.string.kreis__addChild), label(R.string.kreis__plusChildHint)) { onOpen(ADD_CHILD) }
    }
}

/** The window „Kinder": one card per child, then the way to „Familie & Kinder" (1596). */
@Composable
private fun KidsPage(view: ChildLink.View?, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onOpen: (String) -> Unit) {
    CircleFrame(label(R.string.kreis__childrenTitle), onBack, onMenu) {
        if (view == null) return@CircleFrame
        view.children.forEach { child ->
            val name = child.name ?: label(R.string.menschen__unknownLabel)
            CardRow {
                Initial(name)
                Text(name, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = Aregoland.colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                val spoken = label(R.string.kreis__childManageAria, name)
                OutlinedButton(onClick = { onOpen(ONE_CHILD + child.id) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = spoken }) {
                    Glyph(R.drawable.ic_settings_2, contentDescription = null, size = 16.dp)
                    Box(Modifier.clearAndSetSemantics {}) { ButtonLabel(label(R.string.kreis__childManage), afterGlyph = 6.dp) }
                }
            }
        }
        RowCard(R.drawable.ic_user_cog, label(R.string.settings__familyChildren), label(R.string.kreis__familyManageHint)) { onOpen(FAMILY) }
    }
}

private val CARD = RoundedCornerShape(16.dp)

@Composable
private fun CardRow(modifier: Modifier = Modifier, content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(CARD).background(Aregoland.colors.surface).border(1.dp, Aregoland.colors.line, CARD).then(modifier).heightIn(min = 60.dp).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** One row of the page (3110): sign, name, a quiet second line, the chevron. [soon]: its area is not native yet. */
@Composable
internal fun RowCard(@DrawableRes glyph: Int, title: String, subtitle: String?, soon: Boolean = false, onOpen: () -> Unit) {
    val c = Aregoland.colors
    CardRow(Modifier.clickable(role = Role.Button, onClick = onOpen)) {
        Box(Modifier.size(40.dp).background(c.iconGreenSoft, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Glyph(glyph, contentDescription = null, tint = c.iconGreen, size = 20.dp)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = c.textMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
        if (soon) Badge(containerColor = c.surface2, contentColor = c.textMuted) { Text(label(R.string.dashboard__comingSoon), style = MaterialTheme.typography.labelSmall) }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl(), size = 18.dp)
    }
}

/** 0.1.49 AddEntryButton as a card: it stands below what it adds to. */
@Composable
private fun AddCard(title: String, spoken: String, hint: String, onAdd: () -> Unit) {
    val c = Aregoland.colors
    CardRow(Modifier.clickable(role = Role.Button, onClick = onAdd).semantics(mergeDescendants = true) { contentDescription = "$spoken. $hint" }) {
        Box(Modifier.size(40.dp).background(c.accentSoft, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_plus, contentDescription = null, tint = c.accent, size = 20.dp)
        }
        Column(Modifier.weight(1f).clearAndSetSemantics {}) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = c.accent)
            Text(hint, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
    }
}

/** The first letter of a child's name on its ground; beside the name it says nothing of its own. */
@Composable
internal fun Initial(name: String) {
    Box(Modifier.size(40.dp).background(Aregoland.colors.iconPinkSolid, CircleShape).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
        Text(name.take(name.offsetByCodePoints(0, 1)).uppercase(), color = Color.White, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
    }
}
