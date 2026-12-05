package eu.aregoland.app.account

import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The device key on the core (cover 4476e, card 0.135 „The device key"): the
 * real core (host build through JNA) with a software key store in place of
 * the AndroidKeyStore — the same code above it. Robolectric only for org.json.
 *
 *  * the device id and the JWK are the core's (vector `account-core.json`);
 *  * a new key is made only when no identity is stored, and the record names
 *    it (kind android, alias of the test world);
 *  * a stored identity is never replaced, an unreadable one neither;
 *  * the signer's `r‖s` verifies over the canonical string, for 64 signatures
 *    (short r and s included); a key that is gone signs nothing.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DeviceKeysTest {

    @get:Rule
    val dir = TemporaryFolder()

    private class SoftKeys : DeviceKeys.KeyMaker {
        val pairs = mutableMapOf<String, KeyPair>()
        var made = 0
        override fun has(alias: String) = alias in pairs
        override fun delete(alias: String) = pairs.remove(alias) != null
        override fun generate(alias: String, challenge: ByteArray): DeviceKeys.Generated {
            made++
            val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
            pairs[alias] = kp
            val pub = kp.public as ECPublicKey
            return DeviceKeys.Generated(pub.w.affineX.toByteArray(), pub.w.affineY.toByteArray(), "SOFTWARE", listOf("leaf", "root"), true)
        }
        override fun signDer(alias: String, data: ByteArray): ByteArray =
            Signature.getInstance("SHA256withECDSA").run { initSign(pairs.getValue(alias).private); update(data); sign() }
    }

    private fun openCore(): AppCore {
        var key: SecretKey? = null
        val vault = SealKeyVault({ key }, { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it } })
        val start = CoreHost.open(dir.newFolder("core"), CoreHost.World.TEST, "p0", vault)
        return (start as? CoreHost.CoreStart.Open)?.core ?: error("not open: $start")
    }

    @Test
    fun deviceIdAndJwkAreTheCores() {
        val v = JSONObject(File(System.getProperty("user.dir"), "../../shared/generated/vectors/account-core.json").readText())
        val ids = v.getJSONArray("deviceIds")
        assertTrue(ids.length() > 0)
        for (i in 0 until ids.length()) {
            val row = ids.getJSONObject(i)
            val jwk = row.getJSONObject("publicJwk")
            val x = KeyMath.unb64(jwk.getString("x"))
            val y = KeyMath.unb64(jwk.getString("y"))
            assertEquals(row.getString("deviceId"), KeyMath.deviceId(x, y))
            assertEquals("{\"kty\":\"EC\",\"crv\":\"P-256\",\"x\":\"${jwk.getString("x")}\",\"y\":\"${jwk.getString("y")}\"}", KeyMath.jwkText(x, y))
        }
    }

    @Test
    fun aKeyIsMadeOnlyWhenNoIdentityIsStored() {
        val core = openCore()
        val keys = SoftKeys()
        val dk = DeviceKeys(core, CoreHost.World.TEST, keys)
        assertNull(dk.current())

        val made = dk.ensure("", ByteArray(32))
        if (made !is DeviceKeys.Made.Created) fail("not created: $made")
        made as DeviceKeys.Made.Created
        val id = made.identity
        assertEquals(listOf("leaf", "root"), made.attestationChain)
        assertTrue(id.keystoreAlias!!, id.keystoreAlias.matches(Regex("^testwelt-aregoland-identity-[0-9a-f]{32}$")))
        assertEquals("android-keystore", id.keyType)
        val pub = keys.pairs.getValue(id.keystoreAlias).public as ECPublicKey
        assertEquals(KeyMath.deviceId(pub.w.affineX.toByteArray(), pub.w.affineY.toByteArray()), id.deviceId)
        assertEquals(id, dk.current())

        val again = dk.ensure("Someone", ByteArray(32))
        assertTrue("$again", again is DeviceKeys.Made.Existing && again.identity == id)
        assertEquals(1, keys.made)
    }

    @Test
    fun anUnreadableIdentityIsLeftAsItIs() {
        val core = openCore()
        core.act(2u, JSONObject().put("identity", JSONObject().put("op", "store").put("text", "{\"name\":\"no id\"}")).toString())
        val keys = SoftKeys()
        val dk = DeviceKeys(core, CoreHost.World.TEST, keys)
        assertTrue(dk.ensure("", ByteArray(32)) is DeviceKeys.Made.Unreadable)
        assertEquals(0, keys.made)
    }

    @Test
    fun theSignerWritesWhatTheServerVerifies() {
        val core = openCore()
        val keys = SoftKeys()
        val dk = DeviceKeys(core, CoreHost.World.TEST, keys)
        val id = (dk.ensure("", ByteArray(32)) as DeviceKeys.Made.Created).identity
        val signer = dk.signer(id)
        val verify = Signature.getInstance("SHA256withECDSAinP1363Format")
        repeat(64) { n ->
            val canonical = "${id.deviceId}eudi_register$n${"ä".repeat(n % 3)}"
            val sig = signer.sign(canonical) ?: error("no signature")
            val raw = KeyMath.unb64(sig)
            assertEquals(64, raw.size)
            assertEquals(sig, KeyMath.b64(raw))
            verify.initVerify(keys.pairs.getValue(id.keystoreAlias!!).public)
            verify.update(canonical.toByteArray(Charsets.UTF_8))
            assertTrue("signature $n", verify.verify(raw))
        }
        keys.delete(id.keystoreAlias!!)
        assertNull("a missing key signs nothing", signer.sign("x"))
    }

    @Test
    fun derToRawRefusesWhatIsNoSignature() {
        assertNull(KeyMath.derToRaw(ByteArray(0)))
        assertNull(KeyMath.derToRaw(ByteArray(10) { 0x30 }))
        assertFalse(KeyMath.b64url(byteArrayOf(-1, -2)).contains('='))
        assertEquals("//4=", KeyMath.b64(byteArrayOf(-1, -2)))
    }
}
