@file:OptIn(ExperimentalMaterial3Api::class)

package eu.aregoland.app.ui.dashboard

import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import eu.aregoland.app.R
import eu.aregoland.app.dashboard.DashboardTiles
import eu.aregoland.app.ui.atLeastSize
import eu.aregoland.app.ui.fittedStyle
import eu.aregoland.app.ui.gallery.Glyph
import eu.aregoland.app.ui.gallery.label
import eu.aregoland.app.ui.shownAt
import eu.aregoland.app.ui.theme.Aregoland
import eu.aregoland.app.ui.theme.tone
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.ModuleTones

/*
 * The start page (card 3 3.3, 0.1.22; cover 4477e) — the web's DashboardScreen
 * in the Native-Bausteine mapping: the 0.1.1 header as a TopAppBar (no back on
 * the start page; the weather slot on the left; the avatar menu on the right;
 * O1: no bottom bar), the tiles as a LazyVerticalGrid of 2 or 3 columns, each
 * tile one button named by its label. What the grid shows is the core's
 * (DashboardTiles.shown), nothing is decided here.
 */

/** The avatar menu's entries (AppHeader.tsx `menuActions`), in its order. */
enum class MenuEntry(@StringRes val label: Int, @DrawableRes val glyph: Int) {
    PROFILE(R.string.common__profile, R.drawable.ic_user),
    QR_CODE(R.string.common__qrCode, R.drawable.ic_qr_code),
    SETTINGS(R.string.common__settings, R.drawable.ic_settings),
    HELP(R.string.common__help, R.drawable.ic_circle_help),
}

/** A tile's default name and glyph (DashboardScreen.tsx TILE_CATALOG). */
internal val TILE_NAMES: Map<String, Int> = mapOf(
    "menschen" to R.string.dashboard__menschen,
    "calendar" to R.string.dashboard__calendar,
    "cooking" to R.string.dashboard__cooking,
    "kreis" to R.string.dashboard__kreis,
    "community" to R.string.dashboard__spacesLabel,
    "world" to R.string.dashboard__world,
    "discover" to R.string.dashboard__discover,
    "money" to R.string.dashboard__pay,
    "cloud" to R.string.dashboard__cloud,
    "diary" to R.string.dashboard__diary,
    "passwords" to R.string.dashboard__passwords,
)

internal val TILE_GLYPHS: Map<String, Int> = mapOf(
    "menschen" to R.drawable.ic_users,
    "calendar" to R.drawable.ic_calendar,
    "cooking" to R.drawable.ic_cooking_pot,
    "kreis" to R.drawable.ic_circle_of_people,
    "community" to R.drawable.ic_layout_grid,
    "world" to R.drawable.ic_globe,
    "discover" to R.drawable.ic_heart_handshake,
    "money" to R.drawable.ic_euro,
    "cloud" to R.drawable.ic_cloud,
    "diary" to R.drawable.ic_book_heart,
    "passwords" to R.drawable.ic_vault,
)

/** The curated icon set (tile-personalization.ts TILE_ICON_SET, card 3 ICONS): key → glyph. */
private val OWN_ICONS: Map<String, Int> = mapOf(
    "users" to R.drawable.ic_users, "usersRound" to R.drawable.ic_users_round, "calendar" to R.drawable.ic_calendar,
    "layoutGrid" to R.drawable.ic_layout_grid, "heartHandshake" to R.drawable.ic_heart_handshake, "globe" to R.drawable.ic_globe,
    "euro" to R.drawable.ic_euro, "cloud" to R.drawable.ic_cloud, "home" to R.drawable.ic_house, "star" to R.drawable.ic_star,
    "heart" to R.drawable.ic_heart, "bell" to R.drawable.ic_bell, "camera" to R.drawable.ic_camera, "music" to R.drawable.ic_music,
    "gamepad" to R.drawable.ic_gamepad_2, "book" to R.drawable.ic_book_open, "message" to R.drawable.ic_message_circle,
    "phone" to R.drawable.ic_phone, "image" to R.drawable.ic_image, "map" to R.drawable.ic_map, "shoppingBag" to R.drawable.ic_shopping_bag,
    "gift" to R.drawable.ic_gift, "sun" to R.drawable.ic_sun, "moon" to R.drawable.ic_moon, "smile" to R.drawable.ic_smile,
    "compass" to R.drawable.ic_compass, "palette" to R.drawable.ic_palette, "rocket" to R.drawable.ic_rocket,
)

/** One tile as drawn: the person's own name, tone and glyph over the module's (725). */
data class TileFace(val id: String, val ownLabel: String?, @StringRes val label: Int, @DrawableRes val glyph: Int, val tone: AccentTone)

/**
 * The face of a stored tile. The tile image (hasImage) lives in the web's
 * IndexedDB and has no native store yet: the tile falls back to its glyph,
 * as the web does for an image that does not load.
 */
fun faceOf(tile: DashboardTiles.Tile): TileFace? {
    val name = TILE_NAMES[tile.id] ?: return null
    return TileFace(
        id = tile.id,
        // The core already trims and caps the label (normalizeTileLabel).
        ownLabel = tile.customLabel,
        label = name,
        glyph = tile.customIcon?.let(OWN_ICONS::get) ?: TILE_GLYPHS.getValue(tile.id),
        tone = tile.customTone?.let { t -> AccentTone.entries.firstOrNull { it.name.equals(t, ignoreCase = true) } }
            ?: ModuleTones.getValue(tile.id),
    )
}

/**
 * The start page on the core: reads [model] once and again after every core
 * change it reports (DashboardTiles.subscribe), so the grid follows a change
 * of tiles, level or house without a restart.
 */
@Composable
fun DashboardHome(
    model: DashboardTiles,
    onTile: (String) -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onWeather: () -> Unit,
) {
    var tick by remember { mutableIntStateOf(0) }
    DisposableEffect(model) {
        val stop = model.subscribe { tick++ }
        onDispose { stop() }
    }
    val (tiles, columns) = remember(model, tick) { model.shown().mapNotNull(::faceOf) to model.columns() }
    DashboardScreen(tiles, columns, onTile, onMenu, onWeather)
}

/** The start page as drawn: header, then the grid or — every tile hidden — the hint where they come back. */
@Composable
fun DashboardScreen(
    tiles: List<TileFace>,
    columns: Int,
    onTile: (String) -> Unit,
    onMenu: (MenuEntry) -> Unit,
    onWeather: () -> Unit,
    /** The avatar menu open from the start — only for the pictures. */
    menuOpen: Boolean = false,
) {
    Scaffold(
        topBar = { DashboardHeader(onMenu, onWeather, menuOpen) },
        containerColor = MaterialTheme.colorScheme.background,
    ) { inner ->
        if (tiles.isEmpty()) {
            Box(Modifier.fillMaxSize().padding(inner), contentAlignment = Alignment.TopCenter) {
                Text(
                    label(R.string.dashboard__noTilesHint),
                    style = MaterialTheme.typography.bodyMedium,
                    color = Aregoland.colors.textMuted,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 32.dp).widthIn(max = 512.dp),
                )
            }
            return@Scaffold
        }
        val three = columns == 3
        val gap = if (three) 12.dp else 16.dp
        Box(Modifier.fillMaxSize().padding(inner), contentAlignment = Alignment.TopCenter) {
            LazyVerticalGrid(
                columns = GridCells.Fixed(if (three) 3 else 2),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
                horizontalArrangement = Arrangement.spacedBy(gap),
                verticalArrangement = Arrangement.spacedBy(gap),
                modifier = Modifier.widthIn(max = 512.dp),
            ) {
                items(tiles, key = { it.id }) { tile -> Tile(tile, three) { onTile(tile.id) } }
            }
        }
    }
}

/** 0.1.1 on the start page: no back; the weather slot on the left, the avatar menu on the right. */
@Composable
private fun DashboardHeader(onMenu: (MenuEntry) -> Unit, onWeather: () -> Unit, menuOpen: Boolean) {
    TopAppBar(
        title = { WeatherTeaser(onWeather) },
        actions = { AvatarMenu(onMenu, menuOpen) },
    )
}

/** One entry of a page's own under the account entries (`AppHeader` `actions`), e.g. Alltag's „Vorschlagen" (5.30). */
internal class MenuAction(@StringRes val label: Int, @DrawableRes val glyph: Int, val run: () -> Unit)

/** The avatar named „Menü" and its entries (AppHeader.tsx), the same on every page's header. */
@Composable
internal fun AvatarMenu(onMenu: (MenuEntry) -> Unit, menuOpen: Boolean = false, action: MenuAction? = null) {
    var open by remember { mutableStateOf(menuOpen) }
    Box {
        IconButton(onClick = { open = true }) { Glyph(R.drawable.ic_user, label(R.string.common__menu)) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            MenuEntry.entries.forEach { entry ->
                DropdownMenuItem(
                    text = { Text(label(entry.label)) },
                    leadingIcon = { Glyph(entry.glyph, contentDescription = null) },
                    onClick = {
                        open = false
                        onMenu(entry)
                    },
                )
            }
            if (action != null) {
                DropdownMenuItem(
                    text = { Text(label(action.label)) },
                    leadingIcon = { Glyph(action.glyph, contentDescription = null) },
                    onClick = {
                        open = false
                        action.run()
                    },
                )
            }
        }
    }
}

/** What the weather button's two lines may take of the bar's 64 dp, together. */
private val TEASER_ROOM = 60.dp
/** The smallest size its second line shrinks to, as shown on the screen; the first in proportion. */
private val LEAST_HINT = 11.dp
/** The TextButton's own sides; above and below only what the bar leaves beside [TEASER_ROOM]. */
private val TEASER_PADDING = PaddingValues(horizontal = 12.dp, vertical = 2.dp)

/**
 * The weather mini display (3.4) before a place is chosen: „Wetter" /
 * „Standort wählen", one button that opens the weather. The stored forecast
 * (temperature, place, the next hours) follows with the weather on the core.
 * 7034: lines that do not fit get smaller together, only until both are whole.
 */
@Composable
private fun WeatherTeaser(onWeather: () -> Unit) {
    val name = label(R.string.dashboard__weatherAriaSetup)
    TextButton(
        onClick = onWeather,
        modifier = Modifier.heightIn(min = 48.dp).clearAndSetSemantics {
            contentDescription = name
            role = Role.Button
            onClick { onWeather(); true }
        },
        contentPadding = TEASER_PADDING,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Glyph(R.drawable.ic_cloud_sun, contentDescription = null, tint = Aregoland.colors.text)
            TeaserLines(label(R.string.dashboard__weatherTeaserTitle), label(R.string.dashboard__weatherTeaserHint))
        }
    }
}

@Composable
private fun TeaserLines(title: String, hint: String) {
    BoxWithConstraints {
        val titleStyle = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
        val hintStyle = MaterialTheme.typography.labelSmall
        val density = LocalDensity.current
        val measurer = rememberTextMeasurer()
        val room = constraints.maxWidth
        val (titleFitted, hintFitted) = remember(title, hint, titleStyle, hintStyle, room, density, measurer) {
            teaserStyles(title, hint, titleStyle, hintStyle, room, density, measurer)
        }
        Column {
            Text(
                title,
                style = titleFitted,
                color = Aregoland.colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                hint,
                style = hintFitted,
                color = Aregoland.colors.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Both lines at the largest common share of their own sizes at which each is whole on one line. */
private fun teaserStyles(
    title: String,
    hint: String,
    titleStyle: TextStyle,
    hintStyle: TextStyle,
    room: Int,
    density: Density,
    measurer: TextMeasurer,
): Pair<TextStyle, TextStyle> {
    fun px(style: TextStyle) = with(density) { style.fontSize.toPx() }
    val height = with(density) { TEASER_ROOM.toPx() }
    // The title's style that goes with the second line as drawn.
    fun titleFor(drawnHint: TextStyle): TextStyle =
        if (drawnHint.fontSize == hintStyle.fontSize) titleStyle
        else titleStyle.shownAt(px(titleStyle) * px(drawnHint) / px(hintStyle), density)

    val fitted = fittedStyle(hint, hintStyle, LEAST_HINT, room, density, measurer) { drawn ->
        val above = measurer.measure(
            title,
            titleFor(drawn.layoutInput.style),
            constraints = Constraints(maxWidth = room),
            density = density,
        )
        drawn.lineCount == 1 && above.lineCount == 1 && drawn.size.height + above.size.height <= height
    } ?: hintStyle.atLeastSize(LEAST_HINT, density)
    return titleFor(fitted) to fitted
}

/** The smallest size a tile's name shrinks to, as shown on the screen. */
private val LEAST_NAME = 11.dp
/** How far glyph and name stay from the tile's top and bottom edge. */
private val TILE_EDGE = 8.dp

/**
 * One tile (0.1.22): the glyph in its tone on a rounded card, the name under
 * it; one button named by the name. 6939: a name that does not fit gets
 * smaller, only until it is whole: no word split, 12 dp (three columns: 4 dp)
 * off the side edges, glyph and name inside the 4:5 shape. Only a name too long
 * even at 11 dp has a word split, and the tile grows; it never ends in dots.
 */
@Composable
private fun Tile(face: TileFace, three: Boolean, onClick: () -> Unit) {
    val name = face.ownLabel ?: label(face.label)
    val (ink, ground) = Aregoland.colors.tone(face.tone)
    // 4:5 like the web's tile, but never shorter than its words.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
    val least = maxWidth * 5 / 4
    val side = if (three) 4.dp else 12.dp
    val gap = if (three) 8.dp else 12.dp
    val glyphSize = if (three) 26.dp else 32.dp
    val glyphRoom = if (three) 16.dp else 20.dp
    val style = (if (three) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.titleMedium)
        .copy(fontWeight = FontWeight.Bold)
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val fullWidth = constraints.maxWidth
    val nameStyle = remember(name, style, three, fullWidth, density, measurer) {
        val room = fullWidth - 2 * with(density) { side.roundToPx() }
        val height = with(density) { (least - TILE_EDGE * 2 - glyphSize - glyphRoom * 2 - gap).toPx() }
        fittedStyle(name, style, LEAST_NAME, room, density, measurer) { it.size.height <= height }
            ?: style.atLeastSize(LEAST_NAME, density)
    }
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(24.dp),
        color = Aregoland.colors.surface,
        border = BorderStroke(1.dp, Aregoland.colors.line),
        shadowElevation = 2.dp,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = least)
            .clearAndSetSemantics {
                contentDescription = name
                role = Role.Button
                onClick { onClick(); true }
            },
    ) {
        Column(
            Modifier.fillMaxWidth().heightIn(min = least).padding(horizontal = side, vertical = TILE_EDGE),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(gap, Alignment.CenterVertically),
        ) {
            Box(
                Modifier
                    .background(ground, RoundedCornerShape(16.dp))
                    .padding(glyphRoom),
                contentAlignment = Alignment.Center,
            ) {
                Glyph(face.glyph, contentDescription = null, tint = ink, size = glyphSize)
            }
            Text(
                name,
                style = nameStyle,
                color = Aregoland.colors.text,
                textAlign = TextAlign.Center,
            )
        }
    }
    }
}
