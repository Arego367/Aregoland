package eu.aregoland.app.ui.day

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButtonDefaults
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ListChat
import eu.aregoland.app.day.ListComment
import eu.aregoland.app.ui.FieldHint
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.keepInView
import eu.aregoland.app.ui.people.clockText
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.launch

/*
 * The small chat at the foot of a shared list (card 5 5.51, the web's
 * `MiniChat`, cover 4477vq): how many comments, „Im Chat öffnen", the newest
 * three in one line each and the field for a new one. With several other
 * people only the hint.
 */
@Composable
internal fun ListChatPart(list: String, chat: ListChat, acts: TaskActs) {
    val colors = Aregoland.colors
    val peer = chat.peer
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = colors.line)
        if (peer == null) {
            SignLine(R.drawable.ic_users_round, 14.sp, MaterialTheme.typography.bodySmall, colors.textMuted, 8.dp, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                Small(label(R.string.day__miniChatGroupPending))
            }
            return@Column
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SignLine(R.drawable.ic_message_square, 14.sp, MaterialTheme.typography.bodySmall, colors.textMuted, 8.dp, Modifier.weight(1f)) {
                Text(
                    if (chat.count == 0) label(R.string.day__miniChatHeader_zero) else pluralStringResource(R.plurals.day__miniChatHeader, chat.count, chat.count.toString()),
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textMuted,
                )
            }
            if (chat.count > 0) {
                TextButton(onClick = { acts.onChat(peer) }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_external_link, null, tint = colors.accent, size = 12.dp)
                    Text(" " + label(R.string.day__miniChatOpen), style = MaterialTheme.typography.labelMedium)
                }
            }
        }
        if (chat.last.isEmpty()) {
            Text(
                label(R.string.day__miniChatEmpty),
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                style = MaterialTheme.typography.bodySmall.copy(fontStyle = FontStyle.Italic),
                color = colors.textMuted,
            )
        }
        chat.last.forEach { key(it.id) { CommentRow(it, lit = it.id == acts.lit) } }
        CommentField(acts.day, chat.last.map { it.id }) { text -> acts.onComment(list, text) }
    }
}

/** Who, what in one line, and when; [lit] = the way from the chat led here (4477ye): it comes into view and carries the tint. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CommentRow(c: ListComment, lit: Boolean) {
    val requester = remember { BringIntoViewRequester() }
    val room = with(LocalDensity.current) { 160.dp.toPx() }
    LaunchedEffect(lit) {
        if (!lit) return@LaunchedEffect
        // The next frame: only then does the row have its place.
        withFrameNanos {}
        // With room around it, so its list stands there with it.
        requester.bringIntoView(Rect(0f, -room, 1f, room))
    }
    val colors = Aregoland.colors
    val author = c.author.trim().ifEmpty { if (c.mine) label(R.string.day__miniChatYou) else "" }
    val clock = clockText(c.clock)
    val spoken = "$author: ${c.text}, $clock"
    Row(
        Modifier.fillMaxWidth().bringIntoViewRequester(requester).padding(horizontal = 8.dp)
            .background(if (lit) colors.iconCyanSoft else Color.Transparent, RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 4.dp).clearAndSetSemantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Face(initialOf(author), c.mine, 22.dp)
        Text(c.text, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(clock, style = MaterialTheme.typography.labelSmall, color = colors.textMuted)
    }
}

/** The field empties at once; what could not be stored comes back into it, and the line below says why. */
@Composable
private fun CommentField(day: DayView, above: List<String>, onSend: suspend (String) -> Boolean) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    var draft by rememberSaveable { mutableStateOf("") }
    fun submit() {
        val said = draft.trim()
        if (said.isEmpty()) return
        draft = ""
        refusal.clear()
        scope.launch {
            if (onSend(said)) return@launch
            if (draft.isEmpty()) draft = said
            refusal.tell(day)
        }
    }
    val name = label(R.string.day__miniChatPlaceholder)
    Column(Modifier.fillMaxWidth().keepInView(above).padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                placeholder = { FieldHint(name) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { submit() }),
                modifier = Modifier.weight(1f).semantics { contentDescription = name },
            )
            FilledIconButton(
                onClick = { submit() },
                enabled = draft.isNotBlank(),
                modifier = Modifier.size(48.dp),
                colors = IconButtonDefaults.filledIconButtonColors(containerColor = colors.accent, contentColor = colors.accentFg),
            ) { Glyph(R.drawable.ic_send, label(R.string.day__miniChatSend), modifier = Modifier.mirrorInRtl(), size = 16.dp) }
        }
        RefusalLine(refusal, button = false)
    }
}
