@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.gallery

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.core.os.ConfigurationCompat
import eu.aregoland.app.R
import eu.aregoland.app.ui.ErrorLine
import eu.aregoland.app.ui.theme.Aregoland
import java.text.DateFormatSymbols
import java.util.Calendar

/** 3d — surfaces and messages. */
@Composable
internal fun SurfacesSection() {
    val c = Aregoland.colors
    Block("0.1.29 / 0.1.6", "Card / SettingsCard · Card (filled, surface)") {
        Card(colors = CardDefaults.cardColors(containerColor = c.surface), modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label(R.string.settings__notifications), style = MaterialTheme.typography.titleMedium)
                Text(label(R.string.settings__devicePrivacyOnlyDesc), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        }
    }
    Block("0.1.5 / 0.1.36", "CollapsibleSection · own expandable card") {
        var open by remember { mutableStateOf(true) }
        Card(colors = CardDefaults.cardColors(containerColor = c.surface), modifier = Modifier.fillMaxWidth()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button) { open = !open }
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(label(R.string.settings__notifTypeReminders), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null)
            }
            AnimatedVisibility(open) {
                Text(
                    label(R.string.settings__devicePrivacyOnlyDesc),
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
    Block("0.1.9 / 0.1.14 / 0.1.71", "EntityCard / ActionRow / module row · ListItem with leading tile", padded = false) {
        Column {
            Modules.drop(2).take(3).forEach { module ->
                ListItem(
                    headlineContent = { Text(label(module.label)) },
                    supportingContent = { Text(label(R.string.kreis__albumsHint)) },
                    leadingContent = { ModuleTile(module) },
                    trailingContent = {
                        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = c.textMuted, modifier = Modifier.mirrorInRtl())
                    },
                    modifier = Modifier.clickable(role = Role.Button, onClick = {}),
                )
            }
        }
    }
    Block("0.1.12", "NoticeBox · own tinted card, role colours") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Notice(c.safeSoft, c.safe, R.drawable.ic_circle_check, null, R.string.kreis__tagsHint)
            Notice(c.warningSoft, c.warning, R.drawable.ic_triangle_alert, null, R.string.kreis__momentRevokeHint)
            Notice(c.dangerSoft, c.danger, R.drawable.ic_circle_alert, R.string.common__error, R.string.chat__delivery__announceNotDelivered)
        }
    }
    Block("0.1.13", "StatusCard · own card, the change announced") {
        Card(colors = CardDefaults.cardColors(containerColor = c.surface), modifier = Modifier.fillMaxWidth()) {
            Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(12.dp).background(c.safe, CircleShape))
                Text(
                    label(R.string.spaces__nodesStatusOnline),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
    }
    Block("0.1.56", "Refusal · supportingText under the field, read at once") {
        var year by remember { mutableStateOf("3026") }
        OutlinedTextField(
            value = year,
            onValueChange = { year = it },
            label = { Text(label(R.string.common__pickYear)) },
            isError = true,
            supportingText = {
                ErrorLine(
                    label(R.string.common__typeYearError, "1900", "2100"),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                )
            },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
    }
    Block("0.1.20", "AppToast · Snackbar") {
        Snackbar(action = { TextButton(onClick = {}) { Text(label(R.string.common__undo)) } }) {
            Text(label(R.string.common__copied))
        }
    }
    Block("0.1.39 / 0.1.94", "Badge / FSK badge · Badge (counter), own label") {
        Line {
            val notifications = label(R.string.settings__notifications)
            IconButton(onClick = {}) {
                BadgedBox(badge = { Badge { Text("3") } }) {
                    Glyph(R.drawable.ic_bell, "$notifications, 3")
                }
            }
            Surface(shape = CircleShape, color = c.warningSoft, contentColor = c.text) {
                Text("12+", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
            }
        }
    }
    Block("0.1.3", "StatusDot · own overlay on the avatar, named") {
        val online = label(R.string.settings__deviceOnline)
        Box(Modifier.size(48.dp).semantics(mergeDescendants = true) { stateDescription = online }) {
            Box(Modifier.size(44.dp).background(c.accentSoft, CircleShape), contentAlignment = Alignment.Center) {
                Text("A", style = MaterialTheme.typography.titleMedium, color = c.accent)
            }
            Box(
                Modifier
                    .align(Alignment.BottomEnd)
                    .offset((-2).dp, (-2).dp)
                    .size(14.dp)
                    .border(2.dp, MaterialTheme.colorScheme.background, CircleShape)
                    .background(c.safe, CircleShape),
            )
        }
    }
    Block("0.1.41", "Progress bar · LinearProgressIndicator, value read") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label(R.string.common__loading), style = MaterialTheme.typography.bodyMedium)
            LinearProgressIndicator(progress = { 0.3f }, modifier = Modifier.fillMaxWidth())
        }
    }
    Block("0.1.58", "Empty state · own centred text") {
        Text(
            label(R.string.kreis__momentsEmpty),
            textAlign = TextAlign.Center,
            color = c.textMuted,
            modifier = Modifier.fillMaxWidth().padding(vertical = 24.dp),
        )
    }
    Block("0.1.57", "Grid · own grid with collection semantics") {
        val locale = ConfigurationCompat.getLocales(LocalConfiguration.current)[0]
        // The app language's weekday names (0.1.84); java.text, as minSdk 24 has no java.time.
        val weekdays = DateFormatSymbols.getInstance(locale ?: java.util.Locale.GERMAN).weekdays
        val days = listOf(Calendar.MONDAY, Calendar.TUESDAY, Calendar.WEDNESDAY).map { weekdays[it] }
        val hours = listOf("8:00", "9:00")
        Column(Modifier.semantics { collectionInfo = CollectionInfo(rowCount = hours.size + 1, columnCount = days.size) }) {
            Row {
                days.forEachIndexed { col, day ->
                    Text(
                        day,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.weight(1f).padding(4.dp).semantics { collectionItemInfo = CollectionItemInfo(0, 1, col, 1) },
                    )
                }
            }
            hours.forEachIndexed { row, hour ->
                Row {
                    days.forEachIndexed { col, _ ->
                        Surface(
                            color = if ((row + col) % 2 == 0) c.accentSoft else c.surface2,
                            shape = MaterialTheme.shapes.small,
                            modifier = Modifier.weight(1f).padding(2.dp).heightIn(min = 48.dp)
                                .semantics { collectionItemInfo = CollectionItemInfo(row + 1, 1, col, 1) },
                        ) { Text(hour, modifier = Modifier.padding(8.dp)) }
                    }
                }
            }
        }
    }
    Block("0.1.19 / 0.1.103", "QR tile · white stays (0.1 exception), the meaning beside it") {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(96.dp)
                    .background(Color.White, MaterialTheme.shapes.medium)
                    .clearAndSetSemantics {},
                contentAlignment = Alignment.Center,
            ) { Glyph(R.drawable.ic_qr_code, contentDescription = null, tint = Color.Black, size = 72.dp) }
            Text(label(R.string.onboarding__deviceQrAlt), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        }
    }
    Block("0.1.26 / 0.1.30", "Image with fallback · platform decoding, placeholder") {
        val failed = label(R.string.common__imageLoadFailed)
        Box(
            Modifier
                .widthIn(max = 240.dp)
                .fillMaxWidth()
                .heightIn(min = 120.dp)
                .background(c.surface2, MaterialTheme.shapes.medium)
                .semantics { contentDescription = failed },
            contentAlignment = Alignment.Center,
        ) { Glyph(R.drawable.ic_image, contentDescription = null, tint = c.textMuted, size = 40.dp) }
    }
    Block("0.1.43", "ContentLink · own link, the address readable") {
        val linkColor = c.accent
        Text(
            buildAnnotatedString {
                withLink(
                    LinkAnnotation.Clickable(
                        tag = "aregoland.eu",
                        styles = TextLinkStyles(SpanStyle(color = linkColor, textDecoration = TextDecoration.Underline)),
                        linkInteractionListener = {},
                    ),
                ) { append("aregoland.eu") }
            },
            style = MaterialTheme.typography.bodyLarge,
        )
    }
}

@Composable
private fun Notice(ground: Color, ink: Color, glyph: Int, toneWord: Int?, text: Int) {
    Surface(color = ground, contentColor = Aregoland.colors.text, shape = MaterialTheme.shapes.medium, modifier = Modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(glyph, contentDescription = toneWord?.let { label(it) }, tint = ink)
            Text(label(text), style = MaterialTheme.typography.bodyMedium)
        }
    }
}
