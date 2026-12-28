@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.ReportCheck
import eu.aregoland.app.ui.ActionRow
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.appFormatLocale
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date

/*
 * The creator checks a report (card 5 5.60, `TaskApprovalDecideDialog`; a page
 * natively, 4477wx): who reported it done and when, the photo as proof, then
 * „Bestätigen" or „Ablehnen" — the latter with a message for the member's chat
 * if they like. A photo not here yet leaves its place empty and is drawn when
 * it comes. The page closes once the answer is stored; a refused one leaves
 * it open with what was typed (4477afc).
 */
@Composable
internal fun AlltagCheckPage(
    day: DayView, id: String, member: String, onDecide: suspend (approved: Boolean, why: String) -> Boolean, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit,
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
    val scope = rememberCoroutineScope()
    val refusal = rememberRefusal(day)
    var writing by remember { mutableStateOf(false) }
    fun decline(open: Boolean) {
        declining = open
        refusal.clear()
    }
    fun decide(approved: Boolean) {
        if (writing) return
        writing = true
        refusal.clear()
        scope.launch {
            if (onDecide(approved, if (approved) "" else why)) return@launch onBack()
            writing = false
            refusal.tell(day)
        }
    }
    BackHandler { if (declining) decline(false) else onBack() }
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
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    ActionRow(Modifier.fillMaxWidth()) {
                        val tall = Modifier.heightIn(min = 48.dp)
                        if (declining) {
                            OutlinedButton(onClick = { decline(false) }, modifier = tall) { ButtonLabel(label(R.string.day__editorCancel)) }
                            Button(
                                onClick = { decide(false) },
                                enabled = of != null,
                                colors = ButtonDefaults.buttonColors(containerColor = colors.danger, contentColor = colors.dangerFg),
                                modifier = tall,
                            ) { ButtonLabel(label(R.string.day__approvalRejectSend)) }
                        } else {
                            OutlinedButton(
                                onClick = { decline(true) },
                                enabled = of != null,
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = colors.danger),
                                modifier = tall,
                            ) { ButtonLabel(label(R.string.day__approvalReject)) }
                            Button(onClick = { decide(true) }, enabled = of != null, modifier = tall) {
                                Glyph(R.drawable.ic_check, null, size = 16.dp)
                                ButtonLabel(label(R.string.day__approvalApprove), afterGlyph = 8.dp)
                            }
                        }
                    }
                    RefusalLine(refusal)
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
                    SignLine(R.drawable.ic_clock_3, 12.sp, MaterialTheme.typography.bodyMedium, colors.textMuted, 6.dp) {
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
