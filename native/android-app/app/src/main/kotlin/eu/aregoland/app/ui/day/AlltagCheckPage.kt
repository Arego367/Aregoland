@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ReportCheck
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date

/*
 * The creator checks a report (card 5 5.60, `TaskApprovalDecideDialog`; a page
 * natively, 4477wx): who reported it done and when, the photo as proof, then
 * „Bestätigen" or „Ablehnen" — the latter with a message for the member's chat
 * if they like. A photo not here yet leaves its place empty and is drawn when
 * it comes.
 */
@Composable
internal fun AlltagCheckPage(
    day: DayView, id: String, member: String, onDecide: (approved: Boolean, why: String) -> Unit, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit,
) {
    val colors = Aregoland.colors
    val locale = appFormatLocale()
    var of by remember { mutableStateOf<ReportCheck?>(null) }
    LaunchedEffect(day, id, member) {
        of = withContext(Dispatchers.Default) { runCatching { day.tasks.checking(id, member) }.getOrNull() }
        // Taken back meanwhile, or decided on another device.
        if (of == null) onBack()
    }
    var declining by rememberSaveable { mutableStateOf(false) }
    var why by rememberSaveable { mutableStateOf("") }
    BackHandler { if (declining) declining = false else onBack() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.day__approvalDecideTitle)) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            Surface(color = colors.surface) {
                Column {
                    HorizontalDivider(color = colors.line)
                    Box(Modifier.fillMaxWidth().imePadding().padding(16.dp), contentAlignment = Alignment.Center) {
                        Row(Modifier.widthIn(max = 512.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val wide = Modifier.weight(1f).heightIn(min = 48.dp)
                            if (declining) {
                                OutlinedButton(onClick = { declining = false }, modifier = wide) { Text(label(R.string.day__editorCancel)) }
                                Button(
                                    onClick = { onDecide(false, why) },
                                    enabled = of != null,
                                    colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
                                    modifier = wide,
                                ) { Text(label(R.string.day__approvalRejectSend)) }
                            } else {
                                OutlinedButton(
                                    onClick = { declining = true },
                                    enabled = of != null,
                                    colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                    modifier = wide,
                                ) { Text(label(R.string.day__approvalReject)) }
                                Button(onClick = { onDecide(true, "") }, enabled = of != null, modifier = wide) {
                                    Glyph(R.drawable.ic_check, null, size = 16.dp)
                                    Text(label(R.string.day__approvalApprove), modifier = Modifier.padding(start = 8.dp))
                                }
                            }
                        }
                    }
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val report = of ?: return@Scaffold
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(report.title, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
                    val time = report.at?.let { SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMjjmm"), locale).format(Date(it)) }.orEmpty()
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Glyph(R.drawable.ic_clock_3, null, tint = colors.textMuted, size = 12.dp)
                        Text(label(R.string.day__approvalDecideReported, report.name, time), style = MaterialTheme.typography.bodyMedium, color = colors.textMuted)
                    }
                }
                report.photo?.let { photo ->
                    val spoken = label(R.string.day__approvalPhotoAlt)
                    Picture(
                        photo, STRIP_EDGE, day.tasks.photos::bytes,
                        Modifier.fillMaxWidth().height(256.dp).clip(RoundedCornerShape(12.dp)).semantics { contentDescription = spoken }, ContentScale.Fit,
                    )
                }
                if (declining) {
                    OutlinedTextField(
                        value = why,
                        onValueChange = { why = it },
                        label = { Text(label(R.string.day__approvalRejectLabel)) },
                        placeholder = { Text(label(R.string.day__approvalRejectPlaceholder)) },
                        supportingText = { Text(label(R.string.day__approvalRejectHint)) },
                        minLines = 3,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}
