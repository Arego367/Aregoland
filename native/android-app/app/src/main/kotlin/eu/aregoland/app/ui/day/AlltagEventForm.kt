@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayDates
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.InvitePeople
import eu.aregoland.app.day.member
import eu.aregoland.app.house.HouseEventEditing
import eu.aregoland.app.house.HouseEventPage
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.PageTop
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpChapterPage
import eu.aregoland.app.ui.help.HelpLink
import eu.aregoland.app.ui.help.MANUAL_DAY
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * „Neuer Termin" / „Termin bearbeiten" (card 5 5.4, `EventFormModal`; a page
 * of its own since 3693, 0.1.113), native 4477jt — its base: under „Wann" the
 * title, Datum | Bis-Datum (the span, 5.4.4), Uhrzeit | Bis | Dauer (the day
 * window; a typed „Bis" makes the duration custom, past midnight included),
 * „Eigene Dauer …" for this one appointment, the one sentence on what the
 * values mean together (`spanHintText`), the red line for a Bis-Datum before
 * the Datum; under „Wo & Was" the address and the note; the main action at
 * the bottom outside the list („Termin erstellen" / „Speichern"), never
 * greyed — without a title the entry is saved as „Termin", a missing date or
 * time says so at its field. At a series instance the page first asks what
 * to change (Nur diesen Termin / Diesen und alle zukünftigen / Alle Termine
 * der Serie). Saved through the core ([DayView.saveEvent], 4477js).
 *
 * Under „Wann" also the Wiederholung ([RepeatPart], 4477ju).
 *
 * „Weitere Angaben" holds the Erinnerung rows ([ReminderPart], 4477jv).
 *
 * „Für wen" ([PeoplePart], 4477nu) picks the invitees from the contacts,
 * one row per person, me first; sending them the appointment is 4477nv.
 *
 * A new appointment has the gear of its own settings ([AlltagEventSettings],
 * 4477ahk): they stand in front of the form, which keeps what was typed. A
 * stored value of a part not shown is kept as it is when the appointment is
 * edited here.
 *
 * An appointment of a house ([HouseEventEdit], 4478av) is the same page
 * (0.1.121 „House"): its people are the house's members, all ticked on a new
 * one, with „Für alle im Haus sichtbar" and, where the house has a web page,
 * „Auf der Webseite zeigen". It is read and saved in the house, a series always
 * as a whole, and „Termin bearbeiten" has Löschen and Duplizieren itself.
 */

/** The house an appointment on this page belongs to; [onCopy] opens the page anew with the copy. */
class HouseEventEdit(internal val page: HouseEventPage, internal val id: String, internal val onCopy: (FormStart) -> Unit)

/** Where the form starts: an own appointment ([eventId], at the tapped [instanceDate] of a series) or a new one at [date]/[startTime]. */
data class FormStart(
    val eventId: String?,
    val date: String,
    val startTime: String? = null,
    val instanceDate: String? = null,
    /** „Duplizieren" (4477ml): the copy's JSON (core `events` `duplicate`) — a NEW appointment starting from its values. */
    val copy: String? = null,
)

/** The open form across a configuration change; nothing saved = none open. */
internal val FormStartSaver = listSaver<FormStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.eventId, it.date, it.startTime, it.instanceDate, it.copy) },
    restore = { l -> if (l.isEmpty()) null else FormStart(l[0], l[1].orEmpty(), l[2], l[3], l[4]) },
)

/**
 * What the form reads before it opens: the stored appointment (null = new),
 * the start duration with its own minutes, the duration choices, the repeat fields it starts with
 * and — for a stored rule the fields cannot express — that rule's words;
 * the colour, label, own colour row and saved labels it starts with.
 */
private class FormRead(
    val initial: JSONObject?, val duration: String, val customMins: Int, val choices: List<Int>, val repeat: RepeatValue, val lockedRule: List<Pair<String, String?>>?, val reminders: List<ReminderRow>,
    val color: String, val label: String, val row: List<String>, val labels: List<SavedLabel>,
    val people: InvitePeople, val ownName: String,
    /** What the house says of it; null = an own appointment. */
    val house: HouseEventEditing? = null,
)

/** The repeat fields a form starts with (the stored rule / the defaults), read off the main thread. */
private fun startRepeat(day: DayView, initial: JSONObject?, defaults: DayView.FormDefaults, base: String): Pair<RepeatValue, List<Pair<String, String?>>?> {
    val stored = ruleRepeat(day, (initial?.member("rrule") as? String).orEmpty(), base)
    if (initial != null || !defaults.repeats) return stored
    return stored.first.copy(on = true, n = defaults.every, unit = defaults.unit) to null
}

/** The reminder rows across a configuration change, as one line of text. */
private val ReminderSaver = androidx.compose.runtime.saveable.Saver<List<ReminderRow>, String>(
    save = { rows -> org.json.JSONArray(rows.map { JSONObject().put("p", it.preset).put("m", it.minutes ?: JSONObject.NULL) }).toString() },
    restore = { t ->
        val a = org.json.JSONArray(t)
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { o -> ReminderRow(o.optString("p", "10min"), if (o.isNull("m")) null else o.optInt("m")) }
    },
)

@Composable
fun AlltagEventForm(day: DayView, paint: DayPaint, start: FormStart, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit, house: HouseEventEdit? = null) {
    var read by remember { mutableStateOf<FormRead?>(null) }
    var gone by remember { mutableStateOf(false) }
    LaunchedEffect(start) {
        read = withContext(Dispatchers.Default) {
            val home = house?.let { h -> runCatching { h.page.editing(h.id, start.eventId) }.getOrNull() }
            if (house != null && home == null) {
                gone = true
                return@withContext null
            }
            val initial = start.copy?.let { runCatching { JSONObject(it) }.getOrNull() }
                ?: home?.event
                ?: start.eventId?.takeIf { house == null }?.let { runCatching { day.ownEvent(it) }.getOrNull() }
            val base = start.instanceDate?.takeIf { initial != null } ?: (initial?.member("date") as? String ?: start.date)
            val defaults = runCatching { day.formDefaults() }.getOrDefault(DayView.FormDefaults("1h", 60, emptyList(), false, 1, "weeks", "blue", ""))
            val (repeat, locked) = runCatching { startRepeat(day, initial, defaults, base) }
                .getOrDefault(RepeatValue(false, 1, "weeks", emptyList(), "never", 10, "") to null)
            val reminders = (if (initial == null) defaults.reminders else day.storedReminders(initial)).map { (p, m) -> ReminderRow(p, m) }
            val color = initial?.member("color") as? String ?: defaults.color
            val labelText = if (initial == null) defaults.label else initial.member("label") as? String ?: ""
            FormRead(
                initial, defaults.duration, defaults.customMins(initial), runCatching { day.durationChoices() }.getOrDefault(listOf(15, 30, 60, 120)), repeat, locked, reminders,
                paint.valueOf(color), labelText, paint.row(), savedLabels(runCatching { day.labels() }.getOrDefault(emptyList())),
                home?.people ?: runCatching { day.invitePeople() }.getOrDefault(InvitePeople(emptyList(), emptyMap())),
                runCatching { day.ownName() }.getOrDefault(""),
                home,
            )
        }
    }
    BackHandler { onDone() }
    // The house or its appointment went meanwhile, or it is not mine to change any more.
    if (gone) LaunchedEffect(Unit) { onDone() }
    val r = read ?: return
    if (start.eventId != null && r.initial == null) {
        // The appointment went meanwhile (another device): nothing to edit.
        LaunchedEffect(Unit) { onDone() }
        return
    }
    EventForm(day, paint, start, r, onDone, onMenu, house)
}

@Composable
private fun EventForm(day: DayView, paint: DayPaint, start: FormStart, r: FormRead, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit, house: HouseEventEdit?) {
    val colors = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val initial = r.initial
    val instanceDate = start.instanceDate?.takeIf { initial != null }
    val isSeriesInstance = initial != null && (initial.member("rrule") as? String).orEmpty().isNotEmpty() && instanceDate != null
    // null = not chosen yet → the scope page; 'one'/'future'/'all' decide the save.
    var seriesScope by rememberSaveable { mutableStateOf(if (isSeriesInstance) null else "all") }

    val base = if (isSeriesInstance) instanceDate!! else (initial?.member("date") as? String ?: start.date)
    var title by rememberSaveable { mutableStateOf(initial?.member("title") as? String ?: "") }
    var date by rememberSaveable { mutableStateOf(base) }
    var endDate by rememberSaveable {
        mutableStateOf(
            run {
                val d0 = initial?.member("date") as? String
                val e0 = initial?.member("endDate") as? String
                if (d0 == null || e0 == null || e0 <= d0) base else DayDates.plus(base, daysBetween(d0, e0))
            },
        )
    }
    var startTime by rememberSaveable { mutableStateOf(initial?.member("startTime") as? String ?: start.startTime ?: "09:00") }
    var duration by rememberSaveable { mutableStateOf(initial?.member("duration") as? String ?: r.duration) }
    var customMins by rememberSaveable { mutableStateOf(r.customMins) }
    var endInput by rememberSaveable {
        mutableStateOf(
            if (initial != null && initial.member("duration") == "custom" && initial.member("customDurationMinutes") != null) {
                endOf(initial.optString("startTime"), customMins)
            } else {
                ""
            },
        )
    }
    var customOpen by rememberSaveable { mutableStateOf(false) }
    // One id for every try of a save: pauses stored with the first one belong to the appointment of the next.
    val freshId = rememberSaveable { java.util.UUID.randomUUID().toString() }
    var writing by remember { mutableStateOf(false) }
    var address by rememberSaveable { mutableStateOf(initial?.member("address") as? String ?: "") }
    var note by rememberSaveable { mutableStateOf(initial?.member("note") as? String ?: "") }
    var rep by rememberSaveable(stateSaver = RepeatSaver) { mutableStateOf(r.repeat) }
    val ruleLocked = r.lockedRule != null
    var reminders by rememberSaveable(stateSaver = ReminderSaver) { mutableStateOf(r.reminders) }
    var color by rememberSaveable { mutableStateOf(r.color) }
    // The own colour row — ONE for the whole app; „Farbe wählen" adds to it and takes out of it (0.1.42).
    var colourRow by rememberSaveable { mutableStateOf(r.row) }
    var colourPageOpen by rememberSaveable { mutableStateOf(false) }
    // The settings of a new appointment stand in front; back in the form, it offers what was changed there.
    var settingsOpen by rememberSaveable { mutableStateOf(false) }
    var choices by remember(r) { mutableStateOf(r.choices) }
    var labels by remember(r) { mutableStateOf(r.labels) }
    LaunchedEffect(settingsOpen) {
        if (settingsOpen) return@LaunchedEffect
        withContext(Dispatchers.Default) { runCatching { day.durationChoices() to savedLabels(day.labels()) }.getOrNull() }?.let { (minutes, saved) ->
            choices = minutes
            labels = saved
        }
    }
    var labelText by rememberSaveable { mutableStateOf(r.label) }
    // Priority (5.52): a stored one counts as picked by hand, so no block re-fixes it.
    var priority by rememberSaveable { mutableStateOf(if (initial?.member("priority") == "fixed") "fixed" else "flexible") }
    var priorityTouched by rememberSaveable { mutableStateOf(initial?.member("priority") != null) }
    // The time-block hint (5.10.2): answered blocks, and those to pause on save.
    var dismissedBlocks by rememberSaveable { mutableStateOf(listOf<String>()) }
    var pausedBlocks by rememberSaveable { mutableStateOf(listOf<String>()) }
    var moreOpen by rememberSaveable { mutableStateOf(false) }
    // „Mehr zu Terminen": the manual stands in front.
    var helping by rememberSaveable { mutableStateOf(false) }
    // Kept while a page stands in front.
    val scroll = rememberScrollState()
    // What „Termin erstellen" and „Als Standard speichern" were refused.
    val refusal = rememberRefusal(day)
    val defaultsRefusal = rememberRefusal(day)
    var triedSave by rememberSaveable { mutableStateOf(false) }
    val stopped = remember { RefusedPress() }
    var picking by rememberSaveable { mutableStateOf<String?>(null) }
    // „Für wen" (4477nu): the invited device ids, and whether I am there myself
    // (5.66: the field absent = there, as before).
    val storedInvitees = initial?.optJSONArray("invitees")
    var invitees by rememberSaveable {
        mutableStateOf(
            // A house's new appointment is for everybody in it.
            if (r.house != null && initial == null) r.people.rows.map { it.id }
            else (0 until (storedInvitees?.length() ?: 0)).mapNotNull { storedInvitees?.optJSONObject(it)?.optString("deviceId")?.ifEmpty { null } },
        )
    }
    // A house's: who sees it besides the invited, and whether its web page shows it (a copy starts off there).
    var visible by rememberSaveable { mutableStateOf(r.house?.visible != false) }
    var onWeb by rememberSaveable { mutableStateOf(r.house?.web == true && start.copy == null) }
    // „Löschen" stands in the bar, and its first question over it.
    var asking by rememberSaveable { mutableStateOf(false) }
    var includeSelf by rememberSaveable { mutableStateOf(initial?.member("organizerAttending") != false) }

    /** The start date moved: the end date moves with it, so a set span length stays. */
    fun changeDate(next: String) {
        val len = if (isDate(date) && isDate(endDate) && endDate > date) daysBetween(date, endDate) else 0
        date = next
        endDate = if (len > 0 && isDate(next)) DayDates.plus(next, len) else next
    }

    val allDay = duration == "allday"
    val durMins = if (allDay) null else day.durationMinutes(duration, customMins)
    val endShown = endInput.ifEmpty { durMins?.let { endOf(startTime, it) } ?: "" }
    val endDateInvalid = isDate(date) && isDate(endDate) && endDate < date
    val dateMissing = !isDate(date)
    val timeMissing = !allDay && !TIME.matches(startTime)
    val untilError = if (ruleLocked) null else repeatUntilError(rep, date, R.string.calendar__recurEndUntilBeforeStart)
    // The first place in the form a save stops at; the press brings it into view (4477aih).
    val stopsAt = when {
        dateMissing -> "date"
        timeMissing -> "time"
        endDateInvalid -> "end"
        untilError != null -> "until"
        else -> null
    }
    val canSave = stopsAt == null

    val draft = JSONObject().put("date", date).put("startTime", startTime).put("duration", duration)
    if (isDate(endDate) && endDate > date) draft.put("endDate", endDate)
    if (duration == "custom") draft.put("customDurationMinutes", customMins)
    initial?.member("spanMode")?.let { draft.put("spanMode", it) }
    val othersOnly = invitees.isNotEmpty() && !includeSelf
    var span by remember { mutableStateOf<JSONObject?>(null) }
    val draftKey = draft.toString()
    LaunchedEffect(draftKey, endDateInvalid) {
        span = if (endDateInvalid || dateMissing) null else withContext(Dispatchers.Default) { runCatching { day.draftSpan(draft) }.getOrNull() }
    }
    var blockHits by remember { mutableStateOf<List<DayView.BlockHit>>(emptyList()) }
    LaunchedEffect(draftKey, othersOnly) {
        blockHits = if (dateMissing || timeMissing) emptyList() else withContext(Dispatchers.Default) { runCatching { day.formHits(draft, othersOnly) }.getOrDefault(emptyList()) }
    }
    // What still stands in the way after the pauses marked — „fest" comes from it.
    val autoFixed = !priorityTouched && blockHits.any { it.sourceId !in pausedBlocks && it.locks }
    val effectivePriority = if (autoFixed) "fixed" else priority

    if (helping) {
        HelpChapterPage(MANUAL_DAY, "Einen neuen Termin anlegen", onBack = { helping = false }, onMenu = onMenu)
        return
    }

    if (settingsOpen) return AlltagEventSettings(day, paint, onBack = { settingsOpen = false }, onMenu = onMenu)

    if (colourPageOpen) {
        BackHandler { colourPageOpen = false }
        fun changeRow(next: List<String>) {
            colourRow = next
            scope.launch { withContext(Dispatchers.Default) { paint.saveRow(next) } }
        }
        ColourPage(
            paint = paint,
            row = colourRow,
            current = color,
            previewTitle = (if (allDay) "" else "$startTime ") + title.trim().ifEmpty { context.getString(R.string.calendar__form__untitled) },
            onRemove = { v -> changeRow(colourRow.filter { it != v }) },
            onTake = { v ->
                if (v !in colourRow) changeRow(colourRow + v)
                color = v
                colourPageOpen = false
            },
            onBack = { colourPageOpen = false },
            onMenu = onMenu,
        )
        return
    }

    val pick = picking
    if (pick != null) {
        BackHandler { picking = null }
        AlltagDatePage(
            value = when (pick) {
                "end" -> endDate.takeIf(::isDate) ?: date
                "until" -> rep.until.takeIf(::isDate) ?: date
                else -> date
            }.takeIf(::isDate) ?: DayView.today(),
            pickMonth = false,
            onPick = { iso ->
                when (pick) {
                    "end" -> endDate = iso
                    "until" -> rep = rep.copy(until = iso)
                    else -> changeDate(iso)
                }
                picking = null
            },
            onBack = { picking = null },
            onMenu = onMenu,
        )
        return
    }

    if (seriesScope == null) {
        ScopePage(
            onPick = { s ->
                seriesScope = s
                if (s == "all") (initial?.member("date") as? String)?.let(::changeDate) else changeDate(instanceDate!!)
            },
            onBack = onDone,
            onMenu = onMenu,
        )
        return
    }

    // A copy is a new appointment: „Neuer Termin", „Termin erstellen" (the web's `isDuplicate`).
    val editing = initial != null && start.copy == null

    fun save() {
        if (!canSave) {
            triedSave = true
            stopped.tell()
            return
        }
        if (writing) return
        writing = true
        val ev = if (initial != null) JSONObject(initial.toString()) else JSONObject()
        ev.put("id", initial?.optString("id")?.takeIf { it.isNotEmpty() } ?: freshId)
        ev.put("title", title.trim().ifEmpty { context.getString(R.string.calendar__form__untitled) })
        ev.put("date", date)
        // An absent value is left out of the stored appointment (the web's `undefined`).
        fun putOrDrop(k: String, v: Any?) { if (v == null) ev.remove(k) else ev.put(k, v) }
        putOrDrop("endDate", endDate.takeIf { isDate(it) && it > date })
        ev.put("startTime", startTime)
        ev.put("duration", duration)
        putOrDrop("customDurationMinutes", customMins.takeIf { duration == "custom" })
        putOrDrop("address", address.trim().ifEmpty { null })
        putOrDrop("note", note.trim().ifEmpty { null })
        putReminders(ev, reminders)
        ev.put("color", color)
        putOrDrop("label", labelText.trim().ifEmpty { null })
        // A new label is saved with the appointment's colour (`handleSaveLabel`).
        val (newLabel, itsColor) = labelText to color
        ev.put("priority", effectivePriority)
        // „Für wen": each invitee with the name it is sent with and its answer so far.
        val picked = invitees
        putOrDrop(
            "invitees",
            picked.takeIf { it.isNotEmpty() }?.let { ids ->
                org.json.JSONArray(
                    ids.map { id ->
                        val existing = (0 until (storedInvitees?.length() ?: 0)).mapNotNull { storedInvitees?.optJSONObject(it) }.firstOrNull { it.optString("deviceId") == id }
                        val snapshot = existing?.member("displayName") as? String ?: r.people.rows.firstOrNull { it.id == id }?.snapshot
                        JSONObject().put("deviceId", id).put("displayName", day.inviteeName(id, snapshot)).put("status", existing?.member("status") ?: "pending")
                    },
                )
            },
        )
        putOrDrop("organizerAttending", false.takeIf { picked.isNotEmpty() && !includeSelf })
        val pauses = pausedBlocks
        // 'one' → a single appointment without the series rule; the core splits it off.
        val chosen = seriesScope ?: "all"
        if (chosen != "all") ev.remove("exdates")
        val series = isSeriesInstance
        val storedRule = (initial?.member("rrule") as? String)?.takeIf { ruleLocked }
        val repeat = rep
        val (forAll, web) = visible to onWeb
        val untitled = context.getString(R.string.calendar__form__untitled)
        scope.launch {
            val done = withContext(Dispatchers.Default) {
                runCatching {
                    if (newLabel.isNotBlank()) runCatching { day.addLabel(newLabel, itsColor) }
                    // A locked rule stays as stored; else the fields build it.
                    val rule = storedRule ?: repeatRule(day, repeat)
                    putOrDrop("rrule", rule.takeIf { chosen != "one" })
                    // The marked pauses first, bound to this appointment (`writePauses`).
                    day.pauseBlocks(pauses, ev.getString("id"), date, endDate.takeIf { isDate(it) && it > date })
                    if (house != null) {
                        check(house.page.save(house.id, if (editing) start.eventId else null, ev, forAll, if (r.house?.web == null) null else web, untitled))
                        return@runCatching false
                    }
                    day.saveEvent(ev, if (series) chosen else null, if (series) instanceDate else null, if (series) initial?.optString("id") else null)
                }
            }
            writing = false
            if (done.isFailure) return@launch refusal.tell(day)
            if (done.getOrDefault(false)) Toast.makeText(context, R.string.calendar__seriesGoneSavedSingle, Toast.LENGTH_LONG).show()
            onDone()
        }
    }

    /** A house's appointment goes for every member. */
    fun remove() {
        val id = start.eventId ?: return
        if (house == null || writing) return
        writing = true
        refusal.clear()
        scope.launch {
            val done = withContext(Dispatchers.Default) { runCatching { house.page.remove(house.id, id) }.getOrDefault(false) }
            writing = false
            if (done) onDone() else refusal.tell(day)
        }
    }

    /** The copy starts from what is stored, under a new id. */
    fun duplicate() {
        val of = initial ?: return
        val name = "${of.member("title") as? String ?: ""} ${context.getString(R.string.calendar__copySuffix)}"
        val copy = JSONObject(of.toString()).put("id", java.util.UUID.randomUUID().toString()).put("title", name)
        house?.onCopy?.invoke(start.copy(copy = copy.toString()))
    }

    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(label(if (editing) R.string.calendar__editEvent else R.string.calendar__newEvent)) },
                navigationIcon = {
                    IconButton(onClick = onDone) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = {
                    if (!editing) IconButton(onClick = { settingsOpen = true }) { Glyph(R.drawable.ic_settings, label(R.string.calendar__gearNewEvent)) }
                    AvatarMenu(onMenu)
                },
            )
        },
        bottomBar = {
            // The main action stays in sight, outside the scrolling list (0.1.113).
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    if (asking) return@Column Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        PageDeleteQuestion(
                            question = label(R.string.calendar__deleteTitle, initial?.member("title") as? String ?: ""),
                            final = label(if ((initial?.member("rrule") as? String).isNullOrEmpty()) R.string.calendar__deleteFinalOne else R.string.calendar__deleteFinalAll),
                            refusal = refusal,
                            onCancel = {
                                refusal.clear()
                                asking = false
                            },
                            onConfirm = ::remove,
                        )
                    }
                    if (house != null && editing) {
                        ActionRow {
                            OutlinedButton(
                                onClick = {
                                    refusal.clear()
                                    asking = true
                                },
                                modifier = Modifier.heightIn(min = 44.dp),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                            ) {
                                Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                ButtonLabel(label(R.string.common__delete), afterGlyph = 4.dp)
                            }
                            OutlinedButton(onClick = ::duplicate, modifier = Modifier.heightIn(min = 44.dp)) {
                                Glyph(R.drawable.ic_copy, null, size = 16.dp)
                                ButtonLabel(label(R.string.calendar__duplicate), afterGlyph = 4.dp)
                            }
                        }
                    }
                    Button(onClick = ::save, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        if (editing) {
                            Glyph(R.drawable.ic_check, null, size = 16.dp)
                            ButtonLabel(label(R.string.common__save), afterGlyph = 4.dp)
                        } else {
                            ButtonLabel(label(R.string.calendar__createEvent))
                        }
                    }
                    RefusalLine(refusal)
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                Group(label(R.string.calendar__form__groupWhen)) {
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text(label(R.string.calendar__eventTitle)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    FieldPair(dateRoom(), { half ->
                        DateField(
                            label(R.string.calendar__date), date, ::changeDate, { picking = "date" },
                            error = if (triedSave && dateMissing) label(R.string.calendar__form__dateMissing) else null,
                            modifier = if (stopsAt == "date") half.refusalInView(stopped) else half,
                        )
                    }) { half ->
                        DateField(label(R.string.calendar__endDate), endDate, { endDate = it }, { picking = "end" }, error = null, modifier = half)
                    }
                    FieldPair(timeRoom(), { half ->
                        TimeField(
                            label(R.string.calendar__time), if (allDay) "00:00" else startTime, enabled = !allDay,
                            error = if (triedSave && timeMissing) label(R.string.calendar__form__timeMissing) else null,
                            modifier = if (stopsAt == "time") half.refusalInView(stopped) else half,
                        ) { startTime = it }
                    }) { half ->
                        TimeField(label(R.string.calendar__endTime), if (allDay) day.durationClock(DAY_MIN) else endShown, enabled = !allDay, error = null, modifier = half) { next ->
                            endInput = next
                            // A Bis before the start is the window past midnight (20:00–06:00 = 10 h, 5.4.4).
                            val mins = if (TIME.matches(next) && TIME.matches(startTime)) windowMinutes(startTime, next) else 0
                            if (mins > 0) {
                                duration = "custom"
                                customMins = mins
                                customOpen = false
                            }
                        }
                    }
                    DurationField(
                        day = day,
                        choices = choices,
                        duration = duration,
                        selected = durMins,
                        customOpen = customOpen,
                        onPick = { v ->
                            when (v) {
                                ALL_DAY -> {
                                    customOpen = false
                                    duration = "allday"
                                    endInput = ""
                                }
                                CUSTOM -> customOpen = true
                                else -> {
                                    customOpen = false
                                    val (d, c) = day.durationFrom(v.toInt())
                                    duration = d
                                    if (d == "custom") customMins = c ?: v.toInt()
                                    endInput = ""
                                }
                            }
                        },
                    )
                    if (customOpen && !allDay) {
                        CustomDuration(durMins ?: 60) { mins ->
                            val (d, c) = day.durationFrom(mins)
                            duration = d
                            if (d == "custom") customMins = c ?: mins
                            endInput = ""
                        }
                    }
                    span?.let { s -> spanSentence(s)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = colors.textMuted) } }
                    if (endDateInvalid) ErrorLine(label(R.string.calendar__endDateBeforeStart), if (stopsAt == "end") Modifier.refusalInView(stopped) else Modifier)
                    HorizontalDivider(color = colors.line)
                    val locked = r.lockedRule
                    if (locked != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(label(R.string.calendar__recurrence), style = MaterialTheme.typography.labelMedium, color = colors.textMuted)
                            Text(recurText(locked), style = MaterialTheme.typography.bodyMedium, color = colors.text)
                            Text(label(R.string.calendar__recurLockedHint), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
                        }
                    } else {
                        RepeatPart(rep, date, untilError, onPickUntil = { picking = "until" }, stopped = stopped.takeIf { stopsAt == "until" }) { rep = it }
                    }
                }
                // The time-block hint stands on its own under „Wann": it needs an answer.
                blockHits.filter { !it.interruptible && it.sourceId !in dismissedBlocks }.forEach { hit ->
                    BlockHint(
                        hit.name,
                        onPause = {
                            pausedBlocks = pausedBlocks + hit.sourceId
                            dismissedBlocks = dismissedBlocks + hit.sourceId
                        },
                        onIgnore = { dismissedBlocks = dismissedBlocks + hit.sourceId },
                    )
                }
                // „Für wen" (0.1.121): me first, then one row per person from the contacts.
                val home = r.house
                if (r.people.rows.isNotEmpty() || home?.web != null) Group(label(R.string.day__taskGroupFor)) {
                    val people = r.people
                    val pickedRows = people.rows.filter { row -> invitees.any { people.same(it, row.id) } }.map { it.id }
                    val rows = listOf(PersonRow(SELF_ROW, label(R.string.day__peopleSelfRow, r.ownName.ifEmpty { label(R.string.menschen__unknownLabel) }), label(R.string.day__peopleYou))) +
                        people.rows.map { PersonRow(it.id, it.label, it.label) }
                    val picked = (if (includeSelf || invitees.isEmpty()) listOf(SELF_ROW) else emptyList()) + pickedRows
                    if (people.rows.isNotEmpty()) {
                        Text(if (home == null) label(R.string.day__peopleFromContacts) else label(R.string.day__peopleFromGroup, home.name), style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
                        PeoplePart(rows, picked, home?.name) { next ->
                            // No appointment for nobody: one tick stays; me alone is an own appointment.
                            includeSelf = SELF_ROW in next
                            val nextRows = next.filter { it != SELF_ROW }
                            val added = nextRows.filter { it !in pickedRows }
                            val removed = pickedRows.filter { it !in nextRows }
                            var out = invitees.filter { x -> removed.none { people.same(it, x) } }
                            for (id in added) out = day.togglePerson(out, id, people)
                            invitees = out
                        }
                        if (home != null) {
                            SwitchLine(label(R.string.day__taskVisibleHouse), if (visible) label(R.string.calendar__form__visibleOn, home.name) else label(R.string.calendar__form__visibleOff), visible) { visible = it }
                        }
                    }
                    if (home?.web != null) {
                        SwitchLine(label(R.string.calendar__form__webTitle), label(if (onWeb) R.string.calendar__form__webOn else R.string.calendar__form__webOff), onWeb) { onWeb = it }
                    }
                }
                Group(label(R.string.calendar__form__groupWhereWhat)) {
                    OutlinedTextField(
                        value = address,
                        onValueChange = { address = it },
                        label = { Text(label(R.string.calendar__addressOptional)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it },
                        label = { Text(label(R.string.calendar__noteOptional)) },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                MoreCard(moreOpen, { moreOpen = !moreOpen }) {
                    ReminderPart(day, reminders) { reminders = it }
                    ColourLabelPart(paint, colourRow, labels, color, labelText, onColor = { color = it }, onLabel = { labelText = it }, onMore = { colourPageOpen = true })
                    PriorityPart(autoFixed, effectivePriority) {
                        priority = it
                        priorityTouched = true
                    }
                }
                SaveDefaults(defaultsRefusal) {
                    val form = DayView.FormDefaults(duration, customMins, reminders.map { it.preset to it.minutes }, rep.on, rep.n, rep.unit, color, labelText)
                    val kept = withContext(Dispatchers.Default) { runCatching { day.saveFormDefaults(form) }.getOrDefault(false) }
                    if (kept) defaultsRefusal.clear() else defaultsRefusal.tell(day)
                    kept
                }
                HelpLink(label(R.string.calendar__form__helpMore)) { helping = true }
            }
        }
    }
}

/** What „Eigene Dauer" stands at: a stored appointment's own minutes, for a new one the defaults'. */
private fun DayView.FormDefaults.customMins(initial: JSONObject?): Int =
    if (initial == null) customMinutes else (initial.member("customDurationMinutes") as? Number)?.toInt() ?: 60

/**
 * „Als Standard speichern" (5.4.3), a side action at the end of the list
 * (0.1.113). [save] says whether the store took it; then the button reads
 * „Standardwerte gespeichert" for two seconds, spoken too; else [refusal]
 * stands under it.
 */
@Composable
private fun SaveDefaults(refusal: Refusal, save: suspend () -> Boolean) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    var savedRound by remember { mutableStateOf(0) }
    LaunchedEffect(savedRound) {
        if (savedRound > 0) {
            delay(2000)
            savedRound = 0
        }
    }
    val saved = savedRound > 0
    Column {
        OutlinedButton(
            onClick = { scope.launch { if (save()) savedRound++ } },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { liveRegion = LiveRegionMode.Polite },
        ) {
            Glyph(if (saved) R.drawable.ic_check else R.drawable.ic_save, null, size = 16.dp)
            Text(" " + label(if (saved) R.string.calendar__defaultsSaved else R.string.calendar__saveAsDefault), color = if (saved) colors.accent else colors.textMuted)
        }
        RefusalLine(refusal)
    }
}

/** „Termin bearbeiten" of a series: what to change, before the form (0.1.124); the same question, under its own [title], for a moved one (5.35). */
@Composable
internal fun ScopePage(onPick: (String) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, title: String = label(R.string.calendar__editEvent)) {
    val colors = Aregoland.colors
    Scaffold(
        topBar = {
            PageTop(
                title = { BarTitle(title) },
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
        Box(Modifier.fillMaxSize().padding(inner), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp)) {
                Group(label(R.string.calendar__recurEditPromptHint), padded = false) {
                    listOf("one" to R.string.calendar__recurScopeOne, "future" to R.string.calendar__recurScopeFuture, "all" to R.string.calendar__recurScopeAll)
                        .forEachIndexed { i, (s, text) ->
                            if (i > 0) HorizontalDivider(color = colors.line)
                            Text(
                                label(text),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button) { onPick(s) }.padding(12.dp),
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.text,
                            )
                        }
                }
            }
        }
    }
}

/** A heading over one card holding the fields (`FormGroup`). */
@Composable
internal fun Group(title: String, padded: Boolean = true, content: @Composable () -> Unit) {
    val colors = Aregoland.colors
    Column {
        Text(
            title.uppercase(),
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp).semantics { heading() },
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = colors.textMuted,
        )
        Column(
            Modifier
                .fillMaxWidth()
                .background(colors.surface, RoundedCornerShape(16.dp))
                .border(1.dp, colors.line, RoundedCornerShape(16.dp))
                .then(if (padded) Modifier.padding(12.dp) else Modifier),
            verticalArrangement = Arrangement.spacedBy(if (padded) 12.dp else 0.dp),
        ) { content() }
    }
}

/** A date typed in the app language's order (0.1.37, [DateMask]), which sets the separators by itself; the calendar glyph opens the day grid. Holds `YYYY-MM-DD`. */
@Composable
internal fun DateField(name: String, iso: String, onChange: (String) -> Unit, onPick: () -> Unit, error: String?, modifier: Modifier) {
    val enabled = !LocalLookOnly.current
    val mask = dateMask()
    fun shown() = mask.shown(iso).let { TextFieldValue(it, TextRange(it.length)) }
    var text by remember(mask) { mutableStateOf(shown()) }
    // A date set from outside (the day grid, the moved start) shows; a half-typed one stays as typed.
    // Compared as drawn: the effect runs later, and a sign typed until then would be taken for a change from outside.
    val drawn = text.text
    LaunchedEffect(iso) { if ((mask.iso(drawn) ?: "") != iso) text = shown() }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            // Moving the mark or a half-typed word alone changes no date.
            val typed = t.text != text.text
            text = if (typed) mask.typed(t) else t
            if (typed) onChange(mask.iso(text.text) ?: "")
        },
        label = { Text(name) },
        placeholder = {
            // Letters are wider than digits: a size smaller, on one line, or the empty field grows taller than the filled one.
            val parts = mask.placeholder(label(R.string.common__dateMaskDay), label(R.string.common__dateMaskMonth), label(R.string.common__dateMaskYear))
            Text(parts, style = MaterialTheme.typography.bodyMedium, maxLines = 1, softWrap = false)
        },
        singleLine = true,
        enabled = enabled,
        isError = error != null,
        supportingText = error?.let { { ErrorLine(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        trailingIcon = { IconButton(onClick = onPick, enabled = enabled) { Glyph(R.drawable.ic_calendar, label(R.string.common__pickDate)) } },
        modifier = modifier,
    )
}

/** A time typed as „HH:MM". */
@Composable
internal fun TimeField(name: String, value: String, enabled: Boolean, error: String?, modifier: Modifier, onChange: (String) -> Unit) {
    var text by remember { mutableStateOf(value) }
    // Compared as drawn, like [DateField]: else fast typing loses a digit.
    val drawn = text
    LaunchedEffect(value) { if ((normalTime(drawn) ?: drawn) != value) text = value }
    OutlinedTextField(
        value = text,
        onValueChange = { t ->
            text = t
            onChange(normalTime(t) ?: t)
        },
        label = { Text(name) },
        singleLine = true,
        enabled = enabled && !LocalLookOnly.current,
        isError = error != null,
        supportingText = error?.let { { ErrorLine(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier,
    )
}

/**
 * The duration field (0.1.32): the field shows it like a clock, its list
 * writes it out; „Ganztägig" and „Eigene Dauer …" at the end. A duration not
 * in the list (a typed Bis) stands in it as its own choice.
 */
@Composable
private fun DurationField(day: DayView, choices: List<Int>, duration: String, selected: Int?, customOpen: Boolean, onPick: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    val mins = (if (selected == null) choices else choices + selected).toSortedSet().toList()
    val value = when {
        duration == "allday" -> ALL_DAY
        customOpen -> CUSTOM
        selected == null -> null
        else -> selected.toString()
    }
    val shown = when (value) {
        null -> ""
        ALL_DAY -> day.durationClock(DAY_MIN)
        CUSTOM -> selected?.let(day::durationClock) ?: ""
        else -> day.durationClock(value.toInt())
    }
    ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }) {
        OutlinedTextField(
            value = shown,
            onValueChange = {},
            readOnly = true,
            label = { Text(label(R.string.calendar__duration)) },
            placeholder = { Text(label(R.string.calendar__durationCustom)) },
            trailingIcon = { Glyph(if (expanded) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null) },
            colors = ExposedDropdownMenuDefaults.outlinedTextFieldColors(),
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, true),
        )
        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            val options = mins.map { it.toString() to durationWords(day, it) } +
                listOf(ALL_DAY to label(R.string.calendar__allDay), CUSTOM to label(R.string.calendar__durationCustom))
            options.forEach { (id, text) ->
                DropdownMenuItem(
                    text = { Text(text) },
                    trailingIcon = if (id == value) {
                        { Glyph(R.drawable.ic_check, contentDescription = null, tint = Aregoland.colors.accent, size = 18.dp) }
                    } else {
                        null
                    },
                    onClick = {
                        expanded = false
                        onPick(id)
                    },
                )
            }
        }
    }
}

/** „Eigene Dauer …": hours and minutes for this one appointment (0.1.18), 1 minute to 24 hours. */
@Composable
private fun CustomDuration(minutes: Int, onChange: (Int) -> Unit) {
    var hours by remember { mutableStateOf((minutes / 60).toString()) }
    var mins by remember { mutableStateOf((minutes % 60).toString()) }
    fun push() {
        val total = (hours.toIntOrNull() ?: 0) * 60 + (mins.toIntOrNull() ?: 0)
        if (total in 1..DAY_MIN) onChange(total)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = hours,
            onValueChange = { hours = it.filter(Char::isDigit).take(2); push() },
            label = { Text(label(R.string.common__durationUnitHours)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.weight(1f),
        )
        OutlinedTextField(
            value = mins,
            onValueChange = { mins = it.filter(Char::isDigit).take(2); push() },
            label = { Text(label(R.string.common__durationUnitMinutes)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.weight(1f),
        )
    }
}

/** „1 Stunde 30 Minuten" — the core names the parts, the words come from here with their number forms. */
@Composable
private fun durationWords(day: DayView, minutes: Int): String =
    day.durationWords(minutes).map { (hours, n) ->
        pluralStringResource(if (hours) R.plurals.calendar__durationHoursLong else R.plurals.calendar__durationMinutesLong, n, n)
    }.joinToString(" ")

/** `spanHintText` over the draft's span. */
@Composable
private fun spanSentence(s: JSONObject): String? {
    val days = s.optInt("dayCount", 1)
    val from = hhmm(s.optInt("startMin"))
    val to = hhmm(s.optInt("endMin"))
    val allDay = s.optBoolean("allDay")
    val continuous = s.optBoolean("continuous")
    val overnight = s.optBoolean("overnight")
    if (days > 1) {
        return when {
            allDay -> label(R.string.calendar__spanAllDayHint, days.toString())
            continuous -> label(R.string.calendar__spanContinuousHint, days.toString(), from, to)
            overnight -> label(R.string.calendar__spanOvernightHint, (days - 1).toString(), from, to)
            else -> label(R.string.calendar__spanDailyHint, days.toString(), from, to)
        }
    }
    if (overnight || (continuous && !allDay && s.optInt("endMin") <= s.optInt("startMin"))) return label(R.string.calendar__overnightHint, to)
    return null
}

/* ------------------------------------------------------------- helpers */

private const val ALL_DAY = "allday"
private const val CUSTOM = "custom"
private const val DAY_MIN = 24 * 60
internal val TIME = Regex("^\\d{2}:\\d{2}$")
private val DATE = Regex("^\\d{4}-\\d{2}-\\d{2}$")

internal fun isDate(v: String): Boolean = DATE.matches(v)

/** „9:30" → „09:30"; null when it is no time. */
private fun normalTime(t: String): String? {
    val p = t.trim().split(":")
    if (p.size != 2 || p[1].length != 2) return null
    val h = p[0].toIntOrNull() ?: return null
    val m = p[1].toIntOrNull() ?: return null
    if (h !in 0..23 || m !in 0..59) return null
    return "%02d:%02d".format(Locale.ROOT, h, m)
}

private fun minutesOf(t: String): Int {
    val p = t.split(":")
    return (p.getOrNull(0)?.toIntOrNull() ?: 0) * 60 + (p.getOrNull(1)?.toIntOrNull() ?: 0)
}

private fun hhmm(minutes: Int): String {
    val m = minutes.coerceIn(0, DAY_MIN)
    return "%02d:%02d".format(Locale.ROOT, m / 60, m % 60)
}

/** `dayWindowEndTime`: the Bis of a window — past midnight the next morning's time. */
private fun endOf(start: String, minutes: Int): String {
    val total = minutesOf(start) + maxOf(0, minutes)
    return hhmm(if (total > DAY_MIN) total - DAY_MIN else total)
}

/** `dayWindowMinutes`: the length from a start to a Bis, past midnight when the Bis lies before. */
private fun windowMinutes(start: String, end: String): Int {
    val s = minutesOf(start)
    val e = minutesOf(end)
    return when {
        e > s -> e - s
        e < s -> e + DAY_MIN - s
        else -> 0
    }
}

/** Whole days from [a] to [b] (`YYYY-MM-DD`). */
private fun daysBetween(a: String, b: String): Int {
    var n = 0
    var d = a
    while (d < b && n < 3660) {
        d = DayDates.plus(d, 1)
        n++
    }
    return n
}
