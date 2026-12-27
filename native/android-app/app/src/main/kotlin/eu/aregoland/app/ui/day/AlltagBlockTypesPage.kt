@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.BlockType
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TypeFields
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Typen verwalten" (card 5 5.10.7, 4477abh; the web's `BlockTypeManager`):
 * the types a time block can have, each with its pencil, an own one with its
 * bin too, which asks twice in the bar (0.1.8, 7073). A type being made or
 * changed stands alone on the page — name, symbol, colour, „Fester Termin" —
 * with „Abbrechen" and „Speichern" in the bar; back returns to the list.
 */

/** Stands for the type being made. */
private const val NEW_TYPE = ""

/** [onSave] gets the type's id (null = a new one), its fields and the app's name of a built-in one; then where a refusal stands and what runs once it is stored. */
@Composable
internal fun AlltagBlockTypesPage(
    day: DayView,
    types: List<BlockType>,
    paint: DayPaint,
    row: List<String>,
    busy: Boolean,
    onRow: (List<String>) -> Unit,
    onSave: (String?, TypeFields, String, Refusal, () -> Unit) -> Unit,
    onRemove: (String, Refusal, () -> Unit) -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    var icon by rememberSaveable { mutableStateOf(FIRST_ICON) }
    var color by rememberSaveable { mutableStateOf(FIRST_COLOR) }
    var locks by rememberSaveable { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var colouring by rememberSaveable { mutableStateOf(false) }
    // One bar, one line: it goes with what the bar asks.
    val refusal = rememberRefusal(day)
    val listScroll = rememberScrollState()
    // Each form opens at its top; the colour page over it leaves it where it was.
    val formScroll = rememberSaveable(editing, saver = ScrollState.Saver) { ScrollState(0) }

    fun words(type: BlockType): String = type.text ?: type.key?.let { LegalPages.resId(context, it) }?.takeIf { it != 0 }?.let(context::getString) ?: type.id

    fun open(id: String, type: BlockType?) {
        editing = id
        name = type?.let(::words).orEmpty()
        icon = type?.icon ?: FIRST_ICON
        color = paint.valueOf(type?.color ?: FIRST_COLOR)
        locks = type?.locks == true
        asking = null
        refusal.clear()
    }

    if (colouring) {
        BackHandler { colouring = false }
        ColourPage(
            paint = paint,
            row = row,
            current = color,
            previewTitle = name.trim().ifEmpty { context.getString(R.string.calendar__blockType) },
            onRemove = { c -> onRow(row.filter { it != c }) },
            onTake = { c ->
                if (c !in row) onRow(row + c)
                color = c
                colouring = false
            },
            onBack = { colouring = false },
            onMenu = onMenu,
        )
        return
    }

    val at = editing
    val edited = types.firstOrNull { it.id == at }
    // None any more when another own device removed it.
    val asked = types.firstOrNull { it.id == asking && it.own }
    fun back() {
        refusal.clear()
        when {
            at != null -> editing = null
            asked != null -> asking = null
            else -> onBack()
        }
    }
    BackHandler { back() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.calendar__manageTypes)) },
                navigationIcon = {
                    IconButton(onClick = {
                        refusal.clear()
                        if (at != null) editing = null else onBack()
                    }) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            Surface(color = colors.surface) {
                Column {
                    HorizontalDivider(color = colors.line)
                    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                        Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                            if (at != null) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(onClick = ::back, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
                                    Button(
                                        onClick = {
                                            // An untouched colour stays as it was stored.
                                            val stored = edited?.color?.takeIf { paint.valueOf(it) == color }
                                            val said = edited?.appKey?.let { LegalPages.resId(context, it) }?.takeIf { it != 0 }?.let(context::getString).orEmpty()
                                            onSave(at.ifEmpty { null }, TypeFields(name.trim(), icon, stored ?: color, locks), said, refusal) { editing = null }
                                        },
                                        // A built-in type left without a name takes the app's again.
                                        enabled = !busy && (name.isNotBlank() || edited?.own == false),
                                        modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                                    ) {
                                        Glyph(R.drawable.ic_check, null, size = 16.dp)
                                        Text(" " + label(R.string.common__save), fontWeight = FontWeight.Bold)
                                    }
                                }
                            } else if (asked != null) {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    PageDeleteQuestion(
                                        question = label(R.string.cooking__deleteConfirm, words(asked)),
                                        final = label(R.string.common__confirmSureBody),
                                        refusal = refusal,
                                        onCancel = ::back,
                                        onConfirm = { onRemove(asked.id, refusal) { asking = null } },
                                        about = asked.id,
                                    )
                                }
                            } else {
                                Button(onClick = { open(NEW_TYPE, null) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                    Glyph(R.drawable.ic_plus, null, size = 16.dp)
                                    Text(" " + label(R.string.calendar__addType), fontWeight = FontWeight.Bold)
                                }
                            }
                            if (asked == null) RefusalLine(refusal)
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(if (at == null) listScroll else formScroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BlocksHeading(if (at == null) label(R.string.calendar__typesYours) else edited?.let(::words) ?: label(R.string.calendar__addType))
                val card = Modifier.fillMaxWidth().background(colors.surface, CARD).border(1.dp, colors.line, CARD)
                if (at == null) {
                    Column(card) {
                        types.forEachIndexed { i, type ->
                            if (i > 0) HorizontalDivider(color = colors.line)
                            TypeRow(type, words(type), onEdit = { open(type.id, type) }, onRemove = {
                                asking = type.id
                                refusal.clear()
                            })
                        }
                    }
                } else {
                    Column(card.padding(12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Glyph(blockIcon(icon), null, tint = colors.textMuted, size = 20.dp)
                            OutlinedTextField(
                                value = name,
                                onValueChange = { name = it },
                                label = { Text(label(R.string.calendar__typeName)) },
                                placeholder = { Text(label(R.string.calendar__typeNamePlaceholder)) },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                                modifier = Modifier.weight(1f),
                            )
                        }
                        BlockField(label(R.string.calendar__typeIcon)) { IconChoice(icon) { icon = it } }
                        BlockField(label(R.string.calendar__color)) { ColourRow(paint, row, color, onColor = { color = it }, onMore = { colouring = true }) }
                        HorizontalDivider(color = colors.line)
                        SwitchLine(label(R.string.calendar__typeLocksPriority), label(R.string.calendar__typeLocksPriorityHint), locks) { locks = it }
                    }
                }
            }
        }
    }
}

@Composable
private fun TypeRow(type: BlockType, name: String, onEdit: () -> Unit, onRemove: () -> Unit) {
    val colors = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(blockIcon(type.icon), null, tint = colors.textMuted, size = 16.dp)
        Text(name, Modifier.weight(1f).padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium, color = colors.text)
        if (type.locks) Text(label(R.string.calendar__typeLocksPriorityShort), style = MaterialTheme.typography.labelSmall, color = colors.warning)
        IconButton(onClick = onEdit) {
            Glyph(R.drawable.ic_pen_line, "${label(R.string.common__edit)}: $name", tint = colors.textMuted, size = 16.dp)
        }
        if (type.own) {
            IconButton(onClick = onRemove) {
                Glyph(R.drawable.ic_trash_2, "${label(R.string.common__delete)}: $name", tint = colors.textMuted, size = 16.dp)
            }
        }
    }
}

/** The symbols as one choice (0.1.47), each named in words. */
@Composable
private fun IconChoice(value: String, onPick: (String) -> Unit) {
    val colors = Aregoland.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ICONS.forEach { (key, res) ->
            val name = label(res)
            Box(
                Modifier
                    .size(48.dp)
                    .background(if (key == value) colors.accentSoft else colors.surface2, MaterialTheme.shapes.small)
                    .selectable(selected = key == value, role = Role.RadioButton, onClick = { onPick(key) })
                    .semantics { contentDescription = name },
                contentAlignment = Alignment.Center,
            ) {
                Glyph(blockIcon(key), null, tint = if (key == value) colors.accent else colors.text)
            }
        }
    }
}

private const val FIRST_ICON = "briefcase"
private const val FIRST_COLOR = "blue"

/** `BLOCK_TYPE_ICON_NAME_KEYS`: the symbols offered, in their order. */
private val ICONS: List<Pair<String, Int>> = listOf(
    "briefcase" to R.string.calendar__iconNameBriefcase,
    "lock" to R.string.calendar__iconNameLock,
    "clock" to R.string.calendar__iconNameClock,
    "dumbbell" to R.string.calendar__iconNameDumbbell,
    "timer" to R.string.calendar__iconNameTimer,
    "check" to R.string.calendar__iconNameCheck,
    "graduation" to R.string.calendar__iconNameGraduation,
    "book" to R.string.calendar__iconNameBook,
    "users" to R.string.calendar__iconNameUsers,
    "utensils" to R.string.calendar__iconNameUtensils,
    "moon" to R.string.calendar__iconNameMoon,
    "car" to R.string.calendar__iconNameCar,
    "coffee" to R.string.calendar__iconNameCoffee,
    "stethoscope" to R.string.calendar__iconNameStethoscope,
    "target" to R.string.calendar__iconNameTarget,
    "heart" to R.string.calendar__iconNameHeart,
    "cart" to R.string.calendar__iconNameCart,
    "palette" to R.string.calendar__iconNamePalette,
    "music" to R.string.calendar__iconNameMusic,
    "gamepad" to R.string.calendar__iconNameGamepad,
    "plane" to R.string.calendar__iconNamePlane,
    "home" to R.string.calendar__iconNameHome,
    "baby" to R.string.calendar__iconNameBaby,
    "dog" to R.string.calendar__iconNameDog,
    "tree" to R.string.calendar__iconNameTree,
    "bike" to R.string.calendar__iconNameBike,
    "phone" to R.string.calendar__iconNamePhone,
    "video" to R.string.calendar__iconNameVideo,
    "wrench" to R.string.calendar__iconNameWrench,
    "sparkles" to R.string.calendar__iconNameSparkles,
    "sun" to R.string.calendar__iconNameSun,
    "star" to R.string.calendar__iconNameStar,
)
