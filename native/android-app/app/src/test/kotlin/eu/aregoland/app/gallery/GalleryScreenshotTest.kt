package eu.aregoland.app.gallery

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.test.core.app.ActivityScenario
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityCheckOptions
import com.github.takahirom.roborazzi.RoborazziATFAccessibilityChecker
import com.github.takahirom.roborazzi.captureRoboImage
import com.github.takahirom.roborazzi.captureScreenRoboImage
import com.github.takahirom.roborazzi.checkRoboAccessibility
import com.google.android.apps.common.testing.accessibility.framework.AccessibilityCheckPreset
import eu.aregoland.app.ui.gallery.GALLERY_SECTION_TAG
import eu.aregoland.app.ui.gallery.GallerySection
import eu.aregoland.app.ui.gallery.GallerySectionContent
import eu.aregoland.app.ui.theme.AregolandTheme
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
 * The building-block gallery, photographed headless on the JVM (Native-Umbau.md
 * §5.2 point 2, §6 row Android UI; Bauplan-Entwurf.md §7): every section of
 * GallerySection in light and dark, at the default and the largest text (200 %,
 * Android 14's top step), in German and in Arabic (right to left). Each picture
 * also runs Google's Accessibility Test Framework over every window on screen —
 * an ATF error (touch target, missing name, contrast …) fails the test.
 *
 * The device is set through Robolectric's qualifiers before the activity starts,
 * so the dialog and popup windows get the same language, direction and theme as
 * the screen. Pictures: build/gallery/<lang>-<light|dark>-<100|200>/<nn>-<section>.png
 * (build-app.sh packs them into the build's gallery zip).
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
@OptIn(ExperimentalRoborazziApi::class)
class GalleryScreenshotTest(private val variant: Variant, private val section: GallerySection) {

    data class Variant(val lang: String, val rtl: Boolean, val dark: Boolean, val fontScale: Float) {
        val folder: String get() = "$lang-${if (dark) "dark" else "light"}-${(fontScale * 100).toInt()}"
        override fun toString() = folder
    }

    @get:Rule
    val compose = createEmptyComposeRule()

    private val atf = RoborazziATFAccessibilityCheckOptions(
        checker = RoborazziATFAccessibilityChecker(preset = AccessibilityCheckPreset.LATEST),
        failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error,
    )

    @Test
    fun gallery() {
        // Inline sections get a tall window and are cut to their own height;
        // an overlay is photographed on a phone-sized screen with its window.
        val height = if (section.isOverlay) 891 else 6000
        RuntimeEnvironment.setQualifiers(
            listOf(
                variant.lang,
                if (variant.rtl) "ldrtl" else "ldltr",
                "w411dp",
                "h${height}dp",
                if (variant.dark) "night" else "notnight",
                "xhdpi",
            ).joinToString("-"),
        )
        RuntimeEnvironment.setFontScale(variant.fontScale)
        // A phone's default locale carries its region (de-DE, ar-EG); Robolectric's is bare.
        // Material formats the DatePicker's day numbers with the default locale, so the
        // pictures need the phone's, or Arabic shows Latin days under an Arabic-Indic header.
        Locale.setDefault(Locale.forLanguageTag(if (variant.lang == "ar") "ar-EG" else "de-DE"))

        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent { AregolandTheme { GallerySectionContent(section) } }
            }
            compose.waitForIdle()

            val file = File(galleryDir, "${variant.folder}/${"%02d".format(Locale.ROOT, section.ordinal + 1)}-${section.name.lowercase()}.png")
            if (section.isOverlay) {
                captureScreenRoboImage(file.path)
            } else {
                compose.onNodeWithTag(GALLERY_SECTION_TAG).captureRoboImage(file.path)
            }
            // Every window: the screen, and the popup or dialog above it.
            val roots = compose.onAllNodes(isRoot()).fetchSemanticsNodes().size
            for (i in 0 until roots) {
                compose.onAllNodes(isRoot())[i].checkRoboAccessibility(atf)
            }
        }
    }

    companion object {
        private val galleryDir = File(System.getProperty("aregoland.gallery.dir") ?: "build/gallery")

        private val variants = listOf("de" to false, "ar" to true).flatMap { (lang, rtl) ->
            listOf(false, true).flatMap { dark ->
                listOf(1f, 2f).map { scale -> Variant(lang, rtl, dark, scale) }
            }
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun parameters(): List<Array<Any>> =
            variants.flatMap { v -> GallerySection.entries.map { s -> arrayOf<Any>(v, s) } }
    }
}
