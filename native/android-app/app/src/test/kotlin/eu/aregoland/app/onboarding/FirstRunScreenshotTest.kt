package eu.aregoland.app.onboarding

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
import eu.aregoland.app.ui.onboarding.ConsentGate
import eu.aregoland.app.ui.onboarding.DoorChoice
import eu.aregoland.app.ui.onboarding.FirstRunPage
import eu.aregoland.app.ui.onboarding.LevelChoice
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
 * The first run's gate and doors (cover 4476ap), photographed as the gallery
 * is — light/dark, 100/200 % text, German and Arabic, ATF on every window: the
 * privacy gate without and with the tick, the door choice (new device, with an
 * account already here, door A running, door A failed), the level step (none
 * picked, 16 picked, refused with „Ohne Änderung weiter"). Pictures:
 * build/gallery/<variant>/firstrun-<nn>-<state>.png, packed into the build's zip.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
@OptIn(ExperimentalRoborazziApi::class)
class FirstRunScreenshotTest(private val variant: Variant, private val picture: Picture) {

    enum class Picture { CONSENT, CONSENT_TICKED, DOORS, DOORS_ACCOUNT_HERE, DOORS_BUSY, DOORS_FAILED, LEVEL, LEVEL_PICKED, LEVEL_FAILED }

    @get:Rule
    val compose = createEmptyComposeRule()

    private val atf = RoborazziATFAccessibilityCheckOptions(
        checker = RoborazziATFAccessibilityChecker(preset = AccessibilityCheckPreset.LATEST),
        failureLevel = RoborazziATFAccessibilityChecker.CheckLevel.Error,
    )

    @Test
    fun firstRun() {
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
                        val level = picture in setOf(Picture.LEVEL, Picture.LEVEL_PICKED, Picture.LEVEL_FAILED)
                        FirstRunPage(welcome = !level) {
                            when (picture) {
                                Picture.CONSENT, Picture.CONSENT_TICKED ->
                                    ConsentGate(picture == Picture.CONSENT_TICKED, {}, {}, {}, {})
                                Picture.LEVEL, Picture.LEVEL_PICKED, Picture.LEVEL_FAILED -> LevelChoice(
                                    level = if (picture == Picture.LEVEL) 0 else 16,
                                    busy = false,
                                    errorCode = if (picture == Picture.LEVEL_FAILED) "offline" else null,
                                    onPick = {},
                                    onSubmit = {},
                                    onContinueAnyway = {},
                                )
                                else -> DoorChoice(
                                    accountHere = picture == Picture.DOORS_ACCOUNT_HERE,
                                    busy = picture == Picture.DOORS_BUSY,
                                    failed = picture == Picture.DOORS_FAILED,
                                    onExisting = {},
                                    onCreate = {},
                                )
                            }
                        }
                    }
                }
            }
            compose.waitForIdle()

            val file = File(galleryDir, "${variant.folder}/firstrun-${"%02d".format(Locale.ROOT, picture.ordinal + 1)}-${picture.name.lowercase().replace('_', '-')}.png")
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
