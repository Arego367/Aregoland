package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.HiddenHouses
import eu.aregoland.app.day.HouseLayer
import eu.aregoland.app.day.HouseLayers
import eu.aregoland.app.settings.SettingLock
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.settings.LockBox
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Haus-Termine im Alltag" (card 5 5.8, 4477ahi; the web's row in
 * `CalendarSettingsTab`): each house with a switch and the dot of its colour,
 * which opens the person's colour row below it. What a guardian hides is
 * missing here, and the box says so.
 */

/** What the rows share with „Farbe wählen", which stands over the page. All of it on the main thread. */
internal class HouseLayersState(
    val day: DayView,
    val settings: StoredSettings<HouseLayers>,
    val paint: DayPaint,
    private val scope: CoroutineScope,
    val refusal: Refusal,
    open: MutableState<String?>,
    more: MutableState<Boolean>,
) {
    /** The house whose colours are open. */
    var open by open

    /** „Farbe wählen" stands open for it. */
    var more by more

    /** The person's colour row. */
    var row by mutableStateOf<List<String>>(emptyList())

    /** The house „Farbe wählen" is open for. */
    val picking: HouseLayer? get() = if (more) settings.value?.layers?.firstOrNull { it.id == open } else null

    fun keepRow(next: List<String>) {
        row = next
        scope.launch { withContext(Dispatchers.Default) { paint.saveRow(next) } }
    }

    fun color(house: String, value: String?) = settings.write(refusal) { day.houseLayers.color(house, value) }
}

@Composable
internal fun rememberHouseLayers(day: DayView, paint: DayPaint): HouseLayersState {
    val scope = rememberCoroutineScope()
    val settings = rememberStoredSettings(day) { day.houseLayers.read() }
    val refusal = rememberRefusal(day)
    val open = rememberSaveable { mutableStateOf<String?>(null) }
    val more = rememberSaveable { mutableStateOf(false) }
    val state = remember(day) { HouseLayersState(day, settings, paint, scope, refusal, open, more) }
    LaunchedEffect(state) { state.row = withContext(Dispatchers.Default) { state.paint.row() } }
    return state
}

/** „Farbe wählen" for [house]. */
@Composable
internal fun HouseColourPage(state: HouseLayersState, house: HouseLayer, onMenu: (MenuEntry) -> Unit) {
    fun close() {
        state.more = false
    }
    BackHandler(onBack = ::close)
    ColourPage(
        paint = state.paint,
        row = state.row,
        current = state.paint.valueOf(house.color),
        previewTitle = house.name,
        onRemove = { c -> state.keepRow(state.row.filter { it != c }) },
        onTake = { c ->
            if (c !in state.row) state.keepRow(state.row + c)
            state.color(house.id, c)
            close()
        },
        onBack = ::close,
        onMenu = onMenu,
    )
}

@Composable
internal fun HouseLayersPart(state: HouseLayersState) {
    val s = state.settings.value ?: return
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BlockField(label(R.string.calendarSettings__spaceLayersTitle)) {
            HiddenHousesBox(s.hidden)
            if (s.layers.isEmpty() && s.hidden.names.isEmpty()) {
                Text(label(R.string.calendarSettings__spaceLayersEmpty), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
            }
            s.layers.forEach { HouseRow(state, it) }
        }
        RefusalLine(state.refusal)
    }
}

@Composable
private fun HouseRow(state: HouseLayersState, house: HouseLayer) {
    val colors = Aregoland.colors
    val opened = state.open == house.id
    val value = remember(house.color) { state.paint.valueOf(house.color) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val pick = "${label(R.string.calendar__layerColorPick)}: ${house.name}"
            val now = colourName(remember(value) { state.paint.name(value) })
            Box(
                Modifier
                    .size(48.dp)
                    .clickable(enabled = !LocalLookOnly.current, role = Role.Button) { state.open = if (opened) null else house.id }
                    .semantics {
                        contentDescription = pick
                        stateDescription = now
                    },
                contentAlignment = Alignment.Center,
            ) {
                // Ringed while the colour is the person's own pick, not the house's.
                Box(
                    Modifier
                        .size(28.dp)
                        .then(if (house.own) Modifier.border(2.dp, colors.accent, CircleShape) else Modifier)
                        .padding(4.dp)
                        .background(colourFill(state.paint, value).first, CircleShape)
                        .border(1.dp, colors.line, CircleShape),
                )
            }
            Box(Modifier.weight(1f)) {
                SwitchLine(house.name, null, house.visible) { state.settings.write(state.refusal) { state.day.houseLayers.toggle(house.id) } }
            }
        }
        if (opened) {
            Column(Modifier.fillMaxWidth().background(colors.surface2, RoundedCornerShape(12.dp)).padding(12.dp)) {
                ColourRow(state.paint, state.row, value, onColor = { state.color(house.id, it) }, onMore = { state.more = true })
                if (house.own) {
                    TextButton(onClick = { state.color(house.id, null) }, modifier = Modifier.heightIn(min = 48.dp)) {
                        Text(label(R.string.calendar__layerColorReset))
                    }
                }
            }
        }
    }
}

/** The same box above the calendar itself, where the appointments are missing. */
@Composable
internal fun HiddenHousesNotice(day: DayView, modifier: Modifier) {
    var hidden by remember(day) { mutableStateOf<HiddenHouses?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(day) {
        val stop = day.subscribe { tick++ }
        onDispose { stop() }
    }
    Reread(day, tick = { tick }) { hidden = withContext(Dispatchers.Default) { runCatching { day.houseLayers.hidden() }.getOrNull() } }
    hidden?.let { h -> if (h.lock.shows) Box(modifier) { HiddenHousesBox(h) } }
}

/** `GuardianHiddenSpacesNotice`: which houses a guardian hides, and who can show them again. */
@Composable
private fun HiddenHousesBox(of: HiddenHouses) {
    val lock = of.lock
    val hides = lock.locked && of.names.isNotEmpty()
    if (!hides && !lock.waiting) return
    LockBox(
        when {
            lock.atSafeState -> label(R.string.settings__guardianLock__ownSafeState)
            hides -> hiddenSentence(of.names, lock)
            else -> null
        },
        lock.waiting,
    )
}

@Composable
private fun hiddenSentence(names: List<String>, lock: SettingLock.State): String {
    val unnamed = label(R.string.settings__guardianLock__spaceUnnamed)
    val quoted = names.map { label(R.string.settings__guardianLock__spaceName, it.ifEmpty { unnamed }) }.joinToString(", ")
    val what = pluralStringResource(R.plurals.settings__guardianLock__visibleSpacesHidden, names.size, quoted)
    val by = lock.guardianName?.let { label(R.string.settings__guardianLock__byNamed, it) } ?: label(R.string.settings__guardianLock__by)
    return "$what ${label(R.string.settings__guardianLock__visibleSpacesLift)} $by"
}
