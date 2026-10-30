package eu.aregoland.app.ui.gallery

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.ModuleTones

/*
 * The building-block gallery (Designer/Native-Bausteine-3496.md section 3, the
 * Android column; Bauplan-Entwurf.md §7 „the capture is the gallery").
 *
 * Every block is the Material 3 component the mapping names, in our tokens —
 * never our web look painted in Compose. Each sits under a caption with its 0.1
 * card number and the component, so a picture says which row it shows. The
 * words are real keys of the 27 locale files (no text of its own), so the RTL
 * run reads Arabic. The JVM tests (src/test, GalleryScreenshotTest) photograph
 * one section per picture; the app shows all of them in one scrolling column.
 */

/** The node the tests photograph: one section, as tall as its content. */
const val GALLERY_SECTION_TAG = "gallery-section"

/** One picture each: the inline sections, then each overlay on its own window. */
enum class GallerySection(val title: String) {
    FRAME("3a Frame and navigation"),
    ACTIONS("3b Actions and choices"),
    ENTRY("3c Text entry"),
    SURFACES("3d Surfaces and messages"),
    MENU("0.1.33 Menu (DropdownMenu)"),
    DIALOG("0.1.8 AppDialog (AlertDialog)"),
    SHEET("0.1.8 AppDialog (ModalBottomSheet)"),
    ;

    val isOverlay: Boolean get() = this == MENU || this == DIALOG || this == SHEET
}

/** The app's screen until the core arrives (cover 4076): every section in one column. */
@Composable
fun Gallery() {
    var open by remember { mutableStateOf<GallerySection?>(null) }
    Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
        Column(
            Modifier
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState()),
        ) {
            GallerySection.entries.filter { !it.isOverlay }.forEach { section ->
                GallerySectionContent(section)
                HorizontalDivider()
            }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GallerySection.entries.filter { it.isOverlay }.forEach { section ->
                    OutlinedButton(onClick = { open = section }) { Text(section.title) }
                }
            }
        }
        open?.let { GalleryOverlay(it, onDismiss = { open = null }) }
    }
}

/** One section as the tests photograph it; an overlay section shows its opener and the open overlay. */
@Composable
fun GallerySectionContent(section: GallerySection) {
    // A Surface, so text without its own colour takes onBackground (dark mode too).
    // An overlay fills the screen, so the picture behind its window is ours, not the activity's.
    val size = if (section.isOverlay) Modifier.fillMaxSize() else Modifier.fillMaxWidth()
    Surface(color = MaterialTheme.colorScheme.background, modifier = size.testTag(GALLERY_SECTION_TAG)) {
    Column(Modifier.fillMaxWidth()) {
        Text(
            section.title,
            style = MaterialTheme.typography.titleLarge,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier
                .padding(start = 16.dp, end = 16.dp, top = 24.dp, bottom = 8.dp)
                .semantics { heading() },
        )
        when (section) {
            GallerySection.FRAME -> FrameSection()
            GallerySection.ACTIONS -> ActionsSection()
            GallerySection.ENTRY -> EntrySection()
            GallerySection.SURFACES -> SurfacesSection()
            GallerySection.MENU, GallerySection.DIALOG, GallerySection.SHEET -> OverlayOpener(section)
        }
        Spacer(Modifier.size(16.dp))
    }
    }
}

/** A block under its caption: card number and the component it is drawn with. */
@Composable
internal fun Block(card: String, component: String, padded: Boolean = true, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Text(
            "$card · $component",
            style = MaterialTheme.typography.labelMedium,
            color = Aregoland.colors.textMuted,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        )
        if (padded) Box(Modifier.padding(horizontal = 16.dp)) { content() } else content()
    }
}

/** A generated Lucide glyph (native/shared/generated/glyphs), tinted like text. */
@Composable
internal fun Glyph(
    @DrawableRes id: Int,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
    size: Dp = 24.dp,
) {
    Icon(painterResource(id), contentDescription, modifier.size(size), tint = tint)
}

/** The modules of the dashboard (DashboardScreen.tsx TILE_CATALOG): name, glyph, palette tone. */
internal data class GalleryModule(val key: String, @StringRes val label: Int, @DrawableRes val glyph: Int) {
    val tone: AccentTone get() = ModuleTones.getValue(key)
}

internal val Modules = listOf(
    GalleryModule("menschen", R.string.dashboard__menschen, R.drawable.ic_users),
    GalleryModule("calendar", R.string.dashboard__calendar, R.drawable.ic_calendar),
    GalleryModule("kreis", R.string.dashboard__kreis, R.drawable.ic_circle_of_people),
    GalleryModule("diary", R.string.dashboard__diary, R.drawable.ic_book_heart),
    GalleryModule("community", R.string.dashboard__spacesLabel, R.drawable.ic_layout_grid),
    GalleryModule("world", R.string.dashboard__world, R.drawable.ic_globe),
    GalleryModule("discover", R.string.dashboard__discover, R.drawable.ic_heart_handshake),
    GalleryModule("money", R.string.dashboard__pay, R.drawable.ic_euro),
    GalleryModule("cloud", R.string.dashboard__cloud, R.drawable.ic_cloud),
    GalleryModule("cooking", R.string.dashboard__cooking, R.drawable.ic_cooking_pot),
    GalleryModule("passwords", R.string.dashboard__passwords, R.drawable.ic_vault),
)

/** The module tile (0.1.11/0.1.71): the glyph in its tone on the soft ground. Decoration — silent. */
@Composable
internal fun ModuleTile(module: GalleryModule, size: Dp = 40.dp) {
    val (ink, ground) = Aregoland.colors.tone(module.tone)
    Box(
        Modifier
            .size(size)
            .background(ground, RoundedCornerShape(size / 4)),
        contentAlignment = Alignment.Center,
    ) {
        Glyph(module.glyph, contentDescription = null, tint = ink, size = size * 0.55f)
    }
}

/** A row of the same kind of thing; it wraps when the text grows (largest text). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Line(content: @Composable () -> Unit) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) { content() }
}

@Composable
internal fun label(@StringRes id: Int): String = stringResource(id)

/** Directional glyphs (arrows, chevrons) turn round in a right-to-left layout. */
@Composable
internal fun Modifier.mirrorInRtl(): Modifier =
    if (androidx.compose.ui.platform.LocalLayoutDirection.current == androidx.compose.ui.unit.LayoutDirection.Rtl) {
        this.then(Modifier.scale(scaleX = -1f, scaleY = 1f))
    } else {
        this
    }

@Composable
internal fun label(@StringRes id: Int, vararg args: Any): String = stringResource(id, *args)
