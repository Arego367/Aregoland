@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.day

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayView
import eu.aregoland.app.day.TaskPhoto
import eu.aregoland.app.day.TaskReport
import eu.aregoland.app.ui.BarTitle
import eu.aregoland.app.ui.ButtonLabel
import eu.aregoland.app.ui.PageBar
import eu.aregoland.app.ui.dashboard.AvatarMenu
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * „Erledigung melden" (card 5 5.60, `TaskApprovalReportDialog`; a page
 * natively, 4477rc): a member's done on a task its creator confirms, with a
 * photo as proof if they like. A picked photo is stored at once, as on the
 * task page, and deleted again when no report took it. A refused report leaves the page
 * open with its photo (4477afc).
 */
@Composable
internal fun AlltagReportPage(day: DayView, id: String, onSend: suspend (TaskPhoto?) -> Boolean, onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val colors = Aregoland.colors
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var of by remember { mutableStateOf<TaskReport?>(null) }
    LaunchedEffect(day, id) {
        of = withContext(Dispatchers.Default) { runCatching { day.tasks.reporting(id) }.getOrNull() }
        if (of == null) onBack()
    }
    // At most one; the saver is the task page's.
    var photos by rememberSaveable(stateSaver = TaskPhotosSaver) { mutableStateOf(emptyList<TaskPhoto>()) }
    var making by remember { mutableStateOf<Job?>(null) }
    var leaving by remember { mutableStateOf(false) }
    val refusal = rememberRefusal(day)
    val photoRefusal = rememberRefusal(day)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri: Uri? ->
        if (uri != null && making == null && !leaving) {
            photoRefusal.clear()
            making = scope.launch {
                val photo = withContext(Dispatchers.IO) { day.tasks.photos.take(context.applicationContext, uri) }
                if (photo != null) photos = listOf(photo) else photoRefusal.tell(day)
                making = null
            }
        }
    }

    suspend fun drop() {
        val gone = photos.map { it.id }
        photos = emptyList()
        if (gone.isNotEmpty()) withContext(Dispatchers.IO) { runCatching { day.tasks.photos.sweep(gone) } }
    }

    /** Leaves without a report; the picked photo goes first. */
    fun leave() {
        if (leaving) return
        leaving = true
        scope.launch {
            making?.join()
            drop()
            onBack()
        }
    }

    fun report() {
        if (leaving) return
        leaving = true
        refusal.clear()
        scope.launch {
            if (onSend(photos.firstOrNull())) return@launch onBack()
            leaving = false
            refusal.tell(day)
        }
    }

    BackHandler { leave() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { BarTitle(label(R.string.day__approvalReportTitle)) },
                navigationIcon = {
                    IconButton(onClick = { leave() }) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        bottomBar = {
            PageBar {
                Column(Modifier.widthIn(max = 512.dp).fillMaxWidth()) {
                    Button(onClick = ::report, enabled = of != null && making == null, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        ButtonLabel(label(R.string.day__approvalReportSubmit))
                    }
                    RefusalLine(refusal)
                }
            }
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        val task = of ?: return@Scaffold
        Box(Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(task.title, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
                    Text(
                        if (task.creator != null) label(R.string.day__approvalReportHintNamed, task.creator) else label(R.string.day__approvalReportHint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textMuted,
                    )
                }
                val photo = photos.firstOrNull()
                if (photo != null) {
                    val spoken = label(R.string.day__approvalPhotoAlt)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Picture(photo.id, THUMB_EDGE, day.tasks.photos::bytes, Modifier.size(96.dp).clip(RoundedCornerShape(12.dp)).semantics { contentDescription = spoken })
                        TextButton(onClick = { if (!leaving) scope.launch { drop() } }, modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(label(R.string.day__approvalPhotoRemove))
                        }
                    }
                } else {
                    // A device without the system's picker and without a files app adds nothing.
                    OutlinedButton(
                        onClick = { runCatching { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) } },
                        enabled = making == null,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) {
                        Glyph(R.drawable.ic_camera, null, size = 16.dp)
                        Text(" " + label(if (making != null) R.string.day__approvalPhotoCompressing else R.string.day__approvalPhotoAdd))
                    }
                    RefusalLine(photoRefusal)
                }
            }
        }
    }
}
