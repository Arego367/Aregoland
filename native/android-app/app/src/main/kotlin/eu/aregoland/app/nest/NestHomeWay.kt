package eu.aregoland.app.nest

import android.util.Log
import eu.aregoland.app.core.orNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.MulticastSocket
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.Future
import java.util.concurrent.FutureTask
import kotlin.concurrent.thread

/**
 * 6775b (card 10 10.66, Aras 6604i): the own linked Nest found in the home
 * network under the name it announces, al-nest.local — the web's
 * `nest-home-way.ts`. [OwnNest] asks here once a Nest has no address that
 * works. Where to ask, whose Nest answers and when to look again are the
 * core's (`cards/cloud/nest_home.rs`, asked through `nestAuthFlow`): only a
 * health naming a self-certifying key of exactly this Nest counts, and nothing
 * but that open question goes out before.
 *
 * A look runs on its own thread, so a request goes on by another way
 * meanwhile. What it finds stays in memory and is forgotten with the network.
 */
internal class NestHomeWay(
    /** A question to the core's `nestAuthFlow`. */
    private val flow: (String, JSONObject) -> Any?,
    /** The open `GET <base>/nest/health` within so many ms; null = no answer. */
    private val health: (String, Int) -> String?,
) {
    /** Where the Nest was found, and its checked key (`deviceId`, `x`, `y`, `plain`). */
    class Found(val origin: String, val key: JSONObject)

    private class Look(val nestId: String) {
        var found: Found? = null
        var askedAt: Long? = null
        var misses = 0
        var running: Future<Found?>? = null
    }

    /** By the origin of the Nest's entry; every access under the lock of this map. */
    private val looks = HashMap<String, Look>()
    /** The last word logged per entry — a line only when it changes. */
    private val said = HashMap<String, String>()

    private fun lookOf(entry: String, nestId: String): Look =
        looks[entry]?.takeIf { it.nestId == nestId } ?: Look(nestId).also { looks[entry] = it }

    fun at(entry: String, nestId: String): Found? = synchronized(looks) { lookOf(entry, nestId).found }

    /** The look that is running, or a new one when it is due; null = none. */
    fun look(entry: String, nestId: String, force: Boolean): Future<Found?>? {
        val task = synchronized(looks) {
            val look = lookOf(entry, nestId)
            look.running?.let { return it }
            val now = System.currentTimeMillis()
            val due = flow(
                "homeDue",
                JSONObject().put("askedAt", OwnNest.fj(look.askedAt)).put("misses", look.misses).put("now", now).put("force", force),
            )
            if (due != true) return null
            look.askedAt = now
            val made = FutureTask<Found?> {
                try {
                    search(entry, look)
                } catch (e: Exception) {
                    Log.w(TAG, "nest at home: look failed: ${e.javaClass.simpleName}")
                    null
                } finally {
                    synchronized(looks) { look.running = null }
                }
            }
            look.running = made
            made
        }
        thread(name = "nest-at-home", isDaemon = true) { task.run() }
        return task
    }

    /** The found address carries nothing any more: given up, looked for again after a wait. */
    fun forget(entry: String) = synchronized(looks) {
        val look = looks[entry] ?: return@synchronized
        if (look.found == null) return@synchronized
        look.found = null
        look.misses = 1
        look.askedAt = System.currentTimeMillis()
        say(entry, look.nestId, "lost")
    }

    /** Another network: what was found belongs to the old one. */
    fun reset() = synchronized(looks) { looks.clear() }

    private fun search(entry: String, look: Look): Found? {
        // The Nest's record names its page's port; the byte port is the entry's own.
        val u = URL(entry)
        val port = if (u.protocol == "http" && u.port > 0) u.port else 8765
        val nests = linkedNests()
        val candidates = JSONArray(
            flow("homeCandidates", JSONObject().put("found", nests?.toString() ?: "null").put("port", port)) as String,
        )
        val askMs = JSONObject(flow("homeLimits", JSONObject()) as String).getInt("askMs")
        var foreign = 0
        var found: Found? = null
        for (i in 0 until candidates.length()) {
            val base = candidates.getJSONObject(i).getString("base")
            val text = health(base, askMs) ?: continue
            val v = JSONObject(flow("homeCheck", JSONObject().put("want", look.nestId).put("health", text)) as String)
            if (v.optString("is") == "foreign") foreign++
            val key = v.opt("key")?.orNull() as? JSONObject ?: continue
            found = Found(OwnNest.originOf(base), key)
            break
        }
        synchronized(looks) {
            // The network (or the Nest behind this entry) changed meanwhile.
            if (looks[entry] !== look) return null
            val by = if (nests != null) "search" else "name"
            look.found = found
            look.misses = if (found != null) 0 else look.misses + 1
            say(entry, look.nestId, if (found != null) "found by=$by" else if (foreign > 0) "foreign n=$foreign by=$by" else "not found by=$by")
        }
        return found
    }

    private fun say(entry: String, nestId: String, word: String) {
        if (said.put(entry, word) != word) Log.i(TAG, "nest at home peer=${nestId.takeLast(6)} $word")
    }

    /**
     * The linked Nests that answer in this network, `[{state, address}]`: one
     * mDNS question for their service from a free port, so each answers
     * straight back (RFC 6762 §6.7) — as the Windows and web Android app's
     * shell asks (`nest_home.rs`). A TXT entry stands uncompressed in the
     * answer. TTL 1: it stays in the home network. null = it could not be asked.
     */
    private fun linkedNests(): JSONArray? = try {
        val from = LinkedHashSet<String>()
        MulticastSocket(0).use { sock ->
            sock.timeToLive = 1
            sock.soTimeout = 100
            val q = question()
            val to = InetAddress.getByName("224.0.0.251")
            val start = System.nanoTime()
            val passed = { (System.nanoTime() - start) / 1_000_000 }
            var sent = 0
            val buf = ByteArray(9000)
            while (passed() < LISTEN_MS) {
                if (sent < SENDS_MS.size && passed() >= SENDS_MS[sent]) {
                    sock.send(DatagramPacket(q, q.size, to, 5353))
                    sent++
                }
                val p = DatagramPacket(buf, buf.size)
                try {
                    sock.receive(p)
                } catch (_: SocketTimeoutException) {
                    continue
                }
                val text = String(buf, 0, p.length, Charsets.ISO_8859_1)
                val ip = p.address as? Inet4Address ?: continue
                if (text.contains("_aregoland-nest") && text.contains("state=linked")) ip.hostAddress?.let { from.add(it) }
            }
        }
        JSONArray().also { a -> from.forEach { a.put(JSONObject().put("state", "linked").put("address", it)) } }
    } catch (e: IOException) {
        Log.w(TAG, "nest at home: search failed: ${e.javaClass.simpleName}")
        null
    }

    /** One PTR question for `_aregoland-nest._tcp.local`. */
    private fun question(): ByteArray = ByteArrayOutputStream().apply {
        write(byteArrayOf(0x59, 0x95.toByte(), 0, 0, 0, 1, 0, 0, 0, 0, 0, 0))
        for (label in listOf("_aregoland-nest", "_tcp", "local")) {
            write(label.length)
            write(label.toByteArray(Charsets.US_ASCII))
        }
        write(byteArrayOf(0, 0, 12, 0, 1))
    }.toByteArray()

    private companion object {
        const val TAG = "aregoland-nest"
        const val LISTEN_MS = 2200L
        /** Asked three times: a lost packet on Wi-Fi is common. */
        val SENDS_MS = longArrayOf(0, 600, 1300)
    }
}
