@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.Clash
import eu.aregoland.app.day.ClashSide
import eu.aregoland.app.day.CounterProposal
import eu.aregoland.app.day.DayConflicts
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland

/*
 * Clashing appointments (card 5 5.52, 4477acl; the web's conflict pill and
 * `ConflictModal`): the pill over the view while two of my appointments stand
 * at the same time or a counter-proposal waits, and the page it opens
 * (a window on the web, a page natively as the children's proposals).
 */

/** The pill: how many clashes, in the danger tone; without one the open counter-proposals, in the warning tone. */
@Composable
internal fun ConflictPill(clashes: Int, counters: Int, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val (ink, ground) = if (clashes > 0) c.danger to c.dangerSoft else c.warning to c.warningSoft
    val words = if (clashes > 0) {
        pluralStringResource(R.plurals.calendar__conflictPill, clashes, clashes.toString())
    } else {
        pluralStringResource(R.plurals.calendar__altPill, counters, counters.toString())
    }
    Surface(
        onClick = onOpen,
        color = ground,
        contentColor = ink,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp).semantics { role = Role.Button },
    ) {
        Row(
            Modifier.heightIn(min = 48.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SignLine(R.drawable.ic_triangle_alert, 16.sp, MaterialTheme.typography.labelLarge, ink, 8.dp, Modifier.weight(1f)) {
                Text(words, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold))
            }
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = ink, size = glyphSize(16.sp), modifier = Modifier.mirrorInRtl())
        }
    }
}

/** [busy] = one is being settled: no second tap. [onAct] runs off the screen and reads both lists again. */
@Composable
internal fun AlltagConflictsPage(
    clashes: List<Clash>,
    counters: List<CounterProposal>,
    busy: Boolean,
    onAct: ((DayConflicts) -> Unit) -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    // The „Alternative" being written: the clash it is for and its fields.
    var proposing by rememberSaveable { mutableStateOf<String?>(null) }
    var date by rememberSaveable { mutableStateOf("") }
    var time by rememberSaveable { mutableStateOf("") }
    var minutes by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf(false) }
    val scroll = rememberScrollState()
    if (picking) {
        BackHandler { picking = false }
        AlltagDatePage(
            value = date.takeIf(::isDate) ?: DayView.today(),
            pickMonth = false,
            onPick = { iso ->
                date = iso
                picking = false
            },
            onBack = { picking = false },
            onMenu = onMenu,
        )
        return
    }
    BackHandler { if (proposing != null) proposing = null else onBack() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(if (clashes.isEmpty() && counters.isNotEmpty()) R.string.calendar__altInboxTitle else R.string.calendar__conflictModalTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).imePadding().verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (clashes.isEmpty() && counters.isEmpty()) {
                    Text(
                        label(R.string.calendar__conflictNone),
                        modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted,
                        textAlign = TextAlign.Center,
                    )
                }
                // The page's title says it already when nothing else stands here.
                if (counters.isNotEmpty() && clashes.isNotEmpty()) {
                    Text(
                        label(R.string.calendar__altInboxTitle),
                        Modifier.semantics { heading() },
                        style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                        color = colors.textMuted,
                    )
                }
                counters.forEach { p ->
                    CounterCard(p, busy, onTake = { onAct { it.takeOver(p.id) } }, onDrop = { onAct { it.settle(p.id) } })
                }
                clashes.forEach { c ->
                    ClashCard(
                        c,
                        busy = busy,
                        onKeep = { onAct { it.dismiss(c.key) } },
                        onDecline = { onAct { it.decline(c.key) } },
                        onPropose = {
                            date = c.targetDate
                            time = c.target.startTime
                            minutes = c.targetMinutes.toString()
                            note = ""
                            proposing = c.key
                        },
                        form = if (proposing != c.key) null else {
                            {
                                AlternativeForm(
                                    c.target, date, time, minutes, note, busy,
                                    onDate = { date = it },
                                    onPick = { picking = true },
                                    onTime = { time = it },
                                    onMinutes = { minutes = it },
                                    onNote = { note = it },
                                    onSend = {
                                        val (d, t, n) = Triple(date, time, note)
                                        val length = lengthOf(minutes)
                                        onAct { it.propose(c.key, d, t, length, n) }
                                        proposing = null
                                    },
                                    onCancel = { proposing = null },
                                )
                            }
                        },
                    )
                }
            }
        }
    }
}

/** At least 5 minutes, at most a day; nothing written is an hour — the web's field. */
private fun lengthOf(text: String): Int = (text.toIntOrNull() ?: 60).coerceIn(5, 1440)

@Composable
private fun CounterCard(p: CounterProposal, busy: Boolean, onTake: () -> Unit, onDrop: () -> Unit) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().background(colors.warningSoft, shape).border(1.dp, colors.warning.copy(alpha = 0.3f), shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            "${label(if (p.counter) R.string.calendar__altKindCounter else R.string.calendar__altKindDecline)} — ${p.from}",
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
            color = colors.warning,
        )
        if (p.counter && p.date != null && p.startTime != null) {
            val length = p.minutes?.let { " (${label(R.string.kreis__timetableMinutesN, it.toString())})" } ?: ""
            Text("${dayText(p.date, "yMMMMd", locale)} · ${p.startTime}$length", style = MaterialTheme.typography.bodyMedium, color = colors.text)
        }
        p.note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.textMuted) }
        when (p.fits) {
            "series" -> Text(label(R.string.calendar__altSeriesHint), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
            "gone" -> Text(label(R.string.calendar__altGoneHint), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
        Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (p.fits == "ok") {
                Button(onClick = onTake, enabled = !busy, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(label(R.string.calendar__altApply)) }
            }
            OutlinedButton(onClick = onDrop, enabled = !busy, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(label(R.string.calendar__altDismiss)) }
        }
    }
}

@Composable
private fun ClashCard(
    c: Clash,
    busy: Boolean,
    onKeep: () -> Unit,
    onDecline: () -> Unit,
    onPropose: () -> Unit,
    form: (@Composable () -> Unit)?,
) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    val shape = RoundedCornerShape(12.dp)
    val (kind, advice) = when (c.kind) {
        "fixed_vs_fixed" -> R.string.calendar__conflictKindFixedFixed to R.string.calendar__conflictAdviceFixedFixed
        "flexible_vs_flexible" -> R.string.calendar__conflictKindFlexFlex to R.string.calendar__conflictAdviceFlexFlex
        else -> R.string.calendar__conflictKindFixedFlex to R.string.calendar__conflictAdviceFixedFlex
    }
    Column(
        Modifier.fillMaxWidth().background(colors.surface, shape).border(1.dp, colors.line, shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            "${label(kind)} · ${dayText(c.date, "yMMMMd", locale)}",
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
            color = colors.danger,
        )
        SideRow(c.a)
        SideRow(c.b)
        Text(label(advice), style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic), color = colors.textMuted)
        if (form != null) {
            HorizontalDivider(color = colors.line)
            form()
            return@Column
        }
        // Two beside each other, as many as the clash offers.
        val offered = buildList<@Composable (Modifier) -> Unit> {
            add { m -> Button(onClick = onKeep, enabled = !busy, modifier = m) { Text(label(R.string.calendar__conflictActionAccept)) } }
            if (c.declines) {
                add { m ->
                    Button(
                        onClick = onDecline,
                        enabled = !busy,
                        colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
                        modifier = m,
                    ) { Text(label(R.string.calendar__conflictActionDecline)) }
                }
            }
            if (c.proposes) add { m -> Button(onClick = onPropose, enabled = !busy, modifier = m) { Text(label(R.string.calendar__conflictActionPropose)) } }
            add { m ->
                OutlinedButton(onClick = onKeep, enabled = !busy, border = BorderStroke(1.dp, colors.line), modifier = m) {
                    Text(label(R.string.calendar__conflictActionIgnore))
                }
            }
        }
        offered.chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { it(Modifier.weight(1f).heightIn(min = 48.dp)) }
                if (pair.size == 1) Box(Modifier.weight(1f))
            }
        }
    }
}

/** One of the two: its title, its start and in words whether it is fixed. */
@Composable
private fun SideRow(s: ClashSide) {
    val colors = Aregoland.colors
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            s.title,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
            color = colors.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            "${s.startTime} (${label(if (s.fixed) R.string.calendar__priorityFixed else R.string.calendar__priorityFlexible)})",
            style = MaterialTheme.typography.bodySmall,
            color = colors.textMuted,
        )
    }
}

@Composable
private fun AlternativeForm(
    target: ClashSide,
    date: String,
    time: String,
    minutes: String,
    note: String,
    busy: Boolean,
    onDate: (String) -> Unit,
    onPick: () -> Unit,
    onTime: (String) -> Unit,
    onMinutes: (String) -> Unit,
    onNote: (String) -> Unit,
    onSend: () -> Unit,
    onCancel: () -> Unit,
) {
    Text(label(R.string.calendar__conflictProposeFor, target.title), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
    DateField(label(R.string.calendar__date), date, onDate, onPick, error = null, modifier = Modifier.fillMaxWidth())
    val unit = label(R.string.kreis__timetableMinutesN, "").trim()
    FieldPair(maxOf(timeRoom(), textRoom("0000 $unit")), { half ->
        TimeField(label(R.string.calendar__time), time, enabled = true, error = null, modifier = half, onChange = onTime)
    }) { half ->
        OutlinedTextField(
            value = minutes,
            onValueChange = { t -> onMinutes(t.filter(Char::isDigit).take(4)) },
            label = { Text(label(R.string.calendar__duration)) },
            suffix = { Text(unit) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = half,
        )
    }
    OutlinedTextField(
        value = note,
        onValueChange = onNote,
        label = { Text(label(R.string.calendar__conflictProposeNote)) },
        minLines = 2,
        modifier = Modifier.fillMaxWidth(),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = onSend, enabled = !busy && isDate(date) && TIME.matches(time), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
            Text(label(R.string.calendar__conflictProposeSend))
        }
        OutlinedButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
    }
}
