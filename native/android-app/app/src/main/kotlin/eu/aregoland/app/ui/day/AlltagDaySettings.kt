package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.NumberChoice
import eu.aregoland.app.day.TaskSettings
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.settings.LockNotice

/*
 * „Tagesansicht" (card 5 5.71, 4477ahg; the web's page `day` of
 * `CalendarSettingsTab`): the group „Aufgaben" — how many stand at
 * once, the reward for done ones, its weekly goal and bonus. On a child's
 * account the guardian sets the reward: it shows, closed, with the notice.
 *
 * Below it the cards of „Tag" and Kochen (4477ahh, `AlltagCardSettings.kt`).
 *
 * Between them the calendar files (4477ahj, `AlltagCalendarFiles.kt`); the
 * houses come with the native house (4477ahi).
 */

@Composable
internal fun AlltagDaySettings(day: DayView, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val settings = rememberStoredSettings(day) { day.taskSettings.read() }
    val cards = rememberStoredSettings(day) { day.cardSettings.read() }
    val scroll = rememberScrollState()
    var seen by remember { mutableStateOf<Rect?>(null) }
    // The import or the export stands over the page, which keeps its place.
    var file by rememberSaveable { mutableStateOf<CalendarFilePage?>(null) }
    when (file) {
        CalendarFilePage.IMPORT -> return CalendarImportPage(day, { file = null }, onMenu)
        CalendarFilePage.EXPORT -> return CalendarExportPage(day, { file = null }, onMenu)
        null -> Unit
    }
    BackHandler(onBack = onBack)

    HelpPageFrame(label(R.string.calendarSettings__pageDay), onBack, onMenu, scroll, onSeen = { seen = it }) {
        TasksGroup(day, settings)
        CalendarFilesGroup { file = it }
        CardsGroup(day, cards, scroll) { seen }
        CookingGroup(day, cards)
    }
}

@Composable
private fun TasksGroup(day: DayView, settings: StoredSettings<TaskSettings>) {
    val atOnceRefusal = rememberRefusal(day)
    val rewardRefusal = rememberRefusal(day)
    val goalRefusal = rememberRefusal(day)
    val bonusRefusal = rememberRefusal(day)
    MenuGroup(R.string.calendarSettings__groupTasks) {
        val s = settings.value ?: return@MenuGroup
        SettingPart(first = true) {
            BlockField(label(R.string.kreis__tasksAtOnce)) {
                NumberSegments(s.atOnce, { "$it" }) { n -> settings.write(atOnceRefusal) { day.taskSettings.atOnce(n) } }
            }
            RefusalLine(atOnceRefusal)
        }
        CompositionLocalProvider(LocalLookOnly provides (LocalLookOnly.current || s.reward.lock.locked)) {
            SettingPart {
                SwitchLine(label(R.string.calendarSettings__rewardEnable), null, s.reward.enabled) { on -> settings.write(rewardRefusal) { day.taskSettings.reward(on) } }
                LockNotice("rewards", s.reward.lock)
                RefusalLine(rewardRefusal)
            }
            if (s.reward.enabled) {
                SettingPart {
                    BlockField(label(R.string.calendarSettings__rewardGoalLabel)) {
                        NumberSegments(s.reward.goal, { pluralStringResource(R.plurals.calendarSettings__rewardGoalDays, it, it) }) { n -> settings.write(goalRefusal) { day.taskSettings.goal(n) } }
                    }
                    RefusalLine(goalRefusal)
                }
                SettingPart {
                    BlockField(label(R.string.calendarSettings__rewardBonusLabel)) {
                        NumberSegments(s.reward.bonus, { "$it" }) { n -> settings.write(bonusRefusal) { day.taskSettings.bonus(n) } }
                    }
                    RefusalLine(bonusRefusal)
                }
            }
        }
    }
}

/** Numbers as ChoicePills (0.1.15), without the tick of the chosen one: the room is the word's; one too long wraps, never cut. */
@Composable
internal fun NumberSegments(of: NumberChoice, word: @Composable (Int) -> String, onPick: (Int) -> Unit) {
    val enabled = !LocalLookOnly.current
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        of.choices.forEachIndexed { i, n ->
            SegmentedButton(
                selected = n == of.value,
                onClick = { if (n != of.value) onPick(n) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = of.choices.size),
                enabled = enabled,
                icon = {},
                modifier = Modifier.fillMaxHeight().heightIn(min = 48.dp),
            ) { Text(word(n), textAlign = TextAlign.Center) }
        }
    }
}
