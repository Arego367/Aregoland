package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.Fake
import eu.aregoland.app.account.KeyMath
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
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The pairing back to an accepted request (cover 4477ba) with the real core,
 * its seal and its signed line against a small HTTP server: the accept sends
 * it at once — sealed for the requester, the server-visible payload without a
 * name, signed — and a live hand-off ends the job; a target that is away
 * keeps it and gets the short resend; with no server the job waits and the
 * drain sends it later; without a key nothing goes out.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PairingSendTest {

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

    /** A real P-256 public key as the requester's JWK. */
    private fun peerKey(): JSONObject {
        val pub = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().public as ECPublicKey
        fun coord(v: java.math.BigInteger) = KeyMath.b64url(v.toByteArray().let { b -> if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b })
        return JSONObject().put("kty", "EC").put("crv", "P-256").put("x", coord(pub.w.affineX)).put("y", coord(pub.w.affineY))
    }

    private fun send(r: Rig, url: String) =
        PairingSend(r.core, r.keys, ServerLine.open(url), worker = { it.run() }, pause = {})

    private fun request(core: AppCore, key: JSONObject) {
        val req = JSONObject().put("deviceId", PEER).put("displayName", "Bea").put("receivedAt", 1_700_000_000_000L).put("publicKeyJwk", key)
        core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
    }

    private fun waiting(core: AppCore) =
        JSONArray(core.ask(CARD_PEOPLE, "outbox", JSONObject().put("q", "list")) as String).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
            .filter { it.optString("kind") == "sym-pairing" }

    @Test
    fun anAcceptSendsThePairingSealedAndALiveHandOffEndsIt() {
        val server = fake()
        val r = rig()
        request(r.core, peerKey())
        val answer = RequestAnswer(r.core, pairing = send(r, server.url))
        val accepted = answer.accept(answer.read(PEER, "?")!!.request, "?", System.currentTimeMillis())!!
        assertTrue(accepted.sent)
        assertEquals(1, server.pairings.size)
        val (target, body) = server.pairings[0]
        assertEquals(PEER, target)
        // My name and AL-ID reach only the requester: sealed for its key, never in the payload the server reads.
        assertTrue(body.getString("sealed").startsWith("enc:pw1:"))
        val visible = JSONObject(String(Base64.getDecoder().decode(body.getString("payload")), Charsets.UTF_8))
        assertEquals("", visible.getString("displayName"))
        assertFalse(visible.has("al_id"))
        assertEquals(r.keys.current()!!.deviceId, visible.getString("deviceId"))
        assertTrue(body.optString("signature").isNotEmpty())
        assertTrue(body.has("timestamp"))
        assertTrue(waiting(r.core).isEmpty())
    }

    @Test
    fun aTargetAwayKeepsTheJobAndGetsTheShortResend() {
        val server = fake()
        val r = rig()
        repeat(10) { synchronized(server.pairingAnswers) { server.pairingAnswers += 202 to """{"delivered":false}""" } }
        request(r.core, peerKey())
        val answer = RequestAnswer(r.core, pairing = send(r, server.url))
        assertTrue(answer.accept(answer.read(PEER, "?")!!.request, "?", System.currentTimeMillis())!!.sent)
        assertTrue("resent: ${server.pairings.size}", server.pairings.size >= 2)
        assertEquals(1, waiting(r.core).size)
    }

    @Test
    fun withNoServerTheJobWaitsAndTheDrainSendsItLater() {
        val r = rig()
        request(r.core, peerKey())
        val answer = RequestAnswer(r.core, pairing = send(r, "http://127.0.0.1:9"))
        assertFalse(answer.accept(answer.read(PEER, "?")!!.request, "?", System.currentTimeMillis())!!.sent)
        assertEquals(1, waiting(r.core).size)
        val server = fake()
        send(r, server.url).drain()
        assertEquals(1, server.pairings.size)
        assertTrue(waiting(r.core).isEmpty())
    }

    @Test
    fun withoutAKeyNothingGoesOut() {
        val server = fake()
        val r = rig()
        assertFalse(send(r, server.url).sendSym(OTHER, null))
        assertTrue(server.pairings.isEmpty())
    }

    /** Two accepted contacts, [PEER] and [OTHER], each with a real key. */
    private fun twoContacts(r: Rig, url: String) {
        for ((id, name) in listOf(PEER to "Bea", OTHER to "Cem")) {
            val req = JSONObject().put("deviceId", id).put("displayName", name).put("receivedAt", 1_700_000_000_000L).put("publicKeyJwk", peerKey())
            r.core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
            val answer = RequestAnswer(r.core, pairing = send(r, url))
            answer.accept(answer.read(id, "?")!!.request, "?", System.currentTimeMillis())!!
        }
    }

    private fun shareJobs(core: AppCore) =
        JSONArray(core.ask(CARD_PEOPLE, "outbox", JSONObject().put("q", "list")) as String).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
            .filter { it.optString("kind") == "contact-share" }

    @Test
    fun aShareGoesSealedToTheTargetAndALiveHandOffEndsIt() {
        val server = fake()
        val r = rig()
        twoContacts(r, server.url)
        val detail = ContactDetail(r.core, pairing = send(r, server.url))
        // „Kontakt teilen" offers my other contact, never the person itself.
        assertEquals(listOf(OTHER to "Cem"), detail.read(PEER, null, "?").shareTargets)
        assertTrue(detail.share(PEER, OTHER, "?"))
        assertEquals(1, server.shares.size)
        val (target, body) = server.shares[0]
        assertEquals(OTHER, target)
        // Who is recommended, and my name, reach only the target: sealed, never in what the server reads.
        assertTrue(body.getString("sealed").startsWith("enc:pw1:"))
        val visible = JSONObject(String(Base64.getDecoder().decode(body.getString("payload")), Charsets.UTF_8))
        assertEquals("", visible.getString("displayName"))
        assertFalse(body.toString().contains("Bea"))
        assertTrue(body.optString("signature").isNotEmpty())
        assertTrue(shareJobs(r.core).isEmpty())
    }

    @Test
    fun withNoServerTheShareWaitsAndTheDrainSendsItLater() {
        val server = fake()
        val r = rig()
        twoContacts(r, server.url)
        assertFalse(ContactDetail(r.core, pairing = send(r, "http://127.0.0.1:9")).share(PEER, OTHER, "?"))
        assertEquals(1, shareJobs(r.core).size)
        send(r, server.url).drain()
        assertEquals(1, server.shares.size)
        assertTrue(shareJobs(r.core).isEmpty())
    }

    @Test
    fun aShareToSomeoneWithoutAKeyGoesNowhereAndWaits() {
        val server = fake()
        val r = rig()
        twoContacts(r, server.url)
        assertFalse(send(r, server.url).sendShare("5c5c5c5c5c5c5c5c5c5c5c5c", PEER, "Bea"))
        assertTrue(server.shares.isEmpty())
        assertEquals(1, shareJobs(r.core).size)
    }

    companion object {
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private const val OTHER = "7b7b7b7b7b7b7b7b7b7b7b7b"
    }
}
