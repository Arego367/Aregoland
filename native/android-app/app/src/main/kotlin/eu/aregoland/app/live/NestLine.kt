package eu.aregoland.app.live

import android.content.Context
import android.util.Log
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.MeshLine
import eu.aregoland.core.PairNote
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The line between this device and a CONTACT's Nest — opening it (card 0 App
 * Module.md 0.135, „The line to a contact's Nest"; cover 6147, part 6147dz),
 * the web's `nest-contact-line.ts` `lineFor` / `sendToContactNest`'s opening /
 * `answerNestLineKnock`.
 *
 * A contact's Nest card (6147de) carries the Nest's id, key and line key.
 * From the line key the core derives the mesh's channel (card 10 `nestLine`
 * `channel`); a [MeshLine] with the prefix `ncl:` and no server relay, driven
 * by [MeshLinks], links to the Nest as its one peer — the Nest's own mesh
 * meets it in the same room, the smaller id offers. To open: a v2 knock
 * (`nestLine` `knock` → the string and its HMAC proof; this device signs
 * `data|proof`) goes into the Nest's inbox (`inbox:<Nest>`, left again after
 * 5 s), then [open] waits up to 45 s for a direct channel. A line without
 * traffic for 10 minutes is let go.
 *
 * The other way: a Nest knocking in MY inbox ([answerKnock]) opens the line
 * only for a Nest whose card I hold and only under that card's key (`nestLine`
 * `checkKnock`); the knock is heard in `inbox:<me>` on the pair line while it
 * stands, and a reader of the session's inbox frames hands it in too.
 *
 * What goes over an open line (transfers, the v2 mail) is part 6147dt: it
 * sets [onFrame] and sends with [send].
 */
class NestLine(
    private val context: Context,
    private val core: AppCore,
    private val line: PairLineHost,
    private val ice: IceServers,
    private val self: LineSelf,
) {
    private class Open(val nestId: String, val lineKey: String, val links: MeshLinks) {
        @Volatile var at = System.currentTimeMillis()
        val waiters = ConcurrentHashMap.newKeySet<CountDownLatch>()
        var idle: ScheduledFuture<*>? = null
    }

    /** A whole frame from a contact's Nest over its line (6147dt reads it): the Nest's id, the frame. */
    @Volatile var onFrame: (nestId: String, raw: String) -> Unit = { _, _ -> }

    private val timer = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-nestline").apply { isDaemon = true } }
    private val lines = ConcurrentHashMap<String, Open>()
    private var stopHearing: (() -> Unit)? = null

    /** Hears knocks in my inbox while that room stands. */
    fun start() = timer.execute {
        if (stopHearing == null) stopHearing = line.listen { note ->
            if (note is PairNote.Signal && note.room == "${NestMailRoute.INBOX}${self.me()}") {
                val kind = runCatching { JSONObject(note.text).optString("type") }.getOrNull()
                if (kind == "nest_line_knock") timer.execute { runCatching { answerKnock(note.text) } }
            }
        }
    }

    /** Lets every line go. */
    fun stop() = timer.execute {
        stopHearing?.invoke()
        stopHearing = null
        for (key in lines.keys.toList()) letGo(key)
    }

    /**
     * Opens (or reuses) the line to [nest] (a contact Nest card: `nestId`,
     * `jwk`, `line.key`) and waits up to [waitMs] for a direct channel.
     * `true` when it stands. Blocking: call it off the main thread.
     */
    fun open(nest: JSONObject, waitMs: Long = OPEN_WAIT_MS): Boolean {
        val nestId = nest.optString("nestId").ifEmpty { return false }
        val lineKey = nest.optJSONObject("line")?.optString("key").orEmpty().ifEmpty { return false }
        val l = lineFor(nestId, lineKey) ?: return false
        if (l.links.isDirect(nestId)) return true
        if (!knock(nestId, lineKey)) return false
        val latch = CountDownLatch(1)
        l.waiters.add(latch)
        if (l.links.isDirect(nestId)) return true.also { l.waiters.remove(latch) }
        latch.await(waitMs, TimeUnit.MILLISECONDS)
        l.waiters.remove(latch)
        val direct = l.links.isDirect(nestId)
        if (!direct) Log.i(TAG, "line to Nest ${nestId.takeLast(6)} not open")
        return direct
    }

    /** Whether a direct channel to this contact's Nest stands right now (`contactNestLineOpen`). */
    fun isOpen(nest: JSONObject): Boolean {
        val key = "${nest.optString("nestId")}|${nest.optJSONObject("line")?.optString("key").orEmpty()}"
        val l = lines[key] ?: return false
        return l.links.isDirect(l.nestId)
    }

    /** One frame to the Nest over its open line; false when none stands. */
    fun send(nest: JSONObject, raw: String): Boolean {
        val key = "${nest.optString("nestId")}|${nest.optJSONObject("line")?.optString("key").orEmpty()}"
        val l = lines[key] ?: return false
        touch(key, l)
        return l.links.isDirect(l.nestId) && l.links.send(l.nestId, raw)
    }

    /**
     * `answerNestLineKnock`: a knock in my inbox — opens the line only for a
     * Nest whose card I hold, under that card's key. `true` when it held.
     */
    fun answerKnock(text: String): Boolean {
        val me = self.me() ?: return false
        val r = core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "checkKnock").put("msg", text).put("ownId", me).put("now", System.currentTimeMillis())) as? JSONObject
            ?: return false
        if (!r.optBoolean("ok")) return false.also { Log.i(TAG, "knock dropped: ${r.optString("why")}") }
        val nestId = r.optString("nestId")
        val all = core.local(CONTACT_NESTS)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        for (k in all.keys()) {
            val n = all.optJSONObject(k) ?: continue
            if (n.optString("nestId") != nestId) continue
            val lineKey = n.optJSONObject("line")?.optString("key").orEmpty()
            if (lineKey.isEmpty()) continue
            return lineFor(nestId, lineKey) != null
        }
        return false
    }

    // ── the lines ──────────────────────────────────────────────────────────

    @Synchronized
    private fun lineFor(nestId: String, lineKey: String): Open? {
        val me = self.me() ?: return null
        val key = "$nestId|$lineKey"
        lines[key]?.let { touch(key, it); return it }
        val channel = (core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "channel").put("lineKey", lineKey)) as? String) ?: return null
        val mesh = MeshLine(channel, me, MeshLinks.NEST_LINE_PREFIX, false)
        var made: Open? = null
        val links = MeshLinks(
            context, line, ice, mesh,
            onFrame = { peer, raw ->
                val l = made
                if (l != null && sameDevice(peer, nestId)) {
                    l.at = System.currentTimeMillis()
                    runCatching { onFrame(nestId, raw) }
                }
            },
            onReachable = { peer -> if (sameDevice(peer, nestId)) made?.waiters?.forEach { it.countDown() } },
        )
        val l = Open(nestId, lineKey, links)
        made = l
        lines[key] = l
        links.start(listOf(nestId))
        touch(key, l)
        return l
    }

    /** `armIdle`: a line without traffic for 10 minutes is let go. */
    private fun touch(key: String, l: Open) {
        l.at = System.currentTimeMillis()
        l.idle?.cancel(false)
        l.idle = timer.schedule({
            if (System.currentTimeMillis() - l.at >= LINE_IDLE_MS) letGo(key) else touch(key, l)
        }, LINE_IDLE_MS, TimeUnit.MILLISECONDS)
    }

    private fun letGo(key: String) {
        val l = lines.remove(key) ?: return
        l.idle?.cancel(false)
        l.links.stop()
    }

    /** The v2 knock into the Nest's inbox; false when this device cannot sign. */
    private fun knock(nestId: String, lineKey: String): Boolean {
        val me = self.me() ?: return false
        val jwk = self.publicJwk() ?: return false
        val kid = core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "kid").put("lineKey", lineKey)) as? String ?: return false
        val at = isoOf(System.currentTimeMillis())
        val k = core.ask(CARD_CLOUD, "nestLine", JSONObject().put("q", "knock").put("lineKey", lineKey).put("to", nestId).put("from", me).put("at", at).put("kid", kid)) as? JSONObject
            ?: return false
        val data = k.optString("data")
        val proof = k.optString("proof")
        val sig = self.sign("$data|$proof") ?: return false
        val frame = JSONObject().put("type", "nest_line_knock").put("v", 2).put("from", me).put("to", nestId).put("kid", kid)
            .put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", jwk.optString("x")).put("y", jwk.optString("y")))
            .put("at", at).put("proof", proof).put("sig", sig)
        knockInto(nestId, frame.toString())
        return true
    }

    /** `knockInto`: one frame into `inbox:<target>`, the room left again after 5 s. */
    private fun knockInto(target: String, frame: String) {
        val room = "${NestMailRoute.INBOX}$target"
        var stop: (() -> Unit)? = null
        val send = {
            line.send(room, frame)
            timer.schedule({ if (room != "${NestMailRoute.INBOX}${self.me()}") line.leave(room) }, KNOCK_LEAVE_MS, TimeUnit.MILLISECONDS)
        }
        if (line.isJoined(room)) {
            send()
            return
        }
        stop = line.listen { note ->
            if (note is PairNote.Joined && note.room == room) {
                stop?.invoke()
                timer.execute { send() }
            }
        }
        line.join(room)
    }

    private fun sameDevice(a: String, b: String): Boolean =
        core.ask(CARD_CLOUD, "nestCarry", JSONObject().put("q", "sameDevice").put("a", JSONObject.quote(a)).put("b", JSONObject.quote(b))).orNull() == true

    private fun isoOf(t: Long): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(t))

    companion object {
        private const val TAG = "NestLine"
        private const val CONTACT_NESTS = "aregoland_contact_nests"

        /** How long [open] waits for the direct channel (`OPEN_WAIT_MS`). */
        const val OPEN_WAIT_MS = 45_000L

        /** A line without traffic for this long is let go (`LINE_IDLE_MS`). */
        const val LINE_IDLE_MS = 10L * 60_000

        private const val KNOCK_LEAVE_MS = 5_000L
    }
}
