package eu.aregoland.app.ui.help

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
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
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.help.KeptReports
import eu.aregoland.app.help.Manual
import eu.aregoland.app.help.SupportTickets
import eu.aregoland.app.help.SupportTickets.Status
import eu.aregoland.app.help.SupportTickets.Ticket
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandShape
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Meine Anliegen" (card 2 2.3.9, cover 6097c) — the web's SupportRequestRow,
 * SupportRequestsTab and SupportThreadTab through the Native-Bausteine
 * mapping. What a request is and where it stands is the core's
 * (SupportTickets); the screens only draw it.
 *
 * „Neues Anliegen" and the follow-up in the same request since 6097d; the
 * answer's way into the manual since 7094.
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
internal fun UnreadDot(show: Boolean) {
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

/**
 * „Meine Anliegen" on the menu — only when this device holds a request or a
 * report: the newest two, then „Alle Anliegen (n)", at the end the plain row
 * „Meine Meldungen" (6097e) while a kept report stands.
 */
@Composable
internal fun MyRequestsGroup(
    model: SupportTickets,
    onOpen: (String) -> Unit,
    onAll: () -> Unit,
    onMore: () -> Unit = {},
    kept: KeptReports? = null,
) {
    val tickets = rememberTickets(model)
    val reports = if (kept != null) rememberKept(kept) else emptyList()
    if (tickets.isEmpty() && reports.isEmpty()) return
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
        MoreRequestsRow(kept, onMore)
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
    justSent: Boolean = false,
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
    // 3295n — „Nein, nachfragen": the field under the answer.
    var askFollowup by rememberSaveable(id) { mutableStateOf(false) }
    // Held here, not in the field: the manual stands in the page's place while it is read, and what was typed or is on its way must outlive that.
    val followupText = rememberSaveable(id) { mutableStateOf("") }
    val followup = remember(id) { FollowupDraft(followupText) }
    val scroll = rememberScrollState()
    // The section of the manual an answer named, opened in the page's place: its file and its heading.
    var manualAt by rememberSaveable(id) { mutableStateOf<Pair<String, String>?>(null) }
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

    manualAt?.let { (file, heading) ->
        HelpChapterPage(file, heading, onBack = { manualAt = null }, onMenu = onMenu, onNewRequest = onNewRequest)
        return
    }

    HelpPageFrame(model.title(t) ?: label(R.string.help__supportWindowAskedElsewhere), onBack, onMenu, scroll) {
        // Right after its own send: the arrival sentence in place (a toast is never the answer to one's own action, 0.1.20).
        if (justSent) Notice(c.accent, c.accentSoft, R.drawable.ic_check, label(R.string.help__requestArrived))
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

        t.answer?.let { a -> AnswerCard(a) { file, heading -> manualAt = file to heading } }
        for (f in t.followups) {
            OwnMessage(f.text, emptyList(), null)
            EndNote(label(R.string.help__followupSentAt, whenText(f.sentAt)))
            f.answer?.let { a -> AnswerCard(a) { file, heading -> manualAt = file to heading } }
        }

        when (status) {
            Status.ANSWERED -> if (askFollowup) {
                FollowupField(model, t, followup, scope) {
                    askFollowup = false
                    followup.clear()
                }
            } else {
                MenuCard {
                Column(Modifier.padding(16.dp)) {
                    Text(label(R.string.help__requestHelpedQuestion), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { close {} }, enabled = !closing, modifier = Modifier.heightIn(min = 48.dp)) {
                            Glyph(R.drawable.ic_check, contentDescription = null, size = 16.dp)
                            Spacer(Modifier.size(8.dp))
                            Text(label(R.string.help__requestHelpedYes))
                        }
                        // A request from before 3295n (or an older server) knows no issue: its follow-up is a new request.
                        OutlinedButton(onClick = {
                            if (t.issue != null) {
                                askFollowup = true
                            } else {
                                onNewRequest()
                            }
                        }, modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(label(R.string.help__requestHelpedNo))
                        }
                    }
                    if (!askClose) closeFailure?.let { Refusal(it) }
                }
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

/** One answer with who wrote it („Aregoland" a person, „Aregoland-KI" the earlier ones), its time, the way into the manual (HelpLink.kt, 7094) and the video. */
@Composable
private fun AnswerCard(answer: SupportTickets.Answer, onManual: (file: String, heading: String) -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    Column {
        // On the start side, room left at its end (the web's `me-10`).
        Row(Modifier.fillMaxWidth()) {
            Box(Modifier.weight(1f)) { MenuCard {
                Column(Modifier.padding(12.dp)) {
                    Text(label(if (answer.byPerson) R.string.help__supportWindowPersonName else R.string.help__supportWindowAgentName), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.textMuted)
                    Text(answer.text, Modifier.padding(top = 4.dp), style = MaterialTheme.typography.bodyMedium)
                    // 2729ap — straight to the section the answer came from.
                    if (answer.sectionFile != null && answer.sectionHeading != null) {
                        HelpLink(label(R.string.help__supportWindowManual)) { onManual(answer.sectionFile, answer.sectionHeading) }
                    }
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
    ErrorLine(text, Modifier.refusalInView(reason).padding(top = 8.dp).semantics { liveRegion = LiveRegionMode.Assertive })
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

/** The text of a send refusal (0.1.56); null where the field itself says it (`too-long`). */
@Composable
private fun refusalText(reason: String): String? = when (reason) {
    "too-long" -> null
    "rate-limited" -> label(R.string.help__supportWindowRateLimited)
    "no-session" -> label(R.string.help__supportWindowNoSession)
    "offline" -> label(R.string.help__supportWindowOffline)
    "followup-gone" -> label(R.string.help__followupGone)
    "followup-waiting" -> label(R.string.help__followupWaiting)
    else -> label(R.string.help__supportWindowUnavailable)
}

/** A 16-byte random id as 32 hex digits, kept while the same thing is sent again (2786d). */
internal class Attempt {
    private var what: String? = null
    private var id: String? = null

    fun idFor(thing: String): String {
        if (what != thing || id == null) {
            what = thing
            id = OwnSession.newRequestId()
        }
        return id!!
    }

    fun clear() {
        what = null
        id = null
    }
}

/**
 * „Neues Anliegen" (SupportNewRequestTab, 6097d): always empty when it opens;
 * the field „Dein Anliegen" (its first line becomes the title), what always
 * goes with it, „Senden". A refusal stands under „Senden" and the text stays
 * in the field. After a send the new request's thread opens. Not yet here:
 * files and „Diagnose mitsenden" (6097g), „Vielleicht hilft das schon" (6097g).
 */
@Composable
internal fun NewRequestScreen(
    model: SupportTickets,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSent: (String) -> Unit,
    /** The manual for „Vielleicht hilft das schon" (6097ap); null in the gallery. */
    manual: Manual? = null,
    onOpenChapter: (String) -> Unit = {},
) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0].toLanguageTag()
    var text by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val attempt = remember { Attempt() }
    val max = remember(model) { runCatching { model.textMax() }.getOrDefault(0) }
    val tooLong = remember(text) { runCatching { model.tooLong(text) }.getOrDefault(false) }
    val trimmed = text.trim()
    var chapters by remember(manual) { mutableStateOf<List<Manual.Chapter>?>(null) }
    if (manual != null) {
        LaunchedEffect(manual) {
            chapters = withContext(Dispatchers.Default) { runCatching { manual.chapters().map(manual::readable) }.getOrDefault(emptyList()) }
        }
    }
    val hints = remember(chapters, text) { chapters?.let { Manual.suggestions(it, text) } ?: emptyList() }

    HelpPageFrame(label(R.string.help__newRequest), onBack, onMenu) {
        OutlinedTextField(
            value = text,
            onValueChange = {
                text = it
                if (failure == "too-long") failure = null
            },
            label = { Text(label(R.string.help__newRequestField)) },
            placeholder = { Text(label(R.string.help__newRequestPlaceholder)) },
            supportingText = {
                if (tooLong || failure == "too-long") {
                    // Typed too long says itself at the cursor; the server's own refusal answers the press.
                    ErrorLine(label(R.string.help__supportWindowTooLong, max), Modifier.refusalInView(failure.takeIf { it == "too-long" }).semantics { liveRegion = LiveRegionMode.Assertive })
                } else {
                    Text(label(R.string.help__newRequestHint, trimmed.length, max))
                }
            },
            isError = tooLong || failure == "too-long",
            enabled = !sending,
            minLines = 4,
            maxLines = 10,
            modifier = Modifier.fillMaxWidth(),
        )
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
            if (hints.isNotEmpty()) ManualHints(hints, onOpenChapter)
        }
        MenuCard {
            Text(label(R.string.help__newRequestAlwaysIncluded), Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Button(
            onClick = {
                if (trimmed.isNotEmpty() && !tooLong && !sending) {
                    sending = true
                    failure = null
                    val id = attempt.idFor(trimmed)
                    scope.launch {
                        val r = withContext(Dispatchers.IO) {
                            runCatching { model.send(trimmed, locale, id) }.getOrDefault(SupportTickets.Sent.Refused("unavailable"))
                        }
                        sending = false
                        when (r) {
                            is SupportTickets.Sent.Ok -> {
                                attempt.clear()
                                onSent(r.ticket)
                            }
                            is SupportTickets.Sent.Refused -> failure = r.reason
                        }
                    }
                }
            },
            enabled = !sending && trimmed.isNotEmpty() && !tooLong,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) {
            Glyph(R.drawable.ic_send, contentDescription = null, size = 16.dp)
            Spacer(Modifier.size(8.dp))
            Text(label(if (sending) R.string.help__supportWindowSending else R.string.help__supportWindowSend))
        }
        if (trimmed.isEmpty()) {
            Text(label(R.string.help__newRequestWriteFirst), Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
        }
        failure?.let { reason -> refusalText(reason)?.let { RefusalLine(it) } }
    }
}

/**
 * „Vielleicht hilft das schon" (the web's hints, 3295m): a 0.1.12 notice in
 * tone info, the chapters the request in the making speaks of
 * ([Manual.suggestions]) as links that open them.
 */
@Composable
private fun ManualHints(hints: List<Manual.Chapter>, onOpen: (String) -> Unit) {
    val c = Aregoland.colors
    Surface(
        color = c.surface2,
        contentColor = c.textMuted,
        shape = RoundedCornerShape(AregolandShape.radiusLg),
        border = BorderStroke(1.dp, c.line),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Glyph(R.drawable.ic_info, contentDescription = null, size = 16.dp)
            Column {
                Text(label(R.string.help__newRequestHints), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                for (h in hints) {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(role = Role.Button) { onOpen(h.file) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Glyph(R.drawable.ic_book_open, contentDescription = null, tint = c.accent, size = 14.dp)
                        Spacer(Modifier.size(6.dp))
                        Text(
                            h.title,
                            color = c.accent,
                            style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                        )
                    }
                }
            }
        }
    }
}

/** A follow-up being written: its text, whether it is on its way, the last refusal and the id a retry keeps. */
private class FollowupDraft(text: MutableState<String>) {
    var text by text
    var sending by mutableStateOf(false)
    var failure by mutableStateOf<String?>(null)
    val attempt = Attempt()

    fun clear() {
        text = ""
        failure = null
        attempt.clear()
    }
}

/** „Nein, nachfragen" (3295n): the field „Nachfrage" under the answer, „Senden" and „Abbrechen". */
@Composable
private fun FollowupField(model: SupportTickets, t: Ticket, draft: FollowupDraft, scope: CoroutineScope, onClose: () -> Unit) {
    val text = draft.text
    val sending = draft.sending
    val max = remember(model) { runCatching { model.textMax() }.getOrDefault(0) }
    val tooLong = remember(text) { runCatching { model.tooLong(text) }.getOrDefault(false) }
    val trimmed = text.trim()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = text,
            onValueChange = {
                draft.text = it
                draft.failure = null
            },
            label = { Text(label(R.string.help__followupField)) },
            supportingText = if (tooLong) {
                { ErrorLine(label(R.string.help__supportWindowTooLong, max), Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) }
            } else {
                null
            },
            isError = tooLong,
            enabled = !sending,
            minLines = 3,
            maxLines = 8,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    if (trimmed.isNotEmpty() && !tooLong && !draft.sending) {
                        draft.sending = true
                        draft.failure = null
                        val id = draft.attempt.idFor(trimmed)
                        scope.launch {
                            val r = withContext(Dispatchers.IO) {
                                runCatching { model.followup(t, trimmed, id) }.getOrDefault(SupportTickets.Sent.Refused("unavailable"))
                            }
                            draft.sending = false
                            when (r) {
                                is SupportTickets.Sent.Ok -> onClose()
                                is SupportTickets.Sent.Refused -> draft.failure = r.reason
                            }
                        }
                    }
                },
                enabled = !sending && trimmed.isNotEmpty() && !tooLong,
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Glyph(R.drawable.ic_send, contentDescription = null, size = 16.dp)
                Spacer(Modifier.size(8.dp))
                Text(label(if (sending) R.string.help__supportWindowSending else R.string.help__supportWindowSend))
            }
            OutlinedButton(onClick = onClose, enabled = !sending, modifier = Modifier.heightIn(min = 48.dp)) { Text(label(R.string.common__cancel)) }
        }
        draft.failure?.let { reason -> refusalText(reason)?.let { RefusalLine(it) } }
    }
}

@Composable
private fun RefusalLine(text: String) {
    ErrorLine(text, Modifier.refusalInView(text).semantics { liveRegion = LiveRegionMode.Assertive })
}
