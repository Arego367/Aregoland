package eu.aregoland.app.ui.help

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.text.style.TextAlign
import eu.aregoland.app.help.SecurityStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland

/** One question with its answer (`help.securityFaqItems.<i>.q` / `.a`). */
private data class FaqItem(val q: String, val a: String)

/**
 * The FAQ's items in the current language: the string generator turns the
 * web's list of objects into indexed keys (`help__securityFaqItems__n0__q` …),
 * read here until the first index that has none — so the list follows the
 * locale file without a count kept in two places.
 */
private fun faqItems(context: android.content.Context): List<FaqItem> {
    val out = mutableListOf<FaqItem>()
    var i = 0
    while (true) {
        val q = LegalPages.resId(context, "help.securityFaqItems.$i.q")
        val a = LegalPages.resId(context, "help.securityFaqItems.$i.a")
        if (q == 0 || a == 0) break
        out += FaqItem(context.getString(q), context.getString(a))
        i++
    }
    return out
}

/** Items 0–5 are encryption and local security, 6 on account deletion and privacy (the web's BLOCK2_START). */
private const val BLOCK2_START = 6

/**
 * „Sicherheit & Datenschutz" (card 2 2.3.3; SecurityFaqTab.tsx): the intro and
 * the questions as cards that open one at a time, under the two block headings.
 * Above them the app status block ([SecurityStatusBlock], 6097at); without a
 * [status] (the gallery) it stays out.
 */
@Composable
fun SecurityFaqScreen(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit, status: SecurityStatus? = null) {
    val context = LocalContext.current
    val items = remember { faqItems(context) }
    val c = Aregoland.colors
    var openIdx by rememberSaveable { mutableIntStateOf(-1) }
    HelpPageFrame(label(R.string.help__securityFaq), onBack, onMenu) {
        if (status != null) SecurityStatusBlock(status)
        Text(label(R.string.help__securityFaqIntro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        items.forEachIndexed { i, item ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val heading = when (i) {
                    0 -> R.string.help__securityFaqBlock1
                    BLOCK2_START -> R.string.help__securityFaqBlock2
                    else -> null
                }
                heading?.let {
                    Text(
                        label(it).uppercase(),
                        Modifier.padding(top = if (i == 0) 0.dp else 12.dp).semantics { heading() },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = c.textMuted,
                    )
                }
                FaqCard(item, open = openIdx == i, onToggle = { openIdx = if (openIdx == i) -1 else i })
            }
        }
    }
}

/** One question: the slim row (0.1.36) with the shield, the answer below when open. */
@Composable
private fun FaqCard(item: FaqItem, open: Boolean, onToggle: () -> Unit) {
    val c = Aregoland.colors
    MenuCard {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Glyph(R.drawable.ic_shield, contentDescription = null, tint = c.warning, size = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text(item.q, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted)
        }
        AnimatedVisibility(open) {
            Text(
                item.a,
                Modifier.padding(start = 44.dp, end = 16.dp, bottom = 16.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
            )
        }
    }
}

/**
 * The app status block (6097at; the web's AppSecurityStatusBlock.tsx, its
 * look and tones): „App-Status" over the app's state and edition, then under
 * „Native-Schutz" root, certificate pinning and the hardware key. Only rows
 * this device has a value for (designer, 6097ci): no channel, no last sync,
 * no build id, no Play Integrity.
 */
@Composable
private fun SecurityStatusBlock(status: SecurityStatus) {
    val c = Aregoland.colors
    val aria = label(R.string.spaces__officialStatusAria)
    val key by produceState<SecurityStatus.Key?>(null, status) { value = withContext(Dispatchers.IO) { status.key() } }
    Column(
        Modifier
            .fillMaxWidth()
            .background(c.surface, RoundedCornerShape(12.dp))
            .border(1.dp, c.line, RoundedCornerShape(12.dp))
            .padding(16.dp)
            .semantics { isTraversalGroup = true; contentDescription = aria },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Glyph(R.drawable.ic_shield_check, contentDescription = null, tint = c.accent, size = 14.dp)
            Spacer(Modifier.width(8.dp))
            Text(
                label(R.string.spaces__officialStatusHeading),
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Bold,
            )
        }
        StatusRow(R.drawable.ic_refresh_cw, c.accent, label(R.string.spaces__officialStatusAppState), status.appState, Tone.NEUTRAL)
        status.edition?.let { StatusRow(R.drawable.ic_package, c.accent, label(R.string.spaces__officialStatusEdition), it, Tone.NEUTRAL) }

        HorizontalDivider(Modifier.padding(vertical = 4.dp), color = c.line)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Glyph(R.drawable.ic_smartphone, contentDescription = null, tint = c.iconViolet, size = 12.dp)
            Spacer(Modifier.width(8.dp))
            Text(
                label(R.string.spaces__officialStatusNativeProtection).uppercase(),
                style = MaterialTheme.typography.labelSmall,
                color = c.textMuted,
            )
        }
        StatusRow(
            if (status.rooted) R.drawable.ic_shield_alert else R.drawable.ic_circle_check,
            if (status.rooted) c.danger else c.accent,
            label(R.string.spaces__officialStatusRoot),
            label(if (status.rooted) R.string.spaces__officialStatusRootDetected else R.string.spaces__officialStatusRootClean),
            if (status.rooted) Tone.WARN else Tone.OK,
        )
        StatusRow(
            if (status.certPinning) R.drawable.ic_circle_check else R.drawable.ic_shield_alert,
            if (status.certPinning) c.accent else c.warning,
            label(R.string.spaces__officialStatusCertPinning),
            label(if (status.certPinning) R.string.spaces__officialStatusActive else R.string.spaces__officialStatusInactive),
            if (status.certPinning) Tone.OK else Tone.WARN,
        )
        key?.let { k ->
            StatusRow(
                if (k.ok) R.drawable.ic_circle_check else R.drawable.ic_shield_alert,
                if (k.ok) c.accent else c.warning,
                label(R.string.spaces__officialStatusHardwareKey),
                k.level?.let { label(R.string.spaces__officialStatusAndroidKeystore, it) } ?: label(R.string.spaces__officialStatusAvailable),
                if (k.ok) Tone.OK else Tone.WARN,
            )
        }
    }
}

private enum class Tone { OK, WARN, NEUTRAL }

/** One row: glyph and grey name at the start, the value at the end in its tone. */
@Composable
private fun StatusRow(glyph: Int, glyphTint: Color, name: String, value: String, tone: Tone) {
    val c = Aregoland.colors
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Glyph(glyph, contentDescription = null, tint = glyphTint, size = 12.dp)
            Spacer(Modifier.width(8.dp))
            Text(name, style = MaterialTheme.typography.bodySmall, color = c.textMuted)
        }
        Text(
            value,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.End,
            color = when (tone) {
                Tone.OK -> c.accent
                Tone.WARN -> c.warning
                Tone.NEUTRAL -> c.textMuted
            },
        )
    }
}
