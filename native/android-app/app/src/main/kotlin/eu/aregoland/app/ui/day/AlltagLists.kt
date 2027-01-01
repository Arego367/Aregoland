package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayList
import eu.aregoland.app.day.DayPaint
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.DayWithdrawn
import eu.aregoland.app.day.HouseTaskRow
import eu.aregoland.app.day.ListEntry
import eu.aregoland.app.day.ListMember
import eu.aregoland.app.day.MemberState
import eu.aregoland.app.day.NoTick
import eu.aregoland.app.day.ShoppingCard
import eu.aregoland.app.day.WithdrawnLine
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.keepInView
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AccentTone
import kotlinx.coroutines.launch

/*
 * The card „Listen" of „Tag" (card 5 5.37, 5.50; cover 4477rl): each list under the other with its name, „X offen · Y insgesamt", its
 * members and all its entries — ticked ones stay, struck through —, the
 * sub-entries indented below theirs, and „Blockierte Aufgaben" folded.
 *
 * The box of an own entry ticks, a counted one has its counter, a long press
 * on the entry puts it off (4477qy), a tap on its text opens its page
 * (4477qz).
 *
 * A list has the pencil at its name (its page, `AlltagListForm.kt`) and „+
 * Eintrag" below its entries, which writes in place, a shared one too
 * (4477vg); „Neue Liste" stands at the foot of the card (4477ra).
 *
 * A shared entry is ticked and put off as an own one (4477uq), one its creator
 * confirms is reported (4477rc). House tasks this device put into a list
 * stand below its entries (4477rd, AlltagHouse.kt). At the foot of a shared
 * list stands its small chat (4477vq, AlltagListChat.kt). The shopping
 * list stands above them (4477zj, AlltagShopping.kt).
 */

@Composable
internal fun ListsCard(
    lists: List<DayList>, shopping: ShoppingCard?, houseTasks: Map<String, List<HouseTaskRow>>, withdrawn: DayWithdrawn, open: Boolean, folds: Map<String, Boolean>, onFold: (String, Boolean) -> Unit, paint: DayPaint, acts: TaskActs,
) {
    val colors = Aregoland.colors
    val count = lists.size + if (shopping == null) 0 else 1
    FoldCard(
        title = label(R.string.day__listsTitle),
        glyph = R.drawable.ic_list_checks,
        tone = AccentTone.AMBER,
        open = open,
        onToggle = { onFold(CARD_LISTS, !open) },
    ) {
        Column(Modifier.fillMaxWidth()) {
            if (count == 0 && withdrawn.lists.isEmpty()) Column(Modifier.padding(8.dp)) { Hint(label(R.string.day__listsEmpty)) }
            shopping?.let { ShoppingBlock(it, acts.shopping) }
            lists.forEachIndexed { i, list ->
                key(list.id) {
                    if (i > 0 || shopping != null) HorizontalDivider(color = colors.line)
                    ListBlock(list, houseTasks[list.id].orEmpty(), withdrawn.inLists[list.id].orEmpty(), folds, onFold, paint, acts)
                }
            }
            withdrawn.lists.forEachIndexed { i, w ->
                key("withdrawn:${w.id}") {
                    if (i > 0 || count > 0) HorizontalDivider(color = colors.line)
                    WithdrawnListHead(w, acts.onResendWithdrawal)
                }
            }
            Column(Modifier.padding(8.dp)) { AddRow(label(R.string.day__listNew)) { acts.onList(null) } }
        }
    }
}

@Composable
private fun ListBlock(
    list: DayList, houseTasks: List<HouseTaskRow>, withdrawn: List<WithdrawnLine>, folds: Map<String, Boolean>, onFold: (String, Boolean) -> Unit, paint: DayPaint, acts: TaskActs,
) {
    val colors = Aregoland.colors
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SignLine(
                R.drawable.ic_list_checks, 18.sp, MaterialTheme.typography.bodyMedium, colors.warning, 8.dp,
                Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 10.dp).semantics(mergeDescendants = true) { heading() },
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        list.title,
                        style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Small(label(R.string.day__bubbleCount, (list.open + houseTasks.size).toString(), (list.total + houseTasks.size).toString()))
                }
            }
            if (list.opens) {
                IconButton(onClick = { acts.onList(list.id) }) {
                    Glyph(R.drawable.ic_pencil, "${label(R.string.day__bubbleEdit)}: ${list.title}", tint = colors.textMuted, size = 16.dp)
                }
            }
        }
        if (list.members.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 8.dp).semantics(mergeDescendants = true) {},
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Faces(list.members, withState = false)
                list.invitedBy?.let { InvitedBy(it) }
            }
        }
        if (list.sending?.failed == true) {
            Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) { NotDeliveredLine(list.sending, list.title, acts.onResend) }
        }
        list.withdrawn?.let {
            Box(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) { WithdrawnList(it, list.title, acts.onKeepList, acts.onDeleteList) }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (list.entries.isEmpty() && list.blocked.isEmpty() && withdrawn.isEmpty() && houseTasks.isEmpty()) Hint(label(R.string.day__bubbleEmpty))
            list.entries.forEach { e ->
                key(e.id) {
                    EntryRow(e, paint, acts, nested = false)
                    EntrySign(e, acts)
                    if (e.reports.isNotEmpty()) Column(Modifier.padding(start = 56.dp, end = 8.dp)) { ReportRows(e.reports) { acts.onCheck(e.id, it) } }
                    e.withdrawn?.let {
                        Box(Modifier.padding(start = 56.dp, end = 8.dp)) { WithdrawnTask(it, e.title, acts.onKeepTask, acts.onDeleteTask) }
                    }
                    e.subs.forEach { sub ->
                        key(sub.id) {
                            EntryRow(sub, paint, acts, nested = true)
                            EntrySign(sub, acts)
                        }
                    }
                }
            }
            houseTasks.forEach { key(it.key) { HouseTaskCard(it, null, paint, acts.house) } }
            withdrawn.forEach { key("withdrawn:${it.id}") { WithdrawnTaskRow(it, paint, acts.onResendWithdrawal) } }
            if (list.adds) NewEntry(acts.day, list.entries.map { it.id to it.subs.size }) { title -> acts.onAddEntry(list.id, title) }
        }
        if (list.blocked.isNotEmpty()) {
            val fold = "$CARD_LISTS.${list.id}.blocked"
            val shown = folds[fold] == true
            InlineFold(
                label(R.string.day__bubbleBlockedTitle), label(R.string.day__bubbleBlockedCountHint, list.blocked.size.toString()),
                R.drawable.ic_eye, shown, { onFold(fold, !shown) },
            ) { list.blocked.forEach { BlockedRow(it, acts.onOpen) } }
        }
        list.chat?.let { ListChatPart(list.id, it, acts) }
    }
}

/** The X of my own shared entry, below its text. */
@Composable
private fun EntrySign(e: ListEntry, acts: TaskActs) {
    if (e.sending?.failed == true) Box(Modifier.padding(start = 56.dp, end = 8.dp)) { NotDeliveredLine(e.sending, e.title, acts.onResend) }
}

/**
 * „+ Eintrag": a tap turns it into a field; „Fertig" or leaving the field adds
 * what was typed, an empty one adds nothing. It closes once the entry is
 * stored; a refused one stays with its text, and the line below says why.
 */
@Composable
private fun NewEntry(day: DayView, above: Any, onAdd: suspend (String) -> Boolean) {
    var adding by rememberSaveable { mutableStateOf(false) }
    var draft by rememberSaveable { mutableStateOf("") }
    if (!adding) {
        TextButton(onClick = { adding = true }, modifier = Modifier.heightIn(min = 48.dp)) {
            Glyph(R.drawable.ic_plus, contentDescription = null, size = 14.dp)
            Text(" " + label(R.string.day__addItem))
        }
        return
    }
    val focus = remember { FocusRequester() }
    var had by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    var writing by remember { mutableStateOf(false) }
    fun close() {
        draft = ""
        adding = false
    }
    fun submit() {
        if (writing) return
        val said = draft.trim().ifEmpty { return close() }
        writing = true
        refusal.clear()
        scope.launch {
            if (onAdd(said)) return@launch close()
            writing = false
            refusal.tell(day)
        }
    }
    BackHandler { close() }
    val name = label(R.string.day__itemPlaceholder)
    Column(Modifier.fillMaxWidth().keepInView(above).padding(horizontal = 8.dp)) {
        OutlinedTextField(
            value = draft,
            onValueChange = { draft = it },
            placeholder = { FieldHint(name) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
            modifier = Modifier.fillMaxWidth().focusRequester(focus)
                .onFocusChanged {
                    if (had && !it.isFocused && adding) submit()
                    had = it.isFocused
                }
                .semantics { contentDescription = name },
        )
        RefusalLine(refusal, button = false)
    }
}

/** `ItemRow`: the box as it stands, the title with its marks, put off until, and how far the others are. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EntryRow(entry: ListEntry, paint: DayPaint, acts: TaskActs, nested: Boolean) {
    val colors = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().then(if (entry.acts && !entry.opens) putOffPress(entry.id, acts.onPutOff) else Modifier)
            .padding(start = if (nested) 32.dp else 8.dp, end = 8.dp).semantics(mergeDescendants = true) {},
    ) {
        if (nested) {
            // Level with the tick box it stands before.
            Box(Modifier.height(48.dp), contentAlignment = Alignment.Center) { Glyph(R.drawable.ic_corner_down_right, null, tint = colors.textMuted, size = glyphSize(12.sp)) }
        } else if (entry.color != null) {
            Box(Modifier.padding(top = 12.dp).width(4.dp).height(24.dp).background(paintOf(paint, entry.color), CircleShape))
        }
        TickBox(entry) { acts.onTick(entry.id) }
        if (entry.acts && entry.count > 0) TapCounter(entry.count, { acts.onMore(entry.id) }, { acts.onLess(entry.id) })
        Column(
            Modifier.weight(1f).then(entryTap(entry, acts)).heightIn(min = 48.dp).padding(vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    entry.title,
                    modifier = Modifier.weight(1f, fill = false),
                    style = MaterialTheme.typography.bodyMedium.copy(textDecoration = if (entry.done) TextDecoration.LineThrough else null),
                    color = if (entry.done || nested) colors.textMuted else colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (entry.series) Glyph(R.drawable.ic_repeat, label(R.string.day__taskRecurring), tint = colors.accent, size = glyphSize(12.sp))
                if (entry.reminder) Glyph(R.drawable.ic_alarm_clock, label(R.string.day__taskHasReminder), tint = colors.warning, size = glyphSize(12.sp))
                if (entry.count > 0 && !entry.acts) {
                    val times = label(R.string.day__multiTapCount, entry.count.toString())
                    val spoken = "${label(R.string.day__multiTapCountName)}: $times"
                    Pill(times, null, colors.accent, colors.accentSoft, Modifier.clearAndSetSemantics { contentDescription = spoken })
                }
            }
            if (entry.block != null || entry.pending || entry.isNew) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    entry.block?.let { BlockPill(it, paint) }
                    if (entry.pending) Pill(label(R.string.day__approvalPendingPill), R.drawable.ic_clock_3, colors.warning, colors.warningSoft)
                    if (entry.isNew) Pill(label(R.string.day__newForYou), R.drawable.ic_sparkles, colors.iconCyan, colors.iconCyanSoft)
                }
            }
            entry.until?.let {
                Text(
                    label(R.string.day__snoozedUntil, dateText(it, "yMd", appFormatLocale())),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.warning,
                )
            }
            if (entry.members.isNotEmpty()) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    Faces(entry.members, withState = true)
                    Small(label(R.string.day__memberProgress, entry.members.count { it.state == MemberState.DONE }.toString(), entry.members.size.toString()))
                    entry.invitedBy?.let { InvitedBy(it) }
                }
            }
        }
    }
}

/** The text of an entry: a tap opens its page, a long press puts it off (when it is the person's to act on). */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun entryTap(entry: ListEntry, acts: TaskActs): Modifier = if (!entry.opens) {
    Modifier
} else {
    Modifier.combinedClickable(
        role = Role.Button,
        onClickLabel = label(R.string.day__taskOpenEditor),
        onLongClickLabel = if (entry.acts) label(R.string.day__cardSnooze) else null,
        onLongClick = if (entry.acts) ({ acts.onPutOff(entry.id) }) else null,
        onClick = { acts.onOpen(entry.id) },
    )
}

/** A long press on an own entry (`AppContextMenu`): „Verschieben"; TalkBack offers it by name. */
@Composable
private fun putOffPress(id: String, onPutOff: (String) -> Unit): Modifier {
    val name = label(R.string.day__cardSnooze)
    val act by rememberUpdatedState(onPutOff)
    return Modifier
        .pointerInput(id) { detectTapGestures(onLongPress = { act(id) }) }
        .semantics {
            onLongClick(name) {
                act(id)
                true
            }
        }
}

/** The place of the box: 48 dp to tap when the entry is the person's to tick, else only to look at. */
@Composable
private fun TickBox(entry: ListEntry, onTick: () -> Unit) {
    val spoken = label(if (entry.pending && !entry.done) R.string.day__approvalWithdraw else if (entry.done) R.string.day__taskUncheck else R.string.day__taskCheck)
    val tap = if (entry.acts) {
        Modifier.toggleable(value = entry.done, role = Role.Checkbox) { onTick() }.semantics { contentDescription = "${entry.title}: $spoken" }
    } else {
        Modifier
    }
    Box(Modifier.size(48.dp).then(tap), contentAlignment = Alignment.Center) { StateBox(entry, if (entry.acts) Modifier.clearAndSetSemantics {} else Modifier) }
}

/** The box of an entry as it stands: ticked, reported, open — or why it is not the person's to tick. */
@Composable
private fun StateBox(entry: ListEntry, modifier: Modifier) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(4.dp)
    val state = label(if (entry.done) R.string.day__memberStatusDone else R.string.day__memberStatusOpen)
    val spoken = when (entry.noTick) {
        NoTick.VIEW_ONLY -> "${label(R.string.day__taskViewOnly)}, $state"
        NoTick.ONLY_SET -> "${label(R.string.day__taskAssignedByMe)}, $state"
        null -> state
    }
    val waits = entry.pending && !entry.done
    val ground = if (entry.done) Modifier.background(colors.accent, shape) else Modifier.border(2.dp, if (waits) colors.warning else colors.line, shape)
    Box(modifier.size(16.dp).then(ground).clearAndSetSemantics { contentDescription = spoken }, contentAlignment = Alignment.Center) {
        when {
            entry.done -> Glyph(R.drawable.ic_check, null, tint = colors.accentFg, size = 10.dp)
            entry.noTick != null -> Glyph(R.drawable.ic_corner_down_right, null, tint = colors.textMuted, size = 9.dp)
            waits -> Glyph(R.drawable.ic_clock_3, null, tint = colors.warning, size = 10.dp)
        }
    }
}

/** The members as initials, five at most (`MemberRow`, `ListMemberStrip`); [withState] marks who is done or put it off. */
@Composable
private fun Faces(members: List<ListMember>, withState: Boolean) {
    val colors = Aregoland.colors
    Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
        members.take(FACES).forEach { m ->
            val state = when (m.state) {
                MemberState.DONE -> label(R.string.day__memberStatusDone)
                MemberState.SNOOZED -> label(R.string.day__memberStatusSnoozed)
                MemberState.OPEN -> label(R.string.day__memberStatusOpen)
            }
            val spoken = if (withState) "${m.name}: $state" else m.name
            Box(Modifier.size(24.dp).clearAndSetSemantics { contentDescription = spoken }) {
                Face(initialOf(m.name), m.mine, 22.dp)
                if (withState && m.state != MemberState.OPEN) {
                    val done = m.state == MemberState.DONE
                    Box(
                        Modifier.align(Alignment.BottomEnd).size(12.dp).background(if (done) colors.accent else colors.warningSoft, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Glyph(if (done) R.drawable.ic_check else R.drawable.ic_alarm_clock, null, tint = if (done) colors.accentFg else colors.warning, size = 8.dp) }
                }
            }
        }
        if (members.size > FACES) Face("+${members.size - FACES}", false, 22.dp)
    }
}

/** The first character of a name, „?" without one. */
internal fun initialOf(name: String): String = name.trim().let { if (it.isEmpty()) "?" else it.substring(0, it.offsetByCodePoints(0, 1)).uppercase() }

@Composable
internal fun Face(text: String, mine: Boolean, size: Dp) {
    val colors = Aregoland.colors
    Box(
        Modifier.size(size).background(if (mine) colors.accent else colors.surface2, CircleShape).border(1.dp, colors.line, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold), color = if (mine) colors.accentFg else colors.textMuted, maxLines = 1)
    }
}

@Composable
private fun InvitedBy(name: String) {
    Text(
        label(R.string.day__memberInvitedBy, name),
        style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic),
        color = Aregoland.colors.textMuted,
    )
}

internal const val CARD_LISTS = "lists"
private const val FACES = 5
