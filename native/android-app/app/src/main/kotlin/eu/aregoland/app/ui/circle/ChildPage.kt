package eu.aregoland.app.ui.circle

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.ChildLink
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.DeleteConfirm
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The page of one linked child on the guardian's side (card 11 11.16, 11.76;
 * cover 7283c), the web's child detail view in FamilyTab: the name in the
 * header, the tabs, the age level, and in the settings who else is guardian
 * and the way out of the link. The child's profile, the settings themselves
 * (7283e) and the activity (7283g) stand as rows to the placeholder page.
 */

/** What of the child's page is not native yet: the row leads to the placeholder. */
internal enum class ChildSoon(val title: Int, val glyph: Int) {
    PROFILE(R.string.common__profile, R.drawable.ic_user),
    SETTINGS(R.string.common__settings, R.drawable.ic_settings),
    ACTIVITY(R.string.settings__childActivity, R.drawable.ic_history),
}

@Composable
internal fun ChildPage(
    family: ChildLink,
    view: ChildLink.View?,
    childId: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSoon: (ChildSoon) -> Unit,
) {
    // Only the server knows who else is guardian; it is asked each time the page opens.
    LaunchedEffect(childId) { withContext(Dispatchers.IO) { runCatching { family.refresh() } } }
    val child = view?.children?.firstOrNull { childId in it.ids }
    // The link ended, here or elsewhere: there is no page any more.
    LaunchedEffect(view != null && child == null) { if (view != null && child == null) onBack() }
    if (view == null || child == null) {
        CircleFrame(label(R.string.settings__familyChildren), onBack, onMenu) {}
        return
    }
    val name = child.name ?: label(R.string.menschen__unknownLabel)
    var tab by rememberSaveable { mutableStateOf(ChildSoon.PROFILE) }
    CircleFrame(
        name, onBack, onMenu,
        sign = { Initial(name) },
        under = {
            Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                Segments(ChildSoon.entries.map { label(it.title) }, tab.ordinal, least = 48.dp) { tab = ChildSoon.entries[it] }
            }
        },
    ) {
        LevelCard(child, view.adult)
        if (tab == ChildSoon.SETTINGS) {
            if (child.selfDetermined) {
                NoticeBox(NoticeKind.INFO, label(R.string.settings__childSettingsSelfDeterminedTitle, "${child.level}") + "\n" + label(R.string.settings__childSettingsSelfDeterminedDesc, name))
            } else {
                Soon(tab, onSoon)
            }
            LinkSections(family, child, name, view.deviceConfirmed)
        } else {
            Soon(tab, onSoon)
        }
    }
}

@Composable
private fun Soon(what: ChildSoon, onSoon: (ChildSoon) -> Unit) = RowCard(what.glyph, label(what.title), null, soon = true) { onSoon(what) }

/** StatusCard (0.1.13) in the accent tone: the level, and who may change it. From 12 on it is the child's, so nothing is added (1400). */
@Composable
private fun LevelCard(child: ChildLink.Child, adult: Boolean) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(16.dp)).padding(16.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Glyph(R.drawable.ic_shield, contentDescription = null, tint = c.accent, size = 20.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("FSK ${child.level} — ${label(R.string.settings__childFskProtected)}", style = MaterialTheme.typography.titleSmall, color = c.text)
            if (!child.selfDetermined) {
                Text(label(if (adult) R.string.settings__childFskGuardianSetsHint else R.string.settings__childFskLimitHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
    }
}

/** „Weitere Verwalter" and „Verknüpfung lösen", each asked twice in its own window. */
@Composable
private fun LinkSections(family: ChildLink, child: ChildLink.Child, name: String, confirmed: Boolean) {
    val scope = rememberCoroutineScope()
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var target by remember { mutableStateOf<ChildLink.Guardian?>(null) }
    var ending by rememberSaveable { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<ChildLink.Refusal?>(null) }
    val run = { job: () -> ChildLink.Refusal?, done: () -> Unit ->
        busy = true
        refusal = null
        scope.launch {
            val said = withContext(Dispatchers.IO) { runCatching(job).getOrElse { ChildLink.Refusal(R.string.common__error, null, ended = false) } }
            busy = false
            refusal = said
            if (said == null) done()
        }
        Unit
    }
    val locked = @Composable { if (!confirmed) Text(label(R.string.deviceTrust__actionLockedHint), style = MaterialTheme.typography.bodySmall) }

    FoldCard(label(R.string.settings__coGuardianTitle), R.drawable.ic_user_cog, open == GUARDIANS, { open = if (open == GUARDIANS) null else GUARDIANS }) {
        Hint(label(R.string.settings__coGuardianDesc, name))
        Guardians(child, name) { refusal = null; target = it }
    }
    FoldCard(label(R.string.settings__childUnlinkTitle), R.drawable.ic_trash_2, open == UNLINK, { open = if (open == UNLINK) null else UNLINK }) {
        Hint(label(R.string.settings__childUnlinkDesc, name))
        DangerRow(
            R.drawable.ic_trash_2, label(R.string.settings__childUnlinkTitle), label(R.string.settings__childUnlinkRowSubtitle, name),
            label(R.string.settings__childUnlinkAction), label(R.string.settings__childUnlinkRowAria, name),
        ) { refusal = null; ending = true }
    }

    target?.let { other ->
        val who = nameOf(other)
        DeleteConfirm(
            title = label(R.string.settings__coGuardianConfirmTitle),
            what = label(R.string.settings__coGuardianConfirmDesc, who, name),
            confirm = label(R.string.settings__coGuardianRemove),
            final = label(R.string.settings__coGuardianFinal, who, name),
            onConfirm = { run({ family.freePlace(child, other) }) { target = null } },
            onDismiss = { target = null },
            busy = busy, enabled = confirmed, error = refusal?.let { label(it.text, name) }, more = locked,
        )
    }
    if (ending) {
        DeleteConfirm(
            title = label(R.string.settings__childUnlinkConfirmTitle),
            what = label(R.string.settings__childUnlinkConfirmDesc, name),
            confirm = label(R.string.settings__childUnlinkTitle),
            final = label(R.string.settings__childUnlinkFinal, name),
            onConfirm = { run({ family.unlink(child) }) { ending = false } },
            onDismiss = { ending = false },
            busy = busy, enabled = confirmed, error = refusal?.let { label(it.text) },
        ) {
            locked()
            // 1586: who stays stands before the button, or „removed" would sound like „free".
            child.others?.firstOrNull()?.let { NoticeBox(NoticeKind.WARNING, label(R.string.settings__childUnlinkConfirmCoGuardian, nameOf(it), name)) }
        }
    }
}

private const val GUARDIANS = "coGuardians"
private const val UNLINK = "unlink"

/** Never a raw device id (1101a). */
@Composable
private fun nameOf(other: ChildLink.Guardian): String = other.alId ?: label(R.string.profile__alIdUnknown)

/** Who else is guardian. Not known yet is said as such, never as „nobody". */
@Composable
private fun Guardians(child: ChildLink.Child, name: String, onFree: (ChildLink.Guardian) -> Unit) {
    val c = Aregoland.colors
    val others = child.others
    // The area stands before the server's answer does (0.1.64).
    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (others?.isEmpty() == true) NoticeBox(NoticeKind.INFO, label(R.string.settings__coGuardianNone))
    }
    if (others == null) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
            Hint(label(R.string.common__loading))
        }
        return
    }
    if (others.isEmpty()) return
    // From 12 on the child decides over its guardians; the button is not there then, the reason is.
    if (child.selfDetermined) NoticeBox(NoticeKind.INFO, label(R.string.settings__coGuardianSelfDeterminedHint, name))
    else others.filter { it.senior }.forEach { NoticeBox(NoticeKind.INFO, label(R.string.settings__coGuardianSeniorHint, nameOf(it), name)) }
    others.forEachIndexed { at, other ->
        if (at > 0) HorizontalDivider(color = c.line)
        val who = nameOf(other)
        val line = label(R.string.settings__coGuardianRowSubtitle, name)
        if (child.selfDetermined || other.senior) {
            RowText(R.drawable.ic_user_cog, who, line, danger = false)
        } else {
            DangerRow(R.drawable.ic_user_cog, who, line, label(R.string.settings__coGuardianRemove), label(R.string.settings__coGuardianRemoveAria, who, name)) { onFree(other) }
        }
    }
}

/** ActionRow (0.1.14) with a danger action. The button stands below its words, so the largest font leaves both whole. */
@Composable
private fun DangerRow(glyph: Int, title: String, line: String, action: String, spoken: String, onAction: () -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RowText(glyph, title, line, danger = true)
        Button(
            onClick = onAction,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { contentDescription = spoken },
            colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
        ) { ButtonLabel(action) }
    }
}

@Composable
private fun RowText(glyph: Int, title: String, line: String, danger: Boolean) {
    val c = Aregoland.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(40.dp).background(if (danger) c.dangerSoft else c.iconPinkSoft, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
            Glyph(glyph, contentDescription = null, tint = if (danger) c.danger else c.iconPink, size = 18.dp)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = c.text)
            Text(line, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
    }
}

@Composable
private fun Hint(text: String) = Text(text, style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)

/** CollapsibleSection as a card (0.1.5, 0.1.36): the tile in the page's pink, the title, the chevron. */
@Composable
private fun FoldCard(title: String, glyph: Int, open: Boolean, onToggle: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val c = Aregoland.colors
    Panel {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle).heightIn(min = 56.dp).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).background(c.iconPinkSoft, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                Glyph(glyph, contentDescription = null, tint = c.iconPink, size = 20.dp)
            }
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = c.text)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted, size = 20.dp)
        }
        AnimatedVisibility(open) {
            Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        }
    }
}
