@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.people.ChatFiles
import eu.aregoland.app.people.PeopleList
import eu.aregoland.app.people.PeopleRow
import eu.aregoland.app.people.SharedIn
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * „An wen senden?" (card 10 10.15b, 7428d), the web's `SendToChatDialog`: on
 * top what was shared, then my contacts, the most recent chat first; a tap
 * sends the files into that chat ([ChatFiles]) and opens it. Groups come with
 * their native chats (7377), „In die Wolke legen" with the upload of the
 * native Wolke (7282).
 */

/** More rows than this get the name search on top. */
private const val SEARCH_FROM = 8

/** One file of the share; [late] = one too many, it is not sent. */
class ShareRow(val name: String, val late: Boolean)

/** The dialog with its data; [onSent] hears whose chat the files went into. */
@Composable
fun SendToChatHost(people: PeopleList, shared: SharedIn, onSent: (String) -> Unit, onCancel: () -> Unit) {
    val context = LocalContext.current
    val textName = label(R.string.cloud__sendToChat__sharedTextName)
    val chat = remember(people) { people.chat() }
    val files by produceState<List<ShareRow>?>(null, shared) {
        value = withContext(Dispatchers.IO) {
            if (shared.text != null) listOf(ShareRow(textName, late = false))
            else ChatFiles.of(context.applicationContext, shared.files).mapIndexed { i, f -> ShareRow(f.name, late = i >= SharedIn.MAX_FILES) }
        }
    }
    val targets by produceState<List<PeopleRow>?>(null, people) {
        value = withContext(Dispatchers.Default) {
            val contacts = people.contactIds()
            people.entries().map { PeopleRow.of(it, contacts, null) }
                .filter { it.id in contacts && (it.opensDetail || it.opensShare) }.distinctBy { it.id }
        }
    }
    SendToChatDialog(
        files = files ?: return,
        targets = targets ?: return,
        onPick = { who ->
            chat.files?.let { door ->
                if (shared.text != null) door.send(who.id, who.name, listOf(ChatFiles.Source(textName, "text/plain") { shared.text.toByteArray().inputStream() }))
                else door.sendPicked(context, who.id, who.name, shared.taken)
            }
            onSent(who.id)
        },
        onCancel = onCancel,
    )
}

/** The dialog itself. */
@Composable
fun SendToChatDialog(files: List<ShareRow>, targets: List<PeopleRow>, onPick: (PeopleRow) -> Unit, onCancel: () -> Unit) {
    val c = Aregoland.colors
    val title = label(R.string.cloud__sendToChat__title)
    var query by rememberSaveable { mutableStateOf("") }
    // One tap sends: a second one while the chat opens must not send again.
    var picked by remember { mutableStateOf(false) }
    val shown = remember(targets, query) { query.trim().let { q -> if (q.isEmpty()) targets else targets.filter { it.name.contains(q, ignoreCase = true) } } }
    BasicAlertDialog(onDismissRequest = onCancel, modifier = Modifier.semantics { paneTitle = title }) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp) {
            Column(Modifier.padding(vertical = 20.dp)) {
                Column(Modifier.padding(horizontal = 20.dp)) {
                    Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.semantics { heading() })
                    Text(
                        files.singleOrNull()?.name ?: pluralStringResource(R.plurals.cloud__sendToChat__countFiles, files.size, "${files.size}"),
                        style = MaterialTheme.typography.bodyMedium, color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
                if (files.size > 1) {
                    val spoken = label(R.string.cloud__sendToChat__filesAria)
                    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 120.dp).padding(horizontal = 20.dp, vertical = 8.dp).semantics { contentDescription = spoken }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        // What does not arrive stands first: nobody has to scroll to learn of it.
                        items(files.sortedByDescending { it.late }) { f ->
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Glyph(R.drawable.ic_file_text, contentDescription = null, tint = c.textMuted, size = 16.dp)
                                Column {
                                    Text(f.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    if (f.late) ErrorLine(label(R.string.cloud__sendToChat__failedTooMany))
                                }
                            }
                        }
                    }
                }
                if (targets.size >= SEARCH_FROM) {
                    val word = label(R.string.cloud__sendToChat__search)
                    SearchField(query, { query = it }, placeholder = word, spoken = word, autoFocus = false, modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp))
                }
                val none = if (targets.isEmpty()) R.string.cloud__sendToChat__noTargets else if (shown.isEmpty()) R.string.cloud__sendToChat__noMatch else null
                if (none != null) {
                    Text(label(none), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(20.dp))
                } else {
                    val spoken = label(R.string.cloud__sendToChat__targetsAria)
                    LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth().semantics { contentDescription = spoken }) {
                        items(shown, key = { it.id }) { who ->
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 56.dp)
                                    .clickable(enabled = !picked, role = Role.Button) {
                                        picked = true
                                        onPick(who)
                                    }
                                    .padding(horizontal = 20.dp, vertical = 8.dp),
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(Modifier.size(36.dp).background(c.textMuted.copy(alpha = 0.15f), CircleShape), contentAlignment = Alignment.Center) {
                                    Glyph(R.drawable.ic_user, contentDescription = null, tint = c.textMuted, size = 18.dp)
                                }
                                Text(who.name, style = MaterialTheme.typography.bodyLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                TextButton(onClick = onCancel, modifier = Modifier.align(Alignment.End).padding(end = 12.dp, top = 8.dp)) { Text(label(R.string.common__cancel)) }
            }
        }
    }
}
