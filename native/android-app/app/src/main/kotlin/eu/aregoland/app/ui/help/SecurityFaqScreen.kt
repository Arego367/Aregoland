package eu.aregoland.app.ui.help

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.dashboard.MenuEntry
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.app.ui.theme.Aregoland

/** One question with its answer (`help.securityFaqItems.<i>.q` / `.a`). */
private data class FaqItem(val q: String, val a: String)

/**
 * The FAQ's items in the current language: the string generator turns the
 * web's list of objects into indexed keys (`help__securityFaqItems__n0__q` …),
 * read here until the first index that has none — so the list follows the
 * locale file without a count kept in two places.
 */
private fun faqItems(context: android.content.Context): List<FaqItem> {
    val out = mutableListOf<FaqItem>()
    var i = 0
    while (true) {
        val q = LegalPages.resId(context, "help.securityFaqItems.$i.q")
        val a = LegalPages.resId(context, "help.securityFaqItems.$i.a")
        if (q == 0 || a == 0) break
        out += FaqItem(context.getString(q), context.getString(a))
        i++
    }
    return out
}

/** Items 0–5 are encryption and local security, 6 on account deletion and privacy (the web's BLOCK2_START). */
private const val BLOCK2_START = 6

/**
 * „Sicherheit & Datenschutz" (card 2 2.3.3; SecurityFaqTab.tsx): the intro and
 * the questions as cards that open one at a time, under the two block headings.
 * The device's security status above the questions follows as its own step.
 */
@Composable
fun SecurityFaqScreen(onBack: () -> Unit, onMenu: (MenuEntry) -> Unit) {
    val context = LocalContext.current
    val items = remember { faqItems(context) }
    val c = Aregoland.colors
    var openIdx by rememberSaveable { mutableIntStateOf(-1) }
    HelpPageFrame(label(R.string.help__securityFaq), onBack, onMenu) {
        Text(label(R.string.help__securityFaqIntro), style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        items.forEachIndexed { i, item ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val heading = when (i) {
                    0 -> R.string.help__securityFaqBlock1
                    BLOCK2_START -> R.string.help__securityFaqBlock2
                    else -> null
                }
                heading?.let {
                    Text(
                        label(it).uppercase(),
                        Modifier.padding(top = if (i == 0) 0.dp else 12.dp).semantics { heading() },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = c.textMuted,
                    )
                }
                FaqCard(item, open = openIdx == i, onToggle = { openIdx = if (openIdx == i) -1 else i })
            }
        }
    }
}

/** One question: the slim row (0.1.36) with the shield, the answer below when open. */
@Composable
private fun FaqCard(item: FaqItem, open: Boolean, onToggle: () -> Unit) {
    val c = Aregoland.colors
    MenuCard {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(onClickLabel = label(R.string.common__expandCollapse), role = Role.Button, onClick = onToggle)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Glyph(R.drawable.ic_shield, contentDescription = null, tint = c.warning, size = 18.dp)
            Spacer(Modifier.width(10.dp))
            Text(item.q, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Glyph(if (open) R.drawable.ic_chevron_up else R.drawable.ic_chevron_down, contentDescription = null, tint = c.textMuted)
        }
        AnimatedVisibility(open) {
            Text(
                item.a,
                Modifier.padding(start = 44.dp, end = 16.dp, bottom = 16.dp),
                style = MaterialTheme.typography.bodyMedium,
                color = c.textMuted,
            )
        }
    }
}
