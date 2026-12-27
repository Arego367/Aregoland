@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.text.KeyboardActions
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.InvitePeople
import eu.aregoland.app.day.ListEditing
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.help.HelpChapterPage
import eu.aregoland.app.ui.help.HelpLink
import eu.aregoland.app.ui.help.MANUAL_DAY
import eu.aregoland.app.ui.people.FoldCard
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Neue Liste" / „Liste bearbeiten" (card 5 5.39, 5.46, `TaskListEditorModal`),
 * native 4477ra: the title, „Abbrechen" and „Speichern"; a stored list has
 * „Löschen", asked twice — its entries stay as tasks of their own. It opens
 * from the card „Listen" and, for a new list, from beside the list field of
 * the task page.
 *
 * „Einladen" (4477vg, 1108d, 5.66) is a fold: closed it names who is in, open
 * it has one row per person from the contacts and „Ich mache selbst mit".
 * Somebody else's list opens to look at, with „Löschen" only.
 *
 * On a list made in a Kreis group who of it is not invited can be ticked to
 * see it (4115t, 4477vv).
 *
 * A new list from the card „Listen" asks for its „Art" first (3300b, 4477zk):
 * „Einkaufsliste" makes no list but puts the one shopping list under „Listen".
 */

/** Where the page starts: the stored list [id], or a new one (null). */
data class ListStart(val id: String?)

/** The open page across a configuration change; nothing saved = none open. */
internal val ListStartSaver = listSaver<ListStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.id) },
    restore = { l -> if (l.isEmpty()) null else ListStart(l[0]) },
)

/** What the page reads before it opens; [of] null = a new list. */
private class ListRead(val of: ListEditing?, val people: InvitePeople, val group: InvitePeople? = null, val shopping: Boolean = false) {
    /** The group's people who are not among [people]. */
    fun left(people: List<String>): List<InvitePeople.Row> = group?.rows.orEmpty().filter { row -> people.none { this.people.same(it, row.id) } }
}

/** [onSaved] gets the list's id; [onDone] closes without one; [onShopping] makes the shopping list — without it a new list asks for no „Art". */
@Composable
fun AlltagListForm(day: DayView, start: ListStart, onSaved: (String) -> Unit, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit, onShopping: (() -> Unit)? = null) {
    var read by remember { mutableStateOf<ListRead?>(null) }
    var gone by remember { mutableStateOf(false) }
    LaunchedEffect(start) {
        val r = withContext(Dispatchers.Default) {
            runCatching {
                val people = day.invitePeople()
                if (start.id == null) ListRead(null, people, shopping = onShopping != null && day.shopping.exists()) else day.lists.editing(start.id)?.let { ListRead(it, people, it.group?.let { g -> day.groupPlace(g, people).people }) }
            }.getOrNull()
        }
        read = r
        gone = r == null
    }
    BackHandler { onDone() }
    // The list went meanwhile, or its creator withdrew it.
    if (gone) LaunchedEffect(Unit) { onDone() }
    read?.let { ListForm(day, start.id, it, onSaved, onDone, onMenu, onShopping.takeIf { start.id == null }) }
}

@Composable
private fun ListForm(day: DayView, id: String?, r: ListRead, onSaved: (String) -> Unit, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit, onShopping: (() -> Unit)?) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    val stored = r.of?.title.orEmpty()
    val locked = r.of?.locked == true
    var title by rememberSaveable { mutableStateOf(stored) }
    // Without me; one id per person as stored, a picked one by its row's id.
    var people by rememberSaveable(stateSaver = PickedSaver) { mutableStateOf(r.of?.people?.keys.orEmpty().toList()) }
    var withMe by rememberSaveable { mutableStateOf(r.of?.withMe ?: true) }
    var viewers by rememberSaveable(stateSaver = PickedSaver) { mutableStateOf(r.of?.viewers.orEmpty()) }
    var inviting by rememberSaveable { mutableStateOf(false) }
    var asking by rememberSaveable { mutableStateOf(false) }
    // „Art": the shopping list instead of a list of my own.
    var shop by rememberSaveable { mutableStateOf(false) }
    // „Mehr zu Listen": the manual stands in front.
    var helping by rememberSaveable { mutableStateOf(false) }
    val scroll = rememberScrollState()
    val refusal = rememberRefusal(day)
    var writing by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    var focused by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        // A new list starts with the keyboard at its name.
        if (id == null && !focused) runCatching { focus.requestFocus() }
        focused = true
    }
    fun ask(open: Boolean) {
        asking = open
        refusal.clear()
    }
    BackHandler(enabled = asking) { ask(false) }

    fun save() {
        val said = title.trim()
        if (said.isEmpty() || writing || locked) return
        writing = true
        val chosen = people
        val takesPart = withMe
        val names = r.people.rows.associate { it.id to it.snapshot }
        val seen = if (r.group == null) null else r.left(people).map { it.id }.filter { row -> viewers.any { r.people.same(it, row) } }
        scope.launch {
            val done = withContext(Dispatchers.Default) { runCatching { day.lists.save(id, said, chosen, takesPart, names, seen) } }
            if (done.isFailure) {
                writing = false
                return@launch refusal.tell(day)
            }
            val saved = done.getOrNull()
            if (saved != null) onSaved(saved) else onDone()
        }
    }

    fun remove() {
        if (id == null || writing) return
        writing = true
        scope.launch {
            val done = withContext(Dispatchers.Default) { runCatching { day.lists.remove(id) } }
            if (done.isSuccess) return@launch onDone()
            writing = false
            refusal.tell(day)
        }
    }

    if (helping) {
        HelpChapterPage(MANUAL_DAY, TASKS_SECTION, onBack = { helping = false }, onMenu = onMenu)
        return
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(if (id == null) R.string.day__listNew else R.string.day__listEdit)) },
                navigationIcon = {
                    IconButton(onClick = onDone) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            Surface(color = colors.surface) {
                Column {
                    HorizontalDivider(color = colors.line)
                    Box(Modifier.fillMaxWidth().imePadding().padding(16.dp), contentAlignment = Alignment.Center) {
                        Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (asking) {
                                    PageDeleteQuestion(
                                        question = label(R.string.day__listDeleteTitle, title.trim().ifEmpty { stored }),
                                        final = label(R.string.day__listDeleteFinal),
                                        refusal = refusal,
                                        onCancel = { ask(false) },
                                        onConfirm = ::remove,
                                    ) { if (!locked && r.of?.people.orEmpty().isNotEmpty()) Small(label(R.string.day__editorListDeleteSharedHint)) }
                                } else {
                                    if (id != null) {
                                        OutlinedButton(
                                            onClick = { ask(true) },
                                            modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                            colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                        ) {
                                            Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                            Text(" " + label(R.string.day__editorDelete))
                                        }
                                    }
                                    // Somebody else's list has no button that only closes (0.1.8).
                                    if (!locked) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        OutlinedButton(onClick = onDone, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                            Text(label(R.string.day__editorCancel))
                                        }
                                        Button(
                                            onClick = { if (shop) onShopping?.invoke() else save() },
                                            enabled = if (shop) !r.shopping else title.isNotBlank(),
                                            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                                        ) {
                                            Text(label(if (shop) R.string.day__listKindShopCreate else R.string.day__editorSave), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                                        }
                                    }
                                }
                            }
                            if (!asking) RefusalLine(refusal)
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(scroll), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (locked) LockedLine(label(if (r.of?.viewOnly == true) R.string.day__editorListViewerHint else R.string.day__editorListReadOnlyHint))
                if (onShopping != null) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(label(R.string.day__listKind), style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium), color = colors.text)
                        EvenSegments(listOf(R.string.day__listKindList, R.string.day__listKindShop), if (shop) 1 else 0) { shop = it == 1 }
                        if (shop && r.shopping) Small(label(R.string.day__listKindShopExists))
                    }
                }
                if (!shop) OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text(label(R.string.day__editorTitle)) },
                    placeholder = { Text(label(R.string.day__listPlaceholder)) },
                    singleLine = true,
                    readOnly = locked,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { save() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
                if (r.people.rows.isNotEmpty() && !shop) {
                    InvitePart(day, id, r, people, { people = it }, withMe, { withMe = it }, locked, inviting) { inviting = !inviting }
                }
                val left = if (locked) emptyList() else r.left(people)
                if (left.isNotEmpty()) ViewersPart(left, left.map { it.id }.filter { row -> viewers.any { r.people.same(it, row) } }) { viewers = it }
                HelpLink(label(R.string.day__listHelpMore)) { helping = true }
            }
        }
    }
}

/**
 * „Einladen": the rows decide for everybody who is a contact; a member who is
 * none any more has no row and stays (as `setFromPicker` keeps them).
 */
@Composable
private fun InvitePart(
    day: DayView, id: String?, r: ListRead, people: List<String>, onPeople: (List<String>) -> Unit,
    withMe: Boolean, onWithMe: (Boolean) -> Unit, locked: Boolean, open: Boolean, onToggle: () -> Unit,
) {
    val colors = Aregoland.colors
    val rows = r.people.rows
    val picked = rows.filter { row -> people.any { r.people.same(it, row.id) } }.map { it.id }
    val names = people.map { id -> rows.firstOrNull { r.people.same(it.id, id) }?.label ?: r.of?.people?.get(id).orEmpty() }.filter { it.isNotEmpty() }.distinct()
    FoldCard(
        title = label(R.string.day__editorAddMembers),
        subtitle = names.joinToString(", ").ifEmpty { null },
        glyph = R.drawable.ic_user_plus,
        tone = colors.accent to colors.accentSoft,
        open = open,
        onToggle = onToggle,
    ) {
        Column(Modifier.fillMaxWidth()) {
            if (id != null && !locked) Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { TaskSendingLine(day, true, id) }
            PersonPicks(
                rows.map { PersonRow(it.id, it.label, it.label) }, picked,
                label(R.string.day__editorListMembersChosen, picked.size.toString(), rows.size.toString()), requireOne = false, enabled = !locked,
            ) { next ->
                var out = people.filter { x -> picked.none { it !in next && r.people.same(it, x) } }
                for (id in next) if (id !in picked) out = day.togglePerson(out, id, r.people)
                onPeople(out)
            }
            Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
                if (locked) LockedLine(label(R.string.day__editorMembersReadOnly))
                if (!locked && people.isNotEmpty()) SwitchLine(label(R.string.day__editorIncludeSelf), null, withMe, onWithMe)
            }
        }
    }
}

/** „Wer darf die Liste außerdem sehen?" (4115t): the group's people who are not invited; the ticked ones see it, view only. */
@Composable
private fun ViewersPart(rows: List<InvitePeople.Row>, picked: List<String>, onChange: (List<String>) -> Unit) {
    val colors = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label(R.string.calendar__form__cardVisibility), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        Text(label(R.string.day__listViewersTitle), style = MaterialTheme.typography.bodyMedium, color = colors.text)
        PersonPicks(
            rows.map { PersonRow(it.id, it.label, it.label) }, picked,
            if (picked.isEmpty()) label(R.string.day__viewersNone) else label(R.string.calendar__form__countOf, picked.size.toString(), rows.size.toString()),
            requireOne = false, enabled = true, onChange,
        )
    }
}

/** Why the page takes nothing, with a lock before it. */
@Composable
internal fun LockedLine(text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Glyph(R.drawable.ic_lock, null, tint = Aregoland.colors.textMuted, size = 16.dp)
        Small(text)
    }
}
