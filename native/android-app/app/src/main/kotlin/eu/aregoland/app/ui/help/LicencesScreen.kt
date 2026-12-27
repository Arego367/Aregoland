package eu.aregoland.app.ui.help

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.Licences
import eu.aregoland.app.ui.ReadPlace
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.readPart
import eu.aregoland.app.ui.start.openOutside
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * „Lizenzen" (card 2 2.3.11; 6097be): the web's LicencesTab.tsx over the
 * native list ([Licences], the asset the build writes) — the intro, the
 * search, the groups Aregoland (own row, the source of this build),
 * „Kern · n" (the core's crates) and „Android-Bibliotheken · n"; a tap opens
 * the entry's page with its facts and licence texts. The four native group
 * and origin words are the designer's (6097bd); the rest is the web's sheet
 * Lizenzen-3640.
 */
@Composable
internal fun LicencesScreen(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    // null = loading; the failure is its own state.
    val loaded by produceState<Result<Licences>?>(null) {
        value = withContext(Dispatchers.IO) { Licences.load(context)?.let { Result.success(it) } ?: Result.failure(IllegalStateException()) }
    }
    val buildCommit = remember { runCatching { context.getString(R.string.aregoland_build_commit) }.getOrDefault("") }
    var query by rememberSaveable { mutableStateOf("") }
    // The open entry: "own" or "<core|android>:<name>@<version>".
    var entry by rememberSaveable { mutableStateOf<String?>(null) }
    val list = loaded?.getOrNull()
    val commit = (list?.commit?.takeIf { COMMIT.matches(it) } ?: buildCommit.takeIf { COMMIT.matches(it) }).orEmpty()
    val hash = commit.take(7)

    val open = entry?.let { key -> list?.let { resolve(it, key) } }
    if (list != null && open != null) {
        val back = { entry = null }
        BackHandler(onBack = back)
        EntryPage(list, open, hash, commit, back, onMenu)
        return
    }

    HelpPageFrame(label(R.string.help__licences), onBack, onMenu) {
        Text(
            label(R.string.help__licencesIntro),
            Modifier.padding(horizontal = 8.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = Aregoland.colors.textMuted,
        )
        ManualSearchField(query, hint = label(R.string.help__licencesSearch)) { query = it }
        // The loading line stands from the start; the failure replaces it in the same region (0.1.64).
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
            when {
                loaded == null -> Centered(label(R.string.help__licencesLoading))
                list == null -> Centered(label(R.string.help__licencesLoadFailed))
            }
        }
        if (list != null) Groups(list, query, hash, commit) { entry = it }
    }
}

private val COMMIT = Regex("^[0-9a-f]{7,40}$")

/** An open entry: the own one or a row with its origin. */
private sealed interface Entry {
    data object Own : Entry
    data class Third(val core: Boolean, val row: Licences.Row) : Entry
}

private fun keyOf(core: Boolean, r: Licences.Row) = "${if (core) "core" else "android"}:${r.name}@${r.version}"

private fun resolve(list: Licences, key: String): Entry? = when {
    key == "own" -> Entry.Own
    key.startsWith("core:") -> list.core.firstOrNull { keyOf(true, it) == key }?.let { Entry.Third(true, it) }
    else -> list.android.firstOrNull { keyOf(false, it) == key }?.let { Entry.Third(false, it) }
}

@Composable
private fun Centered(text: String) {
    Text(
        text,
        Modifier.fillMaxWidth().padding(vertical = 24.dp),
        style = MaterialTheme.typography.bodyMedium,
        color = Aregoland.colors.textMuted,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun Groups(list: Licences, query: String, hash: String, commit: String, onOpen: (String) -> Unit) {
    val context = LocalContext.current
    val sourceLabel = label(R.string.help__licencesSource)
    val showOwn = Licences.matches(query, list.own.name, list.own.license)
    val showSource = commit.isNotEmpty() && Licences.matches(query, sourceLabel, "forgejo.aregoland.de")
    val core = remember(list, query) { list.core.filter { Licences.matches(query, it.name, it.license) } }
    val android = remember(list, query) { list.android.filter { Licences.matches(query, it.name, it.license) } }

    if (!showOwn && !showSource && core.isEmpty() && android.isEmpty()) {
        Centered(label(R.string.help__licencesNoHit, query.trim()))
        return
    }
    if (showOwn || showSource) {
        Group(label(R.string.help__licencesGroupOwn)) {
            if (showOwn) LicenceRow(list.own.name, label(R.string.help__licencesOwnSub, hash)) { onOpen("own") }
            if (showOwn && showSource) HorizontalDivider(color = Aregoland.colors.line)
            if (showSource) LicenceRow(sourceLabel, label(R.string.help__licencesSourceSub, hash), outside = true) { openOutside(context, Licences.SOURCE_BASE + commit) }
        }
    }
    if (core.isNotEmpty()) {
        Group(label(R.string.help__licencesGroupCoreNative, core.size)) { Rows(core) { onOpen(keyOf(true, it)) } }
    }
    if (android.isNotEmpty()) {
        Group(label(R.string.help__licencesGroupAndroid, android.size)) { Rows(android) { onOpen(keyOf(false, it)) } }
    }
}

/** A group: its heading (with its count) above, its rows in one card. */
@Composable
private fun Group(title: String, rows: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title.uppercase(),
            Modifier.padding(horizontal = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = Aregoland.colors.textMuted,
        )
        MenuCard(rows)
    }
}

@Composable
private fun Rows(rows: List<Licences.Row>, onOpen: (Licences.Row) -> Unit) {
    rows.forEachIndexed { i, r ->
        if (i > 0) HorizontalDivider(color = Aregoland.colors.line)
        LicenceRow(r.name, "${r.version} · ${r.license}") { onOpen(r) }
    }
}

/** One row (0.1.4 ListRow): the name, the grey line; a link outside carries its arrow. */
@Composable
private fun LicenceRow(name: String, sub: String, outside: Boolean = false, onClick: () -> Unit) {
    val c = Aregoland.colors
    ListItem(
        headlineContent = { Text(name) },
        supportingContent = { Text(sub, color = c.textMuted) },
        trailingContent = if (outside) {
            { Glyph(R.drawable.ic_external_link, contentDescription = null, tint = c.textMuted, size = 18.dp) }
        } else {
            null
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick),
    )
}

/** The entry's own page: its facts, then each licence text as a card. */
@Composable
private fun EntryPage(list: Licences, entry: Entry, hash: String, commit: String, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val c = Aregoland.colors
    val third = entry as? Entry.Third
    val name = third?.row?.name ?: list.own.name
    val expression = third?.row?.license ?: list.own.license
    val files = third?.row?.files ?: listOf(Licences.File("LICENSE", list.own.text))
    val project = third?.row?.repository?.takeIf { it.startsWith("https://") }.orEmpty()
    val source = if (third == null && commit.isNotEmpty()) Licences.SOURCE_BASE + commit else ""

    val scroll = rememberScrollState()
    HelpPageFrame(name, onBack, onMenu, scroll) {
        ReadPlace(scroll) {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                MenuCard {
                    Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (third == null) {
                            Fact(label(R.string.help__licencesLicence), expression)
                            Fact(label(R.string.help__licencesState), hash)
                            if (source.isNotEmpty()) Fact(label(R.string.help__licencesSourceLabel), "forgejo.aregoland.de", source)
                        } else {
                            Fact(label(R.string.help__licencesVersion), third.row.version)
                            Fact(label(R.string.help__licencesLicence), expression)
                            Fact(
                                label(R.string.help__licencesOrigin),
                                label(if (third.core) R.string.help__licencesOriginCoreNative else R.string.help__licencesOriginAndroid),
                            )
                            if (project.isNotEmpty()) Fact(label(R.string.help__licencesProject), project.removePrefix("https://"), project)
                        }
                    }
                }
                for ((n, f) in files.withIndex()) {
                    val text = list.texts[f.text].orEmpty()
                    val others = list.othersWithText(f.text, third?.row)
                    MenuCard {
                        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Glyph(R.drawable.ic_scale, contentDescription = null, tint = c.accent, size = 14.dp)
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    label(R.string.help__licencesTextHead, Licences.licenceOfFile(expression, f, text)),
                                    Modifier.semantics { heading() },
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                            Licences.paragraphs(text).forEachIndexed { i, p ->
                                Text(p, Modifier.readPart("$n/$i"), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                            }
                            if (others > 0) {
                                Text(
                                    pluralStringResource(R.plurals.help__licencesSameText, others, others),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = c.textMuted,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One fact line: its grey label, its value; a link opens outside. */
@Composable
private fun Fact(name: String, value: String, url: String? = null) {
    val c = Aregoland.colors
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(name, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        if (url == null) {
            Text(value, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        } else {
            Row(
                Modifier.weight(1f).clickable(role = Role.Button) { openOutside(context, url) },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(value, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyMedium, color = c.accent)
                Glyph(R.drawable.ic_external_link, contentDescription = null, tint = c.accent, size = 14.dp)
            }
        }
    }
}
