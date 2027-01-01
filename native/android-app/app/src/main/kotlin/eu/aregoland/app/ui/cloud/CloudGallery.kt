package eu.aregoland.app.ui.cloud

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import eu.aregoland.app.R
import eu.aregoland.app.cloud.CloudFile
import eu.aregoland.app.cloud.CloudLarge
import eu.aregoland.app.cloud.CloudPictures
import eu.aregoland.app.cloud.CloudTile
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland

/*
 * The gallery's tiles and its full view (card 10 10.6; cover 7282r), the web's
 * CloudFolderGalleryView with the preview tile of 0.1.30. What lies on a
 * picture stands on the one surface for it (0.1.27), whatever the theme.
 */

private val ON_MEDIA = Color.Black.copy(alpha = 0.6f)
private val LABEL = RoundedCornerShape(8.dp)
/** The preview is a little darker than the original. */
private val DIMMED = ColorFilter.tint(Color(0xFFE6E6E6), androidx.compose.ui.graphics.BlendMode.Modulate)

/** One tile: the small preview with „load original", the picture itself, or the sign of its kind. */
@Composable
internal fun FileTile(file: CloudFile, pictures: CloudPictures, free: Boolean, onOpen: () -> Unit) {
    val c = Aregoland.colors
    val seen = pictures.seen
    val tile by produceState<CloudTile?>(pictures.known(file), file.id, file.content, seen) { value = pictures.known(file) ?: pictures.tile(file) }
    val picture = tile?.picture
    val small = picture != null && tile?.original == false
    val spoken = when {
        !file.image -> label(R.string.cloud__downloadFile, file.name)
        small -> label(R.string.cloud__gallery__loadOriginalAria, file.name)
        else -> label(R.string.cloud__gallery__openImage, file.name)
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(1f).clip(CARD).background(c.surface).border(1.dp, c.line, CARD)
                .clickable(enabled = free, role = Role.Button, onClick = onOpen).semantics { contentDescription = spoken },
            contentAlignment = Alignment.Center,
        ) {
            when {
                picture != null -> Image(picture, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, colorFilter = if (small) DIMMED else null)
                tile == null && file.auto -> CircularProgressIndicator(Modifier.size(28.dp), color = c.textMuted, strokeWidth = 2.dp)
                else -> Glyph(
                    if (file.video) R.drawable.ic_play else if (file.image) R.drawable.ic_image else R.drawable.ic_file_text,
                    contentDescription = null, tint = c.textMuted, size = 28.dp,
                )
            }
            if (small && file.image) OnMedia(Modifier.align(Alignment.BottomCenter).padding(8.dp), R.drawable.ic_download) {
                Text(label(R.string.cloud__gallery__loadOriginal), style = MaterialTheme.typography.labelSmall, color = Color.White)
            }
            if (picture != null && file.video) Box(Modifier.align(Alignment.TopStart).padding(8.dp).size(32.dp).background(ON_MEDIA, CircleShape), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_play, contentDescription = null, tint = Color.White, size = 14.dp)
            }
        }
        Text(file.name, style = MaterialTheme.typography.bodySmall, color = c.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Tags(file.tags)
        tile?.why?.let { Text(label(it.word), style = MaterialTheme.typography.labelSmall, color = c.danger) }
    }
}

/** Words on a picture, on their own surface. */
@Composable
private fun OnMedia(modifier: Modifier, @DrawableRes glyph: Int?, content: @Composable RowScope.() -> Unit) {
    Row(modifier.background(ON_MEDIA, LABEL).padding(horizontal = 8.dp, vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
        if (glyph != null) Glyph(glyph, contentDescription = null, tint = Color.White, size = glyphSize(14.sp))
        content()
    }
}

/** The full view: the original on black with its name; back or the cross closes it. */
@Composable
internal fun LargePicture(file: CloudFile, pictures: CloudPictures, onClose: () -> Unit) {
    val large by produceState<CloudLarge?>(null, file.id, file.content) { value = pictures.large(file) }
    val close = {
        pictures.closed()
        onClose()
    }
    LaunchedEffect(large) { if (large == CloudLarge.Gone) close() }
    val title = label(R.string.cloud__gallery__previewAria, file.name)
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.9f)).padding(16.dp).semantics { paneTitle = title },
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            IconButton(onClick = close, Modifier.align(Alignment.End).background(ON_MEDIA, CircleShape)) {
                Glyph(R.drawable.ic_x, label(R.string.common__close), tint = Color.White)
            }
            Box(Modifier.weight(1f).fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }, contentAlignment = Alignment.Center) {
                when (val l = large) {
                    is CloudLarge.Shown -> Image(l.picture, contentDescription = file.name, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
                    is CloudLarge.Failed -> OnMedia(Modifier, R.drawable.ic_circle_alert) { Text(label(l.why.word), style = MaterialTheme.typography.bodyMedium, color = Color.White) }
                    else -> OnMedia(Modifier, null) {
                        CircularProgressIndicator(Modifier.size(glyphSize(20.sp)), color = Color.White, strokeWidth = 2.dp)
                        Text(label(R.string.cloud__gallery__loadingPreview), style = MaterialTheme.typography.bodyMedium, color = Color.White)
                    }
                }
            }
            OnMedia(Modifier.padding(top = 12.dp), null) {
                Text(file.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
