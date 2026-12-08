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
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The native name facts (cover 4477ad) against the real core: a device
 * nobody names reads „Unbekannt", the own nickname names it, every fact of
 * the web's list is answered on a fresh account without throwing, a fact the
 * list does not know throws as the web's does.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NameFactsTest {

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

    @Test
    fun aDeviceNobodyNamesIsUnknownAndTheOwnNicknameNamesIt() {
        val core = openCore()
        val names = NameFacts(core)
        assertNull(names.known(PEER))
        assertEquals("Unbekannt", names.sender(PEER, "Unbekannt"))

        core.act(CARD_PEOPLE, JSONObject().put("notes", JSONObject().put("op", "save").put("id", PEER).put("fields", JSONObject().put("nickname", "Oma").toString())).toString())
        assertEquals("Oma", names.known(PEER))
        // A name that leaves the device never carries the own nickname.
        assertNull(names.known(PEER, withLocalNickname = false))
    }

    @Test
    fun everyFactOfTheWebsListIsAnsweredOnAFreshAccount() {
        val names = NameFacts(openCore())
        for (fact in FACTS) names.fact(fact, PEER)
        assertNull(names.fact("further", PEER))
        assertEquals(JSONArray().toString(), names.fact("chat", PEER).toString())
        assertThrows(IllegalArgumentException::class.java) { names.fact("made-up", PEER) }
    }

    @Test
    fun aPeerLabelAndARequestNameFallBackToTheGivenWord() {
        val names = NameFacts(openCore())
        assertEquals("Unbekannt", names.peerLabel(PEER, "Unbekannt"))
        assertEquals("Unbekannt", names.requestName(PEER, null, "Unbekannt"))
    }

    companion object {
        private const val PEER = "9a9a9a9a9a9a9a9a9a9a9a9a"
        private val FACTS = listOf(
            "nick", "child", "contact", "shared", "chat", "identityName", "alId", "ownDevices",
            "further", "furtherNick", "furtherAlId", "roster", "learned", "deviceRoster", "screened", "strangersOff", "givenName",
        )
    }
}
