package eu.aregoland.app.ui.day

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.CardSettings
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.MenuGroup
import eu.aregoland.app.ui.segmentRoom
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The groups „Tagesansicht" and „Kochen" of the page „Tagesansicht" (card 5
 * 5.71 and 5.61, 4477ahh; the web's `DayLayoutRows` and `CookingRows`): each
 * card of „Tag" with Aus · Zu · Offen, its place changed by the grip; and
 * what Alltag takes from Kochen. The way to the Kochen tile comes with it.
 */

private val STATES = listOf(
    "off" to R.string.daySettings__cardOff,
    "closed" to R.string.daySettings__cardClosed,
    "open" to R.string.daySettings__cardOpen,
)

@Composable
private fun cardName(key: String, child: String?): String = when (key) {
    "events" -> label(R.string.day__eventsTitle)
    "meals" -> label(R.string.day__mealsTitle)
    "children" -> if (child != null) label(R.string.day__fromSpacesChildTitle, child) else label(R.string.daySettings__childrenCard)
    "tasks" -> label(R.string.day__freestandingTasksTitle)
    else -> label(R.string.day__listsTitle)
}

private class CardLook(@DrawableRes val glyph: Int, val tone: Color)

@Composable
private fun cardLook(key: String): CardLook {
    val c = Aregoland.colors
    return when (key) {
        "events" -> CardLook(R.drawable.ic_calendar_days, c.iconViolet)
        "meals" -> CardLook(R.drawable.ic_utensils, c.iconAmber)
        "children" -> CardLook(R.drawable.ic_building_2, c.iconViolet)
        "tasks" -> CardLook(R.drawable.ic_square_check, c.accent)
        else -> CardLook(R.drawable.ic_list_checks, c.warning)
    }
}

/** [scroll] and [view] (what is seen of it, in the window): a dragged row takes the page along. */
@Composable
internal fun CardsGroup(day: DayView, settings: StoredSettings<CardSettings>, scroll: ScrollState, view: () -> Rect?) {
    val refusal = rememberRefusal(day)
    MenuGroup(R.string.daySettings__layoutTitle) {
        val s = settings.value ?: return@MenuGroup
        val names = s.cards.associate { it.key to cardName(it.key, s.child) }
        SortColumn(
            ids = s.cards.map { it.key },
            nameOf = { names[it].orEmpty() },
            scroll = scroll,
            view = view,
            gap = 0.dp,
            onMove = { key, to, refused -> settings.write(refusal, onRefused = refused) { day.cardSettings.place(key, to) } },
        ) { key, place, grip ->
            val card = s.cards.firstOrNull { it.key == key } ?: return@SortColumn
            Column(Modifier.background(Aregoland.colors.surface)) {
                if (place > 0) HorizontalDivider(color = Aregoland.colors.line)
                CardLine(names[key].orEmpty(), cardLook(key), card.state, grip) { state -> settings.write(refusal) { day.cardSettings.state(key, state) } }
            }
        }
        if (s.cards.all { it.state == "off" }) {
            Text(
                label(R.string.daySettings__layoutAllOff),
                Modifier.padding(12.dp).fillMaxWidth().background(Aregoland.colors.accentSoft, RoundedCornerShape(12.dp)).padding(12.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = Aregoland.colors.text,
            )
        }
        Column(Modifier.padding(horizontal = 12.dp).padding(bottom = if (refusal.reason != null) 12.dp else 0.dp)) { RefusalLine(refusal) }
    }
}

/** The grip, the card and its state; the state goes under the name where the words would not stand whole beside it. */
@Composable
private fun CardLine(name: String, look: CardLook, state: String, grip: @Composable () -> Unit, onPick: (String) -> Unit) {
    val colors = Aregoland.colors
    val off = state == "off"
    val style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium)
    val words = STATES.map { (_, word) -> label(word) }
    val ticked = segmentRoom(words, tick = true)
    val plain = segmentRoom(words, tick = false)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(end = 12.dp)) {
        // Beside the name with the tick, else without it, else in a line of its own.
        val room = (maxWidth - GRIP - NAME_LEAST) / STATES.size
        val need = if (room >= ticked) ticked else plain
        val beside = room >= need
        val states: @Composable (Modifier) -> Unit = { at ->
            Segments(words, STATES.indexOfFirst { it.first == state }, modifier = at.semantics { contentDescription = name }, least = 48.dp) { i ->
                STATES[i].first.let { if (it != state) onPick(it) }
            }
        }
        Column(Modifier.padding(vertical = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                grip()
                Row(Modifier.weight(1f).padding(end = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LineGlyph(look.glyph, 18.sp, style, if (off) colors.textMuted else look.tone)
                    Text(name, style = style, color = if (off) colors.textMuted else colors.text)
                }
                if (beside) states(Modifier.width(need * STATES.size))
            }
            if (!beside) states(Modifier.fillMaxWidth().padding(start = 12.dp, bottom = 4.dp))
        }
    }
}

@Composable
internal fun CookingGroup(day: DayView, settings: StoredSettings<CardSettings>) {
    MenuGroup(R.string.daySettings__cookingTitle) {
        val s = settings.value?.cooking ?: return@MenuGroup
        CookingLine(day, settings, R.string.daySettings__cookingUse, s.use, first = true) { day.cardSettings.cookingUse(it) }
        if (s.use) {
            CookingLine(day, settings, R.string.daySettings__cookingSuggest, s.suggest) { day.cardSettings.cookingSuggest(it) }
            CookingLine(day, settings, R.string.daySettings__cookingShop, s.shop) { day.cardSettings.cookingShop(it) }
        }
    }
}

@Composable
private fun CookingLine(day: DayView, settings: StoredSettings<CardSettings>, @StringRes name: Int, on: Boolean, first: Boolean = false, set: (Boolean) -> Unit) {
    val refusal = rememberRefusal(day)
    SettingPart(first) {
        SwitchLine(label(name), null, on) { next -> settings.write(refusal) { set(next) } }
        RefusalLine(refusal)
    }
}

private val GRIP = 48.dp
/** So much stays for a card's glyph and name beside its states. */
private val NAME_LEAST = 116.dp
