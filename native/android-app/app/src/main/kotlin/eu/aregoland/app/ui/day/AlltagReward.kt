package eu.aregoland.app.ui.day

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import eu.aregoland.app.R
import eu.aregoland.app.day.DayRewardCard
import eu.aregoland.app.day.RewardSaid
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.theme.Aregoland

/**
 * The reward at the top of „Tag" (card 5 5.64, 4477wy) — the web's
 * `StatusCard` in the tone `warning`: the points so far, under them the week
 * and the weeks in a row. It stands there quietly, nothing pops up.
 */
@Composable
internal fun RewardCard(card: DayRewardCard) {
    val colors = Aregoland.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier.fillMaxWidth().background(colors.warningSoft, shape).border(1.dp, colors.warning.copy(alpha = 0.3f), shape)
            .padding(16.dp).semantics(mergeDescendants = true) {},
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
