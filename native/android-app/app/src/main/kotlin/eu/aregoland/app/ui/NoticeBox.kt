package eu.aregoland.app.ui

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.ui.day.LineGlyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/** The kinds of a notice (card 0, 0.1.12): one fixed sign and one kind word each. */
internal enum class NoticeKind(@DrawableRes val sign: Int, @StringRes val word: Int) {
    INFO(R.drawable.ic_info, R.string.common__noticeKindInfo),
    HINT(R.drawable.ic_lightbulb, R.string.common__noticeKindHint),
    WARNING(R.drawable.ic_triangle_alert, R.string.common__noticeKindWarning),
    DANGER(R.drawable.ic_octagon_alert, R.string.common__noticeKindDanger),
    SAFE(R.drawable.ic_circle_check, R.string.common__noticeKindConfirmed),
}

/**
 * The notice box (card 0, 0.1.12; the web's `NoticeBoxCore`): the sign of its
 * kind, the kind word in bold („Danger:"), the text. The word stands there to
 * be read, so the kind never rests on colour or on the sign alone (7240j).
 * [title] = a bold sentence before the text, [below] = its buttons and further lines.
 */
@Composable
internal fun NoticeBox(kind: NoticeKind, text: String, modifier: Modifier = Modifier, style: TextStyle = MaterialTheme.typography.bodySmall, title: String? = null, below: (@Composable () -> Unit)? = null) {
    val c = Aregoland.colors
    val (ground, ink) = when (kind) {
        NoticeKind.INFO -> c.surface2 to c.textMuted
        NoticeKind.HINT -> c.accentSoft to c.accent
        NoticeKind.WARNING -> c.warningSoft to c.warning
        NoticeKind.DANGER -> c.dangerSoft to c.danger
        NoticeKind.SAFE -> c.safeSoft to c.safe
    }
    val word = label(kind.word)
    Row(modifier.fillMaxWidth().background(ground, RoundedCornerShape(12.dp)).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LineGlyph(kind.sign, 16.sp, style, ink)
        Column(Modifier.weight(1f)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(fontWeight = FontWeight.Bold, color = ink)) { append(word) }
                    append(" ")
                    if (title != null) {
                        withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(title) }
                        append(" ")
                    }
                    append(text)
                },
                style = style,
                color = c.text,
            )
            below?.invoke()
        }
    }
}
