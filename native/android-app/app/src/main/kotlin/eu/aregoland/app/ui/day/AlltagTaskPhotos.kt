package eu.aregoland.app.ui.day

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.day.TaskPhoto
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.people.decodePicture
import eu.aregoland.app.ui.theme.Aregoland
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray

/*
 * A task's photos (card 5 5.39, 0.1.119, 4477sr): „Fotos (optional)" on its
 * page (`TaskPhotosField`) and the strip on top of its card (`TaskPhotoStrip`).
 * A picture that is not on this device is a grey field.
 */

/** The photos across a configuration change; their bytes lie in the store already. */
internal val TaskPhotosSaver = Saver<List<TaskPhoto>, String>(
    save = { l -> JSONArray(l.map { JSONArray(listOf(it.id, it.mime)) }).toString() },
    restore = { t -> JSONArray(t).let { a -> (0 until a.length()).map { a.getJSONArray(it) }.map { TaskPhoto(it.getString(0), it.getString(1)) } } },
)

/** The ids of what was picked on this page, across a configuration change. */
internal val PickedSaver = Saver<List<String>, String>(
    save = { JSONArray(it).toString() },
    restore = { t -> JSONArray(t).let { a -> (0 until a.length()).map(a::getString) } },
)

/** The picture [id], decoded for a place of about [edge] px; null while reading or when it is not here. */
@Composable
private fun storedPicture(id: String, edge: Int, bytes: (String) -> ByteArray?): ImageBitmap? {
    // One that comes later (4477vh) is drawn when it is here.
    val arrived by TaskPhotos.arrived.collectAsState()
    val shown by produceState<ImageBitmap?>(null, id, arrived) {
        value = withContext(Dispatchers.IO) { runCatching { bytes(id)?.let { decodePicture(it, edge) } }.getOrNull() }
    }
    return shown
}

@Composable
internal fun Picture(id: String, edge: Int, bytes: (String) -> ByteArray?, modifier: Modifier, scale: ContentScale = ContentScale.Crop) {
    val shown = storedPicture(id, edge, bytes)
    if (shown != null) {
        Image(bitmap = shown, contentDescription = null, contentScale = scale, modifier = modifier)
    } else {
        Box(modifier.background(Aregoland.colors.surface2))
    }
}

/** The photos side by side, each with „Entfernen", then the way to add one; [busy] = one is being made smaller. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TaskPhotosField(photos: List<TaskPhoto>, busy: Boolean, bytes: (String) -> ByteArray?, onRemove: (TaskPhoto) -> Unit, onAdd: () -> Unit) {
    val colors = Aregoland.colors
    val look = LocalLookOnly.current
    if (look && photos.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(label(R.string.day__taskPhotosLabel), style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = colors.textMuted)
        if (photos.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                photos.forEachIndexed { i, p ->
                    key(p.id) {
                        val name = "${label(R.string.day__taskPhotoRemove)} ${i + 1}"
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Picture(p.id, THUMB_EDGE, bytes, Modifier.size(80.dp).clip(RoundedCornerShape(8.dp)))
                            if (!look) TextButton(onClick = { onRemove(p) }, modifier = Modifier.heightIn(min = 44.dp).semantics { contentDescription = name }) {
                                Text(label(R.string.day__taskPhotoRemove), modifier = Modifier.clearAndSetSemantics {})
                            }
                        }
                    }
                }
            }
        }
        if (!look) OutlinedButton(onClick = onAdd, enabled = !busy, modifier = Modifier.heightIn(min = 44.dp)) {
            Glyph(R.drawable.ic_camera, null, size = 16.dp)
            val text = if (busy) R.string.day__approvalPhotoCompressing else if (photos.isEmpty()) R.string.day__taskPhotoAdd else R.string.day__taskPhotoAnother
            Text(" " + label(text))
        }
    }
}

/** All photos side by side as wide as the card, each cut to its place; nothing is read out. */
@Composable
internal fun TaskPhotoStrip(photos: List<String>, bytes: (String) -> ByteArray?) {
    Row(Modifier.fillMaxWidth().height(96.dp).clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        photos.forEach { id -> key(id) { Picture(id, STRIP_EDGE, bytes, Modifier.weight(1f).fillMaxHeight()) } }
    }
}

internal const val THUMB_EDGE = 320
internal const val STRIP_EDGE = 640
