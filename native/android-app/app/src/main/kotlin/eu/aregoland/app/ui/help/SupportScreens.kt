package eu.aregoland.app.ui.help

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.help.SupportTickets.Status
import eu.aregoland.app.help.SupportTickets.Ticket
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Meine Anliegen" (card 2 2.3.9, cover 6097c) — the web's SupportRequestRow,
 * SupportRequestsTab and SupportThreadTab through the Native-Bausteine
 * mapping. What a request is and where it stands is the core's
 * (SupportTickets); the screens only draw it.
 *
 * Not yet native here: the follow-up in the same request („Nein, nachfragen"
 * opens a new request until 6097d builds the field), the arrival notice after
 * a send (6097d) and the answer's way into the manual (6097g).
 */

/** How many requests the menu lists before „Alle Anliegen (n)". */
private const val MENU_REQUESTS = 2

/** The list as it stands now, read again whenever the model says it changed. */
@Composable
internal fun rememberTickets(model: SupportTickets): List<Ticket> {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(model) {
        val stop = model.subscribe { tick++ }
        onDispose { stop() }
    }
    return remember(model, tick) { runCatching { model.list() }.getOrDefault(emptyList()) }
}

/** A time as the thread and the list say it („heute 09:12", else day, month and time). */
@Composable
internal fun whenText(ms: Long): String {
    val locale = LocalConfiguration.current.locales[0]
    val todayPattern = label(R.string.help__supportToday, "\u0000")
    return SupportTickets.whenText(ms, locale, { time -> todayPattern.replace("\u0000", time) })
}

/** „Wartet auf Antwort · seit …", „Beantwortet · …" or „Erledigt · …". */
@Composable
private fun statusLine(model: SupportTickets, t: Ticket): String = when (model.status(t)) {
    Status.DONE -> label(R.string.help__requestDoneAt, whenText(t.doneAt ?: 0))
    Status.ANSWERED -> label(R.string.help__requestAnsweredAt, whenText(model.latest(t)?.answeredAt ?: 0))
    Status.WAITING -> model.waitingSince(t)?.let { label(R.string.help__requestWaitingSince, whenText(it)) } ?: label(R.string.help__requestWaiting)
}

/** The 0.1.3 dot of a new answer, named for the screen reader by its word. */
@Composable
private fun UnreadDot(show: Boolean) {
    val word = label(R.string.help__requestUnread)
    Box(Modifier.size(12.dp), contentAlignment = Alignment.Center) {
        if (show) Box(Modifier.size(10.dp).background(Aregoland.colors.accent, CircleShape).semantics { stateDescription = word })
    }
}

/** One request in a list (SupportRequestRow): the dot, the title, where it stands. */
@Composable
internal fun RequestRow(model: SupportTickets, t: Ticket, onOpen: () -> Unit) {
    val c = Aregoland.colors
    ListItem(
        headlineContent = {
            Text(model.title(t) ?: label(R.string.help__supportWindowAskedElsewhere), fontWeight = if (t.unread) FontWeight.SemiBold else FontWeight.Normal, maxLines = 2)
        },
        supportingContent = { Text(statusLine(model, t), color = c.textMuted) },
        leadingContent = { UnreadDot(t.unread) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen),
    )
}

/** „Meine Anliegen" on the menu — only when this device holds a request: the newest two, then „Alle Anliegen (n)". */
@Composable
internal fun MyRequestsGroup(model: SupportTickets, onOpen: (String) -> Unit, onAll: () -> Unit) {
    val tickets = rememberTickets(model)
    if (tickets.isEmpty()) return
    val c = Aregoland.colors
    MenuGroup(R.string.help__myRequests) {
        for (t in tickets.take(MENU_REQUESTS)) RequestRow(model, t) { onOpen(t.id) }
        if (tickets.size > MENU_REQUESTS) {
            val restUnread = remember(tickets) { model.unread(tickets.drop(MENU_REQUESTS)) > 0 }
            ListItem(
                headlineContent = { Text(label(R.string.help__allRequests, tickets.size), color = c.accent) },
                trailingContent = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        UnreadDot(restUnread)
                        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
                    }
                },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onAll),
            )
        }
    }
}

/** „Meine Anliegen" (SupportRequestsTab): „Offen" above „Erledigt", newest first in each. */
@Composable
internal fun RequestsScreen(model: SupportTickets, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onOpen: (String) -> Unit) {
    val tickets = rememberTickets(model)
    val c = Aregoland.colors
    HelpPageFrame(label(R.string.help__myRequests), onBack, onMenu) {
        if (tickets.isEmpty()) {
            Column(Modifier.fillMaxWidth().padding(vertical = 32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(label(R.string.help__requestsEmpty), style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                Text(
                    label(R.string.help__requestsEmptyWhy),
                    Modifier.padding(top = 4.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = c.textMuted,
                    textAlign = TextAlign.Center,
                )
            }
            return@HelpPageFrame
        }
        val (done, open) = tickets.partition { model.status(it) == Status.DONE }
        if (open.isNotEmpty()) MenuGroup(R.string.help__requestsOpen) { for (t in open) RequestRow(model, t) { onOpen(t.id) } }
        if (done.isNotEmpty()) MenuGroup(R.string.help__requestsDone) { for (t in done) RequestRow(model, t) { onOpen(t.id) } }
    }
}

/** One request as a thread (SupportThreadTab). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ThreadScreen(
    model: SupportTickets,
    id: String,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onNewRequest: () -> Unit,
) {
    val tickets = rememberTickets(model)
    val t = tickets.firstOrNull { it.id == id }
    // Removed (here, or meanwhile): nothing left to show.
    LaunchedEffect(t == null) { if (t == null) onBack() }
    if (t == null) return
    // Shown is read — also an answer that arrives while the thread is open.
    LaunchedEffect(t.unread) { if (t.unread) runCatching { model.markRead(id) } }

    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var askRemove by rememberSaveable { mutableStateOf(0) }
    var askClose by rememberSaveable { mutableStateOf(false) }
    var closing by remember { mutableStateOf(false) }
    var closeFailure by remember { mutableStateOf<String?>(null) }
    val status = model.status(t)
    val close: (onOk: () -> Unit) -> Unit = { onOk ->
        if (!closing) {
            closing = true
            closeFailure = null
            scope.launch {
                val r = withContext(Dispatchers.IO) { runCatching { model.close(t) }.getOrDefault(SupportTickets.Closed.Refused("unavailable")) }
                closing = false
                when (r) {
                    SupportTickets.Closed.Ok -> onOk()
                    is SupportTickets.Closed.Refused -> closeFailure = r.reason
                }
            }
        }
    }

    HelpPageFrame(model.title(t) ?: label(R.string.help__supportWindowAskedElsewhere), onBack, onMenu) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val (ink, ground, word) = when (status) {
                Status.WAITING -> Triple(c.warning, c.warningSoft, R.string.help__requestBadgeWaiting)
                Status.ANSWERED -> Triple(c.accent, c.accentSoft, R.string.help__requestBadgeAnswered)
                Status.DONE -> Triple(c.textMuted, c.surface2, R.string.help__requestBadgeDone)
            }
            Text(
                label(word),
                style = MaterialTheme.typography.labelSmall,
                color = ink,
                modifier = Modifier.background(ground, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
            )
            Text(label(R.string.help__requestStarted, whenText(t.sentAt)), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }

        // The own message on the end side, with its files and „Diagnose" as chips.
        val diagWord = label(R.string.help__supportWindowDiagnosticsFile)
        val diag = t.diag || diagWord in t.files
        OwnMessage(t.text ?: label(R.string.help__supportWindowAskedElsewhere), t.files.filter { it != diagWord }, if (diag) diagWord else null)
        if (t.text != null) EndNote(label(R.string.help__requestArrivedAt, whenText(t.sentAt)))

        if (t.filesMissing > 0) {
            Notice(c.warning, c.warningSoft, R.drawable.ic_info, pluralStringResource(R.plurals.help__supportWindowFilesMissing, t.filesMissing, t.filesMissing))
        }

        t.answer?.let { AnswerCard(it) }
        for (f in t.followups) {
            OwnMessage(f.text, emptyList(), null)
            EndNote(label(R.string.help__followupSentAt, whenText(f.sentAt)))
            f.answer?.let { AnswerCard(it) }
        }

        when (status) {
            Status.ANSWERED -> MenuCard {
                Column(Modifier.padding(16.dp)) {
                    Text(label(R.string.help__requestHelpedQuestion), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { close {} }, enabled = !closing, modifier = Modifier.heightIn(min = 48.dp)) {
                            Glyph(R.drawable.ic_check, contentDescription = null, size = 16.dp)
                            Spacer(Modifier.size(8.dp))
                            Text(label(R.string.help__requestHelpedYes))
                        }
                        // The follow-up field comes with 6097d; until then a new request, as the web's for a request without an issue.
                        OutlinedButton(onClick = onNewRequest, modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(label(R.string.help__requestHelpedNo))
                        }
                    }
                    if (!askClose) closeFailure?.let { Refusal(it) }
                }
            }
            Status.DONE -> Card(colors = CardDefaults.cardColors(containerColor = c.accentSoft), modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Row(verticalAlignment = Alignment.Top) {
                        Glyph(R.drawable.ic_info, contentDescription = null, tint = c.accent, size = 16.dp)
                        Spacer(Modifier.size(8.dp))
                        Text(label(R.string.help__requestDoneNotice, whenText(t.doneAt ?: 0)), style = MaterialTheme.typography.bodyMedium)
                    }
                    OutlinedButton(onClick = onNewRequest, modifier = Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) {
                        Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
                        Spacer(Modifier.size(8.dp))
                        Text(label(R.string.help__newRequest))
                    }
                }
            }
            Status.WAITING -> Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                OutlinedButton(onClick = { closeFailure = null; askClose = true }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_circle_check, contentDescription = null, size = 16.dp)
                    Spacer(Modifier.size(8.dp))
                    Text(label(R.string.help__requestClose))
                }
            }
        }

        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            TextButton(onClick = { askRemove = 1 }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.help__requestRemove)) }
        }
    }

    if (askRemove > 0) {
        RemoveConfirm(
            stage = askRemove,
            onNext = { askRemove = 2 },
            onConfirm = {
                askRemove = 0
                runCatching { model.hide(id) }
            },
            onDismiss = { askRemove = 0 },
        )
    }
    if (askClose) {
        AlertDialog(
            onDismissRequest = { if (!closing) { askClose = false; closeFailure = null } },
            title = { Text(label(R.string.help__requestCloseTitle)) },
            text = {
                Column {
                    Text(label(R.string.help__requestCloseBody))
                    closeFailure?.let { Refusal(it) }
                }
            },
            confirmButton = {
                Button(onClick = { close { askClose = false } }, enabled = !closing) {
                    if (closing) {
                        CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.size(8.dp))
                    }
                    Text(label(R.string.help__requestCloseConfirm))
                }
            },
            dismissButton = {
                TextButton(onClick = { askClose = false; closeFailure = null }, enabled = !closing) { Text(label(R.string.common__cancel)) }
            },
        )
    }
}

/** The person's own message: a highlighted card on the end side. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OwnMessage(text: String, files: List<String>, diag: String?) {
    val c = Aregoland.colors
    Row(Modifier.fillMaxWidth()) {
        Spacer(Modifier.size(40.dp))
        Card(colors = CardDefaults.cardColors(containerColor = c.accentSoft), modifier = Modifier.weight(1f)) {
            Column(Modifier.padding(12.dp)) {
                Text(text, style = MaterialTheme.typography.bodyMedium)
                if (files.isNotEmpty() || diag != null) {
                    FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (f in files) Chip(R.drawable.ic_paperclip, f)
                        diag?.let { Chip(R.drawable.ic_activity, it) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Chip(glyph: Int, text: String) {
    val c = Aregoland.colors
    Row(
        Modifier.background(c.surface2, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(glyph, contentDescription = null, tint = c.textMuted, size = 12.dp)
        Spacer(Modifier.size(4.dp))
        Text(text, style = MaterialTheme.typography.labelSmall, color = c.textMuted, maxLines = 1)
    }
}

@Composable
private fun EndNote(text: String) {
    Text(text, Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted, textAlign = TextAlign.End)
}

/** One answer „Aregoland-KI" with its time and the video (the way into the manual joins with 6097g). */
@Composable
private fun AnswerCard(answer: SupportTickets.Answer) {
    val c = Aregoland.colors
    val context = LocalContext.current
    Column {
        // On the start side, room left at its end (the web's `me-10`).
        Row(Modifier.fillMaxWidth()) {
            Box(Modifier.weight(1f)) { MenuCard {
                Column(Modifier.padding(12.dp)) {
                    Text(label(R.string.help__supportWindowAgentName), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.textMuted)
                    Text(answer.text, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
                    // 2729z — the how-to video CC chose for the answer's section; only an https address opens.
                    answer.video?.takeIf { it.startsWith("https://") }?.let { video ->
                        TextButton(onClick = {
                            try {
                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(video)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            } catch (_: ActivityNotFoundException) {
                            }
                        }, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.help__supportWindowVideo)) }
                    }
                }
            } }
            Spacer(Modifier.size(40.dp))
        }
        Text(whenText(answer.answeredAt), Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
    }
}

/** A 0.1.12 notice in its role colours. */
@Composable
private fun Notice(ink: Color, ground: Color, glyph: Int, text: String) {
    Row(Modifier.fillMaxWidth().background(ground, RoundedCornerShape(12.dp)).padding(12.dp), verticalAlignment = Alignment.Top) {
        Glyph(glyph, contentDescription = null, tint = ink, size = 16.dp)
        Spacer(Modifier.size(8.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}

/** The 0.1.56 refusal, read at once. */
@Composable
private fun Refusal(reason: String) {
    val text = label(
        when (reason) {
            "rate-limited" -> R.string.help__supportWindowRateLimited
            "no-session" -> R.string.help__supportWindowNoSession
            "offline" -> R.string.help__supportWindowOffline
            else -> R.string.help__supportWindowUnavailable
        },
    )
    Text(
        text,
        Modifier.padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive },
        style = MaterialTheme.typography.bodySmall,
        color = Aregoland.colors.danger,
    )
}

/** „Aus der Liste entfernen" asks twice (0.1.8, variant delete). */
@Composable
private fun RemoveConfirm(stage: Int, onNext: () -> Unit, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val c = Aregoland.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(if (stage == 1) label(R.string.help__requestRemoveTitle) else label(R.string.common__confirmSureTitle)) },
        text = { Text(if (stage == 1) label(R.string.help__requestRemoveBody) else label(R.string.help__requestRemoveFinal)) },
        confirmButton = {
            Button(
                onClick = if (stage == 1) onNext else onConfirm,
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) {
                Text(if (stage == 1) label(R.string.help__requestRemoveConfirm) else label(R.string.common__confirmYesDelete))
            }
        },
        dismissButton = {
            Button(onClick = onDismiss, colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg)) {
                Text(label(R.string.common__cancel))
            }
        },
    )
}
