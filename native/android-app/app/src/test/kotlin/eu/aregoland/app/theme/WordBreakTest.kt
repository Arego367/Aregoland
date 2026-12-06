package eu.aregoland.app.theme

import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import eu.aregoland.app.ui.theme.AregolandTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A word breaks only between words or with a hyphen (designer 4476bk): every
 * style of the theme's type scale, and the text style a plain `Text` takes,
 * hyphenates and breaks as a paragraph. A style added without it fails here.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WordBreakTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun everyStyleKeepsWordsWhole() {
        val seen = mutableMapOf<String, TextStyle>()
        compose.setContent {
            AregolandTheme {
                val t = MaterialTheme.typography
                seen.putAll(
                    mapOf(
                        "displayLarge" to t.displayLarge, "displayMedium" to t.displayMedium, "displaySmall" to t.displaySmall,
                        "headlineLarge" to t.headlineLarge, "headlineMedium" to t.headlineMedium, "headlineSmall" to t.headlineSmall,
                        "titleLarge" to t.titleLarge, "titleMedium" to t.titleMedium, "titleSmall" to t.titleSmall,
                        "bodyLarge" to t.bodyLarge, "bodyMedium" to t.bodyMedium, "bodySmall" to t.bodySmall,
                        "labelLarge" to t.labelLarge, "labelMedium" to t.labelMedium, "labelSmall" to t.labelSmall,
                        "plain Text" to LocalTextStyle.current,
                    ),
                )
            }
        }
        compose.waitForIdle()
        assertEquals(16, seen.size)
        for ((name, style) in seen) {
            assertEquals("$name hyphens", Hyphens.Auto, style.hyphens)
            assertEquals("$name lineBreak", LineBreak.Paragraph, style.lineBreak)
        }
    }
}
