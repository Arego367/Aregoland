package eu.aregoland.app.ui.start

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.focusable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.ui.RefusedPress
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland

/** Test tag of the start screen's surfaces (the gallery pictures and the JVM tests). */
const val START_TAG = "start"

/**
 * The start of the native app (card 3 3.1 on Android; cover 4076c, card 0.135).
 *
 * While the core opens: the first frame — the wordmark and a spinner on the
 * page colour, as the Tauri app's `BootCover` (3378), never a black window.
 * When the profile's store does not open, the start stops and says why, on one
 * surface nobody can tap away (`BootProblemScreen`'s rules):
 *  * [CoreHost.CoreStart.KeyGone] — data lies there, its key does not open it:
 *    card 3's `corrupt` reason („Dein Konto auf diesem Gerät lässt sich nicht
 *    lesen") — nothing was deleted, no new account was laid over it;
 *  * [CoreHost.CoreStart.Failed] — opening failed for a reason that may pass
 *    (full disk, busy key store): „lässt sich gerade nicht öffnen".
 * Both with „Erneut versuchen" and the way to the emergency hotlines (0.27),
 * which replace the surface's content and come back with „Zurück zur Sperre".
 * `corrupt` also offers „Daten auf diesem Gerät löschen" behind the delete
 * confirmation (0.1.8) — the person's own press, twice. The web sends that
 * press through the rescue-before-wipe export first; here there is nothing to
 * rescue: without its key not one value of the store reads. A wipe that left a
 * file says so under the button (`settings.localWipeIncomplete`).
 * When the core is open, [content] is the app.
 */
@Composable
fun StartScreen(state: CoreHost.CoreStart?, onRetry: () -> Unit, onWipe: () -> Boolean, content: @Composable () -> Unit) {
    when (state) {
        null -> BootCover()
        is CoreHost.CoreStart.Open -> content()
        is CoreHost.CoreStart.KeyGone -> BootProblem(StartProblem.CORRUPT, onRetry, onWipe)
        is CoreHost.CoreStart.Failed -> BootProblem(StartProblem.OPEN_FAILED, onRetry, onWipe)
    }
}

enum class StartProblem(@StringRes val title: Int, @StringRes val body: Int) {
    CORRUPT(R.string.bootProblem__corruptTitle, R.string.bootProblem__corruptBody),
    OPEN_FAILED(R.string.bootProblem__openFailedTitle, R.string.bootProblem__openFailedBody),
}

/** The first frame: „Aregoland" (the name, never translated) and a spinner. */
@Composable
fun BootCover() {
    Box(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .testTag(START_TAG),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Aregoland", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = Aregoland.colors.text)
            Spacer(Modifier.size(20.dp))
            CircularProgressIndicator(Modifier.size(32.dp), color = Aregoland.colors.accent, strokeWidth = 3.dp)
        }
    }
}

@Composable
fun BootProblem(
    problem: StartProblem,
    onRetry: () -> Unit,
    onWipe: () -> Boolean,
    emergencyOpen: Boolean = false,
    confirmOpen: Boolean = false,
) {
    var emergency by rememberSaveable { mutableStateOf(emergencyOpen) }
    BackHandler(enabled = emergency) { emergency = false }
    Box(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .safeDrawingPadding()
            .padding(16.dp)
            .testTag(START_TAG),
        contentAlignment = Alignment.Center,
    ) {
        if (emergency) {
            EmergencyPanel(onBack = { emergency = false })
        } else {
            ProblemCard(problem, onRetry, onWipe, confirmOpen, onEmergency = { emergency = true })
        }
    }
}

@Composable
private fun ProblemCard(problem: StartProblem, onRetry: () -> Unit, onWipe: () -> Boolean, confirmOpen: Boolean, onEmergency: () -> Unit) {
    val c = Aregoland.colors
    var confirm by rememberSaveable { mutableStateOf(confirmOpen) }
    var wipeLeft by rememberSaveable { mutableStateOf(false) }
    val wipeRefused = remember { RefusedPress() }
    if (confirm) {
        WipeConfirm(
            onDelete = {
                confirm = false
                wipeLeft = !onWipe()
                if (wipeLeft) wipeRefused.tell()
            },
            onCancel = { confirm = false },
        )
    }
    Surface(
        Modifier
            .widthIn(max = 400.dp)
            .fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = c.surface,
        contentColor = c.text,
        tonalElevation = 0.dp,
        shadowElevation = 8.dp,
    ) {
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                Modifier
                    .background(c.warningSoft, RoundedCornerShape(16.dp))
                    .padding(12.dp),
            ) { Glyph(R.drawable.ic_triangle_alert, contentDescription = null, tint = c.warning, size = 28.dp) }
            Spacer(Modifier.size(12.dp))
            Text(
                stringResource(problem.title),
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.size(8.dp))
            Text(
                stringResource(problem.body),
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.size(20.dp))
            Button(onClick = onRetry, Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_refresh_cw, contentDescription = null, size = 16.dp)
                Spacer(Modifier.size(8.dp))
                Text(stringResource(R.string.common__retry))
            }
            if (problem == StartProblem.CORRUPT) {
                Spacer(Modifier.size(8.dp))
                OutlinedButton(
                    onClick = { confirm = true },
                    Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.danger),
                    border = androidx.compose.foundation.BorderStroke(1.dp, c.danger),
                ) { Text(stringResource(R.string.settings__accountEndedDelete)) }
                if (wipeLeft) {
                    Spacer(Modifier.size(8.dp))
                    Text(stringResource(R.string.settings__localWipeIncomplete), Modifier.refusalInView(wipeRefused), style = MaterialTheme.typography.bodySmall, color = c.danger)
                }
            }
            Spacer(Modifier.size(20.dp))
            OutlinedButton(
                onClick = onEmergency,
                Modifier.fillMaxWidth().heightIn(min = 48.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.danger),
            ) {
                Glyph(R.drawable.ic_phone, contentDescription = null, size = 14.dp)
                Spacer(Modifier.size(8.dp))
                Text(stringResource(R.string.settings__accountLockedEmergencyBtn))
            }
        }
    }
}

/** The delete confirmation (0.1.8): two stages, „Abbrechen" in the safe colour. */
@Composable
private fun WipeConfirm(onDelete: () -> Unit, onCancel: () -> Unit) {
    val c = Aregoland.colors
    AlertDialog(
        onDismissRequest = onCancel,
        icon = { Glyph(R.drawable.ic_trash_2, contentDescription = null, tint = c.danger) },
        title = { Text(stringResource(R.string.common__confirmSureTitle)) },
        text = { Text(stringResource(R.string.common__confirmSureBody)) },
        confirmButton = {
            Button(onClick = onDelete, colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg)) {
                Text(stringResource(R.string.common__confirmYesDelete))
            }
        },
        dismissButton = {
            Button(onClick = onCancel, colors = ButtonDefaults.buttonColors(containerColor = c.safe, contentColor = c.safeFg)) {
                Text(stringResource(R.string.common__cancel))
            }
        },
    )
}

/** The hotlines inside the lock (0.27): the list scrolls, title and way back stand still. */
@Composable
fun EmergencyPanel(onBack: () -> Unit) {
    val context = LocalContext.current
    val categories = remember { EmergencyContacts.categories(context) }
    val c = Aregoland.colors
    val title = remember { FocusRequester() }
    // The button that led here is gone with the swap; the title takes the focus,
    // so a screen reader reads what is there now (LockEmergencyPanel).
    LaunchedEffect(Unit) { runCatching { title.requestFocus() } }
    Surface(
        Modifier.widthIn(max = 440.dp).fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        color = c.background,
        contentColor = c.text,
        shadowElevation = 8.dp,
    ) {
        Column {
            Row(Modifier.padding(20.dp), verticalAlignment = Alignment.Top) {
                Box(Modifier.background(c.dangerSoft, RoundedCornerShape(8.dp)).padding(8.dp)) {
                    Glyph(R.drawable.ic_phone, contentDescription = null, tint = c.danger, size = 22.dp)
                }
                Spacer(Modifier.size(12.dp))
                Column {
                    Text(
                        stringResource(R.string.lockEmergency__title),
                        Modifier.focusRequester(title).focusable().semantics { heading() },
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(stringResource(R.string.lockEmergency__hint), style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                }
            }
            HorizontalDivider(color = c.line)
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp),
            ) {
                for (cat in categories) {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(
                            cat.title.uppercase(),
                            Modifier.semantics { heading() },
                            style = MaterialTheme.typography.labelMedium,
                            color = c.textMuted,
                        )
                        for (contact in cat.contacts) ContactCard(contact) { uri -> openOutside(context, uri) }
                    }
                }
            }
            HorizontalDivider(color = c.line)
            OutlinedButton(onClick = onBack, Modifier.padding(20.dp).fillMaxWidth().heightIn(min = 48.dp)) {
                Glyph(R.drawable.ic_arrow_left, contentDescription = null, modifier = Modifier.mirrorInRtl(), size = 18.dp)
                Spacer(Modifier.size(8.dp))
                Text(stringResource(R.string.lockEmergency__back))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ContactCard(contact: EmergencyContact, open: (String) -> Unit) {
    val c = Aregoland.colors
    Surface(shape = MaterialTheme.shapes.medium, color = c.surface, contentColor = c.text, border = androidx.compose.foundation.BorderStroke(1.dp, c.line)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(contact.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(contact.description, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                contact.hours?.let { hours ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Glyph(R.drawable.ic_clock, contentDescription = null, tint = c.textMuted, size = 12.dp)
                        Spacer(Modifier.size(6.dp))
                        Text(hours, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
                    }
                }
            }
            contact.phone?.let { phone ->
                val aria = stringResource(R.string.help__emergencyCallAria, contact.name, phone)
                val uri = EmergencyContacts.telUri(phone)
                Button(
                    onClick = { open(uri) },
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).named(aria) { open(uri) },
                    colors = ButtonDefaults.buttonColors(containerColor = c.danger, contentColor = c.dangerFg),
                ) {
                    Glyph(R.drawable.ic_phone, contentDescription = null, size = 18.dp)
                    Spacer(Modifier.size(8.dp))
                    Text(phone, fontWeight = FontWeight.SemiBold)
                }
            }
            val links = buildList {
                for (p in contact.altPhones) add(Triple(R.drawable.ic_phone, p, EmergencyContacts.telUri(p)))
            }
            val hasLinks = contact.chatUrl != null || contact.websiteUrl != null || contact.mailUrl != null
            if (links.isNotEmpty() || hasLinks) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((glyph, number, uri) in links) {
                        val aria = stringResource(R.string.help__emergencyCallAria, contact.name, number)
                        SideWay(glyph, number, aria) { open(uri) }
                    }
                    contact.chatUrl?.let { url ->
                        SideWay(R.drawable.ic_message_square, stringResource(R.string.help__emergencyLinkChat), stringResource(R.string.help__emergencyChatAria, contact.name)) { open(url) }
                    }
                    contact.websiteUrl?.let { url ->
                        SideWay(R.drawable.ic_globe, stringResource(R.string.help__emergencyLinkWebsite), stringResource(R.string.help__emergencyWebsiteAria, contact.name)) { open(url) }
                    }
                    contact.mailUrl?.let { mail ->
                        val uri = EmergencyContacts.mailUri(mail)
                        SideWay(R.drawable.ic_mail, stringResource(R.string.help__emergencyLinkMail), stringResource(R.string.help__emergencyMailAria, contact.name)) { open(uri) }
                    }
                }
            }
        }
    }
}

/** A second number or an outside way (chat, website, mail): at least 48 dp high (1033b). */
@Composable
private fun SideWay(glyph: Int, text: String, aria: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, Modifier.heightIn(min = 48.dp).named(aria, onClick)) {
        Glyph(glyph, contentDescription = null, size = 14.dp)
        Spacer(Modifier.size(6.dp))
        Text(text)
    }
}

/** The button's spoken name replaces its visible text (the web's aria-label); it stays a button. */
private fun Modifier.named(name: String, onClick: () -> Unit): Modifier = clearAndSetSemantics {
    contentDescription = name
    role = Role.Button
    onClick { onClick(); true }
}

/** Dialer for `tel:`, the mail app for `mailto:`, the browser for the rest; nothing happens where none exists. */
internal fun openOutside(context: android.content.Context, uri: String) {
    val action = if (uri.startsWith("tel:")) Intent.ACTION_DIAL else Intent.ACTION_VIEW
    try {
        context.startActivity(Intent(action, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: ActivityNotFoundException) {
    }
}
