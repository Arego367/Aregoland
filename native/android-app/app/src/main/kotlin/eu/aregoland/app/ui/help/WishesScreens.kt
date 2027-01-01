package eu.aregoland.app.ui.help

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.PublicWishes
import eu.aregoland.app.help.PublicWishes.Answer
import eu.aregoland.app.help.PublicWishes.Listing
import eu.aregoland.app.help.PublicWishes.Wish
import eu.aregoland.app.help.PublicWishes.Word
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.NoticeBox
import eu.aregoland.app.ui.NoticeKind
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.day.SwitchLine
import eu.aregoland.app.ui.gallery.EvenSegments
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.people.decodePicture
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Wünsche an Aregoland" in Hilfe (card 2 2.3.13, 7240) — the web's
 * `PublicWishesTab.tsx`: the list, one wish, writing one. Writing is a page of
 * its own here, as „Neues Anliegen", not a sheet: the keyboard leaves it whole.
 *
 * No names anywhere: „Von dir" is the only thing that says whose a text is,
 * and only the person themself sees it. A listed word is named under its field
 * while it is typed and holds the sending; the text stays.
 */

private val SORTS = listOf("neu" to R.string.spaces__wishes__sort_neu, "stimmen" to R.string.spaces__wishes__sort_stimmen, "umstritten" to R.string.spaces__wishes__sort_umstritten)

/** „Mitreden" on the menu, with a dot while something new waits there. Not there until Aras opens the wishes. */
@Composable
internal fun HaveYourSayGroup(model: PublicWishes, onOpen: () -> Unit) {
    LaunchedEffect(model) { model.checkSoon() }
    val news by model.news.collectAsState()
    if (!news.open) return
    val c = Aregoland.colors
    MenuGroup(R.string.help__groupSay) {
        ListItem(
            headlineContent = { Text(label(R.string.publicWishes__title)) },
            supportingContent = { Text(label(R.string.publicWishes__rowSub), color = c.textMuted) },
            leadingContent = {
                Box(Modifier.background(c.accentSoft, RoundedCornerShape(8.dp)).padding(8.dp)) {
                    Glyph(R.drawable.ic_lightbulb, contentDescription = null, tint = c.accent, size = 20.dp)
                }
            },
            trailingContent = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (news.unread > 0) FreshDot(R.string.publicWishes__freshRow)
                    Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
                }
            },
            colors = ListItemDefaults.colors(containerColor = Color.Transparent),
            modifier = Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onOpen),
        )
    }
}

/** What the last press on one item came to; it stands at that item. */
private class Said(val item: String, val text: Int, val bad: Boolean)

private fun failure(error: String): Int = when (error) {
    "rate_limited" -> R.string.publicWishes__tooMany
    "offline" -> R.string.publicWishes__offline
    else -> R.string.spaces__wishes__errorFailed
}

@Composable
private fun SaidLine(said: Said?, item: String) {
    val here = said?.takeIf { it.item == item }
    Box(Modifier.refusalInView(here, standing = true).fillMaxWidth().semantics { liveRegion = if (here?.bad == true) LiveRegionMode.Assertive else LiveRegionMode.Polite }) {
        if (here != null) Box(Modifier.padding(top = 8.dp)) {
            if (here.bad) ErrorLine(label(here.text)) else Text(label(here.text), style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.textMuted)
        }
    }
}

/** The list, and what opens from it. */
@Composable
internal fun WishesHost(model: PublicWishes, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val scope = rememberCoroutineScope()
    var data by remember(model) { mutableStateOf<Listing?>(null) }
    var failed by remember { mutableStateOf(false) }
    var reads by remember { mutableIntStateOf(0) }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    var writing by rememberSaveable { mutableStateOf(false) }
    var search by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableIntStateOf(0) }
    var rejected by rememberSaveable { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<Said?>(null) }
    val scroll = rememberLazyListState()
    val came by model.came.collectAsState()

    LaunchedEffect(model, came, reads) {
        when (val a = withContext(Dispatchers.IO) { model.list() }) {
            is Answer.Ok -> {
                data = a.value
                failed = false
            }
            is Answer.Refused -> failed = true
        }
    }
    val reload: () -> Unit = { reads++ }

    val wish = open
    val listing = data
    if (wish != null) {
        val back = {
            open = null
            reload()
        }
        BackHandler(onBack = back)
        key(wish) { WishPage(model, wish, listing, back, onMenu, reload) }
        return
    }
    if (writing && listing != null && listing.mayWrite) {
        val back = { writing = false }
        BackHandler(onBack = back)
        WritePage(
            model, listing, back, onMenu,
            onGoTo = {
                writing = false
                open = it
            },
            onSent = {
                writing = false
                search = ""
                sort = 0
                sent = true
                reload()
            },
            onChanged = reload,
        )
        return
    }

    val leave = {
        model.dropDraft()
        onBack()
    }
    BackHandler(onBack = leave)
    val shown = remember(listing, search, sort, rejected) { listing?.let { model.shown(it.wishes, search, SORTS[sort].first, rejected) }.orEmpty() }
    // The newest first, where the own one now stands.
    LaunchedEffect(sent) { if (sent) scroll.scrollToItem(0) }
    PageFrame(
        label(R.string.publicWishes__title), leave, onMenu,
        bottom = {
            if (listing != null) PageBar {
                Box(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    if (listing.mayWrite) {
                        Button(
                            onClick = {
                                sent = false
                                writing = true
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        ) {
                            Glyph(R.drawable.ic_plus, contentDescription = null, size = 18.dp)
                            ButtonLabel(label(R.string.spaces__wishes__write), afterGlyph = 8.dp)
                        }
                    } else {
                        EudiGate(model, reload)
                    }
                }
            }
        },
    ) { inner ->
        if (listing == null) {
            Box(Modifier.fillMaxSize().padding(inner)) { Loading(failed, reload) }
        } else {
            LazyColumn(
                Modifier.fillMaxSize().padding(inner),
                state = scroll,
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                item(key = "head") {
                    Column(Modifier.widthIn(max = 512.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                            if (sent) Text(label(R.string.spaces__wishes__sent), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted)
                        }
                        ManualSearchField(search, label(R.string.spaces__wishes__search)) { search = it }
                        EvenSegments(SORTS.map { it.second }, sort) { sort = it }
                        SwitchLine(label(R.string.spaces__wishes__showRejected), null, rejected) { rejected = it }
                        if (shown.isEmpty()) Quiet(label(if (listing.wishes.isEmpty()) R.string.spaces__wishes__empty else R.string.spaces__wishes__noMatch))
                    }
                }
                items(shown, key = { it.id }) { w ->
                    Box(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                        WishCard(
                            model, w,
                            onOpen = {
                                sent = false
                                said = null
                                open = w.id
                            },
                            onVote = { v ->
                                said = null
                                scope.launch {
                                    when (val a = withContext(Dispatchers.IO) { model.vote(w.id, v) }) {
                                        is Answer.Ok -> data = data?.let { d -> d.copy(wishes = d.wishes.map { if (it.id == w.id) it.copy(votes = a.value.votes, mine = a.value.mine) else it }) }
                                        is Answer.Refused -> said = Said(w.id, failure(a.error), bad = true)
                                    }
                                }
                            },
                            said = { SaidLine(said, w.id) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Quiet(text: String) {
    Text(text, Modifier.fillMaxWidth().padding(vertical = 32.dp), style = MaterialTheme.typography.bodyMedium, color = Aregoland.colors.textMuted, textAlign = TextAlign.Center)
}

@Composable
private fun Loading(failed: Boolean, onAgain: () -> Unit) {
    if (!failed) return Quiet(label(R.string.common__loading))
    Column(Modifier.fillMaxWidth().padding(vertical = 32.dp, horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ErrorLine(label(R.string.publicWishes__loadFailed), Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
        OutlinedButton(onClick = onAgain, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.common__retry)) }
    }
}

/** Writing needs EUDI: without it this stands where writing would be. A child held by a guardian reads who releases its device. */
@Composable
private fun EudiGate(model: PublicWishes, onConfirmed: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<Any?>(null) }
    // Null until it is known, so no button stands there for a child that may not press it.
    val asked by produceState<Pair<List<String>?, Unit>?>(null, model) { value = withContext(Dispatchers.IO) { runCatching { model.device.heldBy() }.getOrNull() } to Unit }
    val held = asked?.first
    Column(Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(R.string.publicWishes__eudiNeeded), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        if (asked == null) return@Column
        if (held != null) {
            val who = if (held.size > 1) label(R.string.deviceTrust__guardianEither, held[0], held[1]) else held.firstOrNull()
            Text(
                if (who != null) label(R.string.deviceTrust__actionLockedHintGuardian, who) else label(R.string.deviceTrust__actionLockedHintGuardianNoName),
                style = MaterialTheme.typography.bodyMedium,
            )
            return@Column
        }
        Box(Modifier.refusalInView(refused).semantics { liveRegion = LiveRegionMode.Assertive }) { if (refused != null) ErrorLine(label(R.string.deviceTrust__errGeneric)) }
        Button(
            onClick = {
                busy = true
                refused = null
                scope.launch {
                    val ok = withContext(Dispatchers.IO) { model.device.confirm() }
                    busy = false
                    if (ok) onConfirmed() else refused = Any()
                }
            },
            enabled = !busy,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) {
            Glyph(R.drawable.ic_shield_check, contentDescription = null, size = 16.dp)
            ButtonLabel(label(R.string.publicWishes__eudiConfirm), afterGlyph = 8.dp)
        }
    }
}

/** ⋮ with „Melden": insult or spam, to the support. */
@Composable
private fun ReportMenu(text: String, onReport: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var asked by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = {
            asked = false
            open = true
        }) { Glyph(R.drawable.ic_ellipsis_vertical, label(R.string.spaces__wishes__moreAbout, text.take(SPOKEN)), tint = Aregoland.colors.textMuted, size = 18.dp) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (!asked) {
                DropdownMenuItem(text = { Text(label(R.string.spaces__wishes__report)) }, leadingIcon = { Glyph(R.drawable.ic_flag, contentDescription = null) }, onClick = { asked = true })
            } else {
                for ((offence, word) in OFFENCES) DropdownMenuItem(
                    text = { Text(label(word)) },
                    onClick = {
                        open = false
                        onReport(offence)
                    },
                )
            }
        }
    }
}

private val OFFENCES = listOf("insult" to R.string.spaces__wishes__offence_insult, "spam" to R.string.spaces__wishes__offence_spam)

/** „…" geht hier nicht, and why: a known kind in the reader's language, or Aras' own sentence. */
@Composable
private fun wordLine(hit: Word?): String? {
    if (hit == null) return null
    val reason = when (hit.reason) {
        "swear" -> label(R.string.publicWishes__reason_swear)
        "insult" -> label(R.string.publicWishes__reason_insult)
        "hate" -> label(R.string.publicWishes__reason_hate)
        "ad" -> label(R.string.publicWishes__reason_ad)
        else -> hit.reason
    }
    return label(R.string.publicWishes__wordRefused, hit.word, reason)
}

/**
 * Sending one text: the same text tried again keeps its id, and a listed word
 * the server named stands until the text changes (the list grew since it was
 * fetched, so it is fetched anew).
 */
private class Sending(private val model: PublicWishes, private val onChanged: () -> Unit) {
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    private var refused by mutableStateOf<Pair<String, Word>?>(null)
    private val attempt = Attempt()

    /** The listed word in a field: found here while typing, or named by the server for this very text. */
    fun wordIn(text: String, words: List<Word>): Word? = refused?.takeIf { it.first == text }?.second ?: model.listedWord(text, words)

    /** [what] tells one sending from the next; [fields] are its texts as they stand in the fields. True when it stands on the server. */
    suspend fun send(what: String, fields: List<String>, doing: (request: String) -> Answer<Unit>): Boolean {
        if (busy) return false
        busy = true
        error = null
        val request = attempt.idFor(what)
        val a = withContext(Dispatchers.IO) { doing(request) }
        busy = false
        if (a !is Answer.Refused) {
            attempt.clear()
            return true
        }
        val word = a.word
        if (word != null) {
            refused = (fields.firstOrNull { word.word in it } ?: fields.last()) to word
            onChanged()
        } else if (a.error == "eudi_required") {
            onChanged()
        } else {
            error = a.error
        }
        return false
    }
}

@Composable
private fun rememberSending(model: PublicWishes, onChanged: () -> Unit): Sending = remember(model) { Sending(model, onChanged) }

@Composable
private fun SendingError(sending: Sending) {
    Box(Modifier.refusalInView(sending.error).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) { sending.error?.let { ErrorLine(label(failure(it))) } }
}

/** A field of the wishes: at most [max] characters, as the server takes them, and the listed word under it. */
@Composable
private fun WishField(value: String, onValue: (String) -> Unit, name: String, max: Int, word: Word?, lines: Int = 1, hint: String? = null) {
    val refused = wordLine(word)
    OutlinedTextField(
        value = value,
        onValueChange = { onValue(cut(it, max)) },
        label = { Text(name) },
        textStyle = written(MaterialTheme.typography.bodyLarge),
        supportingText = if (refused != null) {
            { ErrorLine(refused, Modifier.semantics { liveRegion = LiveRegionMode.Assertive }) }
        } else {
            hint?.let { { Text(it) } }
        },
        isError = refused != null,
        singleLine = lines == 1,
        minLines = lines,
        maxLines = if (lines == 1) 1 else 10,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Never through the middle of a character. */
private fun cut(text: String, max: Int): String = if (text.length <= max) text else text.take(if (text[max - 1].isHighSurrogate()) max - 1 else max)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WishPage(model: PublicWishes, id: String, list: Listing?, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var wish by remember { mutableStateOf<Wish?>(null) }
    var failed by remember { mutableStateOf<String?>(null) }
    var reads by remember { mutableIntStateOf(0) }
    var said by remember { mutableStateOf<Said?>(null) }
    var replyTo by rememberSaveable { mutableStateOf<String?>(null) }
    // What was new when the wish was opened stays marked until it is left.
    var fresh by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val came by model.came.collectAsState()

    val show: (Wish) -> Unit = { w ->
        fresh = (fresh + w.commentList.filter { it.fresh }.map { it.id }).distinct()
        wish = w
    }
    DisposableEffect(id) {
        model.onScreen = id
        onDispose { if (model.onScreen == id) model.onScreen = null }
    }
    LaunchedEffect(id, came, reads) {
        when (val a = withContext(Dispatchers.IO) { model.wishOf(id) }) {
            is Answer.Ok -> {
                failed = null
                show(a.value)
                if (a.value.fresh) withContext(Dispatchers.IO) { model.seen(id) }
            }
            is Answer.Refused -> failed = a.error
        }
    }
    val again: () -> Unit = { reads++ }
    val act: (String, () -> Answer<Wish>) -> Unit = { item, doing ->
        said = null
        scope.launch {
            when (val a = withContext(Dispatchers.IO) { doing() }) {
                is Answer.Ok -> show(a.value)
                is Answer.Refused -> {
                    said = Said(item, failure(a.error), bad = true)
                    // What it stood on may have changed: the vote is over, the wish gone.
                    reads++
                }
            }
        }
    }
    val report: (String) -> (String) -> Unit = { item ->
        { offence ->
            said = null
            scope.launch {
                val a = withContext(Dispatchers.IO) { model.report(item, offence) }
                said = if (a is Answer.Refused) Said(item, failure(a.error), bad = true) else Said(item, R.string.spaces__wishes__reported, bad = false)
            }
        }
    }
    val mayWrite = list?.mayWrite == true

    val w = wish
    if (w == null) {
        HelpPageFrame(label(R.string.publicWishes__wish), onBack, onMenu) {
            if (failed == "wish_unknown") Quiet(label(R.string.publicWishes__gone)) else Loading(failed != null, again)
        }
        return
    }
    HelpPageFrame(label(R.string.publicWishes__wish), onBack, onMenu) {
        WishArticle(
            model, w,
            onVote = { v -> act(w.id) { model.vote(w.id, v) } },
            said = { SaidLine(said, w.id) },
            menu = if (w.own) null else ({ ReportMenu(w.title, report(w.id)) }),
        )
        if (w.designs.isNotEmpty()) {
            Section(R.string.publicWishes__pickOne)
            DesignPick(model, w, onPick = { d -> act(DESIGNS) { model.pick(w.id, d) } }) { SaidLine(said, DESIGNS) }
        }
        OurAnswer(w)
        if (!w.released) return@HelpPageFrame

        WishBox {
            SwitchLine(label(R.string.publicWishes__bell), null, w.bell) { on ->
                wish = w.copy(bell = on)
                said = null
                scope.launch {
                    val a = withContext(Dispatchers.IO) { model.bell(w.id, on) }
                    if (a is Answer.Refused) {
                        wish = wish?.copy(bell = !on)
                        said = Said(BELL, failure(a.error), bad = true)
                    }
                }
            }
            SaidLine(said, BELL)
        }

        if (w.pointList.isNotEmpty() || mayWrite) {
            Section(R.string.spaces__wishes__points)
            for (p in w.pointList) key(p.id) {
                WishBox {
                    if (p.own) Box(Modifier.padding(bottom = 4.dp)) { FromYouBadge() }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                        Text(p.text, Modifier.weight(1f), style = written())
                        if (!p.own) ReportMenu(p.text, report(p.id))
                    }
                    Box(Modifier.padding(top = 8.dp)) { VotePair(p.votes, p.mine, p.text) { v -> act(p.id) { model.vote(p.id, v) } } }
                    SaidLine(said, p.id)
                }
            }
            if (mayWrite && list != null) NewPoint(model, w.id, list, onSent = again, onChanged = reload)
        }

        Section(R.string.spaces__wishes__comments)
        for (c in w.commentList.filter { it.to == null }) {
            for (one in listOf(c) + w.commentList.filter { it.to == c.id }) key(one.id) {
                Box(Modifier.padding(start = if (one.to != null) 24.dp else 0.dp)) {
                    WishBox {
                        if (one.own || one.id in fresh) FlowRow(Modifier.padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (one.own) FromYouBadge()
                            if (one.id in fresh) WishBadge(label(R.string.publicWishes__fresh), Aregoland.colors.accent, Aregoland.colors.accentSoft)
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                            Text(one.text, Modifier.weight(1f), style = written())
                            if (!one.own) ReportMenu(one.text, report(one.id))
                        }
                        SaidLine(said, one.id)
                        if (mayWrite && list != null) {
                            if (replyTo == one.id) {
                                Compose(model, w.id, one.id, list, onSent = {
                                    replyTo = null
                                    again()
                                }, onCancel = { replyTo = null }, onChanged = reload)
                            } else {
                                TextButton(onClick = { replyTo = one.id }, modifier = Modifier.heightIn(min = 48.dp)) {
                                    Glyph(R.drawable.ic_reply, contentDescription = null, modifier = Modifier.mirrorInRtl(), size = 16.dp)
                                    ButtonLabel(label(R.string.spaces__wishes__answer), afterGlyph = 8.dp)
                                }
                            }
                        }
                    }
                }
            }
        }
        if (list != null) {
            if (mayWrite) Compose(model, w.id, null, list, onSent = again, onCancel = null, onChanged = reload) else EudiGate(model, reload)
        }
    }
}

private const val BELL = "bell"
private const val DESIGNS = "designs"

@Composable
private fun Section(title: Int) {
    Text(
        label(title).uppercase(),
        Modifier.padding(top = 4.dp).semantics { heading() },
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        color = Aregoland.colors.textMuted,
    )
}

@Composable
private fun NewPoint(model: PublicWishes, wish: String, list: Listing, onSent: () -> Unit, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf<String?>(null) }
    val sending = rememberSending(model, onChanged)
    val typed = text
    if (typed == null) {
        OutlinedButton(onClick = { text = "" }, modifier = Modifier.heightIn(min = 48.dp)) {
            Glyph(R.drawable.ic_plus, contentDescription = null, size = 16.dp)
            ButtonLabel(label(R.string.spaces__wishes__addPoint), afterGlyph = 8.dp)
        }
        return
    }
    val word = remember(typed, list.words, sending.busy) { sending.wordIn(typed, list.words) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        WishField(typed, { text = it }, label(R.string.spaces__wishes__newPoint), list.limits.point, word, hint = label(R.string.spaces__wishes__noChangeAfter))
        SendingError(sending)
        ActionRow {
            Button(
                onClick = {
                    scope.launch {
                        if (sending.send(typed, listOf(typed)) { model.sendPoint(wish, typed.trim(), it) }) {
                            text = null
                            onSent()
                        }
                    }
                },
                enabled = !sending.busy && typed.isNotBlank() && word == null,
                modifier = Modifier.heightIn(min = 48.dp),
            ) { ButtonLabel(label(R.string.spaces__wishes__add)) }
            OutlinedButton(onClick = { text = null }, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.common__cancel)) }
        }
    }
}

/** A comment on the wish, or with [to] a reply. */
@Composable
private fun Compose(model: PublicWishes, wish: String, to: String?, list: Listing, onSent: () -> Unit, onCancel: (() -> Unit)?, onChanged: () -> Unit) {
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    val sending = rememberSending(model, onChanged)
    val word = remember(text, list.words, sending.busy) { sending.wordIn(text, list.words) }
    val ready = !sending.busy && text.isNotBlank() && word == null
    val submit: () -> Unit = {
        val typed = text
        scope.launch {
            if (sending.send(typed, listOf(typed)) { model.sendComment(wish, to, typed.trim(), it) }) {
                text = ""
                onSent()
            }
        }
    }
    Column(Modifier.padding(top = if (to != null) 8.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        WishField(text, { text = it }, label(if (to != null) R.string.publicWishes__yourReply else R.string.spaces__wishes__newComment), list.limits.comment, word, lines = 2)
        SendingError(sending)
        if (onCancel != null) {
            ActionRow {
                Button(onClick = submit, enabled = ready, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.spaces__wishes__send)) }
                OutlinedButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.common__cancel)) }
            }
        } else {
            OutlinedButton(onClick = submit, enabled = ready, modifier = Modifier.heightIn(min = 48.dp)) { ButtonLabel(label(R.string.spaces__wishes__sendComment)) }
        }
    }
}

/** „Wunsch schreiben": title, „Gibt es das schon?", description, up to six pictures. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WritePage(model: PublicWishes, list: Listing, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, onGoTo: (String) -> Unit, onSent: () -> Unit, onChanged: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val draft = remember(model) { model.draft }
    var shrinking by remember { mutableStateOf(false) }
    var unread by remember { mutableStateOf<Any?>(null) }
    val sending = rememberSending(model, onChanged)
    val inTitle = remember(draft.title, list.words, sending.busy) { sending.wordIn(draft.title, list.words) }
    val inText = remember(draft.text, list.words, sending.busy) { sending.wordIn(draft.text, list.words) }
    val same = remember(draft.title, list.wishes) { model.similar(list.wishes, draft.title) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null) scope.launch {
            shrinking = true
            unread = null
            val picture = withContext(Dispatchers.IO) { model.takePicture(context.applicationContext, uri) }
            if (picture != null) draft.pictures = draft.pictures + picture else unread = Any()
            shrinking = false
        }
    }

    HelpPageFrame(label(R.string.spaces__wishes__write), onBack, onMenu) {
        WishField(draft.title, { draft.title = it }, label(R.string.publicWishes__titleLabel), list.limits.title, inTitle)
        if (same.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label(R.string.spaces__wishes__existsTitle), Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            for (w in same) key(w.id) {
                WishBox {
                    Text(w.title, style = written())
                    val name = label(R.string.spaces__wishes__voteThere) + ": " + w.title
                    TextButton(onClick = { onGoTo(w.id) }, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = name }) { ButtonLabel(label(R.string.spaces__wishes__voteThere)) }
                }
            }
        }
        WishField(draft.text, { draft.text = it }, label(R.string.publicWishes__textLabel), list.limits.text, inText, lines = 4)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label(R.string.publicWishes__pictures), style = MaterialTheme.typography.titleSmall)
            if (draft.pictures.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                draft.pictures.forEachIndexed { i, bytes ->
                    val name = label(R.string.publicWishes__removePicture, (i + 1).toString())
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        val picture = remember(bytes) { runCatching { decodePicture(bytes, THUMB) }.getOrNull() }
                        if (picture != null) Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(80.dp).clip(RoundedCornerShape(8.dp)))
                        TextButton(onClick = { draft.pictures = draft.pictures.filterIndexed { j, _ -> j != i } }, enabled = !sending.busy, modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = name }) {
                            Text(label(R.string.day__taskPhotoRemove))
                        }
                    }
                }
            }
            if (draft.pictures.size < list.limits.pictures) {
                OutlinedButton(onClick = { runCatching { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } }, enabled = !shrinking && !sending.busy, modifier = Modifier.heightIn(min = 48.dp)) {
                    Glyph(R.drawable.ic_camera, contentDescription = null, size = 16.dp)
                    ButtonLabel(
                        label(if (shrinking) R.string.day__approvalPhotoCompressing else if (draft.pictures.isEmpty()) R.string.publicWishes__addPicture else R.string.publicWishes__anotherPicture),
                        afterGlyph = 8.dp,
                    )
                }
            }
            Box(Modifier.refusalInView(unread).semantics { liveRegion = LiveRegionMode.Assertive }) { if (unread != null) ErrorLine(label(R.string.publicWishes__pictureUnreadable)) }
        }
        NoticeBox(NoticeKind.DANGER, label(R.string.publicWishes__becomesPublic), style = MaterialTheme.typography.bodyMedium)
        SendingError(sending)
        Button(
            onClick = {
                val title = draft.title
                val text = draft.text
                val pictures = draft.pictures
                scope.launch {
                    // The pictures tell two sendings apart by themselves: a list is the same only while nothing in it changed.
                    val what = "$title\u0000$text\u0000${pictures.map { it.contentHashCode() }}"
                    if (sending.send(what, listOf(title, text)) { model.sendWish(title.trim(), text.trim(), pictures, it) }) {
                        model.dropDraft()
                        onSent()
                    }
                }
            },
            enabled = !sending.busy && !shrinking && draft.title.isNotBlank() && inTitle == null && inText == null,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) { ButtonLabel(label(R.string.spaces__wishes__send)) }
    }
}

private const val THUMB = 320
