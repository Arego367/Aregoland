package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.SoftKeys
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The native contact detail (cover 4477t) against the real core: the row's
 * name stands when nothing is shared, a device id is never shown as the name,
 * a stored contact brings its name and AL-ID, and the own notes are saved and
 * read back (an empty value deletes the field); „Blockieren" stands only for a
 * real device's contact not blocked yet, and blocks it (4477bh); „Kontakt
 * entfernen" stands for a device's contact and removes the person — contact,
 * own note, chat row and status, with the removal notes for my other devices
 * (4477bl).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ContactDetailTest {

    @get:Rule
    val dir = TemporaryFolder()

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        val core = (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
        DeviceKeys(core, CoreHost.World.TEST, SoftKeys()).ensure("", ByteArray(32))
        return core
    }

    private fun row(name: String) = JSONObject().put("id", PEER).put("kind", "person").put("name", name)

    @Test
    fun theRowsNameStandsAndADeviceIdIsNeverTheName() {
        val detail = ContactDetail(openCore())
        val bea = detail.read(PEER, row("Bea"), UNKNOWN)
        assertEquals("Bea", bea.name)
        assertEquals(PeopleRow.initials("Bea"), bea.initials)
        assertNull(bea.alId)
        assertNull(bea.status)
        assertFalse(bea.keyAmbiguous)
        assertEquals(emptyMap<String, String>(), bea.notes)

        // A row named by the bare device id: no AL-ID either, so „Unbekannt".
        assertEquals(UNKNOWN, detail.read(PEER, row(PEER), UNKNOWN).name)
        assertEquals(UNKNOWN, detail.read(PEER, null, UNKNOWN).name)
    }

    @Test
    fun aStoredContactBringsItsNameAndAlId() {
        val core = openCore()
        val contact = JSONObject().put("deviceId", PEER).put("displayName", "Bea Berger").put("alId", AL_ID).put("addedAt", "2026-12-01T10:00:00.000Z")
        val save = JSONObject().put("op", "save").put("contact", contact.toString()).put("own", JSONArray()).put("tomb", 0)
        core.act(CARD_PEOPLE, JSONObject().put("contacts", save).toString())

        val shown = ContactDetail(core).read(PEER, row("Bea"), UNKNOWN)
        assertEquals("Bea Berger", shown.name)
        assertEquals(AL_ID, shown.alId)
    }

    @Test
    fun theRowsCategoriesAreCarried() {
        val r = row("Bea").put("categories", JSONArray().put("family").put("t-made-up"))
        val shown = ContactDetail(openCore()).read(PEER, r, UNKNOWN)
        assertEquals(listOf("family", "t-made-up"), shown.categories.map { it.first })
        assertNull(shown.categories[1].second)
    }

    @Test
    fun ownNotesAreSavedReadBackAndClearedByAnEmptyValue() {
        val detail = ContactDetail(openCore())
        detail.saveNote(PEER, "phone", "0151 1234")
        detail.saveNote(PEER, "note", "Mag Kuchen")
        assertEquals(mapOf("phone" to "0151 1234", "note" to "Mag Kuchen"), detail.read(PEER, row("Bea"), UNKNOWN).notes)
        // The own nickname is a note: the heading stays what the contact is called (4.22/4.23).
        detail.saveNote(PEER, "nickname", "Oma")
        val after = detail.read(PEER, row("Bea"), UNKNOWN)
        assertEquals("Bea", after.name)
        assertEquals("Oma", after.notes["nickname"])

        detail.saveNote(PEER, "phone", "")
        assertNull(detail.notes(PEER)["phone"])
        assertThrows(IllegalArgumentException::class.java) { detail.saveNote(PEER, "made-up", "x") }
    }

    @Test
    fun blockStandsForADeviceContactAndBlocksIt() {
        val detail = ContactDetail(openCore())
        assertTrue(detail.read(PEER, row("Bea"), UNKNOWN).blockable)
        // An id that is no device's (an old local entry) has no person actions (`isDeviceId`).
        assertFalse(detail.read("c1", row("Bea").put("id", "c1"), UNKNOWN).blockable)
        assertTrue(detail.block(PEER))
        assertFalse(detail.read(PEER, row("Bea"), UNKNOWN).blockable)
    }

    @Test
    fun removeTakesThePersonWithItsNoteChatAndRemovalNotes() {
        val core = openCore()
        val req = JSONObject().put("deviceId", PEER).put("displayName", "Bea").put("receivedAt", 1_700_000_000_000L).put("publicKeyJwk", JWK)
        core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
        val answer = RequestAnswer(core)
        answer.accept(answer.read(PEER, UNKNOWN)!!.request, UNKNOWN, System.currentTimeMillis())!!
        val detail = ContactDetail(core)
        detail.saveNote(PEER, "note", "Mag Kuchen")
        assertTrue(detail.read(PEER, row("Bea"), UNKNOWN).removable)
        assertFalse(detail.read("c1", row("Bea").put("id", "c1"), UNKNOWN).removable)

        assertTrue(PEER in detail.remove(PEER))

        val contacts = JSONArray((core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "list").put("me", JSONObject.NULL)) as JSONObject).getString("list"))
        assertTrue((0 until contacts.length()).none { contacts.getJSONObject(it).optString("deviceId") == PEER })
        val chats = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        assertTrue((0 until chats.length()).none { chats.getJSONObject(it).optString("id") == PEER })
        assertTrue(detail.notes(PEER).isEmpty())
        // The removal notes stand, so a copy from another own device does not bring the person back (3641).
        for (pot in listOf("contact", "person_removed")) {
            val at = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", pot).put("id", PEER))
            assertTrue("$pot: $at", at is Number)
        }
        // Twice is as good as once (the web's purge is idempotent).
        detail.remove(PEER)
    }

    companion object {
        private val JWK = JSONObject().put("kty", "EC").put("crv", "P-256").put("x", "AAAA").put("y", "BBBB")
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private const val AL_ID = "AL-BEA-1234"
        private const val UNKNOWN = "Unbekannt"
    }
}
