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
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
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
 * Not yet here: „Einladen" and who else sees it (4477ur) — so only a list
 * that is the person's alone opens —, and the kind „Einkaufsliste" (4477re).
 */

/** Where the page starts: the stored list [id], or a new one (null). */
data class ListStart(val id: String?)

/** The open page across a configuration change; nothing saved = none open. */
internal val ListStartSaver = listSaver<ListStart?, String?>(
    save = { if (it == null) emptyList() else listOf(it.id) },
    restore = { l -> if (l.isEmpty()) null else ListStart(l[0]) },
)

/** [onSaved] gets the list's id; [onDone] closes without one. */
@Composable
fun AlltagListForm(day: DayView, start: ListStart, onSaved: (String) -> Unit, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    var stored by remember { mutableStateOf(if (start.id == null) "" else null) }
    var gone by remember { mutableStateOf(false) }
    LaunchedEffect(start) {
        val id = start.id ?: return@LaunchedEffect
        stored = withContext(Dispatchers.Default) { runCatching { day.lists.titleOf(id) }.getOrNull() }
        gone = stored == null
    }
    BackHandler { onDone() }
    // The list went meanwhile, or somebody joined it on another device.
    if (gone) LaunchedEffect(Unit) { onDone() }
    stored?.let { ListForm(day, start.id, it, onSaved, onDone, onMenu) }
}

@Composable
private fun ListForm(day: DayView, id: String?, stored: String, onSaved: (String) -> Unit, onDone: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    var title by rememberSaveable { mutableStateOf(stored) }
    var asking by rememberSaveable { mutableStateOf(false) }
    var writing by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    var focused by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        // A new list starts with the keyboard at its name.
        if (id == null && !focused) runCatching { focus.requestFocus() }
        focused = true
    }
    BackHandler(enabled = asking) { asking = false }

    fun save() {
        val said = title.trim()
        if (said.isEmpty() || writing) return
        writing = true
        scope.launch {
            val saved = withContext(Dispatchers.Default) { runCatching { day.lists.save(id, said) }.getOrNull() }
            if (saved != null) onSaved(saved) else onDone()
        }
    }

    fun remove() {
        if (id == null || writing) return
        writing = true
        scope.launch {
            withContext(Dispatchers.Default) { runCatching { day.lists.remove(id) } }
            onDone()
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(label(if (id == null) R.string.day__listNew else R.string.day__listEdit)) },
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
                        Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (asking) {
                                PageDeleteQuestion(
                                    question = label(R.string.day__listDeleteTitle, title.trim().ifEmpty { stored }),
                                    final = label(R.string.day__listDeleteFinal),
                                    onCancel = { asking = false },
                                    onConfirm = ::remove,
                                )
                            } else {
                                if (id != null) {
                                    OutlinedButton(
                                        onClick = { asking = true },
                                        modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp),
                                        colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                    ) {
                                        Glyph(R.drawable.ic_trash_2, null, tint = colors.danger, size = 16.dp)
                                        Text(" " + label(R.string.day__editorDelete))
                                    }
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    OutlinedButton(onClick = onDone, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                        Text(label(R.string.day__editorCancel))
                                    }
                                    Button(onClick = ::save, enabled = title.isNotBlank(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                        Text(label(R.string.day__editorSave), fontWeight = FontWeight.Bold)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text(label(R.string.day__editorTitle)) },
                    placeholder = { Text(label(R.string.day__listPlaceholder)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { save() }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus),
                )
            }
        }
    }
}
