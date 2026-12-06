package eu.aregoland.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import eu.aregoland.tokens.AccentTone
import eu.aregoland.tokens.AregolandColors
import eu.aregoland.tokens.AregolandShape
import eu.aregoland.tokens.DarkAregolandColors
import eu.aregoland.tokens.LightAregolandColors
import eu.aregoland.tokens.LocalAregolandColors
import eu.aregoland.tokens.aregolandColorScheme

/**
 * Our roles (0 App Module.md 0.1.2) on Material 3: the generated colour scheme,
 * the corner radii as Material's shape scale. The typeface and the text size
 * follow the device (Native-Bausteine-3496.md 2b) — Material's own type scale,
 * scaled by the system font scale.
 *
 * A word breaks only between words or with a hyphen (designer 4476bk: at
 * 200 % „Datenschutzerklärung" broke as „Datenschutzerklär" / „ung"): every
 * style of the scale hyphenates by the text's language and balances its lines
 * as a paragraph — set here once, so no screen can miss it.
 */
@Composable
fun AregolandTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (dark) DarkAregolandColors else LightAregolandColors
    CompositionLocalProvider(LocalAregolandColors provides colors) {
        MaterialTheme(
            colorScheme = aregolandColorScheme(dark),
            shapes = AregolandShapes,
            typography = AregolandTypography,
            content = content,
        )
    }
}

private fun TextStyle.wordsWhole(): TextStyle = copy(hyphens = Hyphens.Auto, lineBreak = LineBreak.Paragraph)

private val AregolandTypography: Typography = Typography().run {
    Typography(
        displayLarge = displayLarge.wordsWhole(),
        displayMedium = displayMedium.wordsWhole(),
        displaySmall = displaySmall.wordsWhole(),
        headlineLarge = headlineLarge.wordsWhole(),
        headlineMedium = headlineMedium.wordsWhole(),
        headlineSmall = headlineSmall.wordsWhole(),
        titleLarge = titleLarge.wordsWhole(),
        titleMedium = titleMedium.wordsWhole(),
        titleSmall = titleSmall.wordsWhole(),
        bodyLarge = bodyLarge.wordsWhole(),
        bodyMedium = bodyMedium.wordsWhole(),
        bodySmall = bodySmall.wordsWhole(),
        labelLarge = labelLarge.wordsWhole(),
        labelMedium = labelMedium.wordsWhole(),
        labelSmall = labelSmall.wordsWhole(),
    )
}

private val AregolandShapes = Shapes(
    extraSmall = RoundedCornerShape(AregolandShape.radiusSm),
    small = RoundedCornerShape(AregolandShape.radiusMd),
    medium = RoundedCornerShape(AregolandShape.radiusLg),
    large = RoundedCornerShape(AregolandShape.radiusXl),
    extraLarge = RoundedCornerShape(AregolandShape.radiusX3xl),
)

/** Our roles, read where Material has no slot for them (safe, warning, the palette). */
object Aregoland {
    val colors: AregolandColors
        @Composable @ReadOnlyComposable get() = LocalAregolandColors.current
}

/** A palette tone as (glyph colour, soft ground) — module tiles, swatches. */
fun AregolandColors.tone(tone: AccentTone): Pair<Color, Color> = when (tone) {
    AccentTone.AMBER -> iconAmber to iconAmberSoft
    AccentTone.GREEN -> iconGreen to iconGreenSoft
    AccentTone.TEAL -> iconTeal to iconTealSoft
    AccentTone.CYAN -> iconCyan to iconCyanSoft
    AccentTone.BLUE -> iconBlue to iconBlueSoft
    AccentTone.INDIGO -> iconIndigo to iconIndigoSoft
    AccentTone.VIOLET -> iconViolet to iconVioletSoft
    AccentTone.PINK -> iconPink to iconPinkSoft
}

/** The solid swatch of a palette tone (0.1.42 colour picker). */
fun AregolandColors.solid(tone: AccentTone): Color = when (tone) {
    AccentTone.AMBER -> iconAmberSolid
    AccentTone.GREEN -> iconGreenSolid
    AccentTone.TEAL -> iconTealSolid
    AccentTone.CYAN -> iconCyanSolid
    AccentTone.BLUE -> iconBlueSolid
    AccentTone.INDIGO -> iconIndigoSolid
    AccentTone.VIOLET -> iconVioletSolid
    AccentTone.PINK -> iconPinkSolid
}
