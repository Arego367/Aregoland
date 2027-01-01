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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.BlockFields
import eu.aregoland.app.day.BlockPause
import eu.aregoland.app.day.BlockQuiet
import eu.aregoland.app.day.BlockRow
import eu.aregoland.app.day.BlockType
import eu.aregoland.app.day.BlocksPage
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.NewSubstitute
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/*
 * „Zeitblöcke" (card 5 5.10, 4477abb; the web's `TimeBlockEditor`): the
 * person's blocks in rank order, each on its colour, a tap opens its fields
 * under it with „Speichern"; below them „Zeitblock hinzufügen" with the same
 * fields, its action in the bar. Every change stands at once. The bin asks
 * twice, in the bar in place of that action (0.1.8, 4477abl).
 *
 * Below the hours the folds of [BlockExtras] (4477abf), the holidays among
 * them ([PausePart], 4477abg). The grip changes the order ([SortColumn]), and
 * „Typen verwalten" beside the type opens [AlltagBlockTypesPage] (4477abh).
 */

/** The fields of a block as they stand on the page. */
internal data class BlockForm(
    val name: String = "",
    val type: String = "work",
    val color: String = "blue",
    val days: List<Int> = emptyList(),
    val start: String = "09:00",
    val end: String = "17:00",
    val interruptible: Boolean = false,
    /** As typed; empty = no buffer. */
    val beforeMinutes: String = "",
    val beforeName: String = "",
    val afterMinutes: String = "",
    val afterName: String = "",
    val quiet: BlockQuiet = BlockQuiet(),
    val reminders: List<ReminderRow> = emptyList(),
    val pauses: List<BlockPause> = emptyList(),
    /** Blocks made for [pauses] here, not stored yet. */
    val made: List<NewSubstitute> = emptyList(),
    /** The form for one, open at one of [pauses]. */
    val draft: SubstituteDraft? = null,
    /** Which of the folds below stand open ([BlockExtras]). */
    val folds: Set<String> = emptySet(),
) {
    /** A block runs within one day; the core has the last word when it is stored. */
    val timed: Boolean get() = TIME.matches(start) && TIME.matches(end) && end > start
    val stands: Boolean get() = name.isNotBlank() && timed && pauses.all { it.valid }
    fun fields() = BlockFields(
        name.trim(), type, color, days, start, end, interruptible,
        beforeMinutes.toIntOrNull() to beforeName, afterMinutes.toIntOrNull() to afterName, quiet, reminders.map { it.preset to it.minutes }, pauses, made,
    )
}

/** The fields as [b] is stored; a fold that holds something stands open. */
private fun formOf(b: BlockRow, color: String) = BlockForm(
    b.name, b.type.id, color, b.days, b.start, b.end, b.interruptible,
    b.before?.first?.toString().orEmpty(), b.before?.second.orEmpty(), b.after?.first?.toString().orEmpty(), b.after?.second.orEmpty(),
    b.quiet, b.reminders.map { (preset, own) -> ReminderRow(preset, own) }, b.pauses,
    folds = buildSet {
        if (b.before != null || b.after != null) add(FOLD_BUFFER)
        if (b.pauses.isNotEmpty()) add(FOLD_PAUSE)
        if (b.quiet.on) add(FOLD_QUIET)
        if (b.reminders.isNotEmpty()) add(FOLD_REMIND)
    },
)

private fun texts(a: JSONArray): List<String> = (0 until a.length()).map(a::getString)

private fun rows(a: JSONArray): List<List<String>> = (0 until a.length()).map { texts(a.getJSONArray(it)) }

private val BlockFormSaver = Saver<BlockForm, String>(
    save = { v ->
        JSONObject().put("name", v.name).put("type", v.type).put("color", v.color).put("start", v.start).put("end", v.end)
            .put("days", JSONArray(v.days)).put("interruptible", v.interruptible)
            .put("buffers", JSONArray(listOf(v.beforeMinutes, v.beforeName, v.afterMinutes, v.afterName)))
            .put("quiet", v.quiet.on).put("mode", v.quiet.mode).put("allowed", JSONArray(v.quiet.allowed))
            .put("reminders", JSONArray(v.reminders.map { JSONArray(listOf(it.preset, it.minutes ?: -1)) }))
            .put("pauses", JSONArray(v.pauses.map { JSONArray(listOf(it.id, it.from, it.to, it.substitute.orEmpty(), it.event.orEmpty())) }))
            .put("made", JSONArray(v.made.map { JSONArray(listOf(it.id, it.name, it.type, it.color, it.interruptible.toString())) }))
            .put("draft", v.draft?.let { JSONArray(listOf(it.pause, it.name, it.type, it.color, it.interruptible.toString())) } ?: JSONArray())
            .put("folds", JSONArray(v.folds.toList())).toString()
    },
    restore = { t ->
        val o = JSONObject(t)
        val days = o.getJSONArray("days")
        val (before, beforeName, after, afterName) = texts(o.getJSONArray("buffers"))
        val reminders = o.getJSONArray("reminders")
        BlockForm(
            o.getString("name"), o.getString("type"), o.getString("color"), (0 until days.length()).map(days::getInt), o.getString("start"), o.getString("end"),
            o.getBoolean("interruptible"), before, beforeName, after, afterName,
            BlockQuiet(o.getBoolean("quiet"), o.getString("mode"), texts(o.getJSONArray("allowed"))),
            (0 until reminders.length()).map(reminders::getJSONArray).map { r -> ReminderRow(r.getString(0), r.getInt(1).takeIf { it >= 0 }) },
            rows(o.getJSONArray("pauses")).map { (id, from, to, instead, event) -> BlockPause(id, from, to, instead.ifEmpty { null }, event.ifEmpty { null }) },
            rows(o.getJSONArray("made")).map { (id, name, type, color, on) -> NewSubstitute(id, name, type, color, on.toBoolean()) },
            texts(o.getJSONArray("draft")).takeIf { it.isNotEmpty() }?.let { (at, name, type, color, on) -> SubstituteDraft(at, name, type, color, on.toBoolean()) },
            texts(o.getJSONArray("folds")).toSet(),
        )
    },
)

/** The blocks as a choice names them: `name · from–to`. */
internal fun blockChoices(blocks: List<BlockRow>): List<Pair<String, String>> = blocks.map { it.id to "${it.name} · ${it.start}–${it.end}" }

/** Which fields „Farbe wählen" is open for. */
private const val FOR_NEW = "new"
private const val FOR_OPEN = "open"

/** Behind one of them: the colour of the block made for a holiday. */
private const val DRAFT = "/draft"

private const val ALL_DAYS = 7

/**
 * The page; [onStand] hears the blocks after each change, [onPicked] the
 * block just added here (it is what the task page wanted), and "" when that
 * one was deleted again. With [startAdding] it opens at the fields of a new
 * one (4477ahd).
 */
@Composable
internal fun AlltagBlocksPage(day: DayView, paint: DayPaint, onStand: (List<BlockRow>) -> Unit, onPicked: (String) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, startAdding: Boolean = false) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    var page by remember { mutableStateOf<BlocksPage?>(null) }
    var row by remember { mutableStateOf<List<String>>(emptyList()) }
    Reread(day, tick = { tick }) {
        withContext(Dispatchers.Default) { runCatching { day.blocks.page() to paint.row() }.getOrNull() }?.let { (p, r) ->
            page = p
            row = r
        }
    }
    var fresh by rememberSaveable(stateSaver = BlockFormSaver) { mutableStateOf(BlockForm()) }
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    var opened by rememberSaveable(stateSaver = BlockFormSaver) { mutableStateOf(BlockForm()) }
    var added by rememberSaveable { mutableStateOf<String?>(null) }
    var colouring by rememberSaveable { mutableStateOf<String?>(null) }
    var removing by rememberSaveable { mutableStateOf<String?>(null) }
    var writing by remember { mutableStateOf(false) }
    // „new" or „open", the holiday and which of its days, while „Tag wählen" stands in front.
    var dating by rememberSaveable { mutableStateOf<List<String>?>(null) }
    fun form(at: String) = if (at.startsWith(FOR_NEW)) fresh else opened
    fun setForm(at: String, v: BlockForm) {
        if (at.startsWith(FOR_NEW)) fresh = v else opened = v
    }
    var typing by rememberSaveable { mutableStateOf(false) }
    // Kept while „Farbe wählen", „Tag wählen" or „Typen verwalten" stands in front.
    val scroll = rememberScrollState()
    var addingAt by remember { mutableStateOf<Int?>(null) }
    var broughtThere by rememberSaveable { mutableStateOf(!startAdding) }
    LaunchedEffect(addingAt) {
        val at = addingAt
        if (at == null || broughtThere) return@LaunchedEffect
        broughtThere = true
        scroll.scrollTo(at)
    }
    // The bar's button and the one inside the open block, each says its own.
    val refusal = rememberRefusal(day)
    val openRefusal = rememberRefusal(day)
    var seen by remember { mutableStateOf<Rect?>(null) }

    val choosing = colouring
    if (choosing != null) {
        BackHandler { colouring = null }
        val v = form(choosing)
        val draft = v.draft?.takeIf { choosing.endsWith(DRAFT) }
        fun changeRow(next: List<String>) {
            row = next
            scope.launch { withContext(Dispatchers.Default) { paint.saveRow(next) } }
        }
        ColourPage(
            paint = paint,
            row = row,
            current = draft?.color ?: v.color,
            previewTitle = (draft?.name ?: v.name).trim().ifEmpty { context.getString(R.string.day__taskCard__timeBlock) },
            onRemove = { c -> changeRow(row.filter { it != c }) },
            onTake = { c ->
                if (c !in row) changeRow(row + c)
                setForm(choosing, if (draft != null) v.copy(draft = draft.copy(color = c)) else v.copy(color = c))
                colouring = null
            },
            onBack = { colouring = null },
            onMenu = onMenu,
        )
        return
    }
    val grid = dating
    if (grid != null) {
        BackHandler { dating = null }
        val (at, id, side) = grid
        val v = form(at)
        val pause = v.pauses.firstOrNull { it.id == id }
        AlltagDatePage(
            value = listOf((if (side == PAUSE_FROM) pause?.from else pause?.to).orEmpty(), pause?.from.orEmpty(), DayView.today()).first { it.isNotEmpty() },
            pickMonth = false,
            onPick = { iso ->
                setForm(at, v.copy(pauses = v.pauses.map { if (it.id == id) it.dated(side, iso) else it }))
                dating = null
            },
            onBack = { dating = null },
            onMenu = onMenu,
        )
        return
    }

    /** One change at a time; the list is read again before the next. [then] runs once it is stored; what the store refused stands at [at]. */
    fun <T : Any> write(change: () -> T?, at: Refusal = refusal, then: (T) -> Unit) {
        if (writing) return
        writing = true
        scope.launch {
            val (tried, stand) = withContext(Dispatchers.Default) { runCatching(change) to runCatching { day.blocks.page() }.getOrNull() }
            if (stand != null) {
                page = stand
                onStand(stand.blocks)
            }
            if (tried.isSuccess) at.clear()
            tried.getOrNull()?.let(then)
            writing = false
            // Refused: what was typed stays, the line at the button says why.
            if (tried.isFailure) at.tell(day)
        }
    }

    val shown = page
    if (typing && shown != null) {
        AlltagBlockTypesPage(
            day = day,
            types = shown.types,
            paint = paint,
            row = row,
            busy = writing,
            onRow = { next ->
                row = next
                scope.launch { withContext(Dispatchers.Default) { paint.saveRow(next) } }
            },
            onSave = { id, f, said, at, done -> write({ day.blocks.putType(id, f, said).takeIf { it } }, at) { done() } },
            onRemove = { id, at, done -> write({ day.blocks.removeType(id).takeIf { it } }, at) { done() } },
            onBack = { typing = false },
            onMenu = onMenu,
        )
        return
    }

    fun leave() {
        // A block being stored is still told to the task page.
        if (!writing) onBack()
    }

    // The block the bin was tapped on; none any more when another device removed it.
    val asked = page?.blocks?.firstOrNull { it.id == removing }
    fun ask(id: String?) {
        removing = id
        refusal.clear()
    }
    BackHandler { if (asked != null) ask(null) else leave() }

    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.calendar__timeBlocks)) },
                navigationIcon = {
                    IconButton(onClick = ::leave) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    if (asked != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            PageDeleteQuestion(
                                question = label(R.string.cooking__deleteConfirm, asked.name),
                                final = label(R.string.common__confirmSureBody),
                                refusal = refusal,
                                onCancel = { ask(null) },
                                onConfirm = {
                                    val gone = asked.id
                                    write({ day.blocks.remove(gone).takeIf { it } }) {
                                        removing = null
                                        if (openId == gone) openId = null
                                        if (added == gone) {
                                            added = null
                                            onPicked("")
                                        }
                                    }
                                },
                                about = asked.id,
                            )
                        }
                    } else {
                        Button(
                            onClick = {
                                val fields = fresh.fields()
                                write({ day.blocks.add(fields) }) { id ->
                                    fresh = BlockForm()
                                    added = id
                                    onPicked(id)
                                }
                            },
                            enabled = !writing && fresh.stands && fresh.days.isNotEmpty(),
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) {
                            Glyph(R.drawable.ic_plus, null, size = 16.dp)
                            ButtonLabel(label(R.string.calendar__addTimeBlock), afterGlyph = 4.dp, fontWeight = FontWeight.Bold)
                        }
                    }
                    // A refused move has no button of its own; it is said here too.
                    if (asked == null) RefusalLine(refusal)
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val p = page ?: return@Scaffold
        Box(Modifier.fillMaxSize().padding(inner).onGloballyPositioned { seen = it.boundsInWindow() }.verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BlocksHeading(label(R.string.calendar__timeBlocksYours))
                    if (p.blocks.isEmpty()) {
                        Text(
                            label(R.string.calendar__noTimeBlocks),
                            Modifier.fillMaxWidth().background(colors.surface, CARD).border(1.dp, colors.line, CARD).padding(16.dp),
                            style = MaterialTheme.typography.bodyMedium.copy(textAlign = TextAlign.Center),
                            color = colors.textMuted,
                        )
                    }
                    SortColumn(
                        ids = p.blocks.map { it.id },
                        nameOf = { id -> p.blocks.firstOrNull { it.id == id }?.name.orEmpty() },
                        scroll = scroll,
                        view = { seen },
                        gap = 8.dp,
                        onMove = { id, to, refused ->
                            if (writing) refused() else write({ runCatching { day.blocks.move(id, to) } }) { moved ->
                                if (!moved.getOrDefault(false)) refused()
                                if (moved.isFailure) scope.launch { refusal.tell(day) }
                            }
                        },
                    ) { id, i, grip ->
                        val b = p.blocks.firstOrNull { it.id == id } ?: return@SortColumn
                        BlockCard(
                            b, i, paint, grip, open = openId == b.id,
                            onToggle = {
                                openRefusal.clear()
                                if (openId == b.id) {
                                    openId = null
                                } else {
                                    // Filled afresh: another device may have changed the block since.
                                    opened = formOf(b, paint.valueOf(b.color ?: "blue"))
                                    openId = b.id
                                }
                            },
                            onRemove = { ask(b.id) },
                        ) {
                            BlockFieldsPart(opened, p.types, b.type, p.neutral, paint, row, onTypes = { typing = true }, onMore = { colouring = FOR_OPEN }) { opened = it }
                            BlockExtras(day, opened, p.reach, pauses = {
                                PausePart(
                                    opened, p.blocks.filter { it.id != b.id }, p.types, paint, row,
                                    onMore = { colouring = FOR_OPEN + DRAFT }, onPickDate = { id, side -> dating = listOf(FOR_OPEN, id, side) },
                                ) { opened = it }
                            }) { opened = it }
                            Button(
                                onClick = {
                                    // An untouched colour stays as it was stored.
                                    val v = opened.let { if (b.color != null && it.color == paint.valueOf(b.color)) it.copy(color = b.color) else it }.fields()
                                    write({ day.blocks.change(b.id, v).takeIf { it } }, openRefusal) { openId = null }
                                },
                                enabled = !writing && opened.stands,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                            ) {
                                Glyph(R.drawable.ic_check, null, size = 16.dp)
                                Text(" " + label(R.string.common__save), fontWeight = FontWeight.Bold)
                            }
                            RefusalLine(openRefusal)
                        }
                    }
                    if (p.blocks.isNotEmpty()) {
                        Text(
                            label(R.string.calendar__priorityHint),
                            Modifier.fillMaxWidth(),
                            style = MaterialTheme.typography.bodySmall.copy(textAlign = TextAlign.Center),
                            color = colors.textMuted,
                        )
                    }
                }
                Column(Modifier.onGloballyPositioned { addingAt = it.positionInParent().y.toInt() }, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BlocksHeading(label(R.string.calendar__addTimeBlock))
                    Column(
                        Modifier.fillMaxWidth().background(colors.surface, CARD).border(1.dp, colors.line, CARD).padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        // A new block takes the colour its type brings.
                        BlockFieldsPart(fresh, p.types, null, p.neutral, paint, row, onTypes = { typing = true }, onMore = { colouring = FOR_NEW }) { next ->
                            val brings = if (next.type == fresh.type) null else p.types.firstOrNull { it.id == next.type }?.color
                            fresh = if (brings == null) next else next.copy(color = paint.valueOf(brings))
                        }
                        BlockExtras(day, fresh, p.reach, pauses = {
                            PausePart(
                                fresh, p.blocks, p.types, paint, row,
                                onMore = { colouring = FOR_NEW + DRAFT }, onPickDate = { id, side -> dating = listOf(FOR_NEW, id, side) },
                            ) { fresh = it }
                        }) { fresh = it }
                    }
                }
            }
        }
    }
}

internal val CARD = RoundedCornerShape(16.dp)

@Composable
internal fun BlocksHeading(text: String) {
    Text(
        text.uppercase(),
        Modifier.padding(horizontal = 8.dp),
        style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
        color = Aregoland.colors.textMuted,
    )
}

/** A type's name: the person's own words, else the app's. */
@Composable
internal fun typeName(type: BlockType): String {
    val context = LocalContext.current
    type.text?.let { return it }
    val id = type.key?.let { LegalPages.resId(context, it) } ?: 0
    return if (id == 0) type.id else context.getString(id)
}

/** The weekdays short: „Mo–Fr", „Di, Do" (`formatDays`). */
private fun daysShort(days: List<Int>, names: Array<String>): String {
    if (days.isEmpty()) return ""
    fun name(i: Int) = names.getOrElse(i) { "" }
    val runs = mutableListOf<IntRange>()
    for (d in days.distinct().sorted()) {
        val last = runs.lastOrNull()
        if (last != null && d == last.last + 1) runs[runs.size - 1] = last.first..d else runs += d..d
    }
    return runs.joinToString(", ") { if (it.first == it.last) name(it.first) else "${name(it.first)}–${name(it.last)}" }
}

/** One block on its colour: the [grip] and its place in the order, its line, what else it carries, the bin; [fields] below while [open]. */
@Composable
private fun BlockCard(b: BlockRow, index: Int, paint: DayPaint, grip: @Composable () -> Unit, open: Boolean, onToggle: () -> Unit, onRemove: () -> Unit, fields: @Composable () -> Unit) {
    val colors = Aregoland.colors
    val (ground, ink) = blockPaint(paint, b.color)
    val short = stringArrayResource(R.array.calendar__weekdaysShort)
    val name = typeName(b.type)
    Column(Modifier.fillMaxWidth().clip(CARD).background(ground).border(1.dp, ink.copy(alpha = 0.4f), CARD)) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = label(if (open) R.string.common__close else R.string.common__edit), onClick = onToggle)
                .padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            grip()
            Row(Modifier.weight(1f).padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${index + 1}.", style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
                LineGlyph(blockIcon(b.type.icon), 16.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, name)
                Column(Modifier.weight(1f)) {
                    val at = if (b.days.isEmpty()) label(R.string.calendar__substituteOnly) else "${daysShort(b.days, short)} ${b.start}–${b.end}"
                    Text(
                        "${b.name} | $at | ${label(if (b.interruptible) R.string.calendar__interruptibleYes else R.string.calendar__interruptibleNo)}",
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                        color = colors.text,
                    )
                    val buffers = listOfNotNull(
                        b.before?.let { label(R.string.calendar__bufferBefore) to it },
                        b.after?.let { label(R.string.calendar__bufferAfter) to it },
                    )
                    if (buffers.isNotEmpty()) BlockNote(buffers.joinToString(" ") { (what, x) -> "$what: ${x.first} min" + (x.second?.let { " ($it)" } ?: "") }, colors.textMuted)
                    if (b.pauses.isNotEmpty()) BlockNote("${label(R.string.calendar__vacationLabel)}: ${b.pauses.size}", colors.textMuted)
                    if (b.quiet.on) BlockNote("${label(R.string.calendar__dndLabel)}: ${label(R.string.calendar__dndActive)}", colors.textMuted)
                }
            }
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, null, tint = colors.textMuted, size = glyphSize(16.sp))
            IconButton(onClick = onRemove) {
                Glyph(R.drawable.ic_trash_2, "${label(R.string.common__delete)}: ${b.name}", tint = colors.textMuted, size = 16.dp)
            }
        }
        if (open) {
            HorizontalDivider(color = colors.line)
            Column(Modifier.fillMaxWidth().background(colors.surface).padding(12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { fields() }
        }
    }
}

@Composable
private fun BlockNote(text: String, ink: Color) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = ink)
}

/**
 * Name, type, colour, weekdays and the time of a block; [stands] = the type it
 * has, named also when it is not offered any more. A type chosen here that is
 * gone by now reads as [neutral]. [onTypes] opens „Typen verwalten".
 */
@Composable
private fun BlockFieldsPart(
    v: BlockForm,
    types: List<BlockType>,
    stands: BlockType?,
    neutral: BlockType,
    paint: DayPaint,
    row: List<String>,
    onTypes: () -> Unit,
    onMore: () -> Unit,
    onChange: (BlockForm) -> Unit,
) {
    OutlinedTextField(
        value = v.name,
        onValueChange = { onChange(v.copy(name = it)) },
        label = { Text(label(R.string.calendar__blockName)) },
        placeholder = { FieldHint(label(R.string.calendar__blockNamePlaceholder)) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        modifier = Modifier.fillMaxWidth(),
    )
    BlockField(
        label(R.string.calendar__blockType),
        beside = {
            TextButton(onClick = onTypes) {
                Glyph(R.drawable.ic_settings, contentDescription = null, size = 14.dp)
                Text(" " + label(R.string.calendar__manageTypes), style = MaterialTheme.typography.labelMedium)
            }
        },
    ) { name ->
        val known = if (stands == null || types.any { it.id == stands.id }) types else listOf(stands) + types
        val offered = if (known.any { it.id == v.type }) known else listOf(neutral.copy(id = v.type)) + known
        PickSelect(offered.map { it.id to typeName(it) }, v.type, name, Modifier.fillMaxWidth()) { onChange(v.copy(type = it)) }
    }
    BlockField(label(R.string.calendar__color)) { ColourRow(paint, row, v.color, onColor = { onChange(v.copy(color = it)) }, onMore = onMore) }
    BlockField(label(R.string.calendar__days)) {
        val short = stringArrayResource(R.array.calendar__weekdaysShort)
        val full = stringArrayResource(R.array.calendar__weekdaysFull)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            repeat(ALL_DAYS) { i ->
                val chosen = i in v.days
                val spoken = full.getOrElse(i) { short.getOrElse(i) { "" } }
                FilterChip(
                    selected = chosen,
                    onClick = { onChange(v.copy(days = (if (chosen) v.days - i else v.days + i).sorted())) },
                    label = { Text(short.getOrElse(i) { "" }) },
                    leadingIcon = if (chosen) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp) }
                    } else {
                        null
                    },
                    modifier = Modifier.semantics { contentDescription = spoken },
                )
            }
        }
    }
    val backwards = TIME.matches(v.start) && TIME.matches(v.end) && !v.timed
    FieldPair(timeRoom(), { half ->
        TimeField(label(R.string.calendar__from), v.start, enabled = true, error = null, modifier = half) { onChange(v.copy(start = it)) }
    }) { half ->
        TimeField(label(R.string.calendar__to), v.end, enabled = true, error = if (backwards) label(R.string.calendar__blockEndBeforeStart) else null, modifier = half) { onChange(v.copy(end = it)) }
    }
}

@Composable
internal fun BlockField(name: String, beside: (@Composable () -> Unit)? = null, content: @Composable (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(name, Modifier.weight(1f), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = Aregoland.colors.textMuted)
            beside?.invoke()
        }
        content(name)
    }
}
