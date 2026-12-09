@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.people.ContactDetail
import eu.aregoland.app.people.ReportSend
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * The contact detail in the native app (card 4 4.23 with the own notes of
 * 4.22, cover 4477t), drawn through the Native-Bausteine mapping: the 0.1.1
 * header (back, „Kontakt Details"), the picture, „Was [Name] teilt" — a
 * read-only card with the badge „vom Kontakt", the name, the shared status or
 * „Kein Status geteilt" —, the category badges (0.1.39), the AL-ID with its
 * copy button, the notice when only the paired device is reachable (1843r,
 * 0.1.13 warning card in a live region), and „Über <Vorname>" (6053) — the
 * 0.1.37 fields (nickname, phone, e-mail, address, birthday typed as
 * TT.MM.JJJJ, note) filled from what the contact shares, my own entry winning,
 * „von dir geändert · Zurücksetzen" under a changed one. Every value is
 * [ContactDetail]'s, i.e. the core's; an own entry is saved as it is typed.
 *
 * „Blockieren" (4477bh) stands under the notes for a real device's contact
 * that is not blocked yet — the web's warning-toned full-width button, no
 * confirm; it blocks through the core and closes the detail.
 *
 * „Kontakt entfernen" (4477bl) stands above it for a real device's contact —
 * the web's danger-toned full-width button with the trash glyph; it asks in
 * two stages (0.1.8: „{name} entfernen?" with what goes, then „Bist du
 * sicher?" with „Ja, löschen"; „Abbrechen" in the safe colour), removes the
 * person through the core ([ContactDetail.remove]) and closes the detail.
 *
 * „Kontakt teilen" (4477bk) stands under the notes when I have another
 * contact to recommend this one to — the web's cyan full-width button with
 * its hint; „Wem empfehlen?" lists the targets (initial, name, Share2 or a
 * spinner while one goes), says a failure aloud and ends on „{contact} an
 * {target} empfohlen" with „Fertig" ([ContactDetail.share]).
 *
 * „<Vorname> melden" (4477bv) stands under „Blockieren" for a real device's
 * contact — the web's soft danger-toned full-width button with the Flag
 * glyph; it opens [ReportSheet]. A report that also blocked closes the
 * detail on „Fertig", as the web's `onBlocked`.
 *
 * „Reiter" (4477bg, 6084) stands under the notes: „Zu Reiter hinzufügen"
 * opens my own Menschen tabs to tick (several at once); the badges under the
 * name are the own tabs the contact is in, by their labels.
 *
 * Not yet (each its own step): child (4477bj, waits on 6085 and the native
 * family view 4478b); the message button (the chat,
 * 4477u); the call buttons (cover 4481); the shared birthday's age and the
 * absence line.
 */

/** The detail with its data: read off the main thread, again whenever a card it reads changes. */
@Composable
fun ContactDetailHost(detail: ContactDetail, id: String, row: JSONObject?, subscribe: (() -> Unit) -> () -> Unit, onBack: () -> Unit) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(id) {
        val stop = subscribe { tick++ }
        onDispose { stop() }
    }
    val unknown = label(R.string.menschen__unknownLabel)
    var shown by remember(id) { mutableStateOf<ContactDetail.Shown?>(null) }
    LaunchedEffect(id, tick) {
        shown = withContext(Dispatchers.Default) { detail.read(id, row, unknown) }
    }
    val scope = rememberCoroutineScope()
    var reportFacts by remember(id) { mutableStateOf<Pair<List<String>, Int>>(emptyList<String>() to 0) }
    var reportCopy by remember(id) { mutableStateOf(ReportCopy()) }
    LaunchedEffect(id, shown?.reportable) {
        if (shown?.reportable == true) {
            reportFacts = withContext(Dispatchers.Default) { detail.reportReasons() to detail.reportNoteMax() }
            reportCopy = withContext(Dispatchers.Default) { ReportCopy(detail.reportKeepOffered(), detail.reportKeepDefault(), detail.reportsLocked()) }
        }
    }
    val locale = androidx.compose.ui.platform.LocalConfiguration.current.locales[0].toLanguageTag()
    ContactDetailScreen(
        shown,
        onBack,
        onNote = { field, value ->
            detail.saveNote(id, field, value)
            tick++
        },
        onBlock = {
            scope.launch {
                withContext(Dispatchers.Default) { detail.block(id) }
                onBack()
            }
        },
        onRemove = {
            scope.launch {
                withContext(Dispatchers.Default) { detail.remove(id) }
                onBack()
            }
        },
        onShare = { target, done ->
            scope.launch {
                done(withContext(Dispatchers.Default) { runCatching { detail.share(id, target, unknown) }.getOrDefault(false) })
            }
        },
        reportReasons = reportFacts.first,
        reportNoteMax = reportFacts.second,
        reportCopy = reportCopy,
        onReport = { form, done ->
            val name = shown?.name ?: unknown
            scope.launch {
                val r = withContext(Dispatchers.Default) {
                    runCatching {
                        detail.report(
                            id, name, form.reasons.toList(), form.note, form.block, locale, System.currentTimeMillis(),
                            form.request?.second ?: OwnSession.newRequestId(), ContactDetail.Copy(form.keep, form.keptId),
                        )
                    }.getOrDefault(ContactDetail.Reported(ReportSend.Result.Refused("offline"), false, form.keptId))
                }
                done(r)
            }
        },
        onToggleTab = { tab ->
            scope.launch {
                shown = withContext(Dispatchers.Default) {
                    runCatching { detail.toggleTab(id, tab, System.currentTimeMillis()) }
                    detail.read(id, row, unknown)
                }
            }
        },
        onSaveReport = { form, done ->
            val name = shown?.name ?: unknown
            scope.launch {
                done(withContext(Dispatchers.Default) { runCatching { detail.saveReport(id, name, form.reasons.toList(), form.note, form.block, form.keptId) }.getOrNull() })
            }
        },
    )
}

/** „Kontakt teilen"'s dialog (343b): closed, choosing (one target busy, a failure said), or done to a target's name. */
data class ShareState(val open: Boolean = false, val busy: String? = null, val doneTo: String? = null, val failed: Boolean = false)

/** The screen itself; [shown] null while the first read runs. */
@Composable
fun ContactDetailScreen(
    shown: ContactDetail.Shown?,
    onBack: () -> Unit,
    onNote: (String, String) -> Unit = { _, _ -> },
    onBlock: () -> Unit = {},
    onRemove: () -> Unit = {},
    /** Recommends the contact to a target; calls back with whether the server took it. */
    onShare: (String, (Boolean) -> Unit) -> Unit = { _, done -> done(false) },
    scroll: ScrollState = rememberScrollState(),
    /** The confirmation's stage: 0 closed, 1 the question, 2 „Bist du sicher?" (a picture may open it). */
    confirmStage: Int = 0,
    /** The share dialog as it starts (a picture may open it). */
    shareStart: ShareState = ShareState(),
    /** The report window's reasons and the note's length (the core's). */
    reportReasons: List<String> = emptyList(),
    reportNoteMax: Int = 0,
    /** Sends the report as the form stands; calls back with the result and whether it blocked. */
    onReport: (ReportState, (ContactDetail.Reported) -> Unit) -> Unit = { _, done -> done(ContactDetail.Reported(ReportSend.Result.Refused("no-session"), false, null)) },
    /** „Meldung speichern" as the form stands; calls back with the kept id and whether it blocked, null when it could not be kept. */
    onSaveReport: (ReportState, (Pair<String, Boolean>?) -> Unit) -> Unit = { _, done -> done(null) },
    /** The copy for me: offered, on at the start, a lock in front of the kept reports. */
    reportCopy: ReportCopy = ReportCopy(),
    /** The report window as it starts (a picture may open it). */
    reportStart: ReportState = ReportState(),
    /** Sorts the contact into an own tab or takes him out (4477bg). */
    onToggleTab: (String) -> Unit = {},
    /** Whether the panel of own tabs starts open (a picture may open it). */
    tabsStart: Boolean = false,
) {
    var stage by remember(shown?.id) { mutableIntStateOf(confirmStage) }
    var share by remember(shown?.id) { mutableStateOf(shareStart) }
    var report by remember(shown?.id) { mutableStateOf(reportStart) }
    var tabsOpen by remember(shown?.id) { mutableStateOf(tabsStart) }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(label(R.string.contactDetail__contactDetails), maxLines = 1) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        if (shown == null) return@Scaffold
        Column(
            Modifier.fillMaxSize().padding(inner).verticalScroll(scroll).padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Picture(shown)
            SharedCard(shown)
            if (shown.tabs.any { it.inside }) TabBadges(shown.tabs.filter { it.inside })
            shown.alId?.let { AlIdBlock(it) }
            KeyNotice(shown)
            AboutSection(shown, onNote)
            TabsSection(shown.tabs, tabsOpen, onOpen = { tabsOpen = !tabsOpen }, onToggle = onToggleTab)
            if (shown.shareTargets.isNotEmpty()) ShareButton { share = ShareState(open = true) }
            if (shown.removable || shown.blockable || shown.reportable) {
                Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (shown.removable) RemoveButton { stage = 1 }
                    if (shown.blockable) BlockButton(onBlock)
                    if (shown.reportable) ReportButton(shown.name) { report = ReportState(open = true, keep = reportCopy.offered && reportCopy.keepDefault) }
                }
            }
        }
        if (stage > 0) {
            RemoveConfirm(
                name = shown.name,
                stage = stage,
                onNext = { stage = 2 },
                onConfirm = { stage = 0; onRemove() },
                onDismiss = { stage = 0 },
            )
        }
        if (report.open) {
            ReportSheet(
                name = shown.name,
                reasons = reportReasons,
                noteMax = reportNoteMax,
                canBlock = shown.blockable,
                state = report,
                onChange = { report = it },
                onSend = {
                    // One id per report (6095): kept while the same content is sent again.
                    val form = report.copy(sending = true, refused = null, request = report.requestFor(OwnSession::newRequestId))
                    report = form
                    onReport(form) { done ->
                        report = when (val r = done.result) {
                            is ReportSend.Result.Sent -> form.copy(sending = false, sentBlocked = done.blocked, keptId = done.keptId, sentKept = done.keptId != null)
                            is ReportSend.Result.Refused -> form.copy(sending = false, refused = r.reason, keptId = done.keptId)
                        }
                    }
                },
                copy = reportCopy,
                onSave = {
                    val form = report.copy(sending = true, refused = null)
                    report = form
                    onSaveReport(form) { saved ->
                        report = if (saved == null) {
                            form.copy(sending = false, refused = "save")
                        } else {
                            form.copy(sending = false, keptId = saved.first, savedBlocked = saved.second)
                        }
                    }
                },
                onFinish = {
                    val blocked = report.sentBlocked == true || report.savedBlocked == true
                    report = ReportState()
                    if (blocked) onBack()
                },
            )
        }
        if (share.open) {
            ShareDialog(
                shown = shown,
                state = share,
                onPick = { target, name ->
                    share = share.copy(busy = target, failed = false)
                    onShare(target) { ok -> share = if (ok) share.copy(busy = null, doneTo = name) else share.copy(busy = null, failed = true) }
                },
                onClose = { if (share.busy == null) share = ShareState() },
            )
        }
    }
}

/** „Kontakt teilen": the web's cyan full-width button (`contactDetail.shareContact`, Share2 glyph) with its hint below. */
@Composable
private fun ShareButton(onClick: () -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        OutlinedButton(
            onClick = onClick,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, c.iconCyan.copy(alpha = 0.3f)),
            colors = ButtonDefaults.outlinedButtonColors(containerColor = c.iconCyanSoft, contentColor = c.iconCyan),
        ) {
            Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.iconCyan, size = 18.dp)
            Text(label(R.string.contactDetail__shareContact), modifier = Modifier.padding(start = 8.dp))
        }
        Text(
            label(R.string.contactDetail__shareContactHint),
            style = MaterialTheme.typography.labelSmall,
            color = c.textMuted,
            modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 6.dp),
        )
    }
}

/**
 * „Wem empfehlen?" (343b): one row per target (its initial, its name, the
 * Share2 glyph or a spinner while it goes; every row still while one goes),
 * the failure said aloud below, „Abbrechen"; after a send that took, „{contact}
 * an {target} empfohlen" with „Fertig".
 */
@Composable
private fun ShareDialog(shown: ContactDetail.Shown, state: ShareState, onPick: (String, String) -> Unit, onClose: () -> Unit) {
    val c = Aregoland.colors
    val done = state.doneTo
    AlertDialog(
        onDismissRequest = onClose,
        icon = {
            if (done != null) Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accent)
            else Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.iconCyan)
        },
        title = {
            Text(
                if (done != null) label(R.string.contactDetail__shareContactSuccess, shown.name, done)
                else label(R.string.contactDetail__shareContactTitle),
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (done != null) label(R.string.contactDetail__shareContactSuccessHint, done)
                    else label(R.string.contactDetail__shareContactBody, shown.name),
                )
                if (done == null) {
                    Column(
                        Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        for ((target, name) in shown.shareTargets) ShareRow(shown.name, target, name, state, onPick)
                    }
                    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                        if (state.failed) Text(label(R.string.contactDetail__shareContactError), color = c.danger, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        },
        confirmButton = {
            if (done != null) Button(onClick = onClose) { Text(label(R.string.common__done)) }
        },
        dismissButton = {
            if (done == null) {
                OutlinedButton(onClick = onClose, enabled = state.busy == null, border = BorderStroke(1.dp, c.line)) {
                    Text(label(R.string.common__cancel), color = c.textMuted)
                }
            }
        },
    )
}

/** One target of „Wem empfehlen?": its initial, its name, the glyph or the spinner. */
@Composable
private fun ShareRow(contact: String, target: String, name: String, state: ShareState, onPick: (String, String) -> Unit) {
    val c = Aregoland.colors
    val what = label(R.string.contactDetail__shareContactConfirm, contact, name)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
            .border(1.dp, c.line, RoundedCornerShape(12.dp)).background(c.surface)
            .clickable(enabled = state.busy == null) { onPick(target, name) }
            .semantics { contentDescription = what }
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(28.dp).clip(CircleShape).background(c.iconBlueSolid), contentAlignment = Alignment.Center) {
            Text(name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelSmall)
        }
        Text(name, modifier = Modifier.weight(1f).padding(horizontal = 8.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
        if (state.busy == target) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = c.iconCyan)
        else Glyph(R.drawable.ic_share_2, contentDescription = null, tint = c.textMuted, size = 18.dp)
    }
}

@Composable
private fun Picture(shown: ContactDetail.Shown) {
    val picture = remember(shown.avatar) { shown.avatar?.let(::decodeDataImage) }
    Box(
        Modifier.size(96.dp).clip(CircleShape).background(Aregoland.colors.iconBlueSolid).border(4.dp, Aregoland.colors.line, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (picture != null) {
            Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Text(shown.initials, color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        }
    }
}

/** „Was [Name] teilt": read-only, what the contact shares about themselves. */
@Composable
private fun SharedCard(shown: ContactDetail.Shown) {
    val c = Aregoland.colors
    val section = label(R.string.contactDetail__sharedSectionLabel)
    Column(
        Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(16.dp)).border(1.dp, c.line, RoundedCornerShape(16.dp))
            .padding(horizontal = 16.dp, vertical = 12.dp).semantics { contentDescription = section },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Pill(R.drawable.ic_user, label(R.string.contactDetail__fromContact), c.textMuted, c.background)
        Text(
            shown.name,
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        if (shown.status != null) {
            Text(shown.status, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        } else {
            Text(label(R.string.contactDetail__noStatusShared), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, fontStyle = FontStyle.Italic)
        }
    }
}

/** 6084: one badge per own tab the contact is sorted into, by the tab's label. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TabBadges(tabs: List<ContactDetail.OwnTab>) {
    val c = Aregoland.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tabs.forEach { Pill(null, it.label, c.accent, c.accentSoft) }
    }
}

/**
 * „Reiter" (4477bg, 6084): the web's section — head, then a card with the
 * tool button „Zu Reiter hinzufügen" (0.1.7: quiet when closed, the soft
 * accent tint when open, ListPlus glyph); open, it lists my own tabs two to
 * a row, a tap ticks or unticks one (several at once), or says where to make
 * one when I have none.
 */
@Composable
private fun TabsSection(tabs: List<ContactDetail.OwnTab>, open: Boolean, onOpen: () -> Unit, onToggle: (String) -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            label(R.string.contactDetail__cardTabs).uppercase(),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = c.textMuted,
            modifier = Modifier.padding(horizontal = 8.dp).semantics { heading() },
        )
        Column(
            Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(16.dp)).border(1.dp, c.line, RoundedCornerShape(16.dp)).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val word = label(R.string.contactDetail__addToTab)
            OutlinedButton(
                onClick = onOpen,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, if (open) c.accent.copy(alpha = 0.3f) else c.line),
                colors = ButtonDefaults.outlinedButtonColors(
                    containerColor = if (open) c.accentSoft else c.surface2,
                    contentColor = if (open) c.accent else c.text,
                ),
            ) {
                Glyph(R.drawable.ic_list_plus, contentDescription = null, size = 20.dp)
                Text(word, modifier = Modifier.padding(start = 8.dp))
            }
            if (open) TabPanel(tabs, onToggle)
        }
    }
}

/** The open panel: the own tabs as ticking tiles, two to a row, or the hint where one is made. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TabPanel(tabs: List<ContactDetail.OwnTab>, onToggle: (String) -> Unit) {
    val c = Aregoland.colors
    Column(Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(12.dp)).border(1.dp, c.line, RoundedCornerShape(12.dp))) {
        if (tabs.isEmpty()) {
            Text(label(R.string.contactDetail__noOwnTab), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, modifier = Modifier.padding(12.dp))
            return@Column
        }
        FlowRow(
            Modifier.fillMaxWidth().padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            maxItemsInEachRow = 2,
        ) {
            tabs.forEach { tab ->
                val shape = RoundedCornerShape(8.dp)
                Row(
                    Modifier.weight(1f).heightIn(min = 48.dp)
                        .background(if (tab.inside) c.accentSoft else c.surface, shape)
                        .border(1.dp, if (tab.inside) c.accent.copy(alpha = 0.5f) else Color.Transparent, shape)
                        .toggleable(value = tab.inside, role = Role.Checkbox) { onToggle(tab.id) }
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        tab.label,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = if (tab.inside) c.accent else c.textMuted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (tab.inside) Glyph(R.drawable.ic_check, contentDescription = null, tint = c.accent, size = 16.dp)
                }
            }
        }
    }
}

/** 377: the contact's AL-ID — never its device id — with the copy button. */
@Composable
private fun AlIdBlock(alId: String) {
    val c = Aregoland.colors
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    Column(
        Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp)).border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
            .padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(label(R.string.contactDetail__aregolandId).uppercase(), style = MaterialTheme.typography.labelSmall, color = c.accent, fontWeight = FontWeight.Bold)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(alId, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
            IconButton(onClick = {
                clipboard.setText(AnnotatedString(alId))
                copied = true
            }) {
                Glyph(if (copied) R.drawable.ic_check else R.drawable.ic_copy, label(if (copied) R.string.common__copied else R.string.profile__copyId), tint = c.accent, size = 18.dp)
            }
        }
    }
}

/** 1843r: the region always stands; filled while only the paired device is reachable. */
@Composable
private fun KeyNotice(shown: ContactDetail.Shown) {
    val c = Aregoland.colors
    Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
        if (!shown.keyAmbiguous) return@Box
        Row(
            Modifier.fillMaxWidth().background(c.warningSoft, RoundedCornerShape(12.dp)).border(1.dp, c.warning.copy(alpha = 0.3f), RoundedCornerShape(12.dp))
                .padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Glyph(R.drawable.ic_unlink, contentDescription = null, tint = c.warning, size = 18.dp)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label(R.string.contactDetail__keyAmbiguousTitle, shown.name), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                Text(label(R.string.contactDetail__keyAmbiguousDesc, shown.name), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
    }
}

/** „Kontakt entfernen": the web's danger-toned full-width button (`people.removeContact`, Trash2 glyph). */
@Composable
private fun RemoveButton(onClick: () -> Unit) {
    val c = Aregoland.colors
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, c.danger.copy(alpha = 0.3f)),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = c.dangerSoft, contentColor = c.danger),
    ) {
        Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger, size = 18.dp)
        Text(label(R.string.people__removeContact), modifier = Modifier.padding(start = 8.dp))
    }
}

/**
 * The removal's two stages (0.1.8, the web's `ConfirmDialog` variant
 * `delete`): „{name} entfernen?" with what goes and „Löschen"; then „Bist du
 * sicher?" with what is gone afterwards and „Ja, löschen". „Abbrechen" stays
 * in the safe colour on both.
 */
@Composable
private fun RemoveConfirm(name: String, stage: Int, onNext: () -> Unit, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val c = Aregoland.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(if (stage == 1) label(R.string.people__removeConfirmTitle, name) else label(R.string.common__confirmSureTitle)) },
        text = { Text(if (stage == 1) label(R.string.people__removeConfirmDesc) else label(R.string.people__removeConfirmFinal, name)) },
        confirmButton = {
            Button(
                onClick = if (stage == 1) onNext else onConfirm,
                colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
            ) {
                Glyph(R.drawable.ic_trash_2, contentDescription = null, size = 18.dp)
                Text(
                    if (stage == 1) label(R.string.common__delete) else label(R.string.common__confirmYesDelete),
                    modifier = Modifier.padding(start = 8.dp),
                )
            }
        },
        dismissButton = {
            Button(
                onClick = onDismiss,
                colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg),
            ) { Text(label(R.string.common__cancel)) }
        },
    )
}

/** „<Vorname> melden": the web's soft danger-toned full-width button (`people.reportContact`, Flag glyph). */
@Composable
private fun ReportButton(name: String, onClick: () -> Unit) {
    val c = Aregoland.colors
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, c.danger.copy(alpha = 0.3f)),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = c.dangerSoft, contentColor = c.danger),
    ) {
        Glyph(R.drawable.ic_flag, contentDescription = null, tint = c.danger, size = 18.dp)
        Text(label(R.string.people__reportContact, name.split(' ').first()), modifier = Modifier.padding(start = 8.dp))
    }
}

/** „Blockieren": the web's warning-toned full-width button (`people.blockContact`, Ban glyph). */
@Composable
private fun BlockButton(onBlock: () -> Unit) {
    val c = Aregoland.colors
    OutlinedButton(
        onClick = onBlock,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, c.warning.copy(alpha = 0.3f)),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = c.warningSoft, contentColor = c.warning),
    ) {
        Glyph(R.drawable.ic_ban, contentDescription = null, tint = c.warning, size = 18.dp)
        Text(label(R.string.people__blockContact), modifier = Modifier.padding(start = 8.dp))
    }
}

/**
 * 6053 (Aras Q1472) „Über <Vorname>": nickname, phone, e-mail, address and
 * birthday fill from what the contact shares; what I type is my own entry
 * (purely local, card 4 `notes`) and wins, „Zurücksetzen" drops it. The own
 * note stays purely local (4.22/4.23).
 */
@Composable
private fun AboutSection(shown: ContactDetail.Shown, onNote: (String, String) -> Unit) {
    val c = Aregoland.colors
    val title = label(R.string.contactDetail__aboutTitle, shown.aboutName)
    Column(Modifier.fillMaxWidth().semantics { contentDescription = title }, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title.uppercase(),
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = c.textMuted,
            modifier = Modifier.padding(horizontal = 8.dp).semantics { heading() },
        )
        Column(
            Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(16.dp)).border(1.dp, c.line, RoundedCornerShape(16.dp)).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                label(R.string.contactDetail__aboutIntro, shown.aboutName),
                style = MaterialTheme.typography.labelMedium,
                color = c.textMuted,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
            val mask = listOf(R.string.common__dateMaskDay, R.string.common__dateMaskMonth, R.string.common__dateMaskYear).map { label(it) }.joinToString(".")
            AboutField(shown, "nickname", R.drawable.ic_user, R.string.contactDetail__nickname, label(R.string.contactDetail__addNickname), onNote = onNote)
            AboutField(shown, "phone", R.drawable.ic_phone, R.string.contactDetail__phone, label(R.string.contactDetail__addPhone), KeyboardType.Phone, onNote = onNote)
            AboutField(shown, "email", R.drawable.ic_mail, R.string.contactDetail__email, label(R.string.contactDetail__addEmail), KeyboardType.Email, onNote = onNote)
            AboutField(shown, "address", R.drawable.ic_map_pin, R.string.contactDetail__address, label(R.string.contactDetail__addAddress), onNote = onNote)
            AboutField(shown, "birthday", R.drawable.ic_calendar, R.string.contactDetail__birthday, mask, KeyboardType.Number, onNote = onNote)
            AboutField(shown, "note", R.drawable.ic_pencil, R.string.contactDetail__note, label(R.string.contactDetail__addNote), lines = 3, onNote = onNote)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(horizontal = 4.dp)) {
                Glyph(R.drawable.ic_lock, contentDescription = null, tint = c.iconPink, size = 12.dp)
                Text(label(R.string.contactDetail__noteHint), style = MaterialTheme.typography.labelSmall, color = c.iconPink)
            }
        }
    }
}

/**
 * One field of the „Über …" card: my own entry wins, an empty own entry shows
 * the contact's value. While the field has the focus the typed text stays as
 * typed (emptying it does not snap back to his value); on leaving it shows
 * what is stored. Under a field whose own entry differs from his value:
 * „von dir geändert · Zurücksetzen".
 */
@Composable
private fun AboutField(
    shown: ContactDetail.Shown,
    field: String,
    glyph: Int,
    title: Int,
    hint: String,
    keyboard: KeyboardType = KeyboardType.Text,
    lines: Int = 1,
    onNote: (String, String) -> Unit,
) {
    val c = Aregoland.colors
    val own = shown.notes[field]?.trim().orEmpty()
    val theirs = shown.theirs[field].orEmpty()
    val stored = own.ifEmpty { theirs }
    var text by rememberSaveable(shown.id, field) { mutableStateOf(stored) }
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(stored, focused) { if (!focused) text = stored }
    Column {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(glyph, contentDescription = null, tint = c.iconPink, size = 18.dp)
            OutlinedTextField(
                value = text,
                onValueChange = {
                    text = it
                    onNote(field, it)
                },
                label = { Text(label(title)) },
                placeholder = { Text(hint) },
                singleLine = lines == 1,
                minLines = lines,
                keyboardOptions = KeyboardOptions(keyboardType = keyboard),
                modifier = Modifier.weight(1f).onFocusChanged { focused = it.isFocused },
            )
        }
        if (own.isNotEmpty() && theirs.isNotEmpty() && own != theirs) {
            Row(
                Modifier.padding(start = 30.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Glyph(R.drawable.ic_pencil, contentDescription = null, tint = c.iconPink, size = 12.dp)
                Text(label(R.string.contactDetail__changedByYou) + " ·", style = MaterialTheme.typography.labelSmall, color = c.iconPink)
                Row(
                    Modifier.heightIn(min = 48.dp).clickable(role = Role.Button) {
                        onNote(field, "")
                        text = theirs
                    },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Glyph(R.drawable.ic_rotate_ccw, contentDescription = null, tint = c.accent, size = 12.dp)
                    Text(label(R.string.contactDetail__resetField), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = c.accent)
                }
            }
        }
    }
}

/** A small word pill (0.1.39 label badge), with an optional glyph. */
@Composable
private fun Pill(glyph: Int?, word: String, ink: Color, ground: Color) {
    Row(
        Modifier.background(ground, RoundedCornerShape(50)).border(1.dp, ink.copy(alpha = 0.3f), RoundedCornerShape(50))
            .padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (glyph != null) Glyph(glyph, contentDescription = null, tint = ink, size = 12.dp)
        Text(word, style = MaterialTheme.typography.labelSmall, color = ink)
    }
}
