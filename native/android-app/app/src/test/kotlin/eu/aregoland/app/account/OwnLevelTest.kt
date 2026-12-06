package eu.aregoland.app.account

import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The own level at the first run (cover 4476aq): the real core and its
 * [ServerLine] against a local HTTP server.
 *
 *  * `/fsk/self-set` carries the level, signed over `<id>fsk_self_set<level><ts>`,
 *    and only a 2xx keeps it on the device;
 *  * the server's `error` comes back as the reason (`guardian_sets_fsk`), a
 *    body without one as `http_<status>`; no server is `offline`;
 *  * a level that is not one of the own choice goes nowhere;
 *  * without a device key the reason is `sign`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class OwnLevelTest {

    @get:Rule
    val dir = TemporaryFolder()

    private val fakes = mutableListOf<Fake>()

    @After
    fun stop() = fakes.forEach { it.socket.close() }

    private fun fake() = Fake().also { fakes += it }

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        return (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
    }

    private fun verifies(jwk: JSONObject, data: String, rawB64: String): Boolean {
        val spec = ECPublicKeySpec(
            ECPoint(BigInteger(1, KeyMath.unb64(jwk.getString("x"))), BigInteger(1, KeyMath.unb64(jwk.getString("y")))),
            (KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().public as ECPublicKey).params,
        )
        val pub = KeyFactory.getInstance("EC").generatePublic(spec)
        return Signature.getInstance("SHA256withECDSAinP1363Format").run { initVerify(pub); update(data.toByteArray()); verify(KeyMath.unb64(rawB64)) }
    }

    /** A core with an account made against [server] (door A), and the level flow over it. */
    private fun account(server: Fake): Triple<AppCore, DeviceKeys, OwnLevel> {
        val core = openCore()
        val keys = DeviceKeys(core, CoreHost.World.TEST, SoftKeys())
        val line = ServerLine.open(server.url)
        OwnAccount(core, keys, line).create("")
        return Triple(core, keys, OwnLevel(core, keys, line))
    }

    @Test
    fun aChosenLevelIsSignedSentAndKeptAfter2xx() {
        val server = fake()
        val (_, _, own) = account(server)
        assertEquals(0, own.current())
        assertEquals(OwnLevel.Result.Set, own.set(16))
        assertEquals(16, own.current())
        val sent = server.selfSets.single()
        assertEquals(16, sent.getInt("fsk_level"))
        val jwk = sent.get("public_key_jwk").let { it as? JSONObject ?: JSONObject(it as String) }
        assertTrue(verifies(jwk, sent.getString("device_id") + "fsk_self_set16" + sent.getString("timestamp"), sent.getString("signature")))
    }

    @Test
    fun theServersReasonComesBackAndNothingIsKept() {
        val server = fake()
        val (_, _, own) = account(server)
        server.selfSetAnswers += 403 to """{"error":"guardian_sets_fsk"}"""
        assertEquals(OwnLevel.Result.Refused("guardian_sets_fsk"), own.set(18))
        server.selfSetAnswers += 500 to "oops"
        assertEquals(OwnLevel.Result.Refused("http_500"), own.set(18))
        assertEquals(0, own.current())
        assertEquals("settings.fskChoiceErrGuardian", OwnLevel.reasonKey("guardian_sets_fsk"))
        assertEquals("settings.fskChoiceErrOther", OwnLevel.reasonKey("http_500"))
    }

    @Test
    fun noServerIsOfflineAKeyThatDoesNotSignIsSignAndAWrongLevelGoesNowhere() {
        val server = fake()
        val (core, keys, own) = account(server)
        assertEquals(OwnLevel.Result.Refused("offline"), OwnLevel(core, keys, ServerLine.open("http://127.0.0.1:9")).set(16))
        // The stored identity's key lives in the first key store: another one cannot sign.
        val foreign = DeviceKeys(core, CoreHost.World.TEST, SoftKeys())
        assertEquals(OwnLevel.Result.Refused("sign"), OwnLevel(core, foreign, ServerLine.open(server.url)).set(16))
        assertEquals(OwnLevel.Result.Refused("fsk_level_invalid"), own.set(13))
        assertTrue(server.selfSets.isEmpty())
        assertEquals(0, own.current())
    }

    @Test
    fun withoutAnIdentityTheReasonIsSign() {
        val core = openCore()
        val own = OwnLevel(core, DeviceKeys(core, CoreHost.World.TEST, SoftKeys()), ServerLine.open("http://127.0.0.1:9"))
        assertEquals(OwnLevel.Result.Refused("sign"), own.set(16))
    }

    @Test
    fun everyLevelAndReasonHasItsText() {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val keys = OwnLevel.CHOICES.flatMap { listOf("settings.fskChoice$it", "settings.fskChoice${it}Desc") } +
            listOf("guardian_sets_fsk", "self_set_disabled", "offline", "sign", "timestamp_skew", "http_500").map(OwnLevel::reasonKey)
        for (key in keys) assertTrue(key, eu.aregoland.app.ui.legal.LegalPages.resId(context, key) != 0)
    }
}
