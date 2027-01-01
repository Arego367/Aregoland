package eu.aregoland.app.live

import android.content.Context
import android.util.Base64
import android.util.Log
import eu.aregoland.app.nest.OwnNest
import eu.aregoland.core.MeshLine
import org.json.JSONObject
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The direct line between this device and the account's OWN Nest (card 0 App
 * Module.md 0.135, „The line to the own Nest"; cover 6591, part 6591b) — the
 * web's byte transport mesh as far as the Nest's requests need it
 * (`nest-byte-transport.ts` `sealedOverLine` / `rotateOverLine`).
 *
 * A [MeshLine] on the account's meeting point (`NestKeys.channelId`) with the
 * prefix `nbrtc:` and the server relay allowed, driven by [MeshLinks], links
 * to the own Nest devices of the address list ([OwnNest.endpoints] with a
 * device id); the Nest's own mesh (`daemon/nest/nest-mesh.js`) links every
 * own device of the account and meets it in the same pair room. Only the
 * Nest devices are linked here — the other own devices' byte traffic (file
 * offers, the queue) is the web's and is not taken.
 *
 * Over the line: `{t:'nb2', sender, rid, env}` (the envelope v2, sealed to the
 * Nest's key exactly as `POST /nest/sealed` takes it) and `{t:'nr', sender,
 * rid, m, b}` (`GET`/`POST /nest/rotate` plain, Nest 1.94+); the answer is
 * taken only from the Nest asked under that rid. While it stands it is
 * [OwnNest.lineRoute]; a Nest that just became reachable starts a mail round
 * ([onReachable]).
 */
class OwnNestLine(
    private val context: Context,
    private val line: PairLineHost,
    private val ice: IceServers,
    private val self: LineSelf,
    private val nest: OwnNest,
    /** 6591c: the account's device list (`identity-list`'s answer body), or null when none came. */
    private val accountList: () -> String? = { null },
) : OwnNest.LineRoute {
    private class Waiting(val from: String, val latch: CountDownLatch = CountDownLatch(1)) {
        @Volatile var answer: OwnNest.Answer? = null
    }

    /** An own Nest became reachable over the line (the mail round asks it then). */
    @Volatile var onReachable: () -> Unit = {}

    private val random = SecureRandom()
    private val waiting = ConcurrentHashMap<String, Waiting>()
    private val upWaiters = ConcurrentHashMap.newKeySet<CountDownLatch>()

    @Volatile private var links: MeshLinks? = null
    @Volatile private var channel: String? = null
    @Volatile private var peers: List<String> = emptyList()

    /** Starts (or refreshes) the line to the own Nest devices; nothing without a Nest or the account's material. */
    @Synchronized
    fun start() {
        val me = self.me() ?: return
        seedNests(me)
        val ids = nestIds()
        if (ids.isEmpty()) return stopLinks()
        val ch = runCatching { nest.keys()?.channelId() }.getOrNull() ?: return
        if (links != null && channel == ch) {
            if (ids != peers) links?.start(ids)
            peers = ids
            nest.lineRoute = this
            return
        }
        stopLinks()
        val mesh = MeshLine(ch, me, MeshLinks.OWN_NEST_PREFIX, true)
        val l = MeshLinks(
            context, line, ice, mesh,
            onFrame = { peer, raw -> runCatching { frame(peer, raw) } },
            onReachable = { peer ->
                if (peer in peers) {
                    // 7285: what went into the line before this one gets no answer any more.
                    for (w in waiting.values) if (w.from == peer) w.latch.countDown()
                    upWaiters.forEach { it.countDown() }
                    runCatching { onReachable() }
                }
            },
        )
        links = l
        channel = ch
        peers = ids
        l.start(ids)
        nest.lineRoute = this
        Log.i(TAG, "line to own Nest started peers=${ids.size}")
    }

    /** [start] off the main thread (it reads the account's material). */
    fun startAsync() {
        Thread({ runCatching { start() } }, "own-nest-line").start()
    }

    /** Lets the line go; every request waiting on it ends (null). */
    @Synchronized
    fun stop() = stopLinks()

    private fun stopLinks() {
        if (nest.lineRoute === this) nest.lineRoute = null
        links?.stop()
        links = null
        channel = null
        peers = emptyList()
        for (w in waiting.values) w.latch.countDown()
        waiting.clear()
    }

    // ── OwnNest.LineRoute ──────────────────────────────────────────────────

    override fun sealed(nestId: String, envelope: ByteArray): OwnNest.Answer? =
        ask(nestId, LINE_HTTP_TIMEOUT_MS) { rid, me ->
            JSONObject().put("t", "nb2").put("sender", me).put("rid", rid).put("env", b64(envelope))
        }

    override fun rotate(nestId: String, method: String, body: String?, timeoutMs: Int): OwnNest.Answer? =
        ask(nestId, timeoutMs.toLong()) { rid, me ->
            JSONObject().put("t", "nr").put("sender", me).put("rid", rid).put("m", method)
                .put("b", if (body.isNullOrEmpty()) "" else b64(body.toByteArray(Charsets.UTF_8)))
        }

    override fun open(nestId: String): Boolean = nestId in peers && links?.isReachable(nestId) == true

    /** One request to [nestId] over the line, waiting for its answer; null = no line, no answer in time. */
    private fun ask(nestId: String, timeoutMs: Long, frame: (rid: String, me: String) -> JSONObject): OwnNest.Answer? {
        val me = self.me() ?: return null
        if (links == null || nestId !in peers) start()
        val l = links ?: return null
        if (nestId !in peers) return null
        if (!l.isReachable(nestId) && !awaitUp(l, nestId)) return null
        val rid = ByteArray(16).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val w = Waiting(nestId)
        waiting[rid] = w
        try {
            if (!l.send(nestId, frame(rid, me).toString())) return null
            w.latch.await(timeoutMs, TimeUnit.MILLISECONDS)
            return w.answer
        } finally {
            waiting.remove(rid)
        }
    }

    /** The line was just started or is building: wait a little for it before giving up (`OPEN_WAIT_MS`). */
    private fun awaitUp(l: MeshLinks, nestId: String): Boolean {
        val latch = CountDownLatch(1)
        upWaiters.add(latch)
        try {
            if (l.isReachable(nestId)) return true
            latch.await(OPEN_WAIT_MS, TimeUnit.MILLISECONDS)
            return l.isReachable(nestId)
        } finally {
            upWaiters.remove(latch)
        }
    }

    /** A Nest's `nb2` / `nr` answer — taken only from the Nest asked under that rid. */
    private fun frame(peer: String, raw: String) {
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val t = o.optString("t")
        if (t != "nb2" && t != "nr") return
        val rid = o.optString("rid")
        val w = waiting[rid] ?: return
        if (w.from != peer || o.optString("sender") != peer) return
        val status = o.optInt("status", -1)
        if (status !in 100..599) return
        val field = if (t == "nb2") "env" else "b"
        val text = o.opt(field) as? String ?: return
        val body = if (text.isEmpty()) ByteArray(0) else runCatching { Base64.decode(text, Base64.DEFAULT) }.getOrNull() ?: return
        w.answer = OwnNest.Answer(status, emptyMap(), body)
        waiting.remove(rid)
        w.latch.countDown()
    }

    /**
     * 6591c `seedPeers`: the account's storage devices, as stand-ins where the
     * list has no entry. Only an answer that lists this device counts (1131a):
     * no answer, or one about another cluster, changes nothing. A separated
     * profile is a cluster of its own (`profileRoot`, 3301).
     */
    private fun seedNests(me: String) {
        val body = runCatching { accountList() }.getOrNull() ?: return
        val rows = runCatching { JSONObject(body).optJSONArray("linked_identities") }.getOrNull() ?: return
        val all = (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
        val own = all.firstOrNull { it.optString("device_id") == me } ?: return
        val root = own.optString("profile_root").ifEmpty { null }
        val cluster = when {
            !own.optBoolean("is_separated") -> all.filter { !it.optBoolean("is_separated") }
            root != null -> all.filter { it.optBoolean("is_separated") && it.optString("profile_root") == root }
            else -> listOf(own)
        }
        nest.noteAccountNests(cluster.filter { it.optBoolean("is_storage_device") }.mapNotNull { it.optString("device_id").ifEmpty { null } })
    }

    /** The own Nest devices of the address list and its stand-ins, sorted. */
    private fun nestIds(): List<String> = nest.endpoints().mapNotNull { it.deviceId }.distinct().sorted()

    private fun b64(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)

    companion object {
        private const val TAG = "aregoland-nest"

        /** How long a request over the line waits for the Nest's answer (`LINE_HTTP_TIMEOUT_MS`). */
        const val LINE_HTTP_TIMEOUT_MS = 120_000L

        /** How long a request waits for a line that is still building. */
        const val OPEN_WAIT_MS = 20_000L
    }
}
