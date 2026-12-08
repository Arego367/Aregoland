package eu.aregoland.app.account

import org.json.JSONObject
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Collections

/* The account tests' stand-ins (OwnAccountTest, OwnLevelTest). */

/** A software key store in place of the AndroidKeyStore. */
internal class SoftKeys : DeviceKeys.KeyMaker {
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
 * The server: what came to /eudi/register and /fsk/self-set, and what it answers next. A
 * few lines of HTTP/1.1 on a socket (the unit tests compile against
 * android.jar, which has no JDK HTTP server): one request per connection.
 */
internal class Fake {
    val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val registers: MutableList<JSONObject> = Collections.synchronizedList(mutableListOf())
    val answers = ArrayDeque<Int>()
    val selfSets: MutableList<JSONObject> = Collections.synchronizedList(mutableListOf())
    /** What `/fsk/self-set` answers next (status, body); 200 `{}` when empty. */
    val selfSetAnswers = ArrayDeque<Pair<Int, String>>()
    /** `/contact-ban` bodies (4477aw) and what it answers next; 200 when empty. */
    val bans: MutableList<JSONObject> = Collections.synchronizedList(mutableListOf())
    val banAnswers = ArrayDeque<Int>()
    /** `/sym-pairing/<target>` (4477ba): the path's target with the body, and what it answers next; 202 `{"delivered":true}` when empty. */
    val pairings: MutableList<Pair<String, JSONObject>> = Collections.synchronizedList(mutableListOf())
    val pairingAnswers = ArrayDeque<Pair<Int, String>>()
    /** `/contact-share/<target>` (4477bk): the path's target with the body; 202 `{"delivered":true}`. */
    val shares: MutableList<Pair<String, JSONObject>> = Collections.synchronizedList(mutableListOf())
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
            "/fsk/self-set" -> {
                selfSets += JSONObject(body.toString(Charsets.UTF_8))
                synchronized(selfSetAnswers) { selfSetAnswers.removeFirstOrNull() } ?: (200 to "{}")
            }
            "/contact-ban" -> {
                bans += JSONObject(body.toString(Charsets.UTF_8))
                (synchronized(banAnswers) { banAnswers.removeFirstOrNull() } ?: 200) to "{}"
            }
            else -> if (path.startsWith("/sym-pairing/")) {
                pairings += path.removePrefix("/sym-pairing/") to JSONObject(body.toString(Charsets.UTF_8))
                synchronized(pairingAnswers) { pairingAnswers.removeFirstOrNull() } ?: (202 to """{"delivered":true}""")
            } else if (path.startsWith("/contact-share/")) {
                shares += path.removePrefix("/contact-share/") to JSONObject(body.toString(Charsets.UTF_8))
                202 to """{"delivered":true}"""
            } else {
                404 to "{}"
            }
        }
        val bytes = answer.toByteArray()
        val out = c.getOutputStream()
        out.write("HTTP/1.1 $status X\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
        out.write(bytes)
        out.flush()
    }

    val url get() = "http://127.0.0.1:${socket.localPort}"
}
