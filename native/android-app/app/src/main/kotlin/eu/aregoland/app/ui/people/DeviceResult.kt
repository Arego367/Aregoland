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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.AddDevice
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A scanned device code: ask, then bring the new device into the account
 * ([AddDevice]) — QRCodeScreen.tsx's device card (582e, cover 4476bw):
 *
 *  * the question with „Gerät koppeln" and the square cancel;
 *  * while it runs no button: first „Verbinde …", then the short code to type
 *    on the new device (0.1.70, without copy: it is typed elsewhere) and
 *    „Warte auf das neue Gerät …";
 *  * confirmed the accent card, without an answer the warning card, held for a
 *    guardian the reason with the names; each with „Weiteren Code scannen";
 *  * a failure stands under the buttons, which are back.
 */
@Composable
internal fun DeviceResult(found: ScanClassify.Scan.Device, devices: AddDevice, again: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var running by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf<String?>(null) }
    var outcome by remember { mutableStateOf<AddDevice.Outcome?>(null) }
    val done = outcome

    // One group without spacing: the empty places for what is read out later take
    // no height and no gap; what comes into them brings its own (4476da, 0.1.64).
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().widthIn(max = 384.dp).semantics { liveRegion = LiveRegionMode.Polite }) {
            when (done) {
                AddDevice.Outcome.Confirmed -> DeviceEnd(
                    R.drawable.ic_check, c.accent, c.accentSoft, label(R.string.qrScreen__deviceCoupled), label(R.string.qrScreen__deviceCoupledDesc), again,
                )
                AddDevice.Outcome.Unconfirmed -> DeviceEnd(
                    R.drawable.ic_smartphone, c.warning, c.warningSoft,
                    label(R.string.qrScreen__deviceCoupleUnconfirmed), label(R.string.qrScreen__deviceCoupleUnconfirmedDesc), again,
                )
                is AddDevice.Outcome.Held -> ResultCard {
                    val names = done.guardians
                    val name = if (names.size > 1) label(R.string.deviceTrust__guardianEither, names[0], names[1]) else names.firstOrNull()
                    Text(
                        name?.let { label(R.string.deviceHold__scanHeld, it) } ?: label(R.string.deviceHold__scanHeldNoName),
                        style = MaterialTheme.typography.bodyMedium, color = c.text,
                    )
                    ScanAnother(again, alignStart = true)
                }
                else -> Unit
            }
        }
        if (done == null || done is AddDevice.Outcome.Failed) ResultCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Box(Modifier.size(56.dp).background(c.iconTealSolid, RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
                    Glyph(R.drawable.ic_smartphone, contentDescription = null, tint = Color.White, size = 26.dp)
                }
                Column(Modifier.weight(1f)) {
                    Text(label(R.string.qrScreen__deviceDetected), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = c.text)
                    Text(label(R.string.qrScreen__deviceCoupleQuestion), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
            Column {
                code?.takeIf { running }?.let { CodeReadout(it, label(R.string.settings__deviceAddCodeTitle), hint = label(R.string.settings__deviceAddCodeHint)) }
                Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, contentAlignment = Alignment.Center) {
                    if (running) {
                        Row(
                            if (code != null) Modifier.padding(top = 16.dp, bottom = 4.dp) else Modifier.padding(vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(color = c.textMuted, strokeWidth = 2.dp, modifier = Modifier.size(16.dp))
                            Text(
                                label(if (code != null) R.string.settings__deviceAddCodeWaiting else R.string.settings__deviceAddSending),
                                style = MaterialTheme.typography.bodyMedium, color = c.textMuted,
                            )
                        }
                    }
                }
                if (!running) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Button(
                            onClick = {
                                if (!running) {
                                    running = true
                                    code = null
                                    outcome = null
                                    scope.launch {
                                        val out = withContext(Dispatchers.IO) {
                                            devices.add(found.target) { shown -> scope.launch(Dispatchers.Main) { code = shown } }
                                        }
                                        running = false
                                        outcome = out
                                    }
                                }
                            },
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.accentFg),
                        ) {
                            Glyph(R.drawable.ic_smartphone, contentDescription = null, size = 18.dp)
                            Text(label(R.string.qrScreen__deviceCoupleButton), modifier = Modifier.padding(start = 8.dp))
                        }
                        OutlinedIconButton(onClick = again, border = ButtonDefaults.outlinedButtonBorder(), modifier = Modifier.size(48.dp)) {
                            Glyph(R.drawable.ic_x, label(R.string.common__cancel), size = 18.dp)
                        }
                    }
                }
                val error = if (done is AddDevice.Outcome.Failed) label(R.string.settings__deviceAddSendError) else null
                Box(Modifier.refusalInView(error, standing = true).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive }) {
                    error?.let { ErrorLine(it, Modifier.padding(top = 12.dp)) }
                }
            }
        }
    }
}

/** How it ended: the round tile, the word for it and what it means, in the card's tone. */
@Composable
private fun DeviceEnd(glyph: Int, tone: Color, soft: Color, title: String, text: String, again: () -> Unit) {
    val c = Aregoland.colors
    Column(
        Modifier.fillMaxWidth().background(soft, RoundedCornerShape(16.dp)).border(1.dp, tone.copy(alpha = 0.3f), RoundedCornerShape(16.dp)).padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(64.dp).background(soft, CircleShape), contentAlignment = Alignment.Center) {
            Glyph(glyph, contentDescription = null, tint = tone, size = 28.dp)
        }
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = tone, textAlign = TextAlign.Center)
        Text(text, style = MaterialTheme.typography.bodyMedium, color = c.textMuted, textAlign = TextAlign.Center)
        ScanAnother(again)
    }
}
