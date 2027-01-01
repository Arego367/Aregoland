package eu.aregoland.app.ui.circle

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.ChildLink
import eu.aregoland.app.qr.QrEncode
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.QrPicture
import eu.aregoland.app.ui.people.WhiteTile
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Calendar
import java.util.Locale

/*
 * „Familie & Kinder" on the guardian's side (card 2 2.5, card 11 11.76; cover
 * 4478b), the web's FamilyTab main view: the requests of children who scanned
 * my code, the question whether a second guardian may join (1586), my linked
 * children, and „Kind hinzufügen" with the code. A child's own page is
 * [ChildPage]; the logs (7283g) follow.
 */

/** What became of the answer to one request (7135): the card stays for its sentence when the refusal ended the request. */
private class Answered(val row: ChildLink.Asked, val at: Int, val busy: Boolean, val refusal: ChildLink.Refusal?)

@Composable
internal fun FamilyPage(
    family: ChildLink,
    view: ChildLink.View?,
    adding: Boolean,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onChild: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val answers = remember { mutableStateMapOf<String, Answered>() }
    val answer = { at: Int, row: ChildLink.Asked, yes: Boolean ->
        answers[row.key] = Answered(row, at, busy = true, refusal = null)
        scope.launch {
            val refusal = withContext(Dispatchers.IO) {
                runCatching {
                    when (row) {
                        is ChildLink.Request -> if (yes) family.confirm(row) else { family.decline(row); null }
                        is ChildLink.Question -> family.decide(row, yes)
                    }
                }.getOrElse { ChildLink.Refusal(R.string.common__error, null, ended = false) }
            }
            if (refusal == null) answers.remove(row.key) else answers[row.key] = Answered(row, at, busy = false, refusal = refusal)
        }
        Unit
    }
    var sheet by rememberSaveable { mutableStateOf(adding) }
    CircleFrame(label(R.string.settings__familyChildren), onBack, onMenu) {
        if (view == null || view.childAccount) return@CircleFrame
        Waiting(label(R.string.settings__childLinkRequestTitle), view.requests.size, cardsOf(view.requests, answers)) { at, req ->
            RequestCard(req, answers[req.key]) { yes -> answer(at, req, yes) }
        }
        Waiting(label(R.string.settings__childLinkConsentTitle), view.questions.size, cardsOf(view.questions, answers)) { at, question ->
            QuestionCard(question, answers[question.key]) { yes -> answer(at, question, yes) }
        }
        Children(view.children, onChild)
        // 1057m: below 18 there is no button at all; the unconfirmed device is a state the person can end, so it is named.
        if (view.adult) AddChild(family, sheet, view.deviceConfirmed, view.requests.size) { sheet = it }
    }
}

/** The live requests, and at their old place those whose answer still runs or ended them — unless the same asker asked anew. */
private inline fun <reified T : ChildLink.Asked> cardsOf(live: List<T>, answers: Map<String, Answered>): List<T> {
    val cards = live.toMutableList()
    for (a in answers.values.filter { it.busy || it.refusal?.ended == true }.sortedBy { it.at }) {
        val row = a.row as? T ?: continue
        if (live.none { it.key == row.key || it.asker == row.asker }) cards.add(a.at.coerceIn(0, cards.size), row)
    }
    return cards
}

/** One kind of question that waits for me: its heading with the count, one card each. Nothing at all when none waits. */
@Composable
private fun <T : ChildLink.Asked> Waiting(title: String, count: Int, cards: List<T>, card: @Composable (Int, T) -> Unit) {
    val c = Aregoland.colors
    if (cards.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Heading(title, Modifier.weight(1f, fill = false))
            if (count > 0) Badge(containerColor = c.accent, contentColor = c.accentFg, modifier = Modifier.clearAndSetSemantics { contentDescription = "$title: $count" }) { Text("$count") }
        }
        Panel {
            cards.forEachIndexed { at, row ->
                if (at > 0) HorizontalDivider(color = c.line)
                card(at, row)
            }
        }
    }
}

@Composable
private fun RequestCard(req: ChildLink.Request, answered: Answered?, onAnswer: (Boolean) -> Unit) {
    val title = req.name ?: label(R.string.settings__childLinkRequestFrom)
    AskCard(
        R.drawable.ic_baby, title, req.alId, about = null, req.at, NoticeKind.INFO, label(R.string.settings__childLinkRequestHint),
        yes = label(R.string.settings__childLinkRequestAccept), no = label(R.string.settings__childLinkRequestReject), answered, onAnswer,
    )
}

/** Who wants to join stands first, then what it is about (7105); nobody known: the sentence leads. */
@Composable
private fun QuestionCard(question: ChildLink.Question, answered: Answered?, onAnswer: (Boolean) -> Unit) {
    val child = question.childName ?: label(R.string.menschen__unknownLabel)
    val about = label(R.string.settings__childLinkConsentFrom, child)
    AskCard(
        R.drawable.ic_users, question.who ?: about, question.alId, about.takeIf { question.who != null }, question.at,
        NoticeKind.WARNING, label(R.string.settings__childLinkConsentHint, child),
        yes = label(R.string.settings__childLinkConsentAccept), no = label(R.string.settings__childLinkConsentReject), answered, onAnswer,
    )
}

/** One question: who asks, what a yes means, the two answers and the sentence of a refused one. */
@Composable
private fun AskCard(
    glyph: Int,
    title: String,
    alId: String?,
    about: String?,
    at: Long,
    kind: NoticeKind,
    hint: String,
    yes: String,
    no: String,
    answered: Answered?,
    onAnswer: (Boolean) -> Unit,
) {
    val c = Aregoland.colors
    val busy = answered?.busy == true
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(40.dp).background(c.iconPinkSolid, CircleShape), contentAlignment = Alignment.Center) {
                Glyph(glyph, contentDescription = null, tint = Color.White, size = 18.dp)
            }
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = c.text)
                // Never the raw device id: the AL-ID, else that it is unknown (1101a).
                if (alId == null || alId != title) {
                    Text(alId ?: label(R.string.profile__alIdUnknown), style = MaterialTheme.typography.bodySmall, fontFamily = if (alId != null) FontFamily.Monospace else null, color = c.textMuted)
                }
                if (about != null) Text(about, style = MaterialTheme.typography.bodySmall, color = c.accent)
                Text(label(R.string.settings__activityOnDate, day(at)), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
        if (answered?.refusal?.ended != true) {
            NoticeBox(kind, hint)
            ActionRow(Modifier.fillMaxWidth()) {
                Button(onClick = { onAnswer(true) }, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp), colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg)) {
                    if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp) else Glyph(R.drawable.ic_check, contentDescription = null, size = 16.dp)
                    ButtonLabel(yes, afterGlyph = 6.dp)
                }
                OutlinedButton(onClick = { onAnswer(false) }, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_x, contentDescription = null, size = 16.dp)
                    ButtonLabel(no, afterGlyph = 6.dp)
                }
            }
        }
        // The area stands before its sentence does (0.1.64), or the refusal would come unspoken.
        Box(Modifier.fillMaxWidth().refusalInView(answered?.refusal, standing = true).semantics { liveRegion = LiveRegionMode.Assertive }) {
            answered?.refusal?.let { r -> ErrorLine(if (r.status != null) label(r.text, "${r.status}") else label(r.text)) }
        }
    }
}

/** `formatActivityDate`: dd.MM.yyyy. */
private fun day(ms: Long): String = Calendar.getInstance().run {
    timeInMillis = ms
    String.format(Locale.ROOT, "%02d.%02d.%d", get(Calendar.DAY_OF_MONTH), get(Calendar.MONTH) + 1, get(Calendar.YEAR))
}

@Composable
private fun Children(children: List<ChildLink.Child>, onChild: (String) -> Unit) {
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Heading(label(R.string.settings__linkedChildren))
        Panel {
            if (children.isEmpty()) {
                Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Glyph(R.drawable.ic_baby, contentDescription = null, tint = c.textMuted, size = 40.dp)
                    Text(label(R.string.settings__noChildren), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                }
            }
            children.forEachIndexed { at, child ->
                if (at > 0) HorizontalDivider(color = c.line)
                val name = child.name ?: label(R.string.menschen__unknownLabel)
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) { onChild(child.id) }.padding(16.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Initial(name)
                    Column(Modifier.weight(1f)) {
                        Text(name, style = MaterialTheme.typography.titleSmall, color = c.text)
                        val devices = if (child.devices > 1) " · " + label(R.string.settings__childDeviceCount, "${child.devices}") else ""
                        Text("FSK ${child.level} — ${label(R.string.settings__childFskProtected)}$devices", style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    }
                    Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl(), size = 20.dp)
                }
            }
        }
    }
}

/** The code on the sheet: none yet, one to show, or none because this device could not keep it (1589). */
private sealed interface Code {
    data object Making : Code
    data object NotKept : Code
    class Ready(val text: String, val qr: Array<BooleanArray>) : Code
}

@Composable
private fun AddChild(family: ChildLink, open: Boolean, confirmed: Boolean, waiting: Int, onOpen: (Boolean) -> Unit) {
    val c = Aregoland.colors
    if (!open || !confirmed) {
        // 593a: linking a child needs a confirmed device; the button stays, pressed it says so.
        var locked by remember { mutableStateOf(open && !confirmed) }
        val state = label(R.string.deviceTrust__actionLockedHint)
        Button(
            onClick = { if (confirmed) { locked = false; onOpen(true) } else locked = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).then(if (confirmed) Modifier else Modifier.semantics { stateDescription = state }),
            colors = if (confirmed) ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg) else ButtonDefaults.buttonColors(containerColor = c.surface2, contentColor = c.textMuted),
        ) {
            Glyph(R.drawable.ic_qr_code, contentDescription = null, size = 20.dp)
            ButtonLabel(label(R.string.settings__addChild), afterGlyph = 8.dp)
        }
        Box(Modifier.fillMaxWidth().refusalInView(locked.takeIf { it && !confirmed }).semantics { liveRegion = LiveRegionMode.Assertive }) {
            if (locked && !confirmed) ErrorLine(state)
        }
        return
    }
    var round by remember { mutableStateOf(0) }
    var code by remember { mutableStateOf<Code>(Code.Making) }
    LaunchedEffect(round) {
        code = withContext(Dispatchers.IO) { runCatching { family.issue()?.let { Code.Ready(it, QrEncode.encode(it)) } }.getOrNull() ?: Code.NotKept }
    }
    Panel {
        Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label(R.string.settings__addChild), Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = c.text)
                IconButton(onClick = { onOpen(false) }) { Glyph(R.drawable.ic_x, label(R.string.common__close), tint = c.textMuted, size = 20.dp) }
            }
            Accent { Text(label(R.string.settings__addChildScanInstruction), style = MaterialTheme.typography.bodyMedium, color = c.text) }
            // The areas stand before the sentence comes (0.1.64): the request arrives while the person waits here.
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                if (waiting > 0) Accent {
                    Text(pluralStringResource(R.plurals.settings__addChildRequestArrived, waiting, "$waiting"), style = MaterialTheme.typography.bodyMedium, color = c.text)
                    SheetButton(R.drawable.ic_inbox, label(R.string.settings__addChildRequestOpen)) { onOpen(false) }
                }
            }
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                if (code is Code.NotKept) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    NoticeBox(NoticeKind.WARNING, label(R.string.settings__addChildCodeNotStored))
                    SheetButton(R.drawable.ic_qr_code, label(R.string.settings__addChildNewCode)) { round++ }
                }
            }
            (code as? Code.Ready)?.let { ready -> CodeTile(ready) { round++ } }
        }
    }
}

@Composable
private fun CodeTile(code: Code.Ready, onNew: () -> Unit) {
    val clipboard = LocalClipboardManager.current
    var copied by remember(code) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        val alt = label(R.string.settings__addChild)
        WhiteTile(Modifier.semantics { contentDescription = alt }) { QrPicture(code.qr) }
        ActionRow(Modifier.widthIn(max = 420.dp).fillMaxWidth()) {
            SheetButton(R.drawable.ic_qr_code, label(R.string.settings__addChildNewCode), onNew)
            // The way without a camera (Support #84): the code goes to the clipboard, never onto the screen.
            val word = label(if (copied) R.string.common__copied else R.string.settings__addChildCopyCode)
            val spoken = if (copied) word else label(R.string.settings__fskParentShareCode)
            TextButton(
                onClick = {
                    clipboard.setText(AnnotatedString(code.text))
                    copied = true
                },
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = spoken },
            ) {
                Glyph(if (copied) R.drawable.ic_check else R.drawable.ic_link, contentDescription = null, size = 14.dp)
                Box(Modifier.clearAndSetSemantics {}) { ButtonLabel(word, afterGlyph = 6.dp) }
            }
        }
    }
}

@Composable
private fun SheetButton(glyph: Int, word: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.heightIn(min = 48.dp)) {
        Glyph(glyph, contentDescription = null, size = 14.dp)
        ButtonLabel(word, afterGlyph = 6.dp)
    }
}

/** NoticeBox in the accent tone (0.1.12): a guide, not a warning, so it carries no kind word. */
@Composable
private fun Accent(content: @Composable ColumnScope.() -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().background(c.accentSoft, shape).border(1.dp, c.accent.copy(alpha = 0.3f), shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

@Composable
private fun Heading(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier.padding(horizontal = 8.dp).semantics { heading() }, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = Aregoland.colors.textMuted)
}

@Composable
internal fun Panel(content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(Modifier.fillMaxWidth().clip(shape).background(Aregoland.colors.surface).border(1.dp, Aregoland.colors.line, shape), content = content)
}
