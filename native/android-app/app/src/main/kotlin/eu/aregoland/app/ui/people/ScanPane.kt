package eu.aregoland.app.ui.people

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.AddDevice
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.RoundButton
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * The QR screen's tab „Scannen" (card 4 adding a contact, 4.140; cover
 * 4477ew, designer order 4477df) — the web's QRCodeScreen.tsx scan mode:
 *
 *  * the camera field ([CameraField], square, at most 320 wide) with the line
 *    „Richte die Kamera auf einen QR-Code"; the camera starts with the tab,
 *    so the web's „Kamera starten" never stands; refused or missing, the
 *    field's own inline error;
 *  * what the camera read goes through the one reader ([ScanClassify]) off
 *    the main thread — a spinner while it asks the server;
 *  * a contact: the card with the initial, the name, the AL-ID in mono (else
 *    „AL-ID unbekannt") with „Angabe aus dem Code — …", the question, the
 *    main button „Kontakt hinzufügen" and the square cancel; the add is
 *    [ShortCodeRedeem.add] — the same mutual add as the typed code — and a
 *    refusal stands under the buttons in danger;
 *  * added: the web's accent card („In deinen Kontakten gespeichert", the name,
 *    the amber line when the pairing did not go out, „Weiteren Code
 *    scannen");
 *  * a contact code the server refused: the warning card with its reason and
 *    „Weiteren Code scannen";
 *  * a house invitation: „Haus-Einladung erkannt", the question and
 *    „Beitreten", which leads to the page „Haus" (4478dt);
 *  * a new device: [DeviceResult] (4476bw);
 *  * every other kind: the web's generic „Gescannter Inhalt" card naming the
 *    kind (`scan.kind…`); its text with „Kopieren" only where the text holds
 *    no secret — a recovery key and a 2FA code are named, never shown.
 *
 * Cancel and „Weiteren Code scannen" stand the camera anew (a new key).
 */
@Composable
internal fun ScanPane(scan: ScanClassify, redeem: ShortCodeRedeem, devices: AddDevice?, onInvite: ((String) -> Unit)? = null) {
    val scope = rememberCoroutineScope()
    var round by remember { mutableIntStateOf(0) }
    var reading by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ScanClassify.Scan?>(null) }
    val again: () -> Unit = {
        result = null
        reading = false
        round++
    }
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        when (val r = result) {
            null -> {
                key(round) {
                    Column(Modifier.widthIn(max = 320.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        CameraField(
                            onText = { raw ->
                                if (!reading) {
                                    reading = true
                                    scope.launch {
                                        result = withContext(Dispatchers.IO) { scan.classify(raw) }
                                        reading = false
                                    }
                                }
                            },
                            modifier = Modifier.border(1.dp, c.line, RoundedCornerShape(24.dp)),
                        )
                    }
                }
                if (reading) CircularProgressIndicator(color = c.accent, modifier = Modifier.size(24.dp))
                Text(
                    label(R.string.qrScreen__pointCamera),
                    Modifier.widthIn(max = 320.dp),
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.textMuted,
                    textAlign = TextAlign.Center,
                )
            }
            is ScanClassify.Scan.Contact -> ContactResult(r, redeem, again)
            is ScanClassify.Scan.ContactFailed -> FailedResult(r.text, again)
            is ScanClassify.Scan.SpaceInvite -> if (onInvite != null) InviteResult(r, onInvite, again) else ScannedContent(r, again)
            is ScanClassify.Scan.Device -> if (devices != null) DeviceResult(r, devices, again) else ScannedContent(r, again)
            else -> ScannedContent(r, again)
        }
    }
}

/** A found person: ask, then add mutually at the tap; added, the accent card. */
@Composable
private fun ContactResult(found: ScanClassify.Scan.Contact, redeem: ShortCodeRedeem, again: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val unknown = label(R.string.menschen__unknownLabel)
    val name = (found.payload.opt("displayName") as? String)?.trim()?.ifEmpty { null }
        // 6958: a code without a name is called by the AL-ID it carries.
        ?: ShortCodeRedeem.normalizeAlId(found.payload.opt("al_id")) ?: unknown
    val alId = ShortCodeRedeem.normalizeAlId(found.payload.opt("al_id"))
    var adding by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var added by remember { mutableStateOf<ShortCodeRedeem.Outcome.Added?>(null) }
    var asked by remember { mutableStateOf(false) }
    var childLocked by remember { mutableStateOf(false) }
    LaunchedEffect(redeem) { childLocked = withContext(Dispatchers.IO) { runCatching { redeem.childLocked() }.getOrDefault(false) } }

    // One group without spacing: the empty places for what is read out later take
    // no height and no gap; what comes into them brings its own (4476da, 0.1.64).
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().widthIn(max = 384.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
            // 1349e/2758: the ask lies with the guardians; the row of it stands in Menschen.
            if (asked) {
                Column(
                    Modifier.fillMaxWidth().background(c.iconPinkSoft, RoundedCornerShape(16.dp))
                        .border(1.dp, c.iconPink.copy(alpha = 0.3f), RoundedCornerShape(16.dp)).padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(64.dp).background(c.iconPinkSoft, CircleShape), contentAlignment = Alignment.Center) {
                        Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.iconPink, size = 28.dp)
                    }
                    Text(label(R.string.childLock__contactAskedTitle), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.iconPink, textAlign = TextAlign.Center)
                    Text(name, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                    Text(label(R.string.childLock__contactAskedDesc), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                    ScanAnother(again)
                }
            }
            added?.let { done ->
                Column(
                    Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(16.dp))
                        .border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(16.dp)).padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(64.dp).background(c.accentSoft, CircleShape), contentAlignment = Alignment.Center) {
                        Glyph(R.drawable.ic_user_plus, contentDescription = null, tint = c.accent, size = 28.dp)
                    }
                    Text(label(R.string.addContact__contactAdded), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.accent, textAlign = TextAlign.Center)
                    Text(done.name, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                    Text(label(R.string.addContact__connectedOnceMutual), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
                    if (!done.sent) {
                        Row(
                            Modifier.fillMaxWidth().background(c.warningSoft, RoundedCornerShape(12.dp))
                                .border(1.dp, c.warning.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(horizontal = 16.dp, vertical = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Glyph(R.drawable.ic_smartphone, contentDescription = null, tint = c.warning, size = 16.dp)
                            Text(label(R.string.addContact__pairingDeliveryFailed), style = MaterialTheme.typography.bodySmall, color = c.warning)
                        }
                    }
                    ScanAnother(again)
                }
            }
        }
        if (added == null && !asked) ResultCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Box(Modifier.size(56.dp).background(c.iconBlueSolid, CircleShape), contentAlignment = Alignment.Center) {
                    Text(name.take(1).uppercase(), color = Color.White, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                }
                Column(Modifier.weight(1f)) {
                    Text(name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text)
                    if (alId != name) Text(
                        alId ?: label(R.string.profile__alIdUnknown),
                        style = MaterialTheme.typography.bodyMedium,
                        fontFamily = if (alId != null) FontFamily.Monospace else null,
                        color = c.textMuted,
                    )
                    if (alId != null) Text(label(R.string.qrScreen__alIdClaimed), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
            }
            Text(label(if (childLocked) R.string.childLock__contactAskQuestion else R.string.qrScreen__addContactQuestion), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            Column {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Button(
                        onClick = {
                            if (!adding) {
                                adding = true
                                error = null
                                scope.launch {
                                    val out = withContext(Dispatchers.IO) { redeem.add(found.payload, unknown, inPerson = found.inPerson) }
                                    adding = false
                                    when (out) {
                                        is ShortCodeRedeem.Outcome.Added -> added = out
                                        is ShortCodeRedeem.Outcome.Refused -> error = textOf(context, out.text)
                                        is ShortCodeRedeem.Outcome.Asked -> asked = true
                                    }
                                }
                            }
                        },
                        enabled = !adding,
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
                    ) {
                        if (adding) {
                            CircularProgressIndicator(color = c.accentFg, strokeWidth = 2.dp, modifier = Modifier.size(18.dp))
                        } else {
                            Glyph(R.drawable.ic_user_plus, contentDescription = null, size = 18.dp)
                        }
                        Text(label(if (childLocked) R.string.childLock__contactAskButton else R.string.people__addContact), modifier = Modifier.padding(start = 8.dp))
                    }
                    RoundButton(onClick = again, enabled = !adding) {
                        Glyph(R.drawable.ic_x, label(R.string.common__cancel), size = 18.dp)
                    }
                }
                Box(Modifier.refusalInView(error, standing = true).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                    error?.let { ErrorLine(it, Modifier.padding(top = 12.dp)) }
                }
            }
        }
    }
}

/** A house invitation (328d): named, asked, handed to the page „Haus", which looks it up. */
@Composable
private fun InviteResult(found: ScanClassify.Scan.SpaceInvite, onInvite: (String) -> Unit, again: () -> Unit) {
    val c = Aregoland.colors
    val detected = label(R.string.qrScreen__spaceInviteDetected)
    ResultCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Box(Modifier.size(56.dp).background(c.iconVioletSolid, RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_house, contentDescription = null, tint = Color.White, size = 26.dp)
            }
            Column(Modifier.weight(1f)) {
                Text(found.spaceName.ifEmpty { detected }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text)
                if (found.spaceName.isNotEmpty()) Text(detected, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
        Text(
            if (found.spaceName.isNotEmpty()) label(R.string.qrScreen__spaceInviteConfirm, found.spaceName) else label(R.string.qrScreen__spaceInviteConfirmNoName),
            style = MaterialTheme.typography.bodyMedium, color = c.textMuted,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(
                onClick = { onInvite(found.raw) },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
            ) {
                Glyph(R.drawable.ic_house, contentDescription = null, size = 18.dp)
                Text(label(R.string.qrScreen__spaceInviteJoin), modifier = Modifier.padding(start = 8.dp))
            }
            OutlinedIconButton(onClick = again, modifier = Modifier.size(48.dp)) { Glyph(R.drawable.ic_x, label(R.string.common__cancel), size = 18.dp) }
        }
    }
}

/** A contact code the server refused: the reason where it did not go, and scan another (1349e). */
@Composable
private fun FailedResult(textKey: String, again: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    ResultCard {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(R.drawable.ic_circle_alert, contentDescription = null, tint = c.warning, size = 20.dp)
            Text(textOf(context, textKey), style = MaterialTheme.typography.bodyMedium, color = c.text)
        }
        ScanAnother(again, alignStart = true)
    }
}

/**
 * Every other kind until its own slice: „Gescannter Inhalt" and the kind's
 * name; the text with copy only where it is no secret.
 */
@Composable
private fun ScannedContent(scan: ScanClassify.Scan, again: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    val raw = shownText(scan)
    ResultCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(48.dp).background(c.surface2, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_file_text, contentDescription = null, tint = c.textMuted, size = 22.dp)
            }
            Column(Modifier.weight(1f)) {
                Text(label(R.string.qrScreen__scannedContent), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, color = c.text)
                Text(textOf(context, scan.kindKey), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
        if (raw != null) {
            SelectionContainer(
                Modifier.fillMaxWidth().heightIn(max = 160.dp).background(c.background, RoundedCornerShape(12.dp))
                    .verticalScroll(rememberScrollState()).padding(12.dp),
            ) {
                Text(raw, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace, color = c.textMuted)
            }
        }
        Column {
            Box(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                if (copied) Text(label(R.string.money__copied), Modifier.padding(bottom = 16.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                if (raw != null) {
                    OutlinedButton(
                        onClick = {
                            clipboard.setText(AnnotatedString(raw))
                            copied = true
                            scope.launch {
                                delay(2_000)
                                copied = false
                            }
                        },
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                    ) {
                        if (copied) Glyph(R.drawable.ic_check, contentDescription = null, size = 18.dp)
                        Text(label(if (copied) R.string.money__copied else R.string.common__copy), modifier = Modifier.padding(start = if (copied) 8.dp else 0.dp))
                    }
                    RoundButton(onClick = again) {
                        Glyph(R.drawable.ic_x, label(R.string.common__cancel), size = 18.dp)
                    }
                } else {
                    OutlinedButton(onClick = again, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                        Text(label(R.string.qrScreen__scanAnother))
                    }
                }
            }
        }
    }
}

/** The text a generic card may show: never a recovery key, a 2FA secret or a child ticket. */
private fun shownText(scan: ScanClassify.Scan): String? = when (scan) {
    is ScanClassify.Scan.VaultDevice -> scan.raw
    is ScanClassify.Scan.SpaceInvite -> scan.raw
    is ScanClassify.Scan.Theme -> scan.raw
    is ScanClassify.Scan.Link -> scan.url
    is ScanClassify.Scan.Unknown -> scan.raw
    is ScanClassify.Scan.Payment -> scan.transfer.let { t: JSONObject -> t.toString(2) }
    else -> null
}

/** A text key's words in the current language; the general error when the key has none. */
private fun textOf(context: android.content.Context, key: String): String {
    val id = LegalPages.resId(context, key)
    return context.getString(if (id != 0) id else R.string.common__error)
}

@Composable
internal fun ResultCard(content: @Composable () -> Unit) {
    val c = Aregoland.colors
    Column(
        Modifier.widthIn(max = 384.dp).fillMaxWidth().background(c.surface, RoundedCornerShape(16.dp))
            .border(1.dp, c.line, RoundedCornerShape(16.dp)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) { content() }
}

@Composable
internal fun ScanAnother(again: () -> Unit, alignStart: Boolean = false) {
    OutlinedButton(onClick = again, modifier = if (alignStart) Modifier else Modifier.padding(top = 4.dp)) {
        Text(label(R.string.qrScreen__scanAnother))
    }
}
