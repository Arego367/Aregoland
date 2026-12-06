package eu.aregoland.app.dashboard

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityCheckOptions
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityChecker
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.github.takahirom.roborazzi.checkRoboAccessibility
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckPreset
import eu.aregoland.app.gallery.GalleryScreenshotTest.Variant
import eu.aregoland.app.ui.dashboard.DashboardScreen
import eu.aregoland.app.ui.dashboard.ModulePlaceholderScreen
import eu.aregoland.app.ui.dashboard.faceOf
import eu.aregoland.app.ui.dashboard.placeholderFor
import eu.aregoland.app.ui.theme.AregolandTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.Locale

/**
 * The start page (cover 4477e), photographed as the gallery is — light/dark,
 * 100/200 % text, German and Arabic, ATF on every window: the default grid of
 * 2 columns, 3 columns with an own name, tone and icon, every tile hidden
 * (the hint), the avatar menu open, the page a tile opens before its module
 * is native (Alltag with „Bald", Geld paused; 4477f). Pictures:
 * build/gallery/<variant>/dashboard-<nn>-<state>.png, packed into the build's zip.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
@OptIn(ExperimentalRoborazziApi::class)
class DashboardScreenshotTest(private val variant: Variant, private val picture: Picture) {

    enum class Picture { GRID, THREE_OWN, EMPTY, MENU, PLACE, PLACE_MONEY }

    @get:Rule
    val compose = createEmptyComposeRule()

    private val atf = RoborazziATFAccessibilityCheckOptions(
        checker = RoborazziATFAccessibilityChecker(preset = AccessibilityCheckPreset.LATEST),
        failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error,
    )

    @Test
    fun dashboard() {
        RuntimeEnvironment.setQualifiers(
            listOf(variant.lang, if (variant.rtl) "ldrtl" else "ldltr", "w411dp", "h891dp", if (variant.dark) "night" else "notnight", "xhdpi")
                .joinToString("-"),
        )
        RuntimeEnvironment.setFontScale(variant.fontScale)
        Locale.setDefault(Locale.forLanguageTag(if (variant.lang == "ar") "ar-EG" else "de-DE"))

        val plain = DEFAULT_ORDER.filter { it != "discover" }.map { DashboardTiles.Tile(it, visible = true) }
        val tiles = when (picture) {
            Picture.EMPTY -> emptyList()
            Picture.THREE_OWN -> listOf(DashboardTiles.Tile("calendar", true, customLabel = "Woche", customTone = "teal", customIcon = "rocket")) +
                plain.filter { it.id != "calendar" }
            else -> plain
        }.mapNotNull(::faceOf)

        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    AregolandTheme {
                        if (picture == Picture.PLACE || picture == Picture.PLACE_MONEY) {
                            ModulePlaceholderScreen(placeholderFor(if (picture == Picture.PLACE) "calendar" else "money"), onBack = {}, onMenu = {})
                            return@AregolandTheme
                        }
                        DashboardScreen(
                            tiles = tiles,
                            columns = if (picture == Picture.THREE_OWN) 3 else 2,
                            onTile = {},
                            onMenu = {},
                            onWeather = {},
                            menuOpen = picture == Picture.MENU,
                        )
                    }
                }
            }
            compose.waitForIdle()

            val file = File(galleryDir, "${variant.folder}/dashboard-${"%02d".format(Locale.ROOT, picture.ordinal + 1)}-${picture.name.lowercase().replace('_', '-')}.png")
            captureScreenRoboImage(file.path)
            val roots = compose.onAllNodes(isRoot()).fetchSemanticsNodes().size
            for (i in 0 until roots) compose.onAllNodes(isRoot())[i].checkRoboAccessibility(atf)
        }
    }

    @Test
    fun aFaceTakesTheOwnValuesAndFallsBackOtherwise() {
        if (picture != Picture.GRID || variant.folder != "de-light-100") return
        val own = faceOf(DashboardTiles.Tile("calendar", true, customLabel = "Woche", customTone = "teal", customIcon = "rocket"))!!
        assertEquals("Woche", own.ownLabel)
        assertEquals(eu.aregoland.tokens.AccentTone.TEAL, own.tone)
        assertEquals(eu.aregoland.app.R.drawable.ic_rocket, own.glyph)
        // A stored tone or icon the set does not know (JS `in` lets „toString" through) falls back to the module's.
        val odd = faceOf(DashboardTiles.Tile("calendar", true, customTone = "toString", customIcon = "toString"))!!
        assertEquals(eu.aregoland.tokens.ModuleTones.getValue("calendar"), odd.tone)
        assertEquals(eu.aregoland.app.R.drawable.ic_calendar, odd.glyph)
        assertNull(faceOf(DashboardTiles.Tile("unknown", true)))
    }

    companion object {
        private val galleryDir = File(System.getProperty("aregoland.gallery.dir") ?: "build/gallery")

        private val DEFAULT_ORDER = listOf(
            "menschen", "calendar", "cooking", "kreis", "community", "world", "discover", "money", "cloud", "diary", "passwords",
        )

        private val variants = listOf("de" to false, "ar" to true).flatMap { (lang, rtl) ->
            listOf(false, true).flatMap { dark -> listOf(1f, 2f).map { scale -> Variant(lang, rtl, dark, scale) } }
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun parameters(): List<Array<Any>> = variants.flatMap { v -> Picture.entries.map { p -> arrayOf<Any>(v, p) } }
    }
}
