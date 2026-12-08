package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.SoftKeys
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The native Menschen list (cover 4477r) against the real core: a fresh
 * account gathers every input without throwing and shows nobody; an incoming
 * contact request becomes a row named by the request (the core asks the name
 * back), and the own nickname of a device does not change a request's name.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PeopleListTest {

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

    private fun list(core: AppCore) = PeopleList(core, TEXTS)

    @Test
    fun aFreshAccountGathersEverythingAndShowsNobody() {
        val people = list(openCore())
        val g = people.gather()
        for (k in listOf("calls", "seen", "shared", "deleted", "children", "pending", "own", "rooms", "texts", "persons")) {
            assertTrue("gathered $k", g.has(k))
        }
        // My own device is in `own`, so it never becomes a row of its own (539a).
        assertEquals(1, g.getJSONArray("own").length())
        assertEquals(0, people.entries().size)
    }

    @Test
    fun anIncomingRequestIsARowNamedByTheRequest() {
        val core = openCore()
        val req = JSONObject().put("deviceId", PEER).put("displayName", "Bea").put("receivedAt", 1_700_000_000_000L)
        core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())

        val rows = list(core).entries()
        assertEquals(1, rows.size)
        assertEquals(PEER, rows[0].getString("id"))
        assertEquals("Bea", rows[0].getString("name"))
        assertTrue(rows[0].optBoolean("contactRequest"))
    }

    @Test
    fun theOpenTabFiltersAndARequestShowsInEveryTab() {
        val core = openCore()
        val people = list(core)
        assertEquals(PeopleList.DEFAULT_TAB, people.activeTab().getString("id"))

        val houses = JSONObject().put("id", "t1").put("label", "Häuser").put("isDefault", false).put("sortMode", "az")
            .put("filter", JSONObject().put("kinds", JSONArray().put("room")).put("categories", JSONArray()).put("roomIds", JSONArray()))
        val tabs = JSONArray().put(people.activeTab()).put(houses)
        core.act(CARD_PEOPLE, JSONObject().put("menschen", JSONObject().put("op", "saveTabs").put("tabs", tabs.toString())).toString())
        core.act(CARD_PEOPLE, JSONObject().put("menschen", JSONObject().put("op", "saveActive").put("id", "t1")).toString())
        val tab = people.activeTab()
        assertEquals("t1", tab.getString("id"))

        val plain = JSONObject().put("id", PEER).put("kind", "person").put("name", "Bea").put("unreadCount", 0).put("missedCallCount", 0).put("lastCallAt", 0)
        val request = JSONObject(plain.toString()).put("contactRequest", true)
        assertEquals(listOf(request.toString()), people.visible(listOf(plain, request), tab).map { it.toString() })
    }

    @Test
    fun theOpenTabsSortModeOrdersTheRows() {
        val people = list(openCore())
        fun row(id: String, name: String, lastCallAt: Long) = JSONObject().put("id", id).put("kind", "person").put("name", name)
            .put("unreadCount", 0).put("missedCallCount", 0).put("lastCallAt", lastCallAt)
        val rows = listOf(row("a", "Zoe", 0), row("b", "Anna", 5), row("c", "Ölaf", 9))
        val names = { list: List<JSONObject> -> list.map { it.getString("name") } }
        assertEquals(listOf("Anna", "Ölaf", "Zoe"), names(people.sorted(rows, "az")))
        assertEquals(listOf("Zoe", "Ölaf", "Anna"), names(people.sorted(rows, "za")))
        assertEquals(listOf("Ölaf", "Anna", "Zoe"), names(people.sorted(rows, "calls")))
        val tab = people.activeTab().put("sortMode", "za")
        assertEquals(listOf("Zoe", "Ölaf", "Anna"), names(people.shown(rows, tab)))
    }

    @Test
    fun theSearchFindsARowOfTheOpenTabByName() {
        val core = openCore()
        val req = JSONObject().put("deviceId", PEER).put("displayName", "Bea Berger").put("receivedAt", 1_700_000_000_000L)
        core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
        val people = list(core)
        val visible = people.shown(people.entries(), people.activeTab())

        val hits = people.search("  BERG ", visible) { "01.01.2024 10:00" }
        assertEquals(listOf(PEER), hits.people.map { it.getString("id") })
        assertEquals(0, hits.rooms.size + hits.messages.size + hits.calls.size)
        assertEquals(0, people.search("Zoe", visible) { "" }.total)
        // The search runs over what the open tab shows, nothing else.
        assertEquals(0, people.search("Bea", emptyList()) { "" }.total)
    }

    @Test
    fun crisisWordsAreTheCoresAndTheTextIsMadeComparable() {
        val people = list(openCore())
        assertEquals("suess strasse cafe", PeopleList.crisisForm("  Süß—Straße  Café! "))
        assertTrue(people.crisis("Ich will mich UMBRINGEN"))
        assertTrue(people.crisis("Suizid?"))
        assertFalse(people.crisis("Bea"))
        assertFalse(people.crisis(""))
    }

    @Test
    fun theMatchIsMarkedOnlyWhereItStands() {
        assertEquals(4..7, matchRange("Bea Berger", " berg", Locale.GERMAN))
        assertNull(matchRange("Bea", "x", Locale.GERMAN))
        assertNull(matchRange("Bea", "  ", Locale.GERMAN))
        // Lower-casing „İ" changes the length: no mark rather than a wrong one.
        assertNull(matchRange("İstanbul", "stan", Locale.ROOT))
    }

    @Test
    fun theListListensToTheCardsItReads() {
        var calls = 0
        val listener = list(openCore()).listenerFor { calls++ }
        for (card in listOf(0, 2, 4, 6, 11)) listener.changed(card.toUByte())
        listener.changed(5u)
        listener.changed(13u)
        assertEquals(5, calls)
    }

    companion object {
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private val TEXTS = PeopleList.Texts(
            unknown = "Unbekannt",
            deletedAccount = "Gelöschtes Konto",
            contactRequestPreview = "Möchte sich mit dir verbinden",
            pendingSharePreview = "möchte etwas mit dir teilen",
            sharePreview = { "Empfohlen von $it" },
        )
    }
}
