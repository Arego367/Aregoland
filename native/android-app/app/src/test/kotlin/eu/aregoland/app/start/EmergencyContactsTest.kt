package eu.aregoland.app.start

import androidx.test.core.app.ApplicationProvider
import eu.aregoland.app.ui.start.EmergencyContacts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * The hotlines the app carries are the web app's (cover 4076c): the bundled
 * asset is the generated file, every contact has a way to reach it, an unknown
 * country falls back to the default one, and `tel:` keeps only digits and `+`
 * (the web's `telHref`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class EmergencyContactsTest {

    private val generated = File(System.getProperty("user.dir"), "../../shared/generated/content/emergency-contacts.json")

    @Test
    fun theBundledListIsTheGeneratedOne() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val bundled = context.assets.open(EmergencyContacts.ASSET).bufferedReader().use { it.readText() }
        assertEquals(generated.readText(), bundled)
        val cats = EmergencyContacts.categories(context)
        assertTrue(cats.isNotEmpty())
        assertEquals("akut", cats.first().id)
        for (c in cats.flatMap { it.contacts }) {
            assertTrue(c.id, c.phone != null || c.websiteUrl != null || c.chatUrl != null || c.mailUrl != null)
        }
        // Police first: in an emergency the first number is the one read first.
        assertEquals("110", cats.first().contacts.first().phone)
    }

    @Test
    fun unknownCountryFallsBackAndNumbersDial() {
        val json = generated.readText()
        assertEquals(EmergencyContacts.parse(json).map { it.id }, EmergencyContacts.parse(json, "XX").map { it.id })
        assertEquals("tel:+4980040", EmergencyContacts.telUri("+49 800 40"))
        assertEquals("tel:116111", EmergencyContacts.telUri("116 111"))
        assertEquals("mailto:a@b.de", EmergencyContacts.mailUri("a@b.de"))
        assertEquals("mailto:a@b.de", EmergencyContacts.mailUri("mailto:a@b.de"))
    }
}
