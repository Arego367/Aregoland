package eu.aregoland.app.ui.day

import android.icu.text.DateFormat
import android.icu.util.Calendar
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DaySearchAsk
import eu.aregoland.app.day.DaySearchChoices
import eu.aregoland.app.day.DaySearchFound
import eu.aregoland.app.day.member
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.CrisisHelpCard
import eu.aregoland.app.ui.people.SearchField
import eu.aregoland.app.ui.theme.Aregoland
import java.util.Locale

/*
 * The search of Alltag (card 5 5.22, native 4477hg), opened by the magnifier
 * in the header: the field with „filter" and „close" beside it, under it the
 * set filters as pills, the filters (range, label, invited person) and the
 * hits, by day. A crisis word shows the emergency card in place of any hit.
 * A tap on a hit opens its day in Woche and closes the search. What is found
 * comes from [eu.aregoland.app.day.DaySearch].
 */

/** Keeps the search over a rotation and while a page stands in front; the hits are asked again. */
internal val DaySearchSaver = listSaver<DaySearchAsk, Any>(
    save = { listOf(it.open, it.query, it.filtersOpen, it.from, it.to, ArrayList(it.labels), ArrayList(it.people)) },
    restore = { l ->
        DaySearchAsk(l[0] as Boolean, l[1] as String, l[2] as Boolean, l[3] as String, l[4] as String, (l[5] as List<*>).map { "$it" }, (l[6] as List<*>).map { "$it" })
    },
)

/** The part of the screen under the header; what lies under the field scrolls on its own, so the day stays in view. */
@Composable
internal fun AlltagSearch(
    ask: DaySearchAsk,
    choices: DaySearchChoices?,
    found: DaySearchFound?,
    paint: DayPaint,
    /** The field takes the focus: only as the search opens, not when a page in front of it closes. */
    takeFocus: Boolean,
    onFocused: () -> Unit,
    onAsk: (DaySearchAsk) -> Unit,
    onPickFrom: () -> Unit,
    onPickTo: () -> Unit,
    onHit: (DaySearchFound.Hit) -> Unit,
    onEmergency: () -> Unit,
    onClose: () -> Unit,
) {
    val c = Aregoland.colors
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(Unit) { if (takeFocus) onFocused() }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            val words = label(R.string.calendar__searchPlaceholder)
            SearchField(
                ask.query, { onAsk(ask.copy(query = it)) },
                placeholder = words, spoken = words, autoFocus = takeFocus,
                onSearch = { keyboard?.hide() },
                modifier = Modifier.weight(1f).padding(end = 8.dp),
            )
            val on = ask.filtersOpen || ask.filtered
            val fold = { onAsk(ask.copy(filtersOpen = !ask.filtersOpen)) }
            IconButton(
                onClick = fold,
                modifier = Modifier.background(if (on) c.accentSoft else Color.Transparent, CircleShape).semantics {
                    // Reads as folded or unfolded (`aria-expanded`).
                    if (ask.filtersOpen) collapse { fold(); true } else expand { fold(); true }
                },
            ) { Glyph(R.drawable.ic_list_filter, label(R.string.calendar__searchFiltersToggle), tint = c.accent) }
            IconButton(onClick = onClose) { Glyph(R.drawable.ic_x, label(R.string.common__close), tint = c.textMuted) }
        }
        if (ask.filtered || ask.filtersOpen || ask.active) {
            LazyColumn(
                Modifier.fillMaxWidth().heightIn(max = (LocalConfiguration.current.screenHeightDp * SHARE).dp),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 4.dp),
            ) {
                // Always the first row, empty too: the list holds on to its top row, and a row
                // put in above that one would stand out of sight.
                item("head") {
                    Column(Modifier.fillMaxWidth()) {
                        if (ask.filtered) Box(Modifier.padding(bottom = 8.dp)) { FilterPills(ask, choices, onAsk) }
                        if (ask.filtersOpen) Box(Modifier.padding(bottom = 8.dp)) { Filters(ask, choices, paint, onAsk, onPickFrom, onPickTo) }
                    }
                }
                if (found?.crisis == true) {
                    item("crisis") { Box(Modifier.padding(bottom = 8.dp)) { CrisisHelpCard(onEmergency) } }
                } else if (ask.active && found != null) {
                    if (found.hits.isEmpty()) {
                        item("none") {
                            Text(
                                label(R.string.calendar__noSearchResults),
                                Modifier.fillMaxWidth().padding(vertical = 12.dp).semantics { liveRegion = LiveRegionMode.Polite },
                                style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center,
                            )
                        }
                    } else {
                        items(found.hits) { hit -> Box(Modifier.padding(bottom = 8.dp)) { HitRow(hit, paint) { onHit(hit) } } }
                    }
                }
            }
        }
        HorizontalDivider(color = c.line)
    }
}

/** The set filters, each taken off by its cross alone (0.1.39), and „Alle Filter entfernen". */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterPills(ask: DaySearchAsk, choices: DaySearchChoices?, onAsk: (DaySearchAsk) -> Unit) {
    val locale = appFormatLocale()
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        if (ask.from.isNotEmpty() || ask.to.isNotEmpty()) {
            val range = listOf(ask.from, ask.to).joinToString(" – ") { if (it.isEmpty()) "…" else dayText(it, DateFormat.YEAR_ABBR_MONTH_DAY, locale) }
            FilterPill("${label(R.string.calendar__searchFilterDate)}: $range") { onAsk(ask.copy(from = "", to = "")) }
        }
        choices?.labels?.filter { it.id in ask.labels }?.forEach { l ->
            FilterPill("${label(R.string.calendar__searchFilterLabel)}: ${l.name}") { onAsk(ask.copy(labels = ask.labels - l.id)) }
        }
        choices?.people?.rows?.filter { it.id in ask.people }?.forEach { p ->
            FilterPill("${label(R.string.calendar__searchFilterInvitee)}: ${p.label}") { onAsk(ask.copy(people = ask.people - p.id)) }
        }
        TextButton(onClick = { onAsk(ask.unfiltered()) }) { Text(label(R.string.calendar__searchFilterClearAll)) }
    }
}

@Composable
private fun FilterPill(text: String, onRemove: () -> Unit) {
    val c = Aregoland.colors
    Surface(color = c.accentSoft, shape = RoundedCornerShape(50)) {
        Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(text, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.labelLarge, color = c.accent)
            IconButton(onClick = onRemove) { Glyph(R.drawable.ic_x, label(R.string.calendar__searchFilterRemove, text), tint = c.accent, size = 16.dp) }
        }
    }
}

/** The three filters; label and person only where there is one to choose. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Filters(ask: DaySearchAsk, choices: DaySearchChoices?, paint: DayPaint, onAsk: (DaySearchAsk) -> Unit, onPickFrom: () -> Unit, onPickTo: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column {
            FilterTitle(label(R.string.calendar__searchFilterDate))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DateField(label(R.string.calendar__searchFilterDateFrom), ask.from, { onAsk(ask.copy(from = it)) }, onPickFrom, null, Modifier.weight(1f))
                DateField(label(R.string.calendar__searchFilterDateTo), ask.to, { onAsk(ask.copy(to = it)) }, onPickTo, null, Modifier.weight(1f))
            }
        }
        if (!choices?.labels.isNullOrEmpty()) {
            Column {
                FilterTitle(label(R.string.calendar__searchFilterLabel))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    choices?.labels?.forEach { l ->
                        val on = l.id in ask.labels
                        FilterChip(
                            selected = on,
                            onClick = { onAsk(ask.copy(labels = if (on) ask.labels - l.id else ask.labels + l.id)) },
                            label = { Text(l.name) },
                            leadingIcon = { Box(Modifier.size(10.dp).background(colourFill(paint, l.color).first, CircleShape)) },
                        )
                    }
                }
            }
        }
        if (!choices?.people?.rows.isNullOrEmpty()) {
            Column {
                FilterTitle(label(R.string.calendar__searchFilterInvitee))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    choices?.people?.rows?.forEach { p ->
                        val on = p.id in ask.people
                        FilterChip(
                            selected = on,
                            onClick = { onAsk(ask.copy(people = if (on) ask.people - p.id else ask.people + p.id)) },
                            label = { Text(p.label) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FilterTitle(text: String) {
    Text(
        text,
        Modifier.padding(bottom = 4.dp).semantics { heading() },
        style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
        color = Aregoland.colors.textMuted,
    )
}

/** One hit: the appointment's colour, its title, the day it stands on and its start time. */
@Composable
private fun HitRow(hit: DaySearchFound.Hit, paint: DayPaint, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val locale = appFormatLocale()
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(c.surface, shape).clickable(role = Role.Button, onClick = onOpen).heightIn(min = 48.dp).padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(width = 8.dp, height = 32.dp).background(colourFill(paint, hit.event.member("color") as? String ?: "").first, CircleShape))
        Column(Modifier.weight(1f)) {
            Text(hit.event.optString("title"), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = c.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val at = (hit.event.member("startTime") as? String)?.takeIf { it != "00:00" && it.isNotEmpty() }
            Text(listOfNotNull(dayText(hit.date, DateFormat.YEAR_MONTH_DAY, locale), at).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
    }
}

/** A day (`YYYY-MM-DD`) in the language's own form of [skeleton]; one that is none stays as it is. */
internal fun dayText(iso: String, skeleton: String, locale: Locale): String {
    val p = iso.split("-").mapNotNull { it.toIntOrNull() }
    if (p.size != 3) return iso
    val at = Calendar.getInstance().apply {
        clear()
        set(p[0], p[1] - 1, p[2])
    }
    return DateFormat.getInstanceForSkeleton(skeleton, locale).format(at.time)
}

/** How much of the screen's height the part under the field may take. */
private const val SHARE = 0.4f
