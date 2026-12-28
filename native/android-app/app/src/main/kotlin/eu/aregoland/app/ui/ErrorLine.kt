package eu.aregoland.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.day.LineGlyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The one form of „that did not work" (card 0, 0.1.56; the web's
 * `InlineErrorCore`): the circle sign, the kind word „Error:" in bold, the
 * reason. At a button and under a field alike; no place writes a bare red text
 * instead (4477aiv). Reading it out and bringing it into view stay with the
 * place, through [modifier] or the area around it. [color] differs only on a
 * ground that does not turn with the theme (the white tile of a QR code).
 */
@Composable
internal fun ErrorLine(reason: String, modifier: Modifier = Modifier, color: Color = Aregoland.colors.danger) {
    val kind = label(R.string.common__noticeKindError)
    val style = MaterialTheme.typography.bodySmall
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LineGlyph(R.drawable.ic_circle_alert, 14.sp, style, color)
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(kind) }
                append(" ")
                append(reason)
            },
            style = style,
            color = color,
        )
    }
}
