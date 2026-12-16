@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.dashboard

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Badge
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.gallery.mirrorInRtl
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.ModuleTones

/*
 * The page a tile or a menu entry opens while its screen is not native yet
 * (designer order 4477i, Design rules 173/185/190): the web's
 * ModulePlaceholderTab 1:1 — the 0.1.1 header with the name as title, back
 * and the avatar menu; the glyph in its tone with the Badge (0.1.39) „Bald" at
 * its corner; one muted line „<Name> kommt bald". Geld has no badge and says
 * that the area is not being developed further for now (P15: no promise of
 * „bald"). The page is a real place on the back stack, so a later slice only
 * swaps its content.
 */

/** What one placeholder page shows. */
data class PlaceholderPage(
    /** The title and the „<Name> kommt bald" name, already a text. */
    val title: String,
    @DrawableRes val glyph: Int,
    val tone: AccentTone?,
    /** Geld: no badge, the paused line instead of „kommt bald". */
    val paused: Boolean = false,
)

/** The page of a module tile: the module's own name, glyph and tone (not the person's), as the web's placeholder. */
@Composable
fun placeholderFor(module: String): PlaceholderPage = PlaceholderPage(
    title = label(TILE_NAMES.getValue(module)),
    glyph = TILE_GLYPHS.getValue(module),
    tone = ModuleTones[module],
    paused = module == "money",
)

/** The page of an avatar-menu entry whose screen is not native yet. */
@Composable
fun placeholderFor(entry: MenuEntry): PlaceholderPage = PlaceholderPage(label(entry.label), entry.glyph, tone = null)

/** The page of the weather (3.5) until it is native. */
@Composable
fun weatherPlaceholder(): PlaceholderPage = PlaceholderPage(label(R.string.dashboard__weatherTeaserTitle), R.drawable.ic_cloud_sun, tone = null)

@Composable
fun ModulePlaceholderScreen(
    page: PlaceholderPage,
    onBack: () -> Unit,
    onMenu: (MenuEntry) -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(page.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Glyph(R.drawable.ic_arrow_left, label(R.string.common__back), modifier = Modifier.mirrorInRtl())
                    }
                },
                actions = { AvatarMenu(onMenu) },
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        Box(
            Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                Modifier.widthIn(max = 512.dp).fillMaxWidth().padding(horizontal = 24.dp, vertical = 64.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                val (ink, ground) = page.tone?.let { Aregoland.colors.tone(it) }
                    ?: (Aregoland.colors.accent to Aregoland.colors.accentSoft)
                Box(Modifier.padding(bottom = 20.dp)) {
                    Box(Modifier.background(ground, RoundedCornerShape(16.dp)).padding(20.dp)) {
                        Glyph(page.glyph, contentDescription = null, tint = ink, size = 32.dp)
                    }
                    if (!page.paused) {
                        Badge(
                            containerColor = Aregoland.colors.surface2,
                            contentColor = Aregoland.colors.textMuted,
                            modifier = Modifier.align(Alignment.TopEnd).offset(x = 8.dp, y = (-8).dp),
                        ) {
                            Text(label(R.string.dashboard__comingSoon).uppercase(), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
                Text(
                    if (page.paused) label(R.string.money__devPausedNotice) else label(R.string.common__comingSoon, page.title),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Aregoland.colors.textMuted,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.widthIn(max = 384.dp),
                )
            }
        }
    }
}
