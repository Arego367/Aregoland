package eu.aregoland.app.account

import eu.aregoland.app.core.CoreHost
import eu.aregoland.app.core.SealKeyVault
import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.math.BigInteger
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.util.Collections
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Door A without screens (cover 4476y, card 0.135 „The own account"): the
 * real core (host build through JNA) and its real [ServerLine] against a
 * small HTTP server on this machine, a software key store in place of the
 * AndroidKeyStore.
 *
 *  * the server's nonce goes into the key; without an answer in time, 32
 *    random bytes do;
 *  * `/eudi/register` carries the anchor, the key's facts and the chain, and
 *    its signature verifies over `<id>eudi_register<hash><ts>`;
 *  * the chain stays until a 2xx — a failed request with it is tried once
 *    without it; with no server at all it stays for the next run;
 *  * a second run makes no second key, keeps the anchor and the secret.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class OwnAccountTest {

    @get:Rule
    val dir = TemporaryFolder()

    private class SoftKeys : DeviceKeys.KeyMaker {
        val pairs = mutableMapOf<String, KeyPair>()
        val challenges = mutableListOf<ByteArray>()
        override fun has(alias: String) = alias in pairs
        override fun delete(alias: String) = pairs.remove(alias) != null
        override fun generate(alias: String, challenge: ByteArray): DeviceKeys.Generated {
            challenges += challenge
            val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
            pairs[alias] = kp
            val pub = kp.public as ECPublicKey
            return DeviceKeys.Generated(pub.w.affineX.toByteArray(), pub.w.affineY.toByteArray(), "STRONGBOX", listOf("leaf", "root"), true)
        }
        override fun signDer(alias: String, data: ByteArray): ByteArray =
            Signature.getInstance("SHA256withECDSA").run { initSign(pairs.getValue(alias).private); update(data); sign() }
    }

    /**
     * The server: what came to /eudi/register, and what it answers next. A
     * few lines of HTTP/1.1 on a socket (the unit tests compile against
     * android.jar, which has no JDK HTTP server): one request per connection.
     */
    private class Fake {
        val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val registers: MutableList<JSONObject> = Collections.synchronizedList(mutableListOf())
        val answers = ArrayDeque<Int>()
        @Volatile var challengeDelayMs = 0L
        val nonce = ByteArray(32) { (it * 7 + 1).toByte() }

        init {
            Thread({
                while (!socket.isClosed) {
                    val c = try { socket.accept() } catch (_: Exception) { break }
                    Thread({ serve(c) }, "fake-request").apply { isDaemon = true }.start()
                }
            }, "fake-server").apply { isDaemon = true }.start()
        }

        private fun serve(c: Socket) = c.use {
            val input = c.getInputStream()
            fun line(): String {
                val b = StringBuilder()
                while (true) {
                    val ch = input.read()
                    if (ch < 0 || ch == '\n'.code) break
                    if (ch != '\r'.code) b.append(ch.toChar())
                }
                return b.toString()
            }
            val path = line().split(" ").getOrElse(1) { "" }
            var length = 0
            while (true) {
                val h = line()
                if (h.isEmpty()) break
                if (h.lowercase().startsWith("content-length:")) length = h.substringAfter(':').trim().toInt()
            }
            val body = ByteArray(length)
            var got = 0
            while (got < length) {
                val n = input.read(body, got, length - got)
                if (n < 0) break
                got += n
            }
            val (status, answer) = when (path) {
                "/attestation/challenge" -> {
                    Thread.sleep(challengeDelayMs)
                    200 to JSONObject().put("challenge", KeyMath.b64url(nonce)).toString()
                }
                "/eudi/register" -> {
                    registers += JSONObject(body.toString(Charsets.UTF_8))
                    (synchronized(answers) { answers.removeFirstOrNull() } ?: 200) to "{}"
                }
                else -> 404 to "{}"
            }
            val bytes = answer.toByteArray()
            val out = c.getOutputStream()
            out.write("HTTP/1.1 $status X\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
            out.write(bytes)
            out.flush()
        }

        val url get() = "http://127.0.0.1:${socket.localPort}"
    }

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

    /** The kept chain, or null (JSON `null` reads as [JSONObject.NULL], not as Kotlin's null). */
    private fun pending(core: AppCore): Any? =
        JSONTokener(core.act(2u, JSONObject().put("identity", JSONObject().put("op", "pendingChain")).toString())).nextValue()
            .takeUnless { it == JSONObject.NULL }

    private fun secret(core: AppCore): Any? =
        JSONTokener(core.query(2u, JSONObject().put("secret", JSONObject().put("q", "current")).toString())).nextValue()

    private fun verifies(jwk: JSONObject, data: String, rawB64: String): Boolean {
        val spec = ECPublicKeySpec(
            ECPoint(BigInteger(1, KeyMath.unb64(jwk.getString("x"))), BigInteger(1, KeyMath.unb64(jwk.getString("y")))),
            (KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair().public as ECPublicKey).params,
        )
        val pub = KeyFactory.getInstance("EC").generatePublic(spec)
        return Signature.getInstance("SHA256withECDSAinP1363Format").run { initVerify(pub); update(data.toByteArray()); verify(KeyMath.unb64(rawB64)) }
    }

    @Test
    fun aNewAccountRegistersWithTheChainAndDropsItAfter2xx() {
        val server = fake()
        val core = openCore()
        val soft = SoftKeys()
        val flow = OwnAccount(core, DeviceKeys(core, CoreHost.World.TEST, soft), ServerLine.open(server.url))
        val done = flow.create("Ada") as OwnAccount.Result.Done
        assertTrue(done.registered)
        assertArrayEquals(server.nonce, soft.challenges.single())
        assertTrue(done.anchor.matches(Regex("[0-9a-f]{64}")))
        val sent = server.registers.single()
        assertEquals(done.identity.deviceId, sent.getString("device_id"))
        assertEquals(done.anchor, sent.getString("eudi_hash"))
        assertEquals("hardware-android", sent.getString("key_material"))
        assertEquals("strongbox", sent.getString("hardware_security_level"))
        assertEquals(listOf("leaf", "root"), sent.getJSONArray("attestation_chain").let { a -> List(a.length()) { a.getString(it) } })
        val jwk = sent.get("public_key_jwk").let { it as? JSONObject ?: JSONObject(it as String) }
        assertTrue(verifies(jwk, done.identity.deviceId + "eudi_register" + done.anchor + sent.getString("timestamp"), sent.getString("signature")))
        assertNull(pending(core))
        assertTrue((secret(core) as String).length >= 43)
        // The age level starts at 0 and carries the anchor.
        val fsk = JSONTokener(core.query(0u, JSONObject().put("fsk", JSONObject().put("q", "load")).toString())).nextValue() as JSONObject
        assertEquals(done.anchor, fsk.getString("eudiHash"))
    }

    @Test
    fun aFailedRequestWithTheChainIsTriedOnceWithoutIt() {
        val server = fake()
        server.answers += 500
        val core = openCore()
        val flow = OwnAccount(core, DeviceKeys(core, CoreHost.World.TEST, SoftKeys()), ServerLine.open(server.url))
        val done = flow.create("") as OwnAccount.Result.Done
        assertTrue(done.registered)
        assertEquals(2, server.registers.size)
        assertTrue(server.registers[0].has("attestation_chain"))
        assertFalse(server.registers[1].has("attestation_chain"))
        assertNull(pending(core))
    }

    @Test
    fun withoutAServerTheChainStaysAndTheNextRunReusesEverything() {
        val core = openCore()
        val soft = SoftKeys()
        val keys = DeviceKeys(core, CoreHost.World.TEST, soft)
        // Nothing listens on port 9: no nonce (random bytes instead), no registration.
        val offline = OwnAccount(core, keys, ServerLine.open("http://127.0.0.1:9")).create("Ada") as OwnAccount.Result.Done
        assertFalse(offline.registered)
        assertNull(offline.status)
        assertEquals(32, soft.challenges.single().size)
        assertNotNull(pending(core))
        val secretBefore = secret(core)
        // The next run: the same key, anchor and secret; the chain goes once a 2xx came.
        val server = fake()
        // Refused with the chain and without it.
        server.answers += 409
        server.answers += 409
        val refused = OwnAccount(core, keys, ServerLine.open(server.url)).create("Ada") as OwnAccount.Result.Done
        assertFalse(refused.registered)
        assertEquals(409, refused.status)
        assertNotNull(pending(core))
        val again = OwnAccount(core, keys, ServerLine.open(server.url)).create("Ada") as OwnAccount.Result.Done
        assertTrue(again.registered)
        assertEquals(1, soft.pairs.size)
        assertEquals(offline.anchor, again.anchor)
        assertEquals(offline.identity.deviceId, again.identity.deviceId)
        assertEquals(secretBefore, secret(core))
        assertNull(pending(core))
        assertTrue(server.registers.last().has("attestation_chain"))
    }

    @Test
    fun aSlowNonceFallsBackToRandomBytes() {
        val server = fake()
        server.challengeDelayMs = 1_500
        val core = openCore()
        val soft = SoftKeys()
        OwnAccount(core, DeviceKeys(core, CoreHost.World.TEST, soft), ServerLine.open(server.url), challengeWaitMs = 200).create("")
        val used = soft.challenges.single()
        assertEquals(32, used.size)
        assertFalse(used.contentEquals(server.nonce))
    }
}
