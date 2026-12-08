package eu.aregoland.app.people

import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.SoftKeys
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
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
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The answer to a contact request (cover 4477ar) against the real core: the
 * dialog reads the sender's name and AL-ID, a nameless sender is not shown by
 * its id; Decline drops the request and remembers it, nothing else; Block
 * blocks the sender with its name as the label and drops the request.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RequestAnswerTest {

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

    private fun request(core: AppCore, name: String, alId: String? = AL_ID, identityId: String? = null) {
        val req = JSONObject().put("deviceId", PEER).put("displayName", name).put("receivedAt", 1_700_000_000_000L).put("publicKeyJwk", JWK)
        if (identityId != null) req.put("identityId", identityId)
        if (alId != null) req.put("alId", alId)
        core.act(CARD_PEOPLE, JSONObject().put("requests", JSONObject().put("op", "add").put("req", req.toString())).toString())
    }

    private fun has(core: AppCore, part: String, q: String) = core.ask(CARD_PEOPLE, part, JSONObject().put("q", q).put("id", PEER).put("now", NOW)) == true

    @Test
    fun theDialogReadsTheSendersNameAndAlId() {
        val core = openCore()
        val answer = RequestAnswer(core)
        assertNull(answer.read(PEER, UNKNOWN))
        request(core, "Bea Berger")
        val shown = answer.read(PEER, UNKNOWN)!!
        assertEquals("Bea Berger", shown.name)
        assertEquals(AL_ID, shown.alId)
        assertEquals(PeopleRow.initials("Bea Berger"), shown.initials)
    }

    @Test
    fun aNamelessSenderIsNotShownByItsId() {
        val core = openCore()
        request(core, PEER, alId = null)
        val shown = RequestAnswer(core).read(PEER, UNKNOWN)!!
        assertEquals(UNKNOWN, shown.name)
        assertNull(shown.alId)
    }

    @Test
    fun declineDropsTheRequestAndRemembersIt() {
        val core = openCore()
        request(core, "Bea")
        val answer = RequestAnswer(core)
        answer.decline(answer.read(PEER, UNKNOWN)!!.request, NOW)
        assertNull(answer.read(PEER, UNKNOWN))
        assertTrue(has(core, "requests", "declined"))
        assertFalse(core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", PEER)) == true)
    }

    @Test
    fun blockBlocksWithTheNameAndDropsTheRequest() {
        val core = openCore()
        request(core, "Bea")
        val answer = RequestAnswer(core)
        assertTrue(answer.block(answer.read(PEER, UNKNOWN)!!.request))
        assertNull(answer.read(PEER, UNKNOWN))
        assertTrue(core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", PEER)) == true)
        val label = JSONObject(core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "label").put("id", PEER)) as String)
        assertEquals("Bea", label.getString("displayName"))
        assertEquals(AL_ID, label.getString("alId"))
    }

    @Test
    fun acceptSavesTheContactMutualWithAChatAndQueuesThePairingBack() {
        val core = openCore()
        request(core, "Bea Berger")
        val answer = RequestAnswer(core)
        val accepted = answer.accept(answer.read(PEER, UNKNOWN)!!.request, UNKNOWN, NOW)!!
        assertEquals("Bea Berger", accepted.name)
        // Nothing went out yet: the pairing back waits in the sender outbox (4477as; the send is the native pairing step).
        assertFalse(accepted.sent)
        assertNull(answer.read(PEER, UNKNOWN))
        val contacts = JSONArray((core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "list").put("me", JSONObject.NULL)) as JSONObject).getString("list"))
        val contact = (0 until contacts.length()).map { contacts.getJSONObject(it) }.single { it.getString("deviceId") == PEER }
        assertEquals("Bea Berger", contact.getString("displayName"))
        assertEquals("EC", contact.getJSONObject("publicKeyJwk").getString("kty"))
        assertEquals("mutual", JSONTokener(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", PEER)) as String).nextValue())
        val chats = JSONArray(core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "list")) as String)
        val chat = (0 until chats.length()).map { chats.getJSONObject(it) }.single { it.getString("id") == PEER }
        // The pair room is the same from both ends: the sorted ids.
        val me = me(core)
        assertEquals(listOf(me, PEER).sorted().joinToString(":"), chat.getString("roomId"))
        assertFalse(chat.getBoolean("isGroup"))
        val outbox = JSONArray(core.ask(CARD_PEOPLE, "outbox", JSONObject().put("q", "list")) as String)
        val job = (0 until outbox.length()).map { outbox.getJSONObject(it) }.single()
        assertEquals("sym-pairing", job.getString("kind"))
        assertEquals(PEER, job.getString("targetDeviceId"))
        assertEquals("EC", job.getJSONObject("recipientPublicKeyJwk").getString("kty"))
    }

    @Test
    fun aProfilesRequestIsNotAcceptedWithoutItsKeys() {
        val core = openCore()
        request(core, "Bea", identityId = "profile-1")
        val answer = RequestAnswer(core)
        // A profile's request stands under its entry id `<peer>@<identity>`.
        val entry = "$PEER@profile-1"
        assertNull(answer.accept(answer.read(entry, UNKNOWN)!!.request, UNKNOWN, NOW))
        // Nothing moved: the request still stands, no job.
        assertTrue(answer.read(entry, UNKNOWN) != null)
        assertEquals(0, JSONArray(core.ask(CARD_PEOPLE, "outbox", JSONObject().put("q", "list")) as String).length())
    }

    private fun me(core: AppCore): String {
        val text = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as String
        return JSONObject(text).getString("deviceId")
    }

    companion object {
        private val JWK = JSONObject().put("kty", "EC").put("crv", "P-256").put("x", "AAAA").put("y", "BBBB")
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private const val AL_ID = "AL-BEA-1234"
        private const val UNKNOWN = "Unbekannt"
        private const val NOW = 1_765_000_000_000L
    }
}
