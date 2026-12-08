package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.Fake
import eu.aregoland.app.account.SoftKeys
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
 * The server mirror of a block (cover 4477aw) with the real core and its real
 * signed line against a small HTTP server: the ban goes signed with the
 * target; a refused or unanswered one stays remembered and goes again on
 * retry, settled only by a 2xx; never a ban on myself; a block in the request
 * dialog mirrors itself in the background.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ContactBansTest {

    @get:Rule
    val dir = TemporaryFolder()

    private val fakes = mutableListOf<Fake>()

    @After
    fun stop() = fakes.forEach { it.socket.close() }

    private fun fake() = Fake().also { fakes += it }

    private class Rig(val core: AppCore, val keys: DeviceKeys)

    private fun rig(): Rig {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        val core = (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
        val keys = DeviceKeys(core, CoreHost.World.TEST, SoftKeys())
        keys.ensure("", ByteArray(32))
        return Rig(core, keys)
    }

    private fun pending(core: AppCore) = JSONArray(core.ask(CARD_PEOPLE, "bans", JSONObject().put("q", "pending")) as String)

    @Test
    fun aBanGoesSignedWithItsTargetAndIsSettled() {
        val server = fake()
        val r = rig()
        assertTrue(ContactBans(r.core, r.keys, ServerLine.open(server.url)).register(PEER))
        assertEquals(1, server.bans.size)
        val body = server.bans[0]
        assertEquals(PEER, body.getString("target_id"))
        assertTrue(body.optString("signature").isNotEmpty())
        assertTrue(body.has("blocker_public_key_jwk"))
        assertEquals(0, pending(r.core).length())
    }

    @Test
    fun aRefusedOrUnansweredBanStaysAndGoesAgainOnRetry() {
        val server = fake()
        val r = rig()
        synchronized(server.banAnswers) { server.banAnswers += 503 }
        val bans = ContactBans(r.core, r.keys, ServerLine.open(server.url))
        assertFalse(bans.register(PEER))
        assertEquals(1, pending(r.core).length())
        bans.retry()
        assertEquals(2, server.bans.size)
        assertEquals(0, pending(r.core).length())

        // No server at all: kept for later.
        assertFalse(ContactBans(r.core, r.keys, ServerLine.open("http://127.0.0.1:9")).register(OTHER))
        assertEquals(1, pending(r.core).length())
    }

    @Test
    fun neverABanOnMyself() {
        val server = fake()
        val r = rig()
        val me = r.keys.current()!!.deviceId
        assertFalse(ContactBans(r.core, r.keys, ServerLine.open(server.url)).register(me))
        assertEquals(0, server.bans.size)
        assertEquals(0, pending(r.core).length())
    }

    @Test
    fun aBlockInTheRequestDialogMirrorsItselfInTheBackground() {
        val server = fake()
        val r = rig()
        val req = JSONObject().put("deviceId", PEER).put("displayName", "Bea").put("receivedAt", 1_700_000_000_000L)
        r.core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
        // The mirror's worker runs on the test's thread: nothing may outlive the test and call into a torn-down core.
        val answer = RequestAnswer(r.core, ContactBans(r.core, r.keys, ServerLine.open(server.url), worker = { it.run() }))
        assertTrue(answer.block(answer.read(PEER, "Unbekannt")!!.request))
        assertEquals(PEER, server.bans.single().getString("target_id"))
    }

    @Test
    fun aBlockInTheContactDetailMirrorsItselfToo() {
        val server = fake()
        val r = rig()
        val detail = ContactDetail(r.core, ContactBans(r.core, r.keys, ServerLine.open(server.url), worker = { it.run() }))
        assertTrue(detail.block(PEER))
        assertEquals(PEER, server.bans.single().getString("target_id"))
    }

    companion object {
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private const val OTHER = "8b8b8b8b8b8b8b8b8b8b8b8b"
    }
}
