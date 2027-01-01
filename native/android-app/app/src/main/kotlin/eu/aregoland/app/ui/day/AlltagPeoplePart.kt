package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland
import java.util.Locale

/*
 * „Für wen" (card 0.1.121, web `PeoplePart`; native 4477nu): one row that
 * opens. Closed it says who the appointment is for („Nur du" or the names)
 * and under it the first four with the count; opened the list with „Alle
 * auswählen" and one row per person, me first as „<Name> (du)", from nine
 * rows „Name suchen" above it. One tick always stays (`requireOne`).
 */

/** The value of my own row — never a device id. */
internal const val SELF_ROW = "\u0001self"

/** From this many people on, the opened list carries „Name suchen" (Q771). */
private const val PEOPLE_SEARCH_FROM = 9

/** One row of „Für wen": [label] in the list, [short] in the closed row („Du" for me); [icon] marks one that is no person (a list). */
internal data class PersonRow(val value: String, val label: String, val short: String, val icon: Int? = null)

/** [placeName] = the group the people come from: with everybody ticked the row says „Alle aus …". On a page only to look at it stays closed. */
@Composable
internal fun PeoplePart(rows: List<PersonRow>, picked: List<String>, placeName: String? = null, onChange: (List<String>) -> Unit) {
    val colors = Aregoland.colors
    var open by rememberSaveable { mutableStateOf(false) }
    val chosen = rows.filter { it.value in picked }
    val names = chosen.map { it.short }
    val moreThan = names.size
    @Composable
    fun more(n: Int): List<String> = if (moreThan > n) listOf(label(R.string.day__peopleMore, (moreThan - n).toString())) else emptyList()
    val onlyMe = chosen.size == 1 && chosen[0].value == SELF_ROW
    val everybody = rows.size > 1 && chosen.size == rows.size
    val title = if (everybody && !placeName.isNullOrEmpty()) label(R.string.day__peopleAll, placeName) else if (onlyMe) label(R.string.day__peopleOnlyYou) else (names.take(3) + more(3)).joinToString(", ")
    val countOf = label(R.string.calendar__form__countOf, chosen.size.toString(), rows.size.toString())
    val line = (names.take(4) + more(4)).joinToString(", ") + " · " + countOf
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.line, shape)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(line, style = MaterialTheme.typography.bodySmall, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val button = label(if (open) R.string.common__done else R.string.common__change)
            if (!LocalLookOnly.current) TextButton(
                onClick = { open = !open },
                modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = "$button, $title" },
            ) { Text(button, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.accent) }
        }
        if (!open) return@Column
        HorizontalDivider(color = colors.line)
        PersonPicks(rows, picked, countOf, requireOne = true, enabled = true, onChange)
    }
}

/**
 * The opened list: „Alle auswählen" with [summary] under it and one row per
 * person, from nine rows „Name suchen" above it. [requireOne] = one tick
 * always stays; not [enabled] = only to look at.
 */
@Composable
internal fun PersonPicks(rows: List<PersonRow>, picked: List<String>, summary: String, requireOne: Boolean, enabled: Boolean, onChange: (List<String>) -> Unit) {
    val colors = Aregoland.colors
    var query by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (rows.size >= PEOPLE_SEARCH_FROM) {
            val searchName = label(R.string.day__peopleSearch)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { FieldHint(searchName) },
                leadingIcon = { Glyph(R.drawable.ic_search, null, size = 18.dp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = searchName },
            )
        }
        val needle = query.trim().lowercase(Locale.getDefault())
        val shown = if (needle.isEmpty()) rows else rows.filter { it.label.lowercase(Locale.getDefault()).contains(needle) }
        if (shown.isEmpty()) {
            Text(label(R.string.day__peopleSearchNone, query.trim()), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
            return@Column
        }
        SelectAllRow(shown.map { it.value }, picked, summary, requireOne, enabled, onChange)
        shown.forEach { row ->
            val active = row.value in picked
            // The last tick stays: shown chosen, not untickable (`requireOne`).
            val locked = !enabled || (requireOne && active && picked.size == 1)
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 44.dp)
                    .background(if (active) colors.accentSoft else colors.surface, RoundedCornerShape(8.dp))
                    .toggleable(value = active, enabled = !locked, role = Role.Checkbox) { next ->
                        onChange(if (next) picked + row.value else picked - row.value)
                    }
                    .padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (row.icon != null) Glyph(row.icon, null, tint = colors.textMuted, size = glyphSize(16.sp))
                Text(row.label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = if (active) colors.accent else colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Box(
                    Modifier.size(20.dp)
                        .background(if (active) colors.accent else colors.surface, RoundedCornerShape(4.dp))
                        .border(1.dp, if (active) colors.accent else colors.line, RoundedCornerShape(4.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (active) Glyph(R.drawable.ic_check, null, tint = colors.surface, size = 14.dp)
                }
            }
        }
    }
}

/**
 * „Alle auswählen" over the list (0.1.38): all on, or — when all are on —
 * off, down to one with [requireOne]; the exact state stands as text under it.
 */
@Composable
private fun SelectAllRow(shown: List<String>, picked: List<String>, summary: String, requireOne: Boolean, enabled: Boolean, onChange: (List<String>) -> Unit) {
    val colors = Aregoland.colors
    val kept = picked.filter { it !in shown }
    val all = shown.all { it in picked }
    val some = !all && picked.isNotEmpty()
    val name = label(R.string.common__selectAll)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .toggleable(value = all, enabled = enabled, role = Role.Switch) {
                onChange(
                    when {
                        !all -> kept + shown.filter { it !in kept }
                        kept.isNotEmpty() || !requireOne -> kept
                        else -> listOf(shown.first())
                    },
                )
            }
            .semantics { if (some) stateDescription = summary },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyMedium, color = colors.text)
            Text(summary, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
        Switch(checked = all, onCheckedChange = null, enabled = enabled)
    }
}
