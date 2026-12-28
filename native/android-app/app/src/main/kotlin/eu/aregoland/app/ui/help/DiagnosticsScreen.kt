package eu.aregoland.app.ui.help

import android.content.Intent
import eu.aregoland.app.ui.refusalInView
import java.text.DateFormat
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import java.util.Date
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.annotation.DrawableRes
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Button
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.help.Diagnostics
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone

/** The call diagnostics' card id beside the probes (their own recording, CallDiagnosticsSection.tsx). */
private const val CALL = "call"

/** A probe's card face: its glyph and tile tone, as the web's DiagnosticsTab hands them to ProbeSection. */
private val PROBE_LOOK: Map<String, Pair<Int, AccentTone>> = mapOf(
    CALL to (R.drawable.ic_activity to AccentTone.AMBER),
    "connection" to (R.drawable.ic_wifi to AccentTone.BLUE),
    "delivery" to (R.drawable.ic_send to AccentTone.INDIGO),
    "push" to (R.drawable.ic_bell_ring to AccentTone.VIOLET),
    "sync" to (R.drawable.ic_smartphone to AccentTone.TEAL),
    "day" to (R.drawable.ic_calendar_days to AccentTone.TEAL),
    "guardian" to (R.drawable.ic_users to AccentTone.TEAL),
    "chat" to (R.drawable.ic_message_square to AccentTone.GREEN),
    "cloud" to (R.drawable.ic_cloud to AccentTone.CYAN),
    "discover" to (R.drawable.ic_globe to AccentTone.INDIGO),
    "network" to (R.drawable.ic_server to AccentTone.PINK),
    "sensors" to (R.drawable.ic_camera to AccentTone.AMBER),
    "speed" to (R.drawable.ic_gauge to AccentTone.INDIGO),
)

/**
 * „Diagnose" (card 2 2.3.6; DiagnosticsTab.tsx): the intro, the area hint, the
 * master switch over every probe, and one card per probe (one open at a time)
 * with its switch, its recording, „Teilen", „Aktualisieren" and „Leeren"; the
 * transparency probes under their own heading. Above the master switch, in
 * the development phase, „Automatisch senden" with its notice, and „Jetzt
 * senden" with its answer under the button (6097aw). Under the master switch
 * the call diagnostics' card (CallDiagnosticsSection.tsx, 6097ax), then the probes.
 */
@Composable
fun DiagnosticsScreen(diag: Diagnostics, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val c = Aregoland.colors
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    // Bumped by the master switch and every single switch: the cards and the summary read the core again.
    var tick by remember { mutableIntStateOf(0) }
    // The thirteenth category is the call diagnostics (the core's summary with call).
    val (on, total) = remember(tick) { diag.summary() }
    HelpPageFrame(label(R.string.help__diagnostics), onBack, onMenu) {
        Text(label(R.string.settings__diagnostics__intro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        DiagNotice(
            label(if (Diagnostics.DEVELOPMENT_PHASE) R.string.settings__diagnostics__areaHintDevPhaseDaily else R.string.settings__diagnostics__areaHint),
        )
        if (Diagnostics.DEVELOPMENT_PHASE) AutoSendCard(diag)
        SendNowCard(diag)
        SwitchCard(
            glyph = R.drawable.ic_sliders_horizontal,
            tone = c.tone(AccentTone.BLUE),
            title = label(R.string.settings__diagnostics__master__title),
            desc = when (on) {
                total -> label(R.string.settings__diagnostics__master__allOn)
                0 -> label(R.string.settings__diagnostics__master__allOff)
                else -> context.getString(R.string.settings__diagnostics__master__partial, on.toString(), total.toString())
            },
            state = when (on) {
                total -> ToggleableState.On
                0 -> ToggleableState.Off
                else -> ToggleableState.Indeterminate
            },
        ) {
            diag.setAll(on < total)
            tick++
        }
        ProbeCard(
            diag = diag,
            probe = CALL,
            open = open == CALL,
            tick = tick,
            onToggle = { open = if (open == CALL) null else CALL },
            onEnabledChange = { tick++ },
        )
        for (probe in Diagnostics.PROBES) {
            if (probe == Diagnostics.TRANSPARENCY_FROM) {
                Column(Modifier.padding(top = 8.dp)) {
                    Text(
                        label(R.string.settings__diagnostics__transparencyTitle),
                        Modifier.semantics { heading() },
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        label(R.string.settings__diagnostics__transparencyIntro),
                        Modifier.padding(top = 4.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted,
                    )
                }
            }
            ProbeCard(
                diag = diag,
                probe = probe,
                open = open == probe,
                tick = tick,
                onToggle = { open = if (open == probe) null else probe },
                onEnabledChange = { tick++ },
            )
        }
    }
}

/** The tinted box (0.1.12): tone info, or tone warning with [warning]. */
@Composable
private fun DiagNotice(text: String, warning: Boolean = false) {
    val c = Aregoland.colors
    Surface(color = if (warning) c.warningSoft else c.accentSoft, contentColor = c.text, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(
                if (warning) R.drawable.ic_triangle_alert else R.drawable.ic_info,
                contentDescription = null,
                tint = if (warning) c.warning else c.accent,
                size = 18.dp,
            )
            Text(text, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/**
 * „Automatisch senden" (2166, development phase only): the switch with the
 * time of the last send, and the honest notice under it (DiagnosticsTab.tsx).
 */
@Composable
private fun AutoSendCard(diag: Diagnostics) {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    var on by remember { mutableStateOf(diag.autoOn()) }
    val last = remember(on) { diag.autoLast() }
    val desc = when {
        !on -> label(R.string.settings__diagnostics__autoSend__off)
        last != null -> context.getString(
            R.string.settings__diagnostics__autoSend__onDailyLast,
            DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).format(Date(last)),
        )
        else -> label(R.string.settings__diagnostics__autoSend__onDaily)
    }
    SwitchCard(
        glyph = R.drawable.ic_cloud_upload,
        tone = Aregoland.colors.tone(AccentTone.AMBER),
        title = label(R.string.settings__diagnostics__autoSend__title),
        desc = desc,
        state = ToggleableState(on),
    ) {
        diag.setAuto(!on)
        on = !on
    }
    DiagNotice(label(R.string.settings__diagnostics__devPhaseNoticeDaily), warning = true)
}

/**
 * „Jetzt senden" (3329af): everything recorded goes at once; one send at a
 * time, the answer stands under the button (DiagnosticsTab.tsx).
 */
@Composable
private fun SendNowCard(diag: Diagnostics) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    // idle, sending, or the core's outcome: sent, nothing, no-session, too-often, failed.
    var state by remember { mutableStateOf("idle") }
    val error = when (state) {
        "nothing" -> R.string.settings__diagnostics__sendNow__nothing
        "no-session" -> R.string.settings__diagnostics__sendNow__noSession
        "too-often" -> R.string.settings__diagnostics__sendNow__tooOften
        "failed" -> R.string.settings__diagnostics__sendNow__failed
        else -> null
    }
    MenuCard {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Tile(R.drawable.ic_send_horizontal, c.tone(AccentTone.GREEN))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Column {
                    Text(label(R.string.settings__diagnostics__sendNow__title), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                    Text(label(R.string.settings__diagnostics__sendNow__desc), Modifier.padding(top = 2.dp), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
                OutlinedButton(
                    onClick = {
                        state = "sending"
                        scope.launch {
                            state = withContext(Dispatchers.IO) { runCatching { diag.sendNow() }.getOrDefault("failed") }
                        }
                    },
                    enabled = state != "sending",
                    modifier = Modifier.heightIn(min = 48.dp),
                ) {
                    Text(label(if (state == "sending") R.string.settings__diagnostics__sendNow__sending else R.string.settings__diagnostics__sendNow__button))
                }
                Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
                    if (state == "sent") {
                        Text(label(R.string.settings__diagnostics__sendNow__sent), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    }
                    if (error != null) {
                        Text(label(error), Modifier.refusalInView(error), style = MaterialTheme.typography.bodySmall, color = c.danger)
                    }
                }
            }
        }
    }
}

/** A card holding one switch row (the web's SettingsCard + SectionTile + SettingRow). */
@Composable
private fun SwitchCard(
    @DrawableRes glyph: Int?,
    tone: Pair<Color, Color>,
    title: String,
    desc: String,
    state: ToggleableState,
    onToggle: () -> Unit,
) {
    val c = Aregoland.colors
    MenuCard {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .clickable(role = Role.Switch, onClick = onToggle)
                .semantics { toggleableState = state }
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (glyph != null) Tile(glyph, tone)
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                Text(desc, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
            }
            Switch(checked = state != ToggleableState.Off, onCheckedChange = null)
        }
    }
}

@Composable
private fun Tile(@DrawableRes glyph: Int, tone: Pair<Color, Color>) {
    Box(Modifier.size(36.dp).background(tone.second, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) {
        Glyph(glyph, contentDescription = null, tint = tone.first, size = 18.dp)
    }
}

/** One probe (ProbeSection.tsx): title on its tile, opening to the switch, the recording and the buttons. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProbeCard(
    diag: Diagnostics,
    probe: String,
    open: Boolean,
    tick: Int,
    onToggle: () -> Unit,
    onEnabledChange: () -> Unit,
) {
    val context = LocalContext.current
    val c = Aregoland.colors
    val clipboard = LocalClipboardManager.current
    val call = probe == CALL
    // The call card reads its own words (settings.callDiagnostics.*), a probe its settings.diagnostics.<probe>.* and common.*.
    val words = if (call) "settings.callDiagnostics" else "settings.diagnostics.$probe"
    val title = remember(probe) { LegalPages.resId(context, "$words.title").let { if (it == 0) probe else context.getString(it) } }
    val intro = remember(probe) { LegalPages.resId(context, "$words.intro").let { if (it == 0) "" else context.getString(it) } }
    var enabled by remember(probe, tick) { mutableStateOf(if (call) diag.callOn() else diag.enabled(probe)) }
    // The recording read again on opening, on „Aktualisieren" and after every switch or clear.
    var reread by remember { mutableIntStateOf(0) }
    var text by remember { mutableStateOf("") }
    var count by remember { mutableIntStateOf(0) }
    LaunchedEffect(open, reread, tick) {
        if (open) {
            text = if (call) diag.callText() else diag.text(probe, title)
            count = if (call) diag.callCount() else diag.count(probe)
        }
    }
    val (glyph, accent) = PROBE_LOOK[probe] ?: (R.drawable.ic_info to AccentTone.BLUE)
    MenuCard {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Tile(glyph, c.tone(accent))
            Spacer(Modifier.width(12.dp))
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted)
        }
        AnimatedVisibility(open) {
            Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (intro.isNotEmpty()) Text(intro, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                DiagNotice(
                    label(
                        when {
                            call && Diagnostics.DEVELOPMENT_PHASE -> R.string.settings__callDiagnostics__privacyHintDevPhaseDaily
                            call -> R.string.settings__callDiagnostics__privacyHint
                            Diagnostics.DEVELOPMENT_PHASE -> R.string.settings__diagnostics__common__privacyHintDevPhaseDaily
                            else -> R.string.settings__diagnostics__common__privacyHint
                        },
                    ),
                )
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp)
                        .clickable(role = Role.Switch) {
                            if (call) diag.setCallOn(!enabled) else diag.setEnabled(probe, !enabled)
                            enabled = !enabled
                            reread++
                            onEnabledChange()
                        }
                        .semantics { toggleableState = ToggleableState(enabled) },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(label(if (call) R.string.settings__callDiagnostics__enableTitle else R.string.settings__diagnostics__common__enableTitle), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                        Text(
                            label(
                                when {
                                    call && enabled -> R.string.settings__callDiagnostics__enableOn
                                    call -> R.string.settings__callDiagnostics__enableOff
                                    enabled -> R.string.settings__diagnostics__common__enableOn
                                    else -> R.string.settings__diagnostics__common__enableOff
                                },
                            ),
                            style = MaterialTheme.typography.bodySmall,
                            color = c.textMuted,
                        )
                    }
                    Switch(checked = enabled, onCheckedChange = null)
                }
                if (!enabled) DiagNotice(label(if (call) R.string.settings__callDiagnostics__offNotice else R.string.settings__diagnostics__common__offNotice))
                // The readout (0.1.46): selectable, monospace so the columns stay under each other, copy in the corner.
                val logLabel = label(if (call) R.string.settings__callDiagnostics__logLabel else R.string.settings__diagnostics__common__logLabel)
                Surface(color = c.surface2, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth().semantics { contentDescription = logLabel }) {
                    Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.Top) {
                        SelectionContainer(Modifier.weight(1f).padding(vertical = 12.dp)) {
                            Text(text, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                        }
                        IconButton(onClick = { clipboard.setText(AnnotatedString(text)) }) {
                            Glyph(R.drawable.ic_copy, label(R.string.common__copy))
                        }
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                                .putExtra(Intent.EXTRA_SUBJECT, title)
                                .putExtra(Intent.EXTRA_TEXT, if (call) diag.callText() else diag.text(probe, title))
                            runCatching { context.startActivity(Intent.createChooser(send, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                        },
                        enabled = count > 0,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) {
                        Glyph(R.drawable.ic_share_2, contentDescription = null, size = 16.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(label(if (call) R.string.settings__callDiagnostics__share else R.string.settings__diagnostics__common__share))
                    }
                    OutlinedButton(onClick = { reread++ }, modifier = Modifier.heightIn(min = 48.dp)) {
                        Glyph(R.drawable.ic_refresh_cw, contentDescription = null, size = 16.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(label(if (call) R.string.settings__callDiagnostics__refresh else R.string.settings__diagnostics__common__refresh))
                    }
                    TextButton(
                        onClick = {
                            if (call) diag.callClear() else diag.clear(probe)
                            reread++
                        },
                        enabled = count > 0,
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) {
                        Glyph(R.drawable.ic_trash_2, contentDescription = null, size = 16.dp)
                        Spacer(Modifier.width(8.dp))
                        Text(label(if (call) R.string.settings__callDiagnostics__clear else R.string.settings__diagnostics__common__clear))
                    }
                }
            }
        }
    }
}
