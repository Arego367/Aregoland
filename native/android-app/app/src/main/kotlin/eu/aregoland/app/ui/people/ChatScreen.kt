package eu.aregoland.app.ui.people

import android.Manifest
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import eu.aregoland.app.ui.PageTop
import java.text.SimpleDateFormat
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.conflate
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.people.ChatView
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.Reread
import eu.aregoland.app.ui.RoundButton
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.PlaceholderPage
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Calendar
import java.util.Locale

/*
 * The 1:1 chat in the native app, read only (card 4 4.41, cover 4477ce),
 * drawn as the web's ChatScreen through the Native-Bausteine mapping: the
 * 0.1.1 header (back, the contact's name — a tap opens the contact detail,
 * „Kontakt-Details öffnen"), the history newest at the bottom: my messages at
 * the end in the accent bubble, the contact's at the start in the surface
 * bubble with its line; a quoted message on top in the bubble's own tint;
 * a voice message or a call as its word with its glyph; under each the clock
 * time, „bearbeitet"
 * when edited. A discussion marker is the web's pill: who, „kommentiert in
 * {title}", the text's first 80 characters.
 *
 * The input row (4477cf) under the history, as the web's: the 0.1.37
 * multi-line field („Nachricht schreiben", „Nachricht…", up to five lines)
 * and, once something is typed, the round primary send button („Senden").
 * Sending stores the message, then hands it to the line ([ChatView.send]);
 * the field empties at once, as on the web. The plus before the field (7428)
 * opens „Fotos & Videos" (Android's own picker, no permission) and „Dokument";
 * several at once, each a message of its own (`ChatFiles`). „Kamera" (7428c)
 * asks for the camera and takes one photo ([CameraShot]). „Aus der Wolke" stands
 * there with its part, as the emoji button does — one that
 * does nothing is a dead end (0.1.78).
 *
 * Pictures and files (4477cx), as the web's ImageBubble / PlainFileBubble:
 * the bytes come from the core's media store by the message's `mediaId`
 * ([ChatView.bytes], off the main thread). A picture stands in the bubble at
 * most 256 dp high, rounded; a tap opens it large over the chat (back or a
 * tap closes it). A file is the tinted row with the download glyph and its
 * name, its text under it. While the bytes are not (yet) on this device the
 * row „Lädt …" with the picture glyph stands in their place.
 *
 * Not yet: saving or opening a file, the „Original laden" tile of a
 * preview-only device, the voice player, the send state behind an own message, replies and editing, the
 * draft kept over leaving, the history-restore question, the chat menu.
 */

/** The chat with its data: read off the main thread, again whenever a card changes; opening it reads it. */
@Composable
fun ChatHost(
    chat: ChatView,
    id: String,
    name: String,
    subscribe: (() -> Unit) -> () -> Unit,
    onDetail: () -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onTask: (task: String, message: String) -> Unit,
) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(id) {
        val stop = subscribe { tick++ }
        onDispose { stop() }
    }
    var shown by remember(id) { mutableStateOf<ChatView.Shown?>(null) }
    Reread(id, tick = { tick }) {
        shown = withContext(Dispatchers.Default) { chat.read(id) }
    }
    // Opened is read (the web's clearChatUnread + noteChatRead), once per opening.
    LaunchedEffect(id) {
        withContext(Dispatchers.Default) { runCatching { chat.markRead(id, System.currentTimeMillis()) } }
    }
    // What comes in while the chat is looked at is read too (the web's live message into the open chat).
    val window = LocalWindowInfo.current
    LaunchedEffect(id) {
        snapshotFlow { tick to window.isWindowFocused }.conflate().collect { (_, looking) ->
            if (looking) withContext(Dispatchers.Default) { runCatching { chat.markArrived(id, System.currentTimeMillis()) } }
        }
    }
    val scope = rememberCoroutineScope()
    val send: ((String) -> Unit)? = if (!chat.canSend) null else { text ->
        scope.launch {
            withContext(Dispatchers.IO) { runCatching { chat.send(id, name, text, System.currentTimeMillis()) } }
            tick++
        }
    }
    // 4477gc: the record button opens the placeholder page (4477i) until voice is native.
    var recording by rememberSaveable(id) { mutableStateOf(false) }
    if (recording) {
        BackHandler { recording = false }
        ModulePlaceholderScreen(PlaceholderPage(label(R.string.chat__startRecording), R.drawable.ic_mic, tone = null), onBack = { recording = false }, onMenu = onMenu)
        return
    }
    val context = LocalContext.current
    val picked: ((List<Uri>) -> Unit)? = chat.files?.let { files -> { uris -> files.sendPicked(context, id, name, uris) } }
    ChatScreen(shown, name, onDetail, onBack, onMenu, send, onRecord = { recording = true }, onTask = onTask, onPicked = picked, onPhoto = chat.files?.let { files -> { jpeg -> files.sendPhoto(id, name, jpeg) } }, here = chat::has) { m -> chat.bytes(m) }
}

/** The screen itself; [shown] null while the first read runs. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    shown: ChatView.Shown?,
    name: String,
    onDetail: () -> Unit,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onSend: ((String) -> Unit)? = null,
    onRecord: () -> Unit = {},
    onTask: (task: String, message: String) -> Unit = { _, _ -> },
    onPicked: ((List<Uri>) -> Unit)? = null,
    onPhoto: ((ByteArray) -> Unit)? = null,
    here: (ChatView.Message) -> Boolean = { false },
    media: (ChatView.Message) -> ByteArray? = { null },
) {
    var large by remember { mutableStateOf<ImageBitmap?>(null) }
    large?.let { pic -> LargePicture(pic) { large = null } }
    Scaffold(
        topBar = {
            PageTop(
                title = {
                    Text(
                        name,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.clickable(onClickLabel = label(R.string.chat__openContactDetail), role = Role.Button, onClick = onDetail),
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                // 4477gb: the AppHeader's avatar menu (Vision rule 173), as on every native page.
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            if (onSend != null && shown?.roomId != null) Composer(onSend, onRecord, onPicked, onPhoto)
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val today by liveToday()
        if (shown == null) return@Scaffold
        val messages = shown.messages
        // 4.124: a day bar opens at the first message of a day (the web's dayBarCuts);
        // a message without a moment opens none and does not end the running day.
        val bars = remember(messages) { dayBarCuts(messages) }
        // 4477gu: follow to the newest message as the web's scrollToBottom on every new
        // message; the reversed list otherwise keeps the old newest in view and the new
        // bubble lands behind the composer.
        val listState = rememberLazyListState()
        val newest = messages.lastOrNull()?.id
        LaunchedEffect(newest) { if (newest != null) listState.animateScrollToItem(0) }
        LazyColumn(
            Modifier.fillMaxSize().padding(inner),
            state = listState,
            reverseLayout = true,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(messages.asReversed(), key = { it.id }) { m ->
                Column {
                    bars[m.id]?.let { DayBar(it, today) }
                    if (m.kind == "task_discussion_marker") TaskPill(m, name) { m.taskId?.let { onTask(it, m.id) } } else Bubble(m, media, here) { large = it }
                }
            }
        }
    }
}

/**
 * A device-local calendar day as one number, yyyymmdd (the web's `messageDayKey`;
 * no java.time below API 26).
 */
internal fun dayKey(at: Long): Int {
    val c = Calendar.getInstance().apply { timeInMillis = at }
    return c.get(Calendar.YEAR) * 10_000 + (c.get(Calendar.MONTH) + 1) * 100 + c.get(Calendar.DAY_OF_MONTH)
}

/** The day each message opens a bar for, by message id (the web's `dayBarCuts` over `messageDayKey`). */
internal fun dayBarCuts(messages: List<ChatView.Message>): Map<String, Long> {
    var last: Int? = null
    val cuts = HashMap<String, Long>()
    for (m in messages) {
        val at = m.at ?: continue
        val day = dayKey(at)
        if (day == last) continue
        last = day
        cuts[m.id] = at
    }
    return cuts
}

/** Today's day key, moving on at midnight while the chat stays open (the web's `useToday`). */
@Composable
private fun liveToday(): State<Int> = produceState(dayKey(System.currentTimeMillis())) {
    while (true) {
        val next = Calendar.getInstance().apply {
            add(Calendar.DAY_OF_YEAR, 1)
            set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
        }
        delay((next.timeInMillis - System.currentTimeMillis()).coerceAtLeast(1_000L))
        value = dayKey(System.currentTimeMillis())
    }
}

/** The web's day bar: „Heute“, „Gestern“, an older day as its date in the app language, on an opaque pill. */
@Composable
private fun DayBar(at: Long, today: Int) {
    val c = Aregoland.colors
    val locale = appFormatLocale()
    val yesterday = remember(today) { dayKey(Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, -1) }.timeInMillis) }
    val text = when (dayKey(at)) {
        today -> label(R.string.chat__today)
        yesterday -> label(R.string.chat__yesterday)
        else -> remember(at, locale) { SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(java.util.Date(at)) }
    }
    Box(Modifier.fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
        Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = c.textMuted,
            modifier = Modifier.background(c.surface, RoundedCornerShape(50)).border(1.dp, c.line, RoundedCornerShape(50))
                .padding(horizontal = 12.dp, vertical = 4.dp),
        )
    }
}

/** The web's `PlusIconWrapper`: what goes into the chat besides text. */
@Composable
private fun AttachMenu(onPicked: (List<Uri>) -> Unit, onCamera: (() -> Unit)?) {
    val take by rememberUpdatedState(onPicked)
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { take(it) }
    val documents = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { take(it) }
    var open by remember { mutableStateOf(false) }
    Box {
        RoundButton(onClick = { open = true }) { Glyph(R.drawable.ic_plus, label(R.string.chat__attach__label)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(
                text = { Text(label(R.string.chat__attach__photos)) },
                leadingIcon = { Glyph(R.drawable.ic_image, contentDescription = null) },
                onClick = {
                    open = false
                    runCatching { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
                },
            )
            if (onCamera != null) DropdownMenuItem(
                text = { Text(label(R.string.chat__attach__camera)) },
                leadingIcon = { Glyph(R.drawable.ic_camera, contentDescription = null) },
                onClick = {
                    open = false
                    onCamera()
                },
            )
            DropdownMenuItem(
                text = { Text(label(R.string.chat__attach__document)) },
                leadingIcon = { Glyph(R.drawable.ic_file_text, contentDescription = null) },
                onClick = {
                    open = false
                    runCatching { documents.launch(arrayOf("*/*")) }
                },
            )
        }
    }
}

/** The input row: the plus, the multi-line field and, with something typed, the send button. */
@Composable
private fun Composer(onSend: (String) -> Unit, onRecord: () -> Unit, onPicked: ((List<Uri>) -> Unit)?, onPhoto: ((ByteArray) -> Unit)?) {
    val c = Aregoland.colors
    val context = LocalContext.current
    var camera by remember { mutableStateOf(false) }
    // The refusal when the camera does not open; stays until the next try, as on the web.
    var noCamera by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) camera = true else noCamera = true }
    val openCamera: (() -> Unit)? = if (onPhoto == null) null else ({
        noCamera = false
        if (hasCamera(context)) camera = true else ask.launch(Manifest.permission.CAMERA)
    })
    if (camera && onPhoto != null) CameraShot(
        onPhoto = { jpeg ->
            camera = false
            onPhoto(jpeg)
        },
        onFail = {
            camera = false
            noCamera = true
        },
        onClose = { camera = false },
    )
    var text by rememberSaveable { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().background(c.surface).imePadding().navigationBarsPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            onPicked?.let { AttachMenu(it, openCamera) }
            val fieldLabel = label(R.string.chat__input__label)
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text(label(R.string.chat__input__placeholder)) },
                minLines = 1,
                maxLines = 5,
                modifier = Modifier.weight(1f).semantics { contentDescription = fieldLabel },
            )
            if (text.isNotBlank()) {
                FilledIconButton(
                    onClick = {
                        val out = text
                        text = ""
                        onSend(out)
                    },
                    modifier = Modifier.size(48.dp),
                    colors = IconButtonDefaults.filledIconButtonColors(containerColor = c.accent, contentColor = c.accentFg),
                ) {
                    Glyph(R.drawable.ic_send, label(R.string.chat__send), modifier = Modifier.mirrorInRtl())
                }
            } else {
                // The web's secondary button with the microphone („Sprachnachricht aufnehmen", chat.startRecording).
                RoundButton(onClick = onRecord) {
                    Glyph(R.drawable.ic_mic, label(R.string.chat__startRecording))
                }
            }
        }
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
            if (noCamera) ErrorLine(label(R.string.chat__camera__openFailed), Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp))
        }
    }
}

/** One message: mine at the end in the accent, theirs at the start on the surface with its line. */
@Composable
private fun Bubble(m: ChatView.Message, media: (ChatView.Message) -> ByteArray?, here: (ChatView.Message) -> Boolean, onLarge: (ImageBitmap) -> Unit) {
    val c = Aregoland.colors
    val ink = if (m.mine) c.accentFg else c.text
    val shape = if (m.mine) RoundedCornerShape(16.dp, 0.dp, 16.dp, 16.dp) else RoundedCornerShape(0.dp, 16.dp, 16.dp, 16.dp)
    Box(Modifier.fillMaxWidth(), contentAlignment = if (m.mine) Alignment.CenterEnd else Alignment.CenterStart) {
        Column(
            Modifier.widthIn(max = (LocalConfiguration.current.screenWidthDp * 0.75f).dp)
                .background(if (m.mine) c.accent else c.surface, shape)
                .then(if (m.mine) Modifier else Modifier.border(1.dp, c.line, shape))
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            m.reply?.let { (who, text) ->
                Column(
                    Modifier.padding(bottom = 8.dp).background(ink.copy(alpha = 0.15f), RoundedCornerShape(8.dp)).padding(8.dp),
                ) {
                    // „Du" is the stored mark of an own message, not a text to show (card 0 0.134.8, 6785).
                    Text(if (who == "Du") label(R.string.contactDetail__you) else who, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold, color = ink.copy(alpha = 0.8f))
                    Text(text, style = MaterialTheme.typography.labelSmall, color = ink.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            val carries = m.mediaId != null || m.fileData != null
            // The web's isVoiceMessage: a voice message may travel as a file.
            val voice = m.kind == "audio" || (m.kind == "file" && (m.fileName?.lowercase()?.startsWith("voice.") == true || m.fileMime?.startsWith("audio/") == true))
            when {
                voice -> MediaLine(R.drawable.ic_mic, label(R.string.chat__messageText__voice), ink)
                m.kind == "image" && carries -> PictureBubble(m, media, ink, onLarge)
                m.kind == "image" -> MediaLine(R.drawable.ic_image, label(R.string.chat__messageText__image), ink)
                m.kind == "file" && carries -> {
                    FileBubble(m, here, ink)
                    if (m.text.isNotEmpty()) {
                        Text(m.text, fontSize = 15.sp, lineHeight = 22.sp, color = ink)
                    }
                }
                m.kind == "file" -> MediaLine(R.drawable.ic_file_text, m.fileName ?: label(R.string.chat__file__fallbackName), ink)
                m.kind == "call" -> MediaLine(R.drawable.ic_phone, label(R.string.chat__messageText__call), ink)
                else -> Text(m.text, fontSize = 15.sp, lineHeight = 22.sp, color = ink)
            }
            Row(
                Modifier.align(Alignment.End).padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (m.edited) Text(label(R.string.chat__edited), fontSize = 10.sp, fontStyle = FontStyle.Italic, color = ink.copy(alpha = 0.8f))
                Text(clockText(m.clock), fontSize = 10.sp, color = ink.copy(alpha = 0.8f))
                if (m.mine) m.sign?.let { SendingSign(it, ink.copy(alpha = 0.8f)) }
            }
        }
    }
}

/**
 * 4477fy, the web's `SendingSign` (0.1.68, 6290): the glyph behind an own
 * message's time — X not delivered, one tick sent (a Nest of the recipient
 * holds it), two ticks delivered, the clock with its word „undeliverable"
 * standing visibly (rule 146); the others are named for the screen reader.
 */
@Composable
private fun SendingSign(kind: String, ink: androidx.compose.ui.graphics.Color) {
    val (glyph, word) = when (kind) {
        "not-delivered" -> R.drawable.ic_x to R.string.chat__delivery__notDelivered
        "sent" -> R.drawable.ic_check to R.string.chat__delivery__sent
        "delivered" -> R.drawable.ic_check_check to R.string.chat__delivery__delivered
        "undeliverable" -> R.drawable.ic_clock to R.string.chat__delivery__undeliverable
        else -> return
    }
    val text = label(word)
    // 4477go: the glyph grows with the font like the time beside it (13 at the base size).
    val size = with(LocalDensity.current) { 13.sp.toDp() }
    if (kind == "undeliverable") {
        Row(horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(glyph, contentDescription = null, tint = ink, size = size)
            Text(text, fontSize = 10.sp, color = ink)
        }
    } else {
        Glyph(glyph, contentDescription = text, tint = ink, size = size)
    }
}

/** A picture read from the store, decoded to at most [PICTURE_EDGE] px; null while reading or when it cannot be shown. */
@Composable
private fun picture(m: ChatView.Message, media: (ChatView.Message) -> ByteArray?): State<ImageBitmap?> =
    produceState<ImageBitmap?>(null, m.id, m.mediaId) {
        value = withContext(Dispatchers.IO) { runCatching { media(m)?.let(::decodePicture) }.getOrNull() }
    }

/** Decodes [bytes] scaled down by powers of two while its longer edge stays at least [edge] px. */
internal fun decodePicture(bytes: ByteArray, edge: Int = PICTURE_EDGE): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= edge) sample *= 2
    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)?.asImageBitmap()
}

private const val PICTURE_EDGE = 1600

/** The web's ImageBubble: the picture, at most 256 dp high; a tap opens it large. */
@Composable
private fun PictureBubble(m: ChatView.Message, media: (ChatView.Message) -> ByteArray?, ink: androidx.compose.ui.graphics.Color, onLarge: (ImageBitmap) -> Unit) {
    val pic by picture(m, media)
    val shown = pic ?: return MediaLine(R.drawable.ic_image, label(R.string.chat__mediaLoading), ink)
    val alt = m.fileName ?: label(R.string.chat__image__alt)
    Image(
        bitmap = shown,
        contentDescription = alt,
        contentScale = ContentScale.Fit,
        modifier = Modifier.padding(bottom = 4.dp).heightIn(max = 256.dp).clip(RoundedCornerShape(8.dp))
            .clickable(onClickLabel = label(R.string.chat__image__previewAlt), role = Role.Image) { onLarge(shown) },
    )
}

/** The web's PlainFileBubble: the tinted row with the download glyph and the file's name, once its bytes are here. */
@Composable
private fun FileBubble(m: ChatView.Message, has: (ChatView.Message) -> Boolean, ink: androidx.compose.ui.graphics.Color) {
    val here by produceState<Boolean?>(null, m.id, m.mediaId) {
        value = withContext(Dispatchers.IO) { runCatching { has(m) }.getOrDefault(false) }
    }
    if (here != true) return MediaLine(R.drawable.ic_image, label(R.string.chat__mediaLoading), ink)
    Row(
        Modifier.padding(bottom = 4.dp).background(ink.copy(alpha = 0.15f), RoundedCornerShape(8.dp)).padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Glyph(R.drawable.ic_download, contentDescription = null, tint = ink, size = 18.dp)
        Text(m.fileName ?: label(R.string.chat__file__fallbackName), fontSize = 14.sp, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The picture large over the chat (the web's preview); back or a tap closes it. */
@Composable
private fun LargePicture(pic: ImageBitmap, onClose: () -> Unit) {
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(
            Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.9f))
                .clickable(onClickLabel = label(R.string.common__close), role = Role.Button, onClick = onClose),
            contentAlignment = Alignment.Center,
        ) {
            Image(bitmap = pic, contentDescription = label(R.string.chat__image__previewAlt), contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize().padding(16.dp))
        }
    }
}

/** A message whose bytes are not on this device: its word with its glyph. */
@Composable
private fun MediaLine(glyph: Int, word: String, ink: androidx.compose.ui.graphics.Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.heightIn(min = 24.dp)) {
        Glyph(glyph, contentDescription = null, tint = ink, size = 18.dp)
        Text(word, fontSize = 15.sp, color = ink)
    }
}

/** A discussion marker (1155d): the web's pill — who, in which task, the text's start; mine with the accent line. A tap leads to the comment in Alltag (4477ye). */
@Composable
private fun TaskPill(m: ChatView.Message, name: String, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val shape = RoundedCornerShape(12.dp)
    val who = if (m.mine) label(R.string.day__miniChatYou) else name
    val verb = label(R.string.day__taskDiscussionVerb, m.taskTitle ?: label(R.string.day__miniChatFallbackTitle))
    val preview = if (m.text.length > 80) m.text.take(80) + "…" else m.text
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Row(
            Modifier.widthIn(max = (LocalConfiguration.current.screenWidthDp * 0.85f).dp)
                .clip(shape).background(c.surface).border(1.dp, if (m.mine) c.accent.copy(alpha = 0.4f) else c.line, shape)
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Glyph(R.drawable.ic_clipboard_list, contentDescription = null, tint = c.textMuted, size = 16.dp)
            Column {
                Text("$who · $verb", fontSize = 12.sp, color = c.textMuted)
                Text(preview, fontSize = 13.sp, color = c.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(clockText(m.clock), fontSize = 10.sp, color = c.textMuted)
            }
        }
    }
}

/** `formatClockStamp`: a stored „HH:MM" in the app language's own way; anything else as it stands. */
@Composable
internal fun clockText(stamp: String): String {
    val locale = appFormatLocale()
    return remember(stamp, locale) { formatClock(stamp, locale) }
}

internal fun formatClock(stamp: String, locale: Locale): String {
    val hit = Regex("""^(\d{1,2}):(\d{2})""").find(stamp) ?: return stamp
    val h = hit.groupValues[1].toInt()
    val m = hit.groupValues[2].toInt()
    if (h > 23 || m > 59) return stamp
    val cal = Calendar.getInstance().apply { set(2000, 0, 1, h, m, 0) }
    return DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(cal.time)
}
