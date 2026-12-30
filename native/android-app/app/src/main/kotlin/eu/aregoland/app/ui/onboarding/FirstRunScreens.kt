package eu.aregoland.app.ui.onboarding

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandShape

/*
 * The native first run's screens without state (card 2 2.4.13a, cover 4476ap;
 * designer order 4476aa: the web's `OnboardingScreen` 1:1, Native-Bausteine
 * pieces, the web's words only, the two unbuilt doors left out). `FirstRun`
 * holds the state and the core calls; the screenshot test draws these.
 */

/** The page: centred column up to the web's `max-w-md`, scrolling, the welcome block on the entrance only. */
@Composable
internal fun FirstRunPage(welcome: Boolean, content: @Composable () -> Unit) {
    val c = Aregoland.colors
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState()),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = 448.dp)
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 32.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            if (welcome) Welcome()
            content()
        }
    }
}

/**
 * Logo, „Willkommen bei Aregoland", the development-phase line (0.1.66: the
 * logo with its tile, the finished file from `icon/02_Android.zip`, never
 * redrawn). The heading names the page; the picture is silent.
 */
@Composable
private fun Welcome() {
    val c = Aregoland.colors
    Column(
        Modifier
            .fillMaxWidth()
            .padding(top = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Image(painterResource(R.drawable.aregoland_logo), contentDescription = null, modifier = Modifier.size(76.dp))
        Text(
            label(R.string.onboarding__welcomeTitle),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = c.text,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            label(R.string.onboarding__devPhaseWelcomeHint),
            style = MaterialTheme.typography.bodyMedium,
            color = c.textMuted,
            textAlign = TextAlign.Center,
        )
    }
}

/**
 * The privacy gate (535h, 1056m, 1718n): the development-phase data notice,
 * „Datenschutzerklärung lesen", „Nutzungsbedingungen lesen", the tick,
 * „Weiter" — only enabled with the tick. The terms have no tick of their own.
 */
@Composable
internal fun ConsentGate(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    onReadPrivacy: () -> Unit,
    onReadTerms: () -> Unit,
    onContinue: () -> Unit,
) {
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        // 0.1.12 NoticeBox, tone info (surface-2, line, muted text).
        Surface(
            color = c.surface2,
            contentColor = c.textMuted,
            shape = RoundedCornerShape(AregolandShape.radiusLg),
            border = BorderStroke(1.dp, c.line),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.ic_info, contentDescription = null, size = glyphSize(16.sp))
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(label(R.string.onboarding__devPhaseTitle)) }
                        append(" ")
                        append(label(R.string.onboarding__devPhaseDataHint))
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        RowCard(name = label(R.string.onboarding__consentReadLink), onClick = onReadPrivacy) {
            Glyph(R.drawable.ic_scroll_text, contentDescription = null, tint = c.accent, size = glyphSize(20.sp))
            Text(label(R.string.onboarding__consentReadLink), Modifier.weight(1f), fontWeight = FontWeight.Medium, color = c.text)
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(20.sp), modifier = Modifier.mirrorInRtl())
        }
        RowCard(name = label(R.string.onboarding__termsReadLink), onClick = onReadTerms) {
            Glyph(R.drawable.ic_scroll_text, contentDescription = null, tint = c.accent, size = glyphSize(20.sp))
            Text(label(R.string.onboarding__termsReadLink), Modifier.weight(1f), fontWeight = FontWeight.Medium, color = c.text)
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(20.sp), modifier = Modifier.mirrorInRtl())
        }
        // The whole row is the checkbox, named by its sentence.
        Surface(
            color = c.surface,
            shape = RoundedCornerShape(AregolandShape.radiusX2xl),
            border = BorderStroke(1.dp, c.line),
            modifier = Modifier
                .fillMaxWidth()
                .toggleable(value = checked, role = Role.Checkbox, onValueChange = onCheckedChange),
        ) {
            Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                Checkbox(
                    checked = checked,
                    onCheckedChange = null,
                    colors = CheckboxDefaults.colors(checkedColor = c.accent, checkmarkColor = c.accentFg, uncheckedColor = c.lineStrong),
                )
                Text(label(R.string.onboarding__consentCheckbox), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = c.text)
            }
        }
        Button(onClick = onContinue, enabled = checked, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text(label(R.string.onboarding__consentContinue))
        }
    }
}

/**
 * The door choice: „Weiter mit deinem Konto" when an anchor is stored (on top,
 * with its one line, support #133), „Neues Konto anlegen", „Vorhandenes Konto
 * hinzufügen" (4476bv). While door A
 * runs its card is disabled (the web's waiting state); when it failed, a
 * danger notice with „Erneut versuchen" stands under it.
 */
@Composable
internal fun DoorChoice(
    accountHere: Boolean,
    busy: Boolean,
    failed: Boolean,
    onExisting: () -> Unit,
    onCreate: () -> Unit,
    onDevice: () -> Unit,
) {
    val c = Aregoland.colors
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (accountHere) {
            RowCard(
                name = label(R.string.onboarding__doorExistingTitle) + ". " + label(R.string.onboarding__doorExistingHint),
                onClick = onExisting,
                gap = 16,
            ) {
                DoorTile(R.drawable.ic_check, c.iconGreenSolid, Color.White)
                Column(Modifier.weight(1f)) {
                    Text(label(R.string.onboarding__doorExistingTitle), fontWeight = FontWeight.SemiBold, color = c.text)
                    Text(
                        label(R.string.onboarding__doorExistingHint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
                Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(20.sp), modifier = Modifier.mirrorInRtl())
            }
        }
        RowCard(name = label(R.string.onboarding__doorEudiTitle), onClick = onCreate, enabled = !busy, gap = 16) {
            DoorTile(R.drawable.ic_plus, c.accent, c.accentFg)
            Text(label(R.string.onboarding__doorEudiTitle), Modifier.weight(1f), fontWeight = FontWeight.SemiBold, color = c.text)
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(20.sp), modifier = Modifier.mirrorInRtl())
        }
        if (failed) {
            Surface(
                color = c.dangerSoft,
                contentColor = c.danger,
                shape = RoundedCornerShape(AregolandShape.radiusLg),
                border = BorderStroke(1.dp, c.danger.copy(alpha = 0.3f)),
                modifier = Modifier
                    .refusalInView(failed)
                    .fillMaxWidth()
                    .semantics { liveRegion = LiveRegionMode.Assertive },
            ) {
                Row(
                    Modifier.padding(12.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // The tone is read in words: „Fehler".
                    Glyph(R.drawable.ic_circle_alert, contentDescription = null, size = glyphSize(16.sp))
                    Text(label(R.string.common__error), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    Button(onClick = onCreate, enabled = !busy) { Text(label(R.string.common__retry)) }
                }
            }
        }
        RowCard(name = label(R.string.onboarding__doorDeviceTitle), onClick = onDevice, enabled = !busy, gap = 16) {
            DoorTile(R.drawable.ic_smartphone, c.iconTealSolid, Color.White)
            Text(label(R.string.onboarding__doorDeviceTitle), Modifier.weight(1f), fontWeight = FontWeight.SemiBold, color = c.text)
            Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, size = glyphSize(20.sp), modifier = Modifier.mirrorInRtl())
        }
    }
}

/**
 * A tappable surface card (the web's `rounded-2xl bg-surface border` row
 * button), 48 dp at least. One button named by its words ([name]) — set on
 * the card itself, so a card the screen's edge cuts off still says what it is
 * (its text nodes are clipped away then; ATF, 4476az).
 */
@Composable
private fun RowCard(name: String, onClick: () -> Unit, enabled: Boolean = true, gap: Int = 12, content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    val c = Aregoland.colors
    Surface(
        onClick = onClick,
        enabled = enabled,
        color = c.surface,
        shape = RoundedCornerShape(AregolandShape.radiusX2xl),
        border = BorderStroke(1.dp, c.line),
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .alpha(if (enabled) 1f else 0.6f)
            .clearAndSetSemantics {
                contentDescription = name
                role = Role.Button
                if (enabled) onClick { onClick(); true } else disabled()
            },
    ) {
        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(gap.dp), verticalAlignment = Alignment.CenterVertically, content = content)
    }
}

/** The 48 dp door tile with its 24 glyph (`w-12 h-12 rounded-xl`). */
@Composable
internal fun DoorTile(@DrawableRes glyph: Int, ground: Color, ink: Color) {
    Box(
        Modifier
            .size(48.dp)
            .background(ground, RoundedCornerShape(AregolandShape.radiusXl)),
        contentAlignment = Alignment.Center,
    ) {
        Glyph(glyph, contentDescription = null, tint = ink, size = glyphSize(24.sp))
    }
}
