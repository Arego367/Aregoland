package eu.aregoland.app.nest

import android.util.Base64
import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The relay mailbox on the native app (card 4 People Module.md 4.132 „The
 * relay mailbox") — the web's `relay-mailbox.ts`: sealed sends for a person
 * without a Nest, laid by the sender beside the live path on
 * `relay.aregoland.eu:8443/mailbox/v1`, taken by the recipient device.
 *
 * Every format is the core's (card 10 part `relayMailbox`): the service's
 * address and limits, the blinded box of a sealing key, the parcel id, the
 * open proof (ECDH with this device's opening key, no signature: the key
 * store would not sign on a locked phone), the sealed parcel, what a
 * deposit's answer means, and the opened parcel's whole check (it opens with
 * the seal key of 6331, it is a Nest mail item signed for THIS device, its
 * id is the parcel's, its packet a tag and a payload). Here stay the
 * requests, the sink and the log lines.
 *
 * LAY ([lay], from [eu.aregoland.app.live.NestMailRoute] when the person
 * behind the room has no Nest card): the item `{id, from, jwk, inner, sig,
 * to, kind, at}` sealed to the recipient device's sealing key; HEAD first,
 * then PUT. It changes nothing in the queue: the send still answers „not
 * taken", the recipient's own receipt clears it. A deposit that got no answer
 * or found the service busy (`later`) goes again after the core's `retryMs`
 * ([keepForRetry], 6826): the queue resends only over a standing line, so
 * nothing else would lay it while the recipient is away. The sealed parcel is
 * written down before its first request and dropped once the relay has it, so
 * an app that ended in between lays it at its next start ([layHeld]) — either
 * way only while its message still waits in the queue ([queued]).
 *
 * TAKE ([takeOnOpen], when the app comes to the front, at most every
 * `openGapMs`): POST /open with the proof, each parcel fetched, checked and
 * filed through the line's intake for the pair room to its author ([sink],
 * `LineInbox.fromNest` — the same checks and de-duplication by message id as
 * a line frame). Filed, or never going to hold → DELETE; not filed → it stays
 * for the next pickup (the relay drops it after 7 days).
 *
 * A contact request out of a house (6682bj) is no line packet: it goes to
 * [requestSink] (`RequestReceive.takeMailed`). This app asks nobody out of a
 * house yet, so it lays none and gets no answer to one; its own answer to such
 * a request it lays ([layRequest], 6682bp).
 *
 * TLS: the system's trust over HTTPS (network_security_config forbids clear
 * text to aregoland.eu). The core pins only the app server; the parcel is
 * sealed end to end and the box blinded, so the relay host learns nothing
 * from a man in the middle that it does not see itself.
 *
 * Stored are only parcels not laid yet, in the core's media store (card 0.133:
 * windows and meta sealed under the profile's key, gone with the profile) as
 * media `relay-parcel|<box>|<parcel id>`; the parcel itself is sealed to the
 * recipient device already. What was laid is remembered for this run only.
 */
class RelayMailbox(
    private val core: AppCore,
    /** This device's id, null before an identity stands. */
    private val me: () -> String?,
    /** The public seal JWK's text this device's box is addressed by; null = none laid. */
    private val sealingKey: () -> String?,
    /** The private seal JWK's text that opens what is sealed to this device; null = none laid. */
    private val openingKey: () -> String?,
) {
    /** The line's intake for one packet of a pair room: true = filed (set once the inbox stands). */
    @Volatile var sink: ((room: String, tag: String, payload: String) -> Boolean)? = null

    /**
     * 6682bj: a contact request out of a house, from its author: true = dealt
     * with, false = it stays for the next pickup (set once the receiver stands).
     */
    @Volatile var requestSink: ((from: String, payload: String) -> Boolean)? = null

    /** The receipts of the orders that wait in the queue for a device; null = could not be read now (set once the outbox stands). */
    @Volatile var queued: ((peer: String) -> List<String>?)? = null

    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "relay-mailbox").apply { isDaemon = true } }
    private val laid = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var lastOpenTake = 0L
    @Volatile private var relayKey: JSONObject? = null

    private class Limits(val url: String, val parcelMax: Double, val openGapMs: Long, val retryMs: List<Long>, val retryMax: Int, val retryBytes: Long, val keepMs: Long)

    private fun limits(): Limits? = (ask("limits", JSONObject()) as? JSONObject)?.let {
        Limits(it.getString("url"), it.getDouble("parcelMax"), it.getDouble("openGapMs").toLong(),
            it.optJSONArray("retryMs")?.let { a -> List(a.length()) { i -> a.getDouble(i).toLong() } }.orEmpty(),
            it.optDouble("retryMax", 0.0).toInt(), it.optDouble("retryBytes", 0.0).toLong(), it.optDouble("keepMs", 0.0).toLong())
    }

    // ── take ─────────────────────────────────────────────────────────────────

    /** On coming to the front: one round, unless one ran within `openGapMs`. */
    fun takeOnOpen() {
        runner.execute { takeRound() }
    }

    private fun takeRound() {
        val lim = runCatching { limits() }.getOrNull() ?: return
        val now = System.currentTimeMillis()
        if (now - lastOpenTake < lim.openGapMs) return
        if (sink == null) {
            // The inbox stands a moment later: ask again shortly.
            runner.schedule(Runnable { takeRound() }, 5, TimeUnit.SECONDS)
            return
        }
        lastOpenTake = now
        runCatching { take(lim, "front") }.onFailure { Log.i(TAG, "relay mailbox failed source=front ${it::class.simpleName}") }
    }

    private fun take(lim: Limits, source: String) {
        val mine = me() ?: return
        val opening = openingKey() ?: return
        val seal = sealingKey()?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return
        val x = seal.optString("x").ifEmpty { return }
        val y = seal.optString("y").ifEmpty { return }
        val box = ask("box", JSONObject().put("x", x).put("y", y)) as? String ?: return
        val relay = relayKey ?: run {
            val r = http("${lim.url}/key", "GET", emptyMap(), null)
            if (r.status != 200) { Log.i(TAG, "relay mailbox key status=${r.status}"); return }
            JSONObject(String(r.body, Charsets.UTF_8)).getJSONObject("key").also { relayKey = it }
        }
        val at = System.currentTimeMillis()
        val proof = ask("proof", JSONObject().put("my", opening).put("relay", JSONObject().put("x", relay.optString("x")).put("y", relay.optString("y")).toString())
            .put("box", box).put("at", at)) as? String ?: return
        val body = JSONObject().put("box", box).put("key", JSONObject().put("x", x).put("y", y)).put("at", at).put("proof", proof)
        val opened = http("${lim.url}/open", "POST", mapOf("Content-Type" to "application/json"), body.toString().toByteArray(Charsets.UTF_8))
        if (opened.status != 200) {
            // A proof the relay no longer takes may mean its key changed: fetch it anew next time.
            if (opened.status == 403) relayKey = null
            Log.i(TAG, "relay mailbox open source=$source status=${opened.status}")
            return
        }
        val answer = JSONObject(String(opened.body, Charsets.UTF_8))
        val parcels = answer.optJSONArray("parcels") ?: return
        if (parcels.length() == 0) return
        val auth = mapOf("Authorization" to "Bearer ${answer.getString("token")}")
        var filed = 0
        var left = 0
        for (i in 0 until parcels.length()) {
            val id = parcels.optJSONObject(i)?.optString("id")?.ifEmpty { null } ?: continue
            val url = "${lim.url}/parcel/$id"
            val got = runCatching { http(url, "GET", auth, null) }.getOrNull()
            if (got == null || got.status != 200) { left++; continue }
            val checked = ask("take", JSONObject().put("my", opening).put("me", mine)
                .put("sealed", Base64.encodeToString(got.body, Base64.NO_WRAP)).put("parcel", id)) as? JSONObject
            val packet = checked?.optJSONObject("packet")
            val from = checked?.optString("from").orEmpty()
            if (packet == null || from.isEmpty()) {
                // Not for this device, or not the sender's: it never will be — off the relay.
                Log.i(TAG, "relay mailbox dropped ${checked?.optString("drop") ?: "check"}")
                runCatching { http(url, "DELETE", auth, null) }
                continue
            }
            // 6682bj: a request comes from no contact, so it has no pair room to be filed for.
            val request = packet.getString("tag") == REQUEST_TAG
            val room = if (request) null else core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", from)) as? String
            val ok = if (request) runCatching { requestSink?.invoke(from, packet.getString("payload")) == true }.getOrDefault(false) else room != null && runCatching { sink?.invoke(room, packet.getString("tag"), packet.getString("payload")) == true }.getOrDefault(false)
            if (ok) {
                filed++
                runCatching { http(url, "DELETE", auth, null) }
            } else left++
        }
        Log.i(TAG, "relay mailbox taken source=$source filed=$filed left=$left")
    }

    // ── lay ──────────────────────────────────────────────────────────────────

    /**
     * Lays one sealed send for [peer] on the relay; [item] is the Nest mail's
     * item, signed already for that device, [receipts] what the message's
     * receipt clears in the queue. Never throws; the queue goes on as before
     * whatever happens. Runs on this class's thread.
     */
    fun lay(peer: String, mailId: String, item: JSONObject, receipts: List<String>) {
        runner.execute {
            runCatching { parcelOf(peer, mailId, item, receipts, null, null) }
                .onFailure { log(peer, "error ${it::class.simpleName}") }
                .getOrNull()?.let(::layAndKeep)
        }
    }

    /**
     * 6682bp: a send of another queue than the messages' — the answer to a
     * contact request out of a house. [jwk] is the peer's identity key; the
     * mail id is the core's `requestId` over [key], [item] builds the signed
     * item for it. [still] is asked before it is laid again this run; nothing
     * is kept across a restart, its queue lays it anew.
     */
    fun layRequest(peer: String, jwk: JSONObject, key: String, item: (id: String) -> JSONObject?, still: () -> Boolean) {
        runner.execute {
            runCatching {
                val seal = sealOf(peer, jwk)
                val id = openingKey()?.let { ask("requestId", JSONObject().put("my", it).put("target", seal.toString()).put("key", key)) } as? String
                id?.let { mail -> item(mail)?.let { parcelOf(peer, mail, it, emptyList(), jwk, still) } }
            }
                .onFailure { log(peer, "error ${it::class.simpleName}") }
                .getOrNull()?.let(::layAndKeep)
        }
    }

    /** The key [peer] opens with: the certified seal key, else [identity] itself. */
    private fun sealOf(peer: String, identity: JSONObject): JSONObject =
        (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "sealing").put("device", peer).put("identity", identity.toString())).orNull() as? String)
            ?.let(::JSONObject) ?: identity

    /** One sealed parcel on its way; [tries] = how often its deposit failed. On [runner]'s thread only. */
    private class Parcel(val peer: String, val box: String, val id: String, val receipts: List<String>, val at: Long, val sealed: ByteArray, val tries: Int = 0, val still: (() -> Boolean)? = null) {
        val key = "$PARCEL$box|$id"
        fun failedOnce() = Parcel(peer, box, id, receipts, at, sealed, tries + 1, still)
    }

    /** Waiting for their next try, by [Parcel.key]. */
    private val failed = LinkedHashMap<String, Parcel>()
    /** What lies in the media store, oldest first: key → bytes. */
    private val held = LinkedHashMap<String, Long>()
    private var heldRead = false

    /** The send sealed to [peer]'s sealing key; null (said in the log) when there is nothing to lay. */
    private fun parcelOf(peer: String, mailId: String, item: JSONObject, receipts: List<String>, handed: JSONObject?, still: (() -> Boolean)?): Parcel? {
        val say = { why: String -> log(peer, why); null }
        val lim = limits() ?: return say("error")
        val identity = handed ?: (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", peer)).orNull() as? String)
            ?.let(::JSONObject) ?: return say("no-key")
        val seal = sealOf(peer, identity)
        val x = seal.optString("x").ifEmpty { return say("no-key") }
        val y = seal.optString("y").ifEmpty { return say("no-key") }
        val box = ask("box", JSONObject().put("x", x).put("y", y)) as? String ?: return say("error")
        val id = ask("parcelId", JSONObject().put("mailId", mailId)) as? String ?: return say("error")
        if ("$box|$id" in laid) return say("again")
        failed["$PARCEL$box|$id"]?.let { return it } // sealed once already
        val sealed = (act("parcel", JSONObject().put("deviceId", peer).put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", x).put("y", y).toString())
            .put("item", item.toString())) as? String)?.let { Base64.decode(it, Base64.DEFAULT) }
        if (sealed == null || sealed.size > lim.parcelMax) return say("too-large")
        return Parcel(peer, box, id, receipts, System.currentTimeMillis(), sealed, still = still)
    }

    private fun layAndKeep(p: Parcel) {
        runCatching { keepOnDevice(p) }.onFailure { Log.w(TAG, "relay mailbox deposit not kept: ${it::class.simpleName}") }
        val result = runCatching { layOne(p) }.getOrElse { "error ${it::class.simpleName}" }
        log(p.peer, result)
        if (result.startsWith("error") || result.startsWith("later")) keepForRetry(p.failedOnce()) else forget(p.key)
    }

    private fun keepForRetry(p: Parcel) {
        val lim = runCatching { limits() }.getOrNull() ?: return
        if (lim.retryMs.isEmpty()) return
        failed.remove(p.key) // back in at the end: the oldest goes first when it gets too much
        failed[p.key] = p
        // Too many or too large together: the oldest goes (its send stays in the queue).
        while (failed.isNotEmpty() && (failed.size > lim.retryMax || failed.values.sumOf { it.sealed.size.toLong() } > lim.retryBytes)) {
            forget(failed.keys.first())
        }
        val wait = lim.retryMs[minOf(p.tries, lim.retryMs.size) - 1]
        runner.schedule(Runnable {
            if (failed[p.key] !== p) return@Runnable
            if (waits(p) == false) forget(p.key) else layAndKeep(p)
        }, wait, TimeUnit.MILLISECONDS)
    }

    private fun layOne(p: Parcel): String {
        val lim = limits() ?: return "error"
        val url = "${lim.url}/box/${p.box}/${p.id}"
        if (runCatching { http(url, "HEAD", emptyMap(), null).status }.getOrNull() == 200) {
            laid.add("${p.box}|${p.id}")
            return "again"
        }
        val r = http(url, "PUT", mapOf("Content-Type" to "application/octet-stream"), p.sealed)
        val verdict = ask("verdict", JSONObject().put("status", r.status)) as? String ?: "refused"
        if (verdict == "stored" || verdict == "again") laid.add("${p.box}|${p.id}")
        return if (verdict == "refused" || verdict == "later") "$verdict status=${r.status}" else "$verdict bytes=${p.sealed.size}"
    }

    // ── kept across a restart ────────────────────────────────────────────────

    /** Whether the parcel's message is still an order of the queue; null = not known now. */
    private fun waits(p: Parcel): Boolean? = p.still?.let { runCatching(it).getOrNull() } ?: runCatching {
        queued?.invoke(p.peer)?.let { orders ->
            ask("waits", JSONObject().put("ids", JSONArray(p.receipts)).put("orders", JSONArray(orders))) as? Boolean
        }
    }.getOrNull()

    /** Written before the first request, so that an app that ends in the middle of it loses nothing. */
    private fun keepOnDevice(p: Parcel) {
        if (p.receipts.isEmpty() || p.key in held) return
        val step = core.mediaWindow().toInt()
        val windows = (p.sealed.size + step - 1) / step
        try {
            for (i in 0 until windows) core.mediaPutWindow(p.key, i.toUInt(), p.sealed.copyOfRange(i * step, minOf((i + 1) * step, p.sealed.size)))
            val meta = JSONObject().put("size", p.sealed.size).put("windows", windows)
                .put("peer", p.peer).put("receipts", JSONArray(p.receipts)).put("at", p.at)
            check(core.mediaSeal(p.key, meta.toString())) { "parcel not whole" }
        } catch (e: Exception) {
            runCatching { core.mediaDrop(p.key) } // a full disk: no half parcel stays
            throw e
        }
        held[p.key] = p.sealed.size.toLong()
        trimHeld()
    }

    private fun trimHeld() {
        val lim = limits() ?: return
        while (held.isNotEmpty() && (held.size > lim.retryMax || held.values.sum() > lim.retryBytes)) forget(held.keys.first())
    }

    private fun forget(key: String) {
        failed.remove(key)
        if (held.remove(key) != null) runCatching { core.mediaDrop(key) }.onFailure { Log.w(TAG, "relay parcel not dropped: ${it::class.simpleName}") }
    }

    /** What an earlier run could not lay, once per start: laid while its message still waits, else dropped. */
    fun layHeld() {
        runner.execute {
            if (heldRead) return@execute
            heldRead = true
            runCatching { readHeld() }.onFailure { Log.w(TAG, "relay parcels from before not read: ${it::class.simpleName}") }
        }
    }

    private fun readHeld() {
        val lim = limits() ?: return
        val now = System.currentTimeMillis()
        val metas = core.mediaIds().filter { it.startsWith(PARCEL) && it !in held }
            .mapNotNull { key -> core.mediaMeta(key)?.let { key to JSONObject(it) } }
            .sortedBy { it.second.optLong("at") }
        for ((key, m) in metas) held[key] = m.optLong("size")
        for ((key, m) in metas) if (now - m.optLong("at") >= lim.keepMs) forget(key)
        trimHeld()
        for ((key, m) in metas) if (key in held) layFromBefore(key, m, 1)
    }

    /** The queue could not be asked: again a little later, a few times; the parcel stays for the next start. */
    private fun layFromBefore(key: String, m: JSONObject, turn: Int) {
        if (key !in held || key in failed) return
        val parts = key.removePrefix(PARCEL).split('|')
        val receipts = m.optJSONArray("receipts")?.let { a -> List(a.length()) { a.optString(it) } }.orEmpty()
        val sealed = runCatching {
            val whole = java.io.ByteArrayOutputStream()
            for (i in 0 until m.getInt("windows")) whole.write(checkNotNull(core.mediaReadWindow(key, i.toUInt())))
            whole.toByteArray()
        }.getOrNull()
        if (parts.size != 2 || sealed == null) return forget(key)
        val p = Parcel(m.optString("peer"), parts[0], parts[1], receipts, m.optLong("at"), sealed)
        when (waits(p)) {
            true -> layAndKeep(p)
            false -> { log(p.peer, "gone, its message no longer waits"); forget(key) }
            null -> if (turn < 4) runner.schedule(Runnable { layFromBefore(key, m, turn + 1) }, 30, TimeUnit.SECONDS)
        }
    }

    private fun log(peer: String, result: String) = Log.i(TAG, "relay mailbox deposit to=${short(peer)} result=$result").let { }

    // ── the wire and the core ────────────────────────────────────────────────

    private class Answer(val status: Int, val body: ByteArray)

    private fun http(url: String, method: String, headers: Map<String, String>, body: ByteArray?): Answer {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = TIMEOUT_MS
            c.readTimeout = TIMEOUT_MS
            c.instanceFollowRedirects = false
            c.useCaches = false
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            if (body != null) {
                c.doOutput = true
                c.setFixedLengthStreamingMode(body.size)
                c.outputStream.use { it.write(body) }
            }
            val status = c.responseCode
            val stream = if (status >= 400) c.errorStream else if (method == "HEAD") null else c.inputStream
            return Answer(status, stream?.use { it.readBytes() } ?: ByteArray(0))
        } finally {
            c.disconnect()
        }
    }

    private fun ask(q: String, args: JSONObject): Any? = core.ask(CARD_CLOUD, "relayMailbox", args.put("q", q))?.orNull()

    private fun act(op: String, args: JSONObject): Any? =
        JSONTokener(core.act(CARD_CLOUD, JSONObject().put("relayMailbox", args.put("op", op)).toString())).nextValue()?.orNull()

    private companion object {
        const val TAG = "RelayMailbox"
        const val TIMEOUT_MS = 20_000
        /** The web's `MAILED_REQUEST_TAG`. */
        const val REQUEST_TAG = "contact_request"
        /** The media ids of the parcels in the media store. */
        const val PARCEL = "relay-parcel|"

        fun short(id: String): String = id.replace(Regex("^AC-", RegexOption.IGNORE_CASE), "").replace("-", "").uppercase().take(6)
    }
}
