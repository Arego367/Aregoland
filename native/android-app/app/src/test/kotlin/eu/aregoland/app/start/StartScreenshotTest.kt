package eu.aregoland.app.start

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
import eu.aregoland.app.ui.start.BootCover
import eu.aregoland.app.ui.start.BootProblem
import eu.aregoland.app.ui.start.StartProblem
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
 * The start screen of the native app (cover 4076c, card 0.135), photographed as
 * the gallery is — light/dark, 100/200 % text, German and Arabic, ATF on every
 * window — on a phone-sized screen: the first frame, both problem views, the
 * delete confirmation, the emergency hotlines. Pictures:
 * build/gallery/<variant>/start-<nn>-<state>.png, packed into the build's zip.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
@OptIn(ExperimentalRoborazziApi::class)
class StartScreenshotTest(private val variant: Variant, private val picture: Picture) {

    enum class Picture { COVER, CORRUPT, CORRUPT_CONFIRM, OPEN_FAILED, EMERGENCY }

    @get:Rule
    val compose = createEmptyComposeRule()

    private val atf = RoborazziATFAccessibilityCheckOptions(
        checker = RoborazziATFAccessibilityChecker(preset = AccessibilityCheckPreset.LATEST),
        failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error,
    )

    @Test
    fun start() {
        RuntimeEnvironment.setQualifiers(
            listOf(variant.lang, if (variant.rtl) "ldrtl" else "ldltr", "w411dp", "h891dp", if (variant.dark) "night" else "notnight", "xhdpi")
                .joinToString("-"),
        )
        RuntimeEnvironment.setFontScale(variant.fontScale)
        Locale.setDefault(Locale.forLanguageTag(if (variant.lang == "ar") "ar-EG" else "de-DE"))

        ActivityScenario.launch(ComponentActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                activity.setContent {
                    AregolandTheme {
                        when (picture) {
                            Picture.COVER -> BootCover()
                            Picture.CORRUPT -> BootProblem(StartProblem.CORRUPT, onRetry = {}, onWipe = { true })
                            Picture.CORRUPT_CONFIRM -> BootProblem(StartProblem.CORRUPT, onRetry = {}, onWipe = { true }, confirmOpen = true)
                            Picture.OPEN_FAILED -> BootProblem(StartProblem.OPEN_FAILED, onRetry = {}, onWipe = { true })
                            Picture.EMERGENCY -> BootProblem(StartProblem.CORRUPT, onRetry = {}, onWipe = { true }, emergencyOpen = true)
                        }
                    }
                }
            }
            // The spinner never idles; the cover is photographed after one frame.
            if (picture == Picture.COVER) compose.mainClock.autoAdvance = false
            compose.mainClock.advanceTimeByFrame()
            if (picture != Picture.COVER) compose.waitForIdle()

            val file = File(galleryDir, "${variant.folder}/start-${"%02d".format(Locale.ROOT, picture.ordinal + 1)}-${picture.name.lowercase()}.png")
            captureScreenRoboImage(file.path)
            val roots = compose.onAllNodes(isRoot()).fetchSemanticsNodes().size
            for (i in 0 until roots) compose.onAllNodes(isRoot())[i].checkRoboAccessibility(atf)
        }
    }

    companion object {
        private val galleryDir = File(System.getProperty("aregoland.gallery.dir") ?: "build/gallery")

        private val variants = listOf("de" to false, "ar" to true).flatMap { (lang, rtl) ->
            listOf(false, true).flatMap { dark -> listOf(1f, 2f).map { scale -> Variant(lang, rtl, dark, scale) } }
        }

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun parameters(): List<Array<Any>> = variants.flatMap { v -> Picture.entries.map { p -> arrayOf<Any>(v, p) } }
    }
}
