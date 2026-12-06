package eu.aregoland.app.legal

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import eu.aregoland.app.ui.legal.LegalPages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * The legal pages' data (cover 4476ao): every key the shared file names is a
 * string resource with a text in German and Arabic, `{{email}}` is filled in,
 * `<b>` marks become bold ranges, every section glyph exists.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class LegalPagesTest {

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    @Test
    fun everyKeyIsAStringAndEveryGlyphExists() {
        for (lang in listOf("de", "ar")) {
            RuntimeEnvironment.setQualifiers(lang)
            for (which in LegalPages.Which.entries) {
                val page = LegalPages.load(context, which)
                assertTrue(page.sections.size >= 10)
                val email = LegalPages.text(context, page.emailKey)
                assertTrue(email.contains("@"))
                for (key in LegalPages.keys(page)) {
                    assertNotEquals("$key has no resource", 0, LegalPages.resId(context, key))
                    val text = LegalPages.text(context, key, email)
                    // §9's words after the link may be empty where the sentence ends with it.
                    if (!key.endsWith("S9P1Post")) assertTrue("$lang $key is empty", text.isNotBlank())
                    assertFalse("$lang $key keeps a placeholder", text.contains("%1\$s") || text.contains("{{"))
                }
                for (s in page.sections) {
                    @Suppress("DiscouragedApi")
                    val id = context.resources.getIdentifier("ic_${s.icon}", "drawable", context.packageName)
                    assertNotEquals("glyph ic_${s.icon}", 0, id)
                }
            }
        }
    }

    @Test
    fun theAddressFillsTheTermsPlaceholder() {
        RuntimeEnvironment.setQualifiers("de")
        val page = LegalPages.load(context, LegalPages.Which.TERMS)
        val email = LegalPages.text(context, page.emailKey)
        assertTrue(LegalPages.text(context, "spaces.officialTermsS10P2", email).contains(email))
    }

    @Test
    fun boldMarksBecomeRanges() {
        val (plain, bold) = LegalPages.marks("a <b>bc</b> d <b>e</b>")
        assertEquals("a bc d e", plain)
        assertEquals(listOf(2..3, 7..7), bold)
        assertEquals("x" to emptyList<IntRange>(), LegalPages.marks("x"))
    }

    @Test
    fun resourceNamesAreTheGeneratorsOnes() {
        assertEquals("spaces__officialPrivacyS1P1", LegalPages.resName("spaces.officialPrivacyS1P1"))
        assertEquals("x__n30min", LegalPages.resName("x.30min"))
        assertEquals("a_b__c", LegalPages.resName("a-b.c"))
    }
}
