package eu.aregoland.app.ui.day

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.CalendarFile
import eu.aregoland.app.day.DayCalendarFiles
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ExportRange
import eu.aregoland.app.day.FileEvent
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.help.PageFrame
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * Appointments from and to a calendar file (.ics; card 5 5.19 and 5.42,
 * 4477ahj; the web's `IcsImportModal` and `IcsExportModal`): two pages behind
 * the buttons of the group „Termine" on „Tagesansicht". The file is picked and
 * placed with the system's own window. The houses in the export come with the
 * native house (4477ahi).
 */

internal enum class CalendarFilePage { IMPORT, EXPORT }

@Composable
internal fun CalendarFilesGroup(open: (CalendarFilePage) -> Unit) {
    MenuGroup(R.string.calendarSettings__groupEvents) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            WideButton(R.drawable.ic_upload, label(R.string.calendar__icsImportMenu)) { open(CalendarFilePage.IMPORT) }
            WideButton(R.drawable.ic_download, label(R.string.calendar__icsExportMenu)) { open(CalendarFilePage.EXPORT) }
        }
    }
}

@Composable
private fun WideButton(glyph: Int, words: String, enabled: Boolean = true, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Glyph(glyph, contentDescription = null, size = 18.dp)
        Text(words, Modifier.padding(start = 8.dp))
    }
}

/** What reading the picked file came to. */
private sealed interface Reading {
    data object Nothing : Reading
    class Failed(@StringRes val why: Int, val limit: Int? = null) : Reading
    class Found(val file: CalendarFile) : Reading
}

private fun readFile(context: Context, files: DayCalendarFiles, uri: Uri, untitled: String): Reading {
    val most = DayCalendarFiles.MAX_MB * 1024 * 1024
    // One byte more than allowed tells a file that is too large, whatever its provider says of it.
    val bytes = runCatching {
        context.contentResolver.openInputStream(uri)?.use { input ->
            val out = java.io.ByteArrayOutputStream()
            val part = ByteArray(64 * 1024)
            while (out.size() <= most) {
                val n = input.read(part)
                if (n < 0) break
                out.write(part, 0, n)
            }
            out.toByteArray()
        }
    }.getOrNull() ?: return Reading.Failed(R.string.calendar__icsImportError)
    if (bytes.size > most) return Reading.Failed(R.string.calendar__icsImportTooLarge, DayCalendarFiles.MAX_MB)
    val file = runCatching { files.read(String(bytes, Charsets.UTF_8).removePrefix("\uFEFF"), untitled) }.getOrNull()
        ?: return Reading.Failed(R.string.calendar__icsImportError)
    return if (file.events.isEmpty()) Reading.Failed(R.string.calendar__icsImportEmpty) else Reading.Found(file)
}

private fun fileName(context: Context, uri: Uri): String = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
}.getOrNull() ?: uri.lastPathSegment.orEmpty()

/**
 * „Termine importieren": pick a file, tick, take in. An entry the calendar has
 * already is not ticked and says what taking it in replaces. Only what differs
 * from that start is kept, so a turned device loses nothing.
 */
@Composable
internal fun CalendarImportPage(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val untitled = label(R.string.calendar__icsImportUntitled)
    val refusal = rememberRefusal(day)
    var uri by rememberSaveable { mutableStateOf<Uri?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    // `new` (those the calendar does not have), `all` or `none`; then what was tapped since.
    var start by rememberSaveable { mutableStateOf("new") }
    var picks by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var reading by remember { mutableStateOf<Reading>(Reading.Nothing) }
    var blocked by rememberSaveable { mutableStateOf(false) }
    var taking by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { got ->
        if (got == null) return@rememberLauncherForActivityResult
        reading = Reading.Nothing
        start = "new"
        picks = emptyList()
        refusal.clear()
        uri = got
    }
    // Many providers name an .ics file by no type of its own, so every file can be picked.
    val choose = { runCatching { pick.launch(arrayOf("*/*")) }; Unit }
    LaunchedEffect(uri) {
        val from = uri ?: return@LaunchedEffect
        val (called, read) = withContext(Dispatchers.IO) { fileName(context, from) to readFile(context, day.calendarFiles, from, untitled) }
        name = called
        reading = read
    }
    BackHandler(onBack = onBack)

    val file = (reading as? Reading.Found)?.file
    fun ticked(ev: FileEvent): Boolean {
        val first = when (start) {
            "all" -> true
            "none" -> false
            else -> !ev.stored
        }
        return first != (ev.id in picks)
    }
    if (file == null) {
        HelpPageFrame(label(R.string.calendar__icsImportTitle), onBack, onMenu) {
            Text(label(R.string.calendar__icsImportIntro), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
            WideButton(R.drawable.ic_upload, label(R.string.calendar__icsImportMenu), onClick = choose)
            Column(Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) {
                (reading as? Reading.Failed)?.let { failed ->
                    if (name.isNotEmpty()) Text(name, Modifier.padding(bottom = 4.dp), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
                    ErrorLine(if (failed.limit != null) label(failed.why, "${failed.limit}") else label(failed.why), Modifier.refusalInView(failed))
                }
            }
        }
        return
    }
    val chosen = remember(file, start, picks) { file.events.filter(::ticked).map { it.id } }
    PageFrame(
        label(R.string.calendar__icsImportTitle), onBack, onMenu,
        bottom = {
            Column(Modifier.fillMaxWidth().background(Aregoland.colors.background).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 8.dp)) {
                if (file.blocked || blocked) {
                    WarnBox(label(R.string.calendar__icsImportStoreUnreadable))
                } else {
                    Button(
                        onClick = {
                            taking = true
                            refusal.clear()
                            scope.launch {
                                val done = withContext(Dispatchers.Default) { runCatching { day.calendarFiles.take(file, chosen) } }
                                taking = false
                                if (done.isFailure) refusal.tell(day) else if (done.getOrNull() == true) onBack() else blocked = true
                            }
                        },
                        enabled = chosen.isNotEmpty() && !taking,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text(pluralStringResource(R.plurals.calendar__icsImportBtn, chosen.size, "${chosen.size}")) }
                    RefusalLine(refusal)
                }
            }
        },
    ) { inner ->
        LazyColumn(Modifier.fillMaxSize().padding(inner), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(name, style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                    OutlinedButton(onClick = choose, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.calendar__icsImportPickOther)) }
                    Text(
                        pluralStringResource(R.plurals.calendar__icsImportFound, file.events.size, "${file.events.size}"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = Aregoland.colors.text,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { start = "all"; picks = emptyList() }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.calendar__icsImportSelectAll)) }
                        TextButton(onClick = { start = "none"; picks = emptyList() }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.calendar__icsImportDeselectAll)) }
                    }
                    if (file.cut) WarnBox(label(R.string.calendar__icsImportTruncated, "${DayCalendarFiles.MAX_EVENTS}"))
                }
            }
            items(file.events, key = { it.id }) { ev ->
                FileEventRow(ev, ticked(ev)) { picks = if (ev.id in picks) picks - ev.id else picks + ev.id }
            }
        }
    }
}

@Composable
private fun FileEventRow(ev: FileEvent, on: Boolean, onToggle: () -> Unit) {
    val c = Aregoland.colors
    val small = MaterialTheme.typography.bodySmall
    val time = if (ev.allDay) label(R.string.calendar__durAllDay) else ev.time
    val series = if (ev.series) " · ${label(R.string.calendar__icsImportRecurring)}" else ""
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .background(if (on) c.accentSoft else c.surface, RoundedCornerShape(12.dp))
            .toggleable(value = on, role = Role.Checkbox, onValueChange = { onToggle() })
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Tick(on)
        Column(Modifier.weight(1f)) {
            Text(ev.title, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = c.text)
            Text("${shownDate(ev.date)} · $time$series", style = small, color = c.textMuted)
            if (ev.place.isNotEmpty()) Text("📍 ${ev.place}", style = small, color = c.textMuted)
            if (ev.stored) Text(label(R.string.calendar__icsImportExisting), style = small, color = c.warning)
        }
    }
}

@Composable
private fun Tick(on: Boolean) {
    val c = Aregoland.colors
    Checkbox(checked = on, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = c.accent, checkmarkColor = c.accentFg, uncheckedColor = c.lineStrong))
}

@Composable
private fun WarnBox(words: String) {
    val c = Aregoland.colors
    Text(words, Modifier.fillMaxWidth().background(c.warningSoft, RoundedCornerShape(12.dp)).padding(12.dp), style = MaterialTheme.typography.bodyMedium, color = c.text)
}

private val RANGES = listOf(
    "thisYear" to R.string.calendar__icsExportRange_thisYear,
    "last12" to R.string.calendar__icsExportRange_last12,
    "next12" to R.string.calendar__icsExportRange_next12,
    "custom" to R.string.calendar__icsExportRange_custom,
)

private val CONTENT = listOf(
    "events" to R.string.calendar__icsExportContentEvents,
    "birthdays" to R.string.calendar__icsExportContentBirthdays,
    "blocks" to R.string.calendar__icsExportContentBlocks,
)

/** „Termine exportieren": the time span, what goes in, then where the file is put. */
@Composable
internal fun CalendarExportPage(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Aregoland.colors
    var preset by rememberSaveable { mutableStateOf("thisYear") }
    var from by rememberSaveable { mutableStateOf("") }
    var to by rememberSaveable { mutableStateOf("") }
    var left by rememberSaveable { mutableStateOf(emptyList<String>()) }
    // `from` or `to` while its day is picked in the grid.
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    var placed by rememberSaveable { mutableStateOf<String?>(null) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var writing by rememberSaveable { mutableStateOf(false) }
    var counted by remember { mutableStateOf<ExportRange?>(null) }
    LaunchedEffect(preset) {
        if (preset == "custom") return@LaunchedEffect
        counted = withContext(Dispatchers.Default) { runCatching { day.calendarFiles.range(preset) }.getOrNull() }
        // „Freier Zeitraum" starts from the one chosen before.
        counted?.let {
            from = it.start
            to = it.end
        }
    }
    val range = ExportRange(from, to)
    val content = CONTENT.map { it.first }.filterNot { it in left }.toSet()
    val place = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/calendar")) { uri ->
        if (uri == null) {
            writing = false
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            val done = withContext(Dispatchers.IO) {
                runCatching {
                    val text = day.calendarFiles.export(content, range)
                    (context.contentResolver.openOutputStream(uri, "wt") ?: throw java.io.IOException("no stream")).use { it.write(text.toByteArray(Charsets.UTF_8)) }
                    fileName(context, uri)
                }
            }
            writing = false
            failed = done.isFailure
            placed = done.getOrNull()
        }
    }
    val pickingNow = picking
    if (pickingNow != null) {
        BackHandler { picking = null }
        AlltagDatePage(
            value = (if (pickingNow == "from") from else to).takeIf(::isDate) ?: DayView.today(),
            pickMonth = false,
            onPick = { iso ->
                if (pickingNow == "from") from = iso else to = iso
                picking = null
            },
            onBack = { picking = null },
            onMenu = onMenu,
        )
        return
    }
    BackHandler(onBack = onBack)
    HelpPageFrame(label(R.string.calendar__icsExportTitle), onBack, onMenu) {
        val done = placed
        if (done != null) {
            Column(Modifier.fillMaxWidth().padding(vertical = 24.dp).semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accent, size = 32.dp)
                Text(label(R.string.calendar__icsExportDoneTitle), style = MaterialTheme.typography.titleMedium, color = c.text)
                Text(done, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                Button(onClick = onBack, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__close)) }
            }
            return@HelpPageFrame
        }
        Text(label(R.string.calendar__icsExportIntro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        MenuGroup(R.string.calendar__icsExportRange) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(label(R.string.calendar__icsExportRangeHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                Column(Modifier.selectableGroup()) {
                    RANGES.forEach { (value, words) ->
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(selected = preset == value, role = Role.RadioButton) { preset = value },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = preset == value, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = c.accent))
                            Text(label(words), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodyMedium, color = c.text)
                        }
                    }
                }
                if (preset == "custom") {
                    DateField(label(R.string.calendar__icsExportRangeFrom), from, { from = it }, { picking = "from" }, error = null, modifier = Modifier.fillMaxWidth())
                    DateField(label(R.string.calendar__icsExportRangeTo), to, { to = it }, { picking = "to" }, error = null, modifier = Modifier.fillMaxWidth())
                } else if (isDate(from) && isDate(to)) {
                    Text("${shownDate(from)} – ${shownDate(to)}", style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
            }
        }
        MenuGroup(R.string.calendar__icsExportContent) {
            Column(Modifier.padding(12.dp)) {
                Text(label(R.string.calendar__icsExportContentHint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                CONTENT.forEach { (value, words) ->
                    val on = value !in left
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(value = on, role = Role.Checkbox, onValueChange = { left = if (it) left - value else left + value }),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Tick(on)
                        Text(label(words), style = MaterialTheme.typography.bodyMedium, color = c.text)
                    }
                }
            }
        }
        Text(label(R.string.calendar__icsExportBusyNote), Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            WideButton(
                R.drawable.ic_download,
                label(if (writing) R.string.calendar__icsExportGenerating else R.string.calendar__icsExportBtn),
                enabled = content.isNotEmpty() && isDate(from) && isDate(to) && from <= to && !writing,
            ) {
                failed = false
                writing = runCatching { place.launch("aregoland-kalender-${from}_$to.ics") }.isSuccess
                failed = !writing
            }
            Column(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                if (failed) ErrorLine(label(R.string.calendar__icsExportFailed), Modifier.refusalInView(failed))
            }
        }
    }
}
