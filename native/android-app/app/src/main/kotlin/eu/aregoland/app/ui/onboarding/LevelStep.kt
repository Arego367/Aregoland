package eu.aregoland.app.ui.onboarding

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnLevel
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.refusalInView
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.tokens.AregolandShape
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The level step after door A (card 2 2.4.13a, cover 4476aq) — the web's
 * `FskLevelChoice` as the first run shows it (`allowContinueOnError`):
 * „Was willst du ausprobieren?" with its intro, the development-phase notice,
 * the five levels as one radio group (12, 14, 16, 18, 21, each with its line),
 * „Weiter" („Wird gesetzt…" while it runs; nothing to save until a level is
 * picked — a new account stands on 0), the reason under it when the server
 * said no (it stays, announced), and only then „Ohne Änderung weiter".
 */
@Composable
fun LevelStep(ownLevel: OwnLevel, onDone: () -> Unit) {
    var level by rememberSaveable { mutableStateOf(ownLevel.current()) }
    var busy by remember { mutableStateOf(false) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    LevelChoice(
        level = level,
        busy = busy,
        errorCode = error,
        onPick = { level = it; error = null },
        onSubmit = {
            if (!busy && level in OwnLevel.CHOICES) {
                busy = true
                error = null
                scope.launch {
                    val r = withContext(Dispatchers.IO) { runCatching { ownLevel.set(level) }.getOrElse { OwnLevel.Result.Refused("other") } }
                    busy = false
                    when (r) {
                        OwnLevel.Result.Set -> onDone()
                        is OwnLevel.Result.Refused -> error = r.code
                    }
                }
            }
        },
        onContinueAnyway = onDone,
    )
}

/** The step without state, for the screenshots. */
@Composable
internal fun LevelChoice(
    level: Int,
    busy: Boolean,
    errorCode: String?,
    onPick: (Int) -> Unit,
    onSubmit: () -> Unit,
    onContinueAnyway: () -> Unit,
) {
    val c = Aregoland.colors
    val context = LocalContext.current
    val continueName = label(R.string.settings__fskChoiceContinue)
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                label(R.string.settings__fskChoiceTitle),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                color = c.text,
                modifier = Modifier.semantics { heading() },
            )
            Text(label(R.string.settings__fskChoiceIntro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        }
        // 0.1.12 NoticeBox, tone info.
        Surface(
            color = c.surface2,
            contentColor = c.textMuted,
            shape = RoundedCornerShape(AregolandShape.radiusLg),
            border = BorderStroke(1.dp, c.line),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Glyph(R.drawable.ic_info, contentDescription = null, size = glyphSize(20.sp))
                Text(label(R.string.settings__fskPhaseNotice), style = MaterialTheme.typography.bodySmall)
            }
        }
        // RadioCardGroup: one group named „Alters-Sicht wählen", a row per level, the row is the radio.
        val groupName = label(R.string.settings__fskChoiceAria)
        Surface(
            color = c.surface,
            shape = RoundedCornerShape(AregolandShape.radiusX2xl),
            border = BorderStroke(1.dp, c.line),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                Modifier
                    .selectableGroup()
                    .semantics { contentDescription = groupName },
            ) {
                OwnLevel.CHOICES.forEachIndexed { i, l ->
                    if (i > 0) HorizontalDivider(color = c.line)
                    val name = LegalPages.text(context, "settings.fskChoice$l")
                    val line = LegalPages.text(context, "settings.fskChoice${l}Desc")
                    ListItem(
                        headlineContent = { Text(name, fontWeight = FontWeight.SemiBold) },
                        supportingContent = { Text(line) },
                        leadingContent = {
                            RadioButton(selected = level == l, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = c.accent))
                        },
                        colors = ListItemDefaults.colors(containerColor = c.surface, headlineColor = c.text, supportingColor = c.textMuted),
                        // Named on the row itself, so a row the screen's edge cuts off still says what it is (ATF, 4476az).
                        modifier = Modifier
                            .heightIn(min = 48.dp)
                            .clearAndSetSemantics {
                                contentDescription = "$name. $line"
                                role = Role.RadioButton
                                selected = level == l
                                if (busy) disabled() else onClick { onPick(l); true }
                            }
                            .selectable(selected = level == l, enabled = !busy, role = Role.RadioButton, onClick = { onPick(l) }),
                    )
                }
            }
        }
        // The reason stands where it failed and stays (P14); the region is there before it (0.1.64).
        Column(Modifier.refusalInView(errorCode, standing = true).semantics { liveRegion = LiveRegionMode.Assertive }) {
            errorCode?.let {
                Text(LegalPages.text(context, OwnLevel.reasonKey(it)), style = MaterialTheme.typography.bodyMedium, color = c.danger)
            }
        }
        Button(
            onClick = onSubmit,
            enabled = !busy && level in OwnLevel.CHOICES,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .semantics { contentDescription = continueName },
        ) {
            Text(if (busy) label(R.string.settings__fskChoiceSaving) else continueName)
        }
        if (errorCode != null) {
            TextButton(onClick = onContinueAnyway, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text(label(R.string.settings__fskChoiceContinueAnyway))
            }
        }
    }
}
