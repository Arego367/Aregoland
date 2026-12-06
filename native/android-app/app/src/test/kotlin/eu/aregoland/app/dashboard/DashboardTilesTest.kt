package eu.aregoland.app.dashboard

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.SoftKeys
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The start page's read model (cover 4477d) against the real core:
 *
 *  * without an identity the default list (11 tiles, all visible) and 2 columns;
 *  * a stored list per device comes back in its order, with own name and hidden tiles;
 *  * the grid leaves out what the person hid AND what the gate holds back — at
 *    level 0 Entdecken (18) and the house tile of an account that can join no
 *    house (1129b);
 *  * the house-roles question is answered to the end (no unknown need);
 *  * the listener passes on changes of cards 0, 2, 3 and 6 only (the core's
 *    callback into Kotlin cannot run under Robolectric, see `listenerFor`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DashboardTilesTest {

    @get:Rule
    val dir = TemporaryFolder()

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        return (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
    }

    private fun withIdentity(): Pair<AppCore, String> {
        val core = openCore()
        val made = DeviceKeys(core, CoreHost.World.TEST, SoftKeys()).ensure("", ByteArray(32))
        val id = (made as DeviceKeys.Made.Created).identity.deviceId
        return core to id
    }

    private fun save(core: AppCore, device: String, prefs: JSONArray): Boolean {
        val a = JSONObject().put("tiles", JSONObject().put("op", "save").put("device", device).put("prefs", prefs.toString()))
        return JSONTokener(core.act(DashboardTiles.CARD_DASHBOARD, a.toString())).nextValue() == true
    }

    @Test
    fun withoutIdentityTheDefaultListAndTwoColumns() {
        val tiles = DashboardTiles(openCore())
        val prefs = tiles.prefs()
        assertEquals(DEFAULT_ORDER, prefs.map { it.id })
        assertTrue(prefs.all { it.visible && it.customLabel == null })
        assertEquals(2, tiles.columns())
    }

    @Test
    fun aStoredListComesBackWithOwnNameAndHiddenTiles() {
        val (core, device) = withIdentity()
        val list = JSONArray()
            .put(JSONObject().put("id", "calendar").put("visible", true).put("customLabel", "  Woche  ").put("customTone", "teal"))
            .put(JSONObject().put("id", "menschen").put("visible", false))
        assertTrue(save(core, device, list))
        val prefs = DashboardTiles(core).prefs()
        assertEquals("calendar", prefs[0].id)
        assertEquals("Woche", prefs[0].customLabel)
        assertEquals("teal", prefs[0].customTone)
        assertEquals("menschen", prefs[1].id)
        assertFalse(prefs[1].visible)
        // Tiles missing from the stored list come back at their standard place.
        assertEquals(DEFAULT_ORDER.toSet(), prefs.map { it.id }.toSet())
    }

    @Test
    fun theGridLeavesOutHiddenAndGatedTiles() {
        val (core, device) = withIdentity()
        assertTrue(save(core, device, JSONArray().put(JSONObject().put("id", "money").put("visible", false))))
        val tiles = DashboardTiles(core)
        val inputs = tiles.gateInputs()
        assertFalse(inputs.childWorldOff)
        // Level 0, no guardian, no house: the house tile leads nowhere.
        assertTrue(inputs.spacesTileHidden)
        val shown = tiles.shown().map { it.id }
        assertEquals(DEFAULT_ORDER - setOf("money", "discover", "community"), shown)
    }

    @Test
    fun theHouseRolesQuestionIsAnsweredToTheEnd() {
        val (core, _) = withIdentity()
        assertEquals(true, DashboardTiles(core).houseRoles("isSpacesTileHidden"))
    }

    @Test
    fun theListenerPassesOnOnlyTheCardsTheStartPageReads() {
        // The core→Kotlin callback itself cannot run here (see listenerFor):
        // the filter is checked by calling the listener as the core would.
        val calls = AtomicInteger()
        val listener = DashboardTiles(openCore()).listenerFor { calls.incrementAndGet() }
        for (card in listOf(0, 2, 3, 6)) listener.changed(card.toUByte())
        assertEquals(4, calls.get())
        for (card in listOf(4, 5, 7, 10, 14)) listener.changed(card.toUByte())
        assertEquals(4, calls.get())
    }

    private companion object {
        val DEFAULT_ORDER = listOf(
            "menschen", "calendar", "cooking", "kreis", "community", "world", "discover", "money", "cloud", "diary", "passwords",
        )
    }
}
