@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.icu.text.DateFormat
import android.icu.util.Calendar
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringArrayResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.FieldRow
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.PlainPageBar
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland

/*
 * Alltag's „Datum wählen" in Monat (card 5 5.1 month choice, 4927o; a page
 * of its own since 5812as, 0.1.124), native 4477ha: the one header with the
 * page's name (back closes), the heading „Monat wählen" over one card — the
 * row ‹ [year] › and twelve month tiles in four columns (the shown month
 * accent, today's month ringed; the long names, the short ones for all twelve
 * as soon as one long name does not fit its tile) —, „Heute" the main action
 * in the bottom bar. The year is the door to the year view („Jahr wählen"):
 * twelve years at a time, paged by twelve, or a typed year 1–9999. A picked
 * year returns to the month tiles; a picked month shows that month (the same
 * day, held to the month's last).
 *
 * In Woche (4477hb, [pickMonth] false) the card holds the day grid instead
 * („Tag wählen“): ‹ month ›, the month title the door to the year view, six
 * week rows; a picked day shows the days from it on.
 */
@Composable
fun AlltagDatePage(value: String, pickMonth: Boolean, onPick: (String) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    var cursor by rememberSaveable { mutableStateOf(value) }
    var years by rememberSaveable { mutableStateOf(false) }
    var yearBase by rememberSaveable { mutableStateOf(yearPageStart(calendarOf(value).get(Calendar.YEAR))) }
    val today = DayView.today()
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(R.string.calendar__pickDateTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PlainPageBar {
                Button(onClick = { onPick(today) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text(label(R.string.common__today), fontWeight = FontWeight.Bold)
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp)) {
                Text(
                    label(if (years) R.string.common__pickYear else if (pickMonth) R.string.common__pickMonth else R.string.common__pickDay).uppercase(),
                    modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp).semantics { heading() },
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                    color = Aregoland.colors.textMuted,
                )
                Column(
                    Modifier
                        .fillMaxWidth()
                        .background(Aregoland.colors.surface, RoundedCornerShape(16.dp))
                        .border(1.dp, Aregoland.colors.line, RoundedCornerShape(16.dp))
                        .padding(12.dp),
                ) {
                    if (years) {
                        YearView(
                            base = yearBase,
                            chosen = calendarOf(cursor).get(Calendar.YEAR),
                            current = calendarOf(today).get(Calendar.YEAR),
                            onPage = { yearBase = it },
                            onYear = { y ->
                                cursor = withYear(cursor, y)
                                years = false
                            },
                        )
                    } else if (!pickMonth) {
                        DaysView(
                            cursor = cursor,
                            value = value,
                            today = today,
                            onMonthStep = { dir -> withMonthStep(cursor, dir)?.let { cursor = it } },
                            onYears = {
                                yearBase = yearPageStart(calendarOf(cursor).get(Calendar.YEAR))
                                years = true
                            },
                            onDay = onPick,
                        )
                    } else {
                        MonthView(
                            cursor = cursor,
                            today = today,
                            onYearStep = { dir -> withYearStep(cursor, dir)?.let { cursor = it } },
                            onYears = {
                                yearBase = yearPageStart(calendarOf(cursor).get(Calendar.YEAR))
                                years = true
                            },
                            onMonth = { m -> onPick(withMonth(cursor, m)) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MonthView(cursor: String, today: String, onYearStep: (Int) -> Unit, onYears: () -> Unit, onMonth: (Int) -> Unit) {
    val year = calendarOf(cursor).get(Calendar.YEAR)
    val locale = appFormatLocale()
    NavRow(
        backLabel = label(R.string.common__previousYear),
        nextLabel = label(R.string.common__nextYear),
        backEnabled = year > YEAR_FIRST,
        nextEnabled = year < YEAR_LAST,
        onBack = { onYearStep(-1) },
        onNext = { onYearStep(1) },
    ) {
        val spoken = label(R.string.common__pickYearOf, year.toString())
        TextButton(onClick = onYears, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).semantics { contentDescription = spoken }) {
            Text(
                year.toString(),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = Aregoland.colors.text,
                maxLines = 1,
            )
        }
    }
    val long = remember(locale) { monthNames(locale, "MMMM") }
    val short = remember(locale) { monthNames(locale, "MMM") }
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    val style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        // A tile's text width: four tiles, 6 dp between them, 4 dp padding each side.
        val tileText = with(density) { ((maxWidth - TILE_GAP * 3) / 4 - 8.dp).roundToPx() }
        val names = if (long.any { measurer.measure(it, style).size.width > tileText }) short else long
        val chosen = calendarOf(cursor).get(Calendar.MONTH)
        val now = calendarOf(today)
        Tiles(
            count = 12,
            label = { names[it] },
            selected = { it == chosen },
            current = { it == now.get(Calendar.MONTH) && year == now.get(Calendar.YEAR) },
            onTap = onMonth,
        )
    }
}

/**
 * The day grid (`DatePickerSheet` days): ‹ month › — the month title the
 * door to the year view —, the weekday heads, always six week rows; the
 * chosen day accent, today accent-soft and ringed, each day 44 dp high and
 * read out as its full date.
 */
@Composable
private fun DaysView(cursor: String, value: String, today: String, onMonthStep: (Int) -> Unit, onYears: () -> Unit, onDay: (String) -> Unit) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    val at = calendarOf(cursor)
    val title = remember(cursor.take(7), locale) { DateFormat.getInstanceForSkeleton("yMMMM", locale).format(at.time) }
    val year = at.get(Calendar.YEAR)
    NavRow(
        backLabel = label(R.string.common__previousMonth),
        nextLabel = label(R.string.common__nextMonth),
        backEnabled = !(year == YEAR_FIRST && at.get(Calendar.MONTH) == 0),
        nextEnabled = !(year == YEAR_LAST && at.get(Calendar.MONTH) == 11),
        onBack = { onMonthStep(-1) },
        onNext = { onMonthStep(1) },
    ) {
        val spoken = label(R.string.common__pickYearOf, title)
        TextButton(onClick = onYears, modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).semantics { contentDescription = spoken }) {
            Text(
                title,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
            )
        }
    }
    val weekdays = stringArrayResource(R.array.calendar__weekdaysShort)
    Row(Modifier.fillMaxWidth().clearAndSetSemantics { }) {
        weekdays.forEach { wd ->
            Text(
                wd,
                modifier = Modifier.weight(1f).padding(vertical = 4.dp),
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                color = colors.textMuted,
                textAlign = TextAlign.Center,
                maxLines = 1,
            )
        }
    }
    val rows = remember(cursor.take(7)) { daysGrid(cursor) }
    rows.forEach { row ->
        Row(Modifier.fillMaxWidth()) {
            row.forEach { ds ->
                Box(Modifier.weight(1f).heightIn(min = 44.dp), contentAlignment = Alignment.Center) {
                    if (ds != null) {
                        val on = ds == value
                        val now = ds == today
                        val shape = RoundedCornerShape(8.dp)
                        val spoken = remember(ds, locale) { DateFormat.getInstanceForSkeleton("EEEEdMMMMy", locale).format(calendarOf(ds).time) }
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .heightIn(min = 44.dp)
                                .background(if (on) colors.accent else if (now) colors.accentSoft else Color.Transparent, shape)
                                .then(if (!on && now) Modifier.border(1.dp, colors.accent, shape) else Modifier)
                                .selectable(selected = on, role = Role.Button, onClick = { onDay(ds) })
                                .semantics { contentDescription = spoken },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                calendarOf(ds).get(Calendar.DAY_OF_MONTH).toString(),
                                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (on || now) FontWeight.SemiBold else FontWeight.Normal),
                                color = if (on) colors.accentFg else if (now) colors.accent else colors.text,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The month of [cursor] as six rows of seven days, Monday first, the days outside the month null (`PICKER_WEEK_ROWS`). */
private fun daysGrid(cursor: String): List<List<String?>> {
    val c = calendarOf("${cursor.take(7)}-01")
    val pad = (c.get(Calendar.DAY_OF_WEEK) + 5) % 7
    val days = c.getActualMaximum(Calendar.DAY_OF_MONTH)
    val cells = ArrayList<String?>()
    repeat(pad) { cells += null }
    for (d in 1..days) {
        c.set(Calendar.DAY_OF_MONTH, d)
        cells += dateOf(c)
    }
    while (cells.size < 42) cells += null
    return cells.chunked(7)
}

/** One month on or back (the same day, held to the month's last); null beyond 1..9999. */
private fun withMonthStep(date: String, dir: Int): String? {
    val next = stepMonth(date, dir)
    return if (next == date) null else next
}

@Composable
private fun YearView(base: Int, chosen: Int, current: Int, onPage: (Int) -> Unit, onYear: (Int) -> Unit) {
    val last = minOf(YEAR_LAST, base + YEARS_PER_PAGE - 1)
    NavRow(
        backLabel = label(R.string.common__previousYears),
        nextLabel = label(R.string.common__nextYears),
        backEnabled = base > YEAR_FIRST,
        nextEnabled = base + YEARS_PER_PAGE <= YEAR_LAST,
        onBack = { onPage(maxOf(YEAR_FIRST, base - YEARS_PER_PAGE)) },
        onNext = { onPage(minOf(YEAR_LAST - YEARS_PER_PAGE + 1, base + YEARS_PER_PAGE)) },
    ) {
        Text(
            "$base – $last",
            modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            color = Aregoland.colors.text,
            textAlign = TextAlign.Center,
            maxLines = 1,
        )
    }
    val shownYears = (base..last).toList()
    Tiles(
        count = shownYears.size,
        label = { shownYears[it].toString() },
        selected = { shownYears[it] == chosen },
        current = { shownYears[it] == current },
        onTap = { onYear(shownYears[it]) },
    )
    var typed by rememberSaveable { mutableStateOf("") }
    var wrong by rememberSaveable { mutableStateOf(false) }
    val typeLabel = label(R.string.common__typeYear)
    Text(
        typeLabel,
        modifier = Modifier.padding(top = 12.dp, bottom = 6.dp),
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
        color = Aregoland.colors.textMuted,
    )
    val submit: () -> Unit = {
        val y = typed.trim().toIntOrNull()
        if (y == null || y < YEAR_FIRST || y > YEAR_LAST) {
            wrong = true
        } else {
            onYear(y)
        }
    }
    val wrongText = label(R.string.common__typeYearError, YEAR_FIRST.toString(), YEAR_LAST.toString())
    val example = label(R.string.common__typeYearPlaceholder)
    FieldRow(
        example,
        alignment = Alignment.Top,
        field = {
            OutlinedTextField(
                value = typed,
                onValueChange = { v ->
                    typed = v.filter { it.isDigit() }.take(4)
                    wrong = false
                },
                modifier = Modifier.semantics { contentDescription = typeLabel },
                placeholder = { FieldHint(example) },
                singleLine = true,
                isError = wrong,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { submit() }),
                supportingText = if (wrong) {
                    { ErrorLine(wrongText, Modifier.refusalInView(wrong).semantics { liveRegion = LiveRegionMode.Assertive }) }
                } else {
                    null
                },
            )
        },
    ) {
        Button(onClick = submit, modifier = Modifier.heightIn(min = 56.dp)) {
            Text(label(R.string.common__typeYearGo))
        }
    }
}

/** The card's head row: ‹ the title › (each arrow 44 dp, disabled at the ends). */
@Composable
private fun NavRow(
    backLabel: String,
    nextLabel: String,
    backEnabled: Boolean,
    nextEnabled: Boolean,
    onBack: () -> Unit,
    onNext: () -> Unit,
    title: @Composable () -> Unit,
) {
    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack, enabled = backEnabled) {
            Glyph(R.drawable.ic_chevron_left, backLabel, modifier = Modifier.mirrorInRtl(), size = 20.dp)
        }
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { title() }
        IconButton(onClick = onNext, enabled = nextEnabled) {
            Glyph(R.drawable.ic_chevron_right, nextLabel, modifier = Modifier.mirrorInRtl(), size = 20.dp)
        }
    }
}

/** Tiles in four columns: the chosen one accent, the current one ringed (`aria-pressed`, `aria-current`). */
@Composable
private fun Tiles(count: Int, label: (Int) -> String, selected: (Int) -> Boolean, current: (Int) -> Boolean, onTap: (Int) -> Unit) {
    val colors = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(TILE_GAP)) {
        (0 until count).chunked(4).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(TILE_GAP)) {
                row.forEach { i ->
                    val on = selected(i)
                    val now = current(i)
                    val shape = RoundedCornerShape(8.dp)
                    Box(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 44.dp)
                            .background(if (on) colors.accent else if (now) colors.accentSoft else colors.surface2, shape)
                            .then(if (!on && now) Modifier.border(1.dp, colors.accent, shape) else Modifier)
                            .selectable(selected = on, role = Role.Button, onClick = { onTap(i) })
                            .padding(horizontal = 4.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            label(i),
                            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (on || now) FontWeight.SemiBold else FontWeight.Normal),
                            color = if (on) colors.accentFg else if (now) colors.accent else colors.text,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                repeat(4 - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}

/** The twelve month names in the language's own form (ICU skeleton, standalone, as `Intl` with `{ month }`). */
private fun monthNames(locale: java.util.Locale, skeleton: String): List<String> {
    val f = DateFormat.getInstanceForSkeleton(skeleton, locale)
    val c = Calendar.getInstance().apply { clear(); set(2026, 0, 1) }
    return (0 until 12).map { m ->
        c.set(Calendar.MONTH, m)
        f.format(c.time)
    }
}

/** `yearPageStart`: the first year of the page that shows [year] near its middle, inside 1..9999. */
private fun yearPageStart(year: Int): Int = maxOf(YEAR_FIRST, minOf(YEAR_LAST - YEARS_PER_PAGE + 1, year - 4))

/** The same day in [year], held to the month's last day. */
private fun withYear(date: String, year: Int): String {
    val c = calendarOf(date)
    val day = c.get(Calendar.DAY_OF_MONTH)
    c.set(Calendar.DAY_OF_MONTH, 1)
    c.set(Calendar.YEAR, year)
    c.set(Calendar.DAY_OF_MONTH, minOf(day, c.getActualMaximum(Calendar.DAY_OF_MONTH)))
    return dateOf(c)
}

/** One year on or back; null beyond 1..9999. */
private fun withYearStep(date: String, dir: Int): String? {
    val year = calendarOf(date).get(Calendar.YEAR) + dir
    return if (year < YEAR_FIRST || year > YEAR_LAST) null else withYear(date, year)
}

/** The same day in month [month] (0-based) of the date's year, held to that month's last day (`chooseMonth`). */
private fun withMonth(date: String, month: Int): String {
    val c = calendarOf(date)
    val day = c.get(Calendar.DAY_OF_MONTH)
    c.set(Calendar.DAY_OF_MONTH, 1)
    c.set(Calendar.MONTH, month)
    c.set(Calendar.DAY_OF_MONTH, minOf(day, c.getActualMaximum(Calendar.DAY_OF_MONTH)))
    return dateOf(c)
}

private val TILE_GAP = 6.dp
private const val YEARS_PER_PAGE = 12
