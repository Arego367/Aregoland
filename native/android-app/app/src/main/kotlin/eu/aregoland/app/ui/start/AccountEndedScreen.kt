package eu.aregoland.app.ui.start

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.account.AccountEnd
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Test tag of the account-ended surface. */
const val ACCOUNT_ENDED_TAG = "account-ended"

/**
 * „Dein Konto gibt es nicht mehr" on Android (card 2 2.4.27a; cover 6463,
 * designer's order 6463j) — the web's `AccountEndedScreen`, for now without
 * „Daten sichern", the local deletion and the new-account sentence: those
 * come together with the native rescue archive (Aras, Q1735 = 1). Nothing on
 * this surface wipes anything.
 *
 * It covers the whole app and cannot be tapped or backed away: behind it the
 * identity is one the server refuses (P14). It says what happened, that the
 * data stay, and offers to ask the server again ([AccountEnd.recheck]): only
 * an owner-proven answer that the account lives takes it away. The emergency
 * hotlines (0.27) swap its content and come back with „Zurück zur Sperre".
 *
 * No app lock exists natively yet; when one comes, it stands before this
 * surface (S16, the web's z-order statement).
 */
@Composable
fun AccountEndedScreen(recheck: () -> AccountEnd.Truth) {
    var emergency by rememberSaveable { mutableStateOf(false) }
    // Not dismissable: back does nothing here, and inside the hotlines it goes back to the notice.
    BackHandler(enabled = true) { if (emergency) emergency = false }
    Box(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .safeDrawingPadding()
            .padding(16.dp)
            .testTag(ACCOUNT_ENDED_TAG),
        contentAlignment = Alignment.Center,
    ) {
        if (emergency) {
            EmergencyPanel(onBack = { emergency = false })
        } else {
            EndedCard(recheck, onEmergency = { emergency = true })
        }
    }
}

@Composable
private fun EndedCard(recheck: () -> AccountEnd.Truth, onEmergency: () -> Unit) {
    val c = Aregoland.colors
    val scope = rememberCoroutineScope()
    var checking by rememberSaveable { mutableStateOf(false) }
    // null = not asked yet; "deleted" / "unknown" = the last recheck's answer.
    var result by rememberSaveable { mutableStateOf<String?>(null) }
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
            ) { Glyph(R.drawable.ic_user_x, contentDescription = null, tint = c.warning, size = 28.dp) }
            Spacer(Modifier.size(12.dp))
            Text(
                stringResource(R.string.settings__accountEndedTitle),
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.size(8.dp))
            Text(
                stringResource(R.string.settings__accountEndedBody),
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.size(16.dp))
            // The one sentence this surface exists for: nothing of yours is gone (S15).
            NoticeBox(c.surface2, c.textMuted, R.drawable.ic_info, R.string.common__noticeKindInfo, stringResource(R.string.settings__accountEndedDataKept))
            Spacer(Modifier.size(20.dp))
            OutlinedButton(
                onClick = {
                    if (checking) return@OutlinedButton
                    checking = true
                    scope.launch {
                        val truth = withContext(Dispatchers.IO) { runCatching { recheck() }.getOrDefault(AccountEnd.Truth.UNKNOWN) }
                        checking = false
                        // LIVES: the surface goes by itself (AccountEnd.ended turns false).
                        result = when (truth) {
                            AccountEnd.Truth.DELETED -> "deleted"
                            AccountEnd.Truth.UNKNOWN -> "unknown"
                            AccountEnd.Truth.LIVES -> null
                        }
                    }
                },
                enabled = !checking,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) { Text(stringResource(R.string.settings__accountEndedRecheck)) }
            Box(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) {
                when (result) {
                    "deleted" -> Column {
                        Spacer(Modifier.size(8.dp))
                        NoticeBox(c.warningSoft, c.warning, R.drawable.ic_triangle_alert, R.string.common__noticeKindWarning, stringResource(R.string.settings__accountEndedRecheckDeleted))
                    }
                    "unknown" -> Column {
                        Spacer(Modifier.size(8.dp))
                        NoticeBox(c.surface2, c.textMuted, R.drawable.ic_info, R.string.common__noticeKindInfo, stringResource(R.string.settings__accountEndedRecheckUnknown))
                    }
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

/** A 0.1.12 notice: the kind's glyph (named for a screen reader by its kind word) and the text. */
@Composable
private fun NoticeBox(ground: Color, ink: Color, glyph: Int, kindWord: Int, text: String) {
    Row(
        Modifier.fillMaxWidth().background(ground, RoundedCornerShape(12.dp)).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Glyph(glyph, contentDescription = stringResource(kindWord), tint = ink, size = 16.dp)
        Text(text, style = MaterialTheme.typography.bodySmall, color = Aregoland.colors.text)
    }
}
