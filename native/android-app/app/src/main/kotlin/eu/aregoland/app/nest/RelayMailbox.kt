package eu.aregoland.app.nest

import android.util.Base64
import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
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
 * or found the service busy (`later`) is kept in memory and goes again after
 * the core's `retryMs` ([keepForRetry], 6826): the queue resends only over a
 * standing line, so nothing else would lay it while the recipient is away.
 *
 * TAKE ([takeOnOpen], when the app comes to the front, at most every
 * `openGapMs`): POST /open with the proof, each parcel fetched, checked and
 * filed through the line's intake for the pair room to its author ([sink],
 * `LineInbox.fromNest` — the same checks and de-duplication by message id as
 * a line frame). Filed, or never going to hold → DELETE; not filed → it stays
 * for the next pickup (the relay drops it after 7 days).
 *
 * TLS: the system's trust over HTTPS (network_security_config forbids clear
 * text to aregoland.eu). The core pins only the app server; the parcel is
 * sealed end to end and the box blinded, so the relay host learns nothing
 * from a man in the middle that it does not see itself.
 *
 * Nothing is stored: what was laid this run is remembered in memory only.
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

    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "relay-mailbox").apply { isDaemon = true } }
    private val laid = ConcurrentHashMap.newKeySet<String>()
    @Volatile private var lastOpenTake = 0L
    @Volatile private var relayKey: JSONObject? = null

    private class Limits(val url: String, val parcelMax: Double, val openGapMs: Long, val retryMs: List<Long>, val retryMax: Int, val retryBytes: Long)

    private fun limits(): Limits? = (ask("limits", JSONObject()) as? JSONObject)?.let {
        Limits(it.getString("url"), it.getDouble("parcelMax"), it.getDouble("openGapMs").toLong(),
            it.optJSONArray("retryMs")?.let { a -> List(a.length()) { i -> a.getDouble(i).toLong() } }.orEmpty(),
            it.optDouble("retryMax", 0.0).toInt(), it.optDouble("retryBytes", 0.0).toLong())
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
            val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", from)) as? String
            val ok = room != null && runCatching { sink?.invoke(room, packet.getString("tag"), packet.getString("payload")) == true }.getOrDefault(false)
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
     * item, signed already for that device. Never throws; the queue goes on
     * as before whatever happens. Runs on this class's thread.
     */
    fun lay(peer: String, mailId: String, item: JSONObject) {
        runner.execute { layAndKeep(Failed(peer, mailId, item, 0)) }
    }

    /** A deposit that failed [tries] times; on [runner]'s thread only. */
    private class Failed(val peer: String, val mailId: String, val item: JSONObject, val tries: Int) {
        val key = "$peer|$mailId"
        val bytes = item.optString("inner").length.toLong()
    }

    private val failed = LinkedHashMap<String, Failed>()

    private fun layAndKeep(f: Failed) {
        val result = runCatching { layOne(f.peer, f.mailId, f.item) }.getOrElse { "error ${it::class.simpleName}" }
        Log.i(TAG, "relay mailbox deposit to=${short(f.peer)} result=$result")
        failed.remove(f.key)
        if (result.startsWith("error") || result.startsWith("later")) keepForRetry(f)
    }

    private fun keepForRetry(f: Failed) {
        val lim = runCatching { limits() }.getOrNull() ?: return
        if (lim.retryMs.isEmpty()) return
        val next = Failed(f.peer, f.mailId, f.item, f.tries + 1)
        failed[next.key] = next
        // Too many or too large together: the oldest goes (its send stays in the queue).
        while (failed.isNotEmpty() && (failed.size > lim.retryMax || failed.values.sumOf { it.bytes } > lim.retryBytes)) {
            failed.remove(failed.keys.first())
        }
        val wait = lim.retryMs[minOf(next.tries, lim.retryMs.size) - 1]
        runner.schedule(Runnable { if (failed[next.key] === next) layAndKeep(next) }, wait, TimeUnit.MILLISECONDS)
    }

    private fun layOne(peer: String, mailId: String, item: JSONObject): String {
        val lim = limits() ?: return "error"
        val identity = (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", peer)).orNull() as? String)
            ?.let(::JSONObject) ?: return "no-key"
        val seal = (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "sealing").put("device", peer).put("identity", identity.toString())).orNull() as? String)
            ?.let(::JSONObject) ?: identity
        val x = seal.optString("x").ifEmpty { return "no-key" }
        val y = seal.optString("y").ifEmpty { return "no-key" }
        val box = ask("box", JSONObject().put("x", x).put("y", y)) as? String ?: return "error"
        val id = ask("parcelId", JSONObject().put("mailId", mailId)) as? String ?: return "error"
        val url = "${lim.url}/box/$box/$id"
        if (!laid.add("$box|$id")) return "again"
        try {
            if (runCatching { http(url, "HEAD", emptyMap(), null).status }.getOrNull() == 200) return "again"
            val sealed = (act("parcel", JSONObject().put("deviceId", peer).put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", x).put("y", y).toString())
                .put("item", item.toString())) as? String)?.let { Base64.decode(it, Base64.DEFAULT) }
            if (sealed == null || sealed.size > lim.parcelMax) {
                laid.remove("$box|$id")
                return "too-large"
            }
            val r = http(url, "PUT", mapOf("Content-Type" to "application/octet-stream"), sealed)
            val verdict = ask("verdict", JSONObject().put("status", r.status)) as? String ?: "refused"
            if (verdict != "stored" && verdict != "again") laid.remove("$box|$id")
            return if (verdict == "refused" || verdict == "later") "$verdict status=${r.status}" else "$verdict bytes=${sealed.size}"
        } catch (e: Exception) {
            laid.remove("$box|$id")
            throw e
        }
    }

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

        fun short(id: String): String = id.replace(Regex("^AC-", RegexOption.IGNORE_CASE), "").replace("-", "").uppercase().take(6)
    }
}
