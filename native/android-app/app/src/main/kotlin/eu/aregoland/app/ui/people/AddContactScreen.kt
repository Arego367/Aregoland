@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.people

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.people.MyCode
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.help.HelpPageFrame
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Kontakt hinzufügen" on native (card 4 adding a contact, 4.140; cover
 * 4477eb, designer order 4477df) — the web's AddContactScreen.tsx through the
 * Native-Bausteine mapping: the 0.1.1 header „Kontakt hinzufügen" with back
 * and the avatar menu; a locked child's pink card (its title and line) above
 * everything; the verify wall's notice while the account has no level
 * (1056n: the line and „Nenn uns dabei diese Nummer:" with the AL-ID, else the
 * device id); then two collapsible cards (0.1.5), only one open at a time:
 *
 *  * my own code — the QR screen's card „QR-Code zum Scannen" itself
 *    ([OwnQrFold]), only where I may show it (`contact:qr-show`), open first;
 *  * „+ Kontakt" with the pink tile: the tabs „Kurzcode" / „QR-Code"
 *    (0.1.35); where only in person is allowed (441k) no tabs, the accent
 *    notice „Scanne den QR-Code …" and the QR part alone. Kurzcode: the
 *    six-box code field (0.1.37: A–Z and 2–9, typed small letters taken
 *    large, a pasted code fills the boxes), the hint under it, the refusal in
 *    the field's place in danger, the wide button „Kontakt hinzufügen" —
 *    „Wird geprüft …" with a spinner while [ShortCodeRedeem.redeem] runs. QR:
 *    the hint and the big button „QR-Code scannen" ([onScan], the one
 *    scanner on the QR screen; until 4477dj stands it opens the QR screen).
 *
 * Added: the success view in the card — the check in the accent circle, the
 * name, the AL-ID in mono (else „AL-ID unbekannt") with „Angabe aus dem Code —
 * von Aregoland nicht geprüft", „In deinen Kontakten gespeichert" and, when the
 * pairing did not reach the server, the amber line that it tries again.
 */
@Composable
fun AddContactScreen(
    redeem: ShortCodeRedeem,
    my: MyCode?,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onScan: () -> Unit,
) {
    var facts by remember { mutableStateOf<PageFacts?>(null) }
    LaunchedEffect(redeem) {
        facts = withContext(Dispatchers.IO) {
            runCatching {
                PageFacts(
                    childLocked = redeem.childLocked(),
                    inPersonOnly = redeem.inPersonOnly(),
                    unverified = redeem.unverified(),
                    wallId = redeem.wallId(),
                    showOwnCode = my?.mayShow() == true,
                )
            }.getOrNull() ?: PageFacts(childLocked = true, inPersonOnly = true, unverified = false, wallId = null, showOwnCode = false)
        }
    }
    val f = facts
    HelpPageFrame(label(R.string.addContact__title), onBack, onMenu) {
        if (f == null) return@HelpPageFrame
        if (f.childLocked) ChildLockedCard()
        if (f.unverified) VerifyWallNotice(f.wallId)
        // Each visit starts anew, as the web (4477fq).
        var open by remember { mutableStateOf(if (f.showOwnCode) "code" else "add") }
        val toggle: (String) -> Unit = { section -> open = if (open == section) "" else section }
        if (f.showOwnCode && my != null) {
            OwnQrFold(rememberOwnCode(my), open == "code") { toggle("code") }
        }
        val c = Aregoland.colors
        FoldCard(
            title = label(R.string.addContact__addMenu__addContact),
            glyph = R.drawable.ic_user_plus,
            tone = c.iconPink to c.iconPinkSoft,
            open = open == "add",
            onToggle = { toggle("add") },
        ) {
            Box(Modifier.padding(16.dp)) { AddView(redeem, f.inPersonOnly, onScan) }
        }
    }
}

private class PageFacts(
    val childLocked: Boolean,
    val inPersonOnly: Boolean,
    val unverified: Boolean,
    val wallId: String?,
    val showOwnCode: Boolean,
)

/** The pink card of a locked child (1349e): who decides, and the way below it stays. */
@Composable
private fun ChildLockedCard() {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().background(c.iconPinkSoft, RoundedCornerShape(16.dp))
            .border(1.dp, c.iconPink.copy(alpha = 0.3f), RoundedCornerShape(16.dp)).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(56.dp).background(c.iconPinkSoft, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.iconPink, size = 28.dp)
        }
        Text(
            label(R.string.childLock__addContactTitle),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.iconPink, textAlign = TextAlign.Center,
        )
        Text(label(R.string.childLock__addContactBlocked), style = MaterialTheme.typography.bodyMedium, color = c.iconPink, textAlign = TextAlign.Center)
    }
}

/** 1056n: the accent notice at the level-0 wall — the line and the number to name. */
@Composable
private fun VerifyWallNotice(id: String?) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp))
            .border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(12.dp),
    ) {
        Text(label(R.string.verifyWall__socialBlocked), style = MaterialTheme.typography.bodyMedium, color = c.text)
        if (id != null) {
            Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(label(R.string.verifyWall__yourId), style = MaterialTheme.typography.bodyMedium, color = c.text)
                Spacer(Modifier.size(4.dp))
                Text(id, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, color = c.text)
            }
        }
    }
}

/** What the short code ended in, shown in the card. */
private class Done(val name: String, val alId: String?, val sent: Boolean)

/** The card „+ Kontakt": tabs, the short code, the QR way, the success view. */
@Composable
private fun AddView(redeem: ShortCodeRedeem, inPersonOnly: Boolean, onScan: () -> Unit) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tab by rememberSaveable { mutableStateOf(if (inPersonOnly) 1 else 0) }
    var code by rememberSaveable { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf<Done?>(null) }
    val unknown = label(R.string.menschen__unknownLabel)

    done?.let {
        SuccessView(it)
        return
    }

    val submit: () -> Unit = submit@{
        if (loading || code.length < ShortCodeRedeem.CODE_LENGTH) return@submit
        loading = true
        error = null
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { redeem.redeem(code, unknown) }
            loading = false
            when (outcome) {
                is ShortCodeRedeem.Outcome.Added -> done = Done(outcome.name, outcome.alId, outcome.sent)
                // A typed code never asks the guardians (only a scan in person does, 4477ff).
                is ShortCodeRedeem.Outcome.Asked -> Unit
                is ShortCodeRedeem.Outcome.Refused -> {
                    val id = LegalPages.resId(context, outcome.text)
                    error = if (id != 0) context.getString(id) else context.getString(R.string.common__error)
                }
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (inPersonOnly) {
            Row(
                Modifier.fillMaxWidth().background(c.accentSoft, RoundedCornerShape(12.dp))
                    .border(1.dp, c.accent.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.accent, size = 16.dp)
                Text(label(R.string.addContact__qrOnlyHint), style = MaterialTheme.typography.bodySmall, color = c.accent)
            }
        } else {
            PrimaryTabRow(selectedTabIndex = tab, containerColor = c.surface) {
                Tab(
                    selected = tab == 0,
                    onClick = { tab = 0; error = null },
                    text = { Text(label(R.string.addContact__shortCode)) },
                    icon = { Glyph(R.drawable.ic_hash, contentDescription = null, size = 18.dp) },
                )
                Tab(
                    selected = tab == 1,
                    onClick = { tab = 1; error = null },
                    text = { Text(label(R.string.common__qrCode)) },
                    icon = { Glyph(R.drawable.ic_qr_code, contentDescription = null, size = 18.dp) },
                )
            }
        }

        if (!inPersonOnly && tab == 0) {
            CodeField(
                code,
                name = label(R.string.addContact__shortCode),
                hint = label(R.string.addContact__enterShortCode),
                enabled = !loading,
                refusal = error,
                onChange = { typed -> code = typed.uppercase().filter { it in 'A'..'Z' || it in '2'..'9' }.take(ShortCodeRedeem.CODE_LENGTH) },
                onDone = submit,
            )
            Button(
                onClick = submit,
                enabled = !loading && code.length == ShortCodeRedeem.CODE_LENGTH,
                modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
            ) {
                if (loading) {
                    CircularProgressIndicator(Modifier.size(18.dp), color = c.accentFg, strokeWidth = 2.dp)
                } else {
                    Glyph(R.drawable.ic_user_plus, contentDescription = null, size = 18.dp)
                }
                Spacer(Modifier.size(8.dp))
                Text(label(if (loading) R.string.addContact__checking else R.string.addContact__addContact))
            }
        }

        if (inPersonOnly || tab == 1) {
            if (!inPersonOnly) {
                Text(label(R.string.addContact__scanQRHint), Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
            }
            Button(
                onClick = onScan,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
            ) {
                Column(Modifier.padding(vertical = 24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Box(Modifier.size(64.dp).background(c.accentFg.copy(alpha = 0.1f), CircleShape), contentAlignment = Alignment.Center) {
                        Glyph(R.drawable.ic_camera, contentDescription = null, size = 28.dp)
                    }
                    Text(label(R.string.addContact__scanQrButton), fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

/**
 * The code form of the input field (0.1.37): six boxes over one field, so a
 * pasted code fills them all and the back key crosses the box edge. The caller
 * keeps what its code can hold ([onChange] gets the text as typed). The label
 * is the field's name, the hint hangs under it, a refusal stands in the hint's
 * place in danger. [fieldModifier] sits on the boxes, for a caller that has to
 * know where they stand.
 */
@Composable
internal fun CodeField(value: String, name: String, hint: String, enabled: Boolean, refusal: String?, onChange: (String) -> Unit, onDone: () -> Unit, fieldModifier: Modifier = Modifier) {
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(name, style = MaterialTheme.typography.labelLarge, color = c.text)
        BasicTextField(
            value = value,
            onValueChange = onChange,
            enabled = enabled,
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
            modifier = fieldModifier.fillMaxWidth().semantics {
                contentDescription = name
                if (refusal != null) error(refusal)
            },
            decorationBox = { inner ->
                Box {
                    // The real field stays under the boxes, so the caret and paste keep working. It draws nothing:
                    // its text is larger than its place and showed in the first box's round corner (4476dp).
                    Box(Modifier.size(1.dp).alpha(0f)) { inner() }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (i in 0 until ShortCodeRedeem.CODE_LENGTH) {
                            val ch = value.getOrNull(i)
                            val focused = i == value.length.coerceAtMost(ShortCodeRedeem.CODE_LENGTH - 1)
                            val edge = when {
                                refusal != null -> c.danger
                                focused && enabled -> c.accent
                                else -> c.line
                            }
                            Box(
                                Modifier.weight(1f).aspectRatio(0.85f).background(c.surface, RoundedCornerShape(10.dp))
                                    .border(if (focused) 2.dp else 1.dp, edge, RoundedCornerShape(10.dp)),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(ch?.toString().orEmpty(), fontFamily = FontFamily.Monospace, fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = c.text)
                            }
                        }
                    }
                }
            },
        )
        Box(Modifier.refusalInView(refusal, standing = true).semantics { liveRegion = LiveRegionMode.Assertive }) {
            if (refusal != null) {
                ErrorLine(refusal)
            } else {
                Text(hint, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
        }
    }
}

/** Added: name, AL-ID (claimed by the code), the line, and the amber retry line when the pairing did not go out. */
@Composable
private fun SuccessView(done: Done) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().padding(vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box(Modifier.background(c.accentSoft, CircleShape).padding(20.dp)) {
            Glyph(R.drawable.ic_circle_check, contentDescription = null, tint = c.accent, size = 48.dp)
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(done.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = c.text, textAlign = TextAlign.Center)
            if (done.alId != done.name) Text(
                done.alId ?: label(R.string.profile__alIdUnknown),
                Modifier.padding(top = 4.dp),
                style = MaterialTheme.typography.bodyMedium,
                fontFamily = if (done.alId != null) FontFamily.Monospace else null,
                color = c.textMuted,
                textAlign = TextAlign.Center,
            )
            if (done.alId != null) {
                Text(label(R.string.qrScreen__alIdClaimed), style = MaterialTheme.typography.bodySmall, color = c.textMuted, textAlign = TextAlign.Center)
            }
        }
        Text(label(R.string.addContact__contactAdded), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        Text(label(R.string.addContact__connectedOnceMutual), style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
            if (!done.sent) {
                Row(
                    Modifier.fillMaxWidth().background(c.warningSoft, RoundedCornerShape(12.dp))
                        .border(1.dp, c.warning.copy(alpha = 0.3f), RoundedCornerShape(12.dp)).padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Glyph(R.drawable.ic_circle_alert, contentDescription = null, tint = c.warning, size = 16.dp)
                    Text(label(R.string.addContact__pairingDeliveryFailed), style = MaterialTheme.typography.bodySmall, color = c.warning)
                }
            }
        }
    }
}
