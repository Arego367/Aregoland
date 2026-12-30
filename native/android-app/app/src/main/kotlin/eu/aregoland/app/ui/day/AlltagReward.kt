package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayRewardCard
import eu.aregoland.app.day.RewardSaid
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.legal.glyphSize
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The reward at the top of „Tag" (card 5 5.64, 4477wy) — the web's
 * `StatusCard` in the tone `warning`: the points not redeemed yet, under them the week
 * and the weeks in a row. It stands there quietly, nothing pops up; a tap opens
 * the page of the points ([AlltagPoints]).
 */
@Composable
internal fun RewardCard(card: DayRewardCard, onOpen: () -> Unit) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.warningSoft).border(1.dp, colors.warning.copy(alpha = 0.3f), shape)
            .clickable(role = Role.Button, onClick = onOpen).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LineGlyph(R.drawable.ic_award, 20.sp, MaterialTheme.typography.bodyMedium, colors.warning)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                pluralStringResource(R.plurals.reward__points, card.points, card.points.toString()),
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = colors.text,
            )
            val said = card.said.mapNotNull { rewardText(it) }.joinToString(" · ")
            if (said.isNotEmpty()) Text(said, style = MaterialTheme.typography.bodySmall, color = colors.textMuted)
        }
        Glyph(R.drawable.ic_chevron_right, contentDescription = null, tint = colors.textMuted, modifier = Modifier.align(Alignment.CenterVertically).mirrorInRtl(), size = glyphSize(20.sp))
    }
}

@Composable
private fun rewardText(s: RewardSaid): String? = when (s.say) {
    "emptyHint" -> label(R.string.reward__emptyHint)
    "weekProgress" -> label(R.string.reward__weekProgress, s.active.toString(), s.goal.toString())
    "streak" -> pluralStringResource(R.plurals.reward__streak, s.count, s.count.toString())
    "todayCount" -> pluralStringResource(R.plurals.reward__todayCount, s.count, s.count.toString())
    else -> null
}
