package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.NumberChoice
import eu.aregoland.app.day.TaskSettings
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.theme.Aregoland

/*
 * „Tagesansicht" (card 5 5.71, 4477ahg; the web's page `day` of
 * `CalendarSettingsTab`): the group „Aufgaben" — how many stand at
 * once, whether points are collected and the way to their page
 * ([AlltagPoints]), where they are set (6791h).
 *
 * Below it the cards of „Tag" and Kochen (4477ahh, `AlltagCardSettings.kt`).
 *
 * Between them „Termine": the houses' appointments (4477ahi,
 * `AlltagHouseLayers.kt`), then the calendar files (4477ahj,
 * `AlltagCalendarFiles.kt`).
 */

@Composable
internal fun AlltagDaySettings(day: DayView, paint: DayPaint, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val settings = rememberStoredSettings(day) { day.taskSettings.read() }
    val cards = rememberStoredSettings(day) { day.cardSettings.read() }
    val houses = rememberHouseLayers(day, paint)
    val scroll = rememberScrollState()
    var seen by remember { mutableStateOf<Rect?>(null) }
    // The import, the export or the points stand over the page, which keeps its place.
    var file by rememberSaveable { mutableStateOf<CalendarFilePage?>(null) }
    var points by rememberSaveable { mutableStateOf(false) }
    when (file) {
        CalendarFilePage.IMPORT -> return CalendarImportPage(day, { file = null }, onMenu)
        CalendarFilePage.EXPORT -> return CalendarExportPage(day, { file = null }, onMenu)
        null -> Unit
    }
    if (points) return AlltagPoints(day, { points = false }, onMenu)
    val picking = houses.picking
    if (picking != null) return HouseColourPage(houses, picking, onMenu)
    BackHandler(onBack = onBack)

    HelpPageFrame(label(R.string.calendarSettings__pageDay), onBack, onMenu, scroll, onSeen = { seen = it }) {
        TasksGroup(day, settings) { points = true }
        MenuGroup(R.string.calendarSettings__groupEvents) {
            HouseLayersPart(houses)
            HorizontalDivider(color = Aregoland.colors.line)
            CalendarFilesPart { file = it }
        }
        CardsGroup(day, cards, scroll) { seen }
        CookingGroup(day, cards)
    }
}

@Composable
private fun TasksGroup(day: DayView, settings: StoredSettings<TaskSettings>, onPoints: () -> Unit) {
    val atOnceRefusal = rememberRefusal(day)
    val pointsRefusal = rememberRefusal(day)
    MenuGroup(R.string.calendarSettings__groupTasks) {
        val s = settings.value ?: return@MenuGroup
        SettingPart(first = true) {
            BlockField(label(R.string.kreis__tasksAtOnce)) {
                NumberSegments(s.atOnce, { "$it" }) { n -> settings.write(atOnceRefusal) { day.taskSettings.atOnce(n) } }
            }
            RefusalLine(atOnceRefusal)
        }
        SettingPart {
            SwitchLine(label(R.string.calendarSettings__rewardEnable), null, s.points) { on -> settings.write(pointsRefusal) { day.taskSettings.points(on) } }
            RefusalLine(pointsRefusal)
        }
        if (s.points) {
            HorizontalDivider(color = Aregoland.colors.line)
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onPoints).padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label(R.string.calendarSettings__pointsSetUp), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.text)
                Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = Aregoland.colors.textMuted, modifier = Modifier.mirrorInRtl(), size = 16.dp)
            }
        }
    }
}

/** Numbers as ChoicePills (0.1.15, [Segments]). */
@Composable
internal fun NumberSegments(of: NumberChoice, word: @Composable (Int) -> String, onPick: (Int) -> Unit) {
    Segments(of.choices.map { word(it) }, of.choices.indexOf(of.value), !LocalLookOnly.current, least = 48.dp) { i ->
        of.choices[i].let { if (it != of.value) onPick(it) }
    }
}
