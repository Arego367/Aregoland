package eu.aregoland.app.ui.house

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.house.HouseEventItem
import eu.aregoland.app.house.HouseEventsView
import eu.aregoland.app.ui.Segments
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.day.AddRow
import eu.aregoland.app.ui.day.Pill
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import java.text.SimpleDateFormat
import java.util.Locale

/*
 * „Termine" of a house (card 6 6.55, cover 4478av), the web's
 * `SpaceEventManagerSection`: the counter, where they show besides, those to
 * come or all, a row each and „+ Termin hinzufügen". A row I may change opens
 * the one appointment window (AlltagEventForm.kt), any other unfolds.
 */

/** [onWeb] = the house has a web page: then a row says when it stands there. [onOpen] gets the appointment, null = a new one. */
@Composable
internal fun HouseEvents(view: HouseEventsView?, onWeb: Boolean, onOpen: (String?) -> Unit) {
    if (view == null) return
    val c = Aregoland.colors
    var all by rememberSaveable { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            label(R.string.spaces__events__counter, view.upcoming.toString(), view.total.toString()),
            Modifier.padding(horizontal = 4.dp),
            style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
            color = c.textMuted,
        )
        Text(label(R.string.spaces__events__layerHint), Modifier.padding(horizontal = 4.dp), style = MaterialTheme.typography.labelSmall, color = c.textMuted)
        Segments(listOf(label(R.string.spaces__events__filterUpcoming), label(R.string.spaces__events__filterAll)), if (all) 1 else 0, least = 48.dp) { all = it == 1 }
        val shown = if (all) view.events else view.events.filter { it.coming }
        if (shown.isEmpty()) {
            Text(label(R.string.spaces__events__empty), Modifier.fillMaxWidth().padding(vertical = 24.dp), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                shown.forEach { e -> key(e.id) { if (e.manage) OwnRow(e, onWeb && e.web) { onOpen(e.id) } else ReadRow(e, onWeb && e.web) } }
            }
        }
        if (view.create) AddRow(label(R.string.spaces__events__add)) { onOpen(null) }
    }
}

private val ROW = RoundedCornerShape(16.dp)

@Composable
private fun OwnRow(event: HouseEventItem, web: Boolean, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val spoken = listOfNotNull(label(R.string.kreis__openEventAria, event.title), whenLine(event), if (web) label(R.string.spaces__events__onTheWeb) else null).joinToString(", ")
    Column(
        Modifier.fillMaxWidth().clip(ROW).background(c.surface).border(1.dp, c.line, ROW)
            .clickable(role = Role.Button, onClick = onOpen).semantics { contentDescription = spoken }.heightIn(min = 48.dp).padding(12.dp),
    ) { Preview(event, web) }
}

/** Not mine to change: it unfolds and says so. */
@Composable
private fun ReadRow(event: HouseEventItem, web: Boolean) {
    val c = Aregoland.colors
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().clip(ROW).background(c.surface).border(1.dp, c.line, ROW)) {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { open = !open }.heightIn(min = 48.dp).padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) { Preview(event, web) }
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted, size = 16.dp)
        }
        if (!open) return@Column
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp).padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (event.text.isNotBlank()) Text(event.text, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("${label(R.string.spaces__events__fieldDate)}: ${day(event.date)}${event.time?.let { " · $it" }.orEmpty()}", style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                event.place?.let { Text("${label(R.string.spaces__events__fieldLocation)}: $it", style = MaterialTheme.typography.bodySmall, color = c.textMuted) }
            }
            Text(label(R.string.spaces__events__readOnlyHint), style = MaterialTheme.typography.labelSmall, color = c.textMuted)
        }
    }
}

@Composable
private fun Preview(event: HouseEventItem, web: Boolean) {
    val c = Aregoland.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Glyph(R.drawable.ic_calendar, contentDescription = null, tint = c.iconViolet, size = glyphSize(14.sp))
        Text(event.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
    Text(whenLine(event), style = MaterialTheme.typography.bodySmall, color = c.textMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
    if (web) Pill(label(R.string.spaces__events__onTheWeb), R.drawable.ic_globe, c.accent, c.accentSoft, Modifier.padding(top = 4.dp))
}

/** „<day> – <end> · <time> · <place>". */
@Composable
private fun whenLine(event: HouseEventItem): String {
    val span = event.end?.let { "${day(event.date)} – ${day(it)}" } ?: day(event.date)
    return listOfNotNull(span, event.time, event.place).joinToString(" · ")
}

/** A `YYYY-MM-DD` with its day, short month and year; one that is no day stands as it came. */
@Composable
private fun day(iso: String): String {
    val locale = appFormatLocale()
    return remember(iso, locale) {
        runCatching {
            val at = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }.parse(iso)!!
            SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMMyyyy"), locale).format(at)
        }.getOrDefault(iso)
    }
}
