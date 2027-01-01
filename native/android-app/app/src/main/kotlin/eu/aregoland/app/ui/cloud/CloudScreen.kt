@file:OptIn(ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.cloud

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.LinkActivity
import eu.aregoland.app.R
import eu.aregoland.app.cloud.CloudFile
import eu.aregoland.app.cloud.CloudFiles
import eu.aregoland.app.cloud.CloudFolder
import eu.aregoland.app.cloud.CloudGroup
import eu.aregoland.app.cloud.CloudLevel
import eu.aregoland.app.cloud.CloudList
import eu.aregoland.app.cloud.CloudMode
import eu.aregoland.app.cloud.CloudPictures
import eu.aregoland.app.cloud.CloudPress
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.KeptPage
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.day.AddRow
import eu.aregoland.app.ui.day.LineGlyph
import eu.aregoland.app.ui.day.SignLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.house.MenuRow
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.SearchField
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.ModuleTones
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/*
 * The page „Wolke" (card 10 10.5, 10.6; cover 7282b), the web's CloudScreen
 * read only: the way as the 0.1.40 row under the header, the folders and files
 * of the open level as a list or as the gallery with its date groups, the
 * search by tags, the filter „may be deleted now" and the view in the menu.
 * Back goes one step (Vision#174): out of a folder into the one above it.
 *
 * A press on a file in the list fetches and opens it and asks for the place on
 * the phone it goes to; a bookmark opens in the browser (7282c). The pages not
 * native yet open the placeholder. A picture of the gallery opens in the full
 * view (7282r, CloudGallery.kt); any other tile does what its row does.
 */

/** The pages opened from the Wolke that are not native yet. */
private enum class CloudPage(@StringRes val title: Int, @DrawableRes val glyph: Int) {
    PHONE(R.string.cloud__phoneGallery__title, R.drawable.ic_smartphone),
    DEVICES(R.string.cloud__nest__title, R.drawable.ic_monitor_smartphone),
    TRASH(R.string.cloud__trash__title, R.drawable.ic_trash_2),
    ADD(R.string.cloud__add__title, R.drawable.ic_plus),
    SETTINGS(R.string.cloud__settingsGear, R.drawable.ic_settings),
}

private val CloudMode.word: Int
    @StringRes get() = when (this) {
        CloudMode.LIST -> R.string.cloud__gallery__modeList
        CloudMode.GALLERY -> R.string.cloud__gallery__modeGallery
        CloudMode.VIDEO -> R.string.cloud__gallery__modeVideoGallery
    }

private val CloudMode.glyph: Int
    @DrawableRes get() = when (this) {
        CloudMode.LIST -> R.drawable.ic_list
        CloudMode.GALLERY -> R.drawable.ic_layout_grid
        CloudMode.VIDEO -> R.drawable.ic_video
    }

private val CloudGroup.word: Int
    @StringRes get() = when (this) {
        CloudGroup.TODAY -> R.string.cloud__gallery__clusterToday
        CloudGroup.YESTERDAY -> R.string.cloud__gallery__clusterYesterday
        CloudGroup.WEEK -> R.string.cloud__gallery__clusterLastWeek
        CloudGroup.MONTH -> R.string.cloud__gallery__clusterLastMonth
        CloudGroup.OLDER -> R.string.cloud__gallery__clusterOlder
    }

@Composable
fun CloudHost(list: CloudList, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(list) {
        val stop = list.subscribe { tick++ }
        onDispose { stop() }
    }
    var folder by rememberSaveable { mutableStateOf<String?>(null) }
    var tags by rememberSaveable { mutableStateOf("") }
    var ready by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableStateOf<CloudPage?>(null) }
    val locale = LocalConfiguration.current.locales[0]
    // The filters belong to a folder; the top level has no files.
    val typed = if (folder == null) "" else tags
    val only = folder != null && ready
    var level by remember { mutableStateOf<CloudLevel?>(null) }
    var gone by remember { mutableStateOf(false) }
    Reread(list, folder, typed, only, locale, tick = { tick }) {
        val read = withContext(Dispatchers.Default) { list.read(folder, typed, only, locale) }
        if (read == null) gone = true else level = read
    }
    // The open folder was deleted, here or on an own device.
    LaunchedEffect(gone) {
        if (gone) {
            folder = null
            gone = false
        }
    }
    // What was read last belongs to another folder until this one is read.
    val shown = level?.takeIf { it.path.lastOrNull()?.id == folder }
    val held = rememberSaveableStateHolder()
    val scope = rememberCoroutineScope()

    page?.let { p ->
        val close = { page = null }
        BackHandler(onBack = close)
        ModulePlaceholderScreen(PlaceholderPage(label(p.title), p.glyph, ModuleTones["cloud"]), close, onMenu)
        return
    }
    // What was said about a file belongs to the folder it was pressed in.
    val go: (String?) -> Unit = { id ->
        if (list.files.press is CloudPress.Failed) list.files.drop()
        folder = id
    }
    Outcome(list.files)
    // The picture of the gallery in the full view; gone with its file.
    var large by rememberSaveable(folder) { mutableStateOf<String?>(null) }
    large?.let { id -> shown?.files?.find { it.id == id } }?.let { LargePicture(it, list.pictures) { large = null } }
    val up: () -> Unit = {
        when {
            folder == null -> onBack()
            shown != null -> go(shown.path.dropLast(1).lastOrNull()?.id)
            // Not read yet: what still stands there is where it was opened from.
            else -> go(level?.path?.lastOrNull()?.id)
        }
    }
    BackHandler(enabled = folder != null, onBack = up)
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(shown?.path?.lastOrNull()?.name ?: label(R.string.cloud__title)) },
                navigationIcon = {
                    IconButton(onClick = up) { Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl()) }
                },
                actions = {
                    if (folder == null) IconButton(onClick = { page = CloudPage.SETTINGS }) { Glyph(R.drawable.ic_settings, label(R.string.cloud__settingsGear)) }
                    CloudMenu(shown?.mode.takeIf { folder != null }, ready, onMenu, onReady = { ready = !ready }) { mode ->
                        folder?.let { id -> scope.launch { withContext(Dispatchers.Default) { runCatching { list.choose(id, mode) } } } }
                    }
                },
                under = {
                    if (folder != null) {
                        shown?.let { Way(it.path, go) }
                        SearchField(tags, { tags = it }, placeholder = label(R.string.cloud__tags__filterPlaceholder), spoken = label(R.string.cloud__tags__filterAria), autoFocus = false)
                    }
                },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner), horizontalAlignment = Alignment.CenterHorizontally) {
            if (folder != null) PressLine(list.files.press)
            if (shown != null) {
                // Where a folder's list stood is kept while one below it is open.
                held.KeptPage(folder.orEmpty()) {
                    LevelBody(shown, top = folder == null, ready = only, free = list.files.press !is CloudPress.Working, pictures = list.pictures, onLarge = { large = it.id }, onFile = { list.files.open(it.id) }, onFolder = { go(it.id) }, onPage = { page = it })
                }
            }
        }
    }
}

/** What a pressed file ended as: its place on the phone is asked for, a bookmark goes to the browser. */
@Composable
private fun Outcome(files: CloudFiles) {
    val context = LocalContext.current
    val press = files.press
    val ready = press as? CloudPress.Ready
    // The place is asked for once, also when the phone is turned meanwhile.
    var asked by rememberSaveable { mutableStateOf<String?>(null) }
    // Outlives an app that ends while the person looks for a place.
    var of by rememberSaveable { mutableStateOf<String?>(null) }
    val kind = ready?.mime?.takeIf { '/' in it } ?: "application/octet-stream"
    val place = rememberLauncherForActivityResult(remember(kind) { ActivityResultContracts.CreateDocument(kind) }) { files.place(it, of) }
    LaunchedEffect(press) {
        when {
            ready != null && ready.at.path != asked -> {
                asked = ready.at.path
                of = ready.file
                // A phone without a file picker.
                runCatching { place.launch(ready.name) }.onFailure { files.place(null, null) }
            }
            press is CloudPress.Link -> {
                files.drop()
                LinkActivity.browse(context, Uri.parse(press.url))
            }
        }
    }
}

/** Under the header, where it is seen wherever the list stands. */
@Composable
private fun PressLine(press: CloudPress?) {
    val line = Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(start = 16.dp, top = 12.dp, end = 16.dp)
    Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        if (press is CloudPress.Working) {
            Row(line, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                CircularProgressIndicator(Modifier.size(glyphSize(16.sp)), color = Aregoland.colors.textMuted, strokeWidth = 2.dp)
                Text(label(R.string.cloud__downloadingDecrypted), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
            }
        }
    }
    Box(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
        if (press is CloudPress.Failed) ErrorLine(label(press.why.word), line)
    }
}

internal val CloudPress.Why.word: Int
    @StringRes get() = when (this) {
        CloudPress.Why.NO_PLACE -> R.string.cloud__noReachableSource
        CloudPress.Why.NO_PLACE_HOUSE -> R.string.cloud__crossOwnerSecretMissing
        CloudPress.Why.BAD_LINK -> R.string.cloud__bookmarkUrlSchemeInvalid
        CloudPress.Why.PC_OFF -> R.string.cloud__desktopOffline
        CloudPress.Why.PC_FAILED -> R.string.cloud__desktopReadFailed
    }

/** The avatar menu's entries, then in a folder the filter and the view. */
@Composable
private fun CloudMenu(mode: CloudMode?, ready: Boolean, onMenu: (MenuEntry) -> Unit, onReady: () -> Unit, onMode: (CloudMode) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Glyph(R.drawable.ic_user, label(R.string.common__menu)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            MenuEntry.entries.forEach { e -> MenuRow(e.label, e.glyph) { open = false; onMenu(e) } }
            if (mode != null) {
                HorizontalDivider(color = Aregoland.colors.line)
                // No tick: once chosen, the entry names the way back (designer 7282n).
                MenuRow(if (ready) R.string.cloud__filterDeletableReadyOff else R.string.cloud__filterDeletableReady, R.drawable.ic_funnel) { open = false; onReady() }
                MenuRow(R.string.cloud__gallery__modePickerAria, R.drawable.ic_layout_grid) { open = false; choosing = true }
            }
        }
        DropdownMenu(expanded = choosing && mode != null, onDismissRequest = { choosing = false }) {
            CloudMode.entries.forEach { m -> MenuRow(m.word, m.glyph, on = m == mode) { choosing = false; onMode(m) } }
        }
    }
}

/** 0.1.40: the way here as text buttons; a long one keeps its first step and the last two. */
@Composable
private fun Way(path: List<CloudFolder>, onStep: (String?) -> Unit) {
    val c = Aregoland.colors
    val steps = listOf(null to label(R.string.cloud__title)) + path.map { it.id to it.name }
    val shown = if (steps.size > 4) listOf(steps.first(), null) + steps.takeLast(2) else steps
    val spoken = label(R.string.cloud__breadcrumbAria)
    FlowRow(Modifier.fillMaxWidth().padding(horizontal = 8.dp).semantics { contentDescription = spoken }, itemVerticalAlignment = Alignment.CenterVertically) {
        shown.forEachIndexed { i, step ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                when {
                    step == null -> Text("…", Modifier.padding(horizontal = 8.dp), color = c.textMuted)
                    i == shown.lastIndex -> Text(
                        step.second, Modifier.padding(horizontal = 12.dp).widthIn(max = 240.dp), style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold, color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    else -> TextButton(onClick = { onStep(step.first) }) {
                        Text(step.second, Modifier.widthIn(max = 200.dp), color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (i < shown.lastIndex) Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(16.sp), modifier = Modifier.mirrorInRtl())
            }
        }
    }
}

@Composable
private fun LevelBody(
    level: CloudLevel,
    top: Boolean,
    ready: Boolean,
    free: Boolean,
    pictures: CloudPictures,
    onLarge: (CloudFile) -> Unit,
    onFile: (CloudFile) -> Unit,
    onFolder: (CloudFolder) -> Unit,
    onPage: (CloudPage) -> Unit,
) {
    val gallery = level.mode != CloudMode.LIST
    val shown = if (gallery) level.files.filterNot { it.link } else level.files
    LazyVerticalGrid(
        columns = GridCells.Adaptive(140.dp),
        contentPadding = PaddingValues(16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.widthIn(max = if (gallery) 1024.dp else 512.dp).fillMaxSize(),
    ) {
        if (level.folders.isEmpty() && level.files.isEmpty()) {
            if (ready && level.any) line("none") { Text(label(R.string.cloud__filterDeletableReadyEmpty), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted) }
            line("empty") { Empty() }
        }
        if (top) {
            line("phone") { PageRow(CloudPage.PHONE, AccentTone.TEAL, R.string.cloud__phoneGallery__rootSubtitle, R.string.cloud__phoneGallery__openAria, onPage) }
            line("devices") { PageRow(CloudPage.DEVICES, AccentTone.TEAL, R.string.cloud__nest__rootSubtitle, R.string.cloud__nest__openAria, onPage) }
            line("trash") { PageRow(CloudPage.TRASH, null, null, R.string.cloud__trash__openAria, onPage) }
        }
        items(level.folders, key = { "d:${it.id}" }, span = { GridItemSpan(maxLineSpan) }) { FolderRow(it, onFolder) }
        if (gallery) {
            CloudGroup.entries.forEach { g ->
                val files = shown.filter { it.group == g }
                if (files.isEmpty()) return@forEach
                line("g:${g.wire}") {
                    Text(
                        label(g.word), Modifier.padding(top = 8.dp).semantics { heading() }, style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold, color = Aregoland.colors.textMuted,
                    )
                }
                items(files, key = { "f:${it.id}" }) { f -> FileTile(f, pictures, free || f.image) { if (f.image) onLarge(f) else onFile(f) } }
            }
        } else {
            items(shown, key = { "f:${it.id}" }, span = { GridItemSpan(maxLineSpan) }) { FileRow(it, free, onFile) }
        }
        line("add") { Box(Modifier.padding(top = 8.dp)) { AddRow(label(R.string.cloud__add__title)) { onPage(CloudPage.ADD) } } }
    }
}

/** One item over the whole width. */
private fun LazyGridScope.line(key: String, content: @Composable () -> Unit) = item(key = key, span = { GridItemSpan(maxLineSpan) }) { content() }

internal val CARD = RoundedCornerShape(12.dp)

@Composable
private fun Modifier.card(): Modifier = fillMaxWidth().background(Aregoland.colors.surface, CARD).border(1.dp, Aregoland.colors.line, CARD)

/** A page beside the folders: „Auf diesem Handy", „Geräte", „Papierkorb". */
@Composable
private fun PageRow(page: CloudPage, tone: AccentTone?, @StringRes sub: Int?, @StringRes spoken: Int, onPage: (CloudPage) -> Unit) {
    val c = Aregoland.colors
    val name = label(spoken)
    OpenRow(page.glyph, tone?.let { c.tone(it).first } ?: c.textMuted, label(page.title), sub?.let { label(it) }, name) { onPage(page) }
}

@Composable
private fun FolderRow(folder: CloudFolder, onFolder: (CloudFolder) -> Unit) =
    OpenRow(R.drawable.ic_folder, Aregoland.colors.tone(AccentTone.TEAL).first, folder.name, null, label(R.string.cloud__openFolder, folder.name)) { onFolder(folder) }

@Composable
private fun OpenRow(@DrawableRes glyph: Int, ink: Color, name: String, sub: String?, spoken: String, onOpen: () -> Unit) {
    val c = Aregoland.colors
    Row(
        Modifier.card().clickable(onClickLabel = spoken, role = Role.Button, onClick = onOpen).heightIn(min = 56.dp).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(glyph, contentDescription = null, tint = ink, size = glyphSize(22.sp))
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(18.sp), modifier = Modifier.mirrorInRtl())
    }
}

/** A file and what is known about it; a press fetches it, one at a time. */
@Composable
private fun FileRow(file: CloudFile, free: Boolean, onFile: (CloudFile) -> Unit) {
    val c = Aregoland.colors
    val small = MaterialTheme.typography.bodySmall
    val spoken = label(R.string.cloud__downloadFile, file.name)
    Row(
        Modifier.card().clickable(enabled = free, onClickLabel = spoken, role = Role.Button) { onFile(file) }.heightIn(min = 56.dp).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LineGlyph(R.drawable.ic_file_text, 22.sp, MaterialTheme.typography.bodyLarge, c.textMuted)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(file.name, style = MaterialTheme.typography.bodyLarge, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text("${file.size} · ${file.mime}", style = small, color = c.textMuted)
            file.created?.let { Text(label(R.string.cloud__createdAt, day(it)), style = small, color = c.textMuted) }
            file.house?.let { from -> Text(label(R.string.cloud__receivedFromSpace, from, file.received?.let { day(it) }.orEmpty()), style = small, color = c.tone(AccentTone.TEAL).first) }
            file.deletable?.let {
                Text(if (file.ready) label(R.string.cloud__deletableAfterReady) else label(R.string.cloud__deletableAfter, day(it)), style = small, color = if (file.ready) c.warning else c.textMuted)
            }
            Tags(file.tags)
        }
    }
}

@Composable
internal fun Tags(tags: List<String>) {
    if (tags.isEmpty()) return
    val (ink, ground) = Aregoland.colors.tone(AccentTone.TEAL)
    val style = MaterialTheme.typography.labelSmall
    FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        tags.forEach { t -> SignLine(R.drawable.ic_tag, 10.sp, style, ink, 4.dp, Modifier.background(ground, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp)) { Text(t, style = style, color = ink) } }
    }
}

@Composable
private fun Empty() {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(80.dp).background(c.surface, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_cloud, contentDescription = null, tint = c.tone(AccentTone.TEAL).first, size = 40.dp)
        }
        Text(label(R.string.cloud__yourCloud), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, color = c.text, textAlign = TextAlign.Center)
        Text(label(R.string.cloud__emptyHint), Modifier.widthIn(max = 320.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
    }
}

@Composable
private fun day(at: Long): String {
    val locale: Locale = LocalConfiguration.current.locales[0]
    return remember(at, locale) { SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(Date(at)) }
}
