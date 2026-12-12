package eu.aregoland.app.nest

import android.util.Log
import eu.aregoland.app.account.KeyMath
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.NestKeys
import eu.aregoland.core.NestOpened
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom

/**
 * The request to the account's OWN Nest (card 10 „Nest — signing in", cover
 * 6256, part 6256e) — the web's `nestFetch` (`nest-auth.ts`) with its piece
 * seal, for native callers (6147di takes mail from it, 6147dh carries for it).
 *
 * Every request is signed (`Authorization: Nest-Sig …` and `X-Nest-Sig2`, card
 * 10 `nestAuth` `signature`/`signature2`, the clock offset there too) and goes
 * inside ONE sealed envelope, `POST /nest/sealed`: v2 to the Nest's own key
 * when its open health names one that certifies itself and is the Nest the
 * account's address list binds to that address (`aregoland_nest_endpoints`),
 * else v1 under the key from the account token ([NestKeys]). A piece route
 * ([Piece]) seals its body with the account's byte key — plain inside a v2
 * envelope to a Nest that says `plain: 1` — and opens the answer the same way.
 * A Nest that reached nothing is held back (card 10 `nestAuth` `held`,
 * 30 s doubling to 15 min); `force` asks anyway. A 401 with `X-Nest-Time`
 * signs once more with the corrected clock; a dead keep-alive line is tried
 * once more unless the health call reached nothing either.
 *
 * Not here (the web has them): the way over the Nest's internet address and
 * over the direct line when the address is out of reach (6264p, 4220ax), the
 * secret hand-over after a 401 `unauthorized` (2949f), a guest place's own
 * health (6116ap). Blocking calls — never on the main thread.
 */
class OwnNest(private val core: AppCore) {

    /** One own Nest address (`aregoland_nest_endpoints`, guests' places left out). */
    data class Endpoint(val url: String, val deviceId: String?)

    /** A piece route: the body sealed with the byte key; `answer` opens a 2xx answer too. */
    data class Piece(val answer: Boolean = false)

    /** An answer of the Nest (the inner request's, when sealed). Header names in lower case. */
    class Answer(val status: Int, val headers: Map<String, String>, val body: ByteArray) {
        val ok: Boolean get() = status in 200..299
        fun header(name: String): String? = headers[name.lowercase()]
        fun text(): String = String(body, Charsets.UTF_8)
    }

    /** The Nest waits out its backoff — no request went (`NestUnreachableError`). */
    class Unreachable(val origin: String, val retryAt: Long) : IOException("nest unreachable")

    /** A sealed answer that did not open, or answers another request (`NestSealedAnswerError`). */
    class SealedAnswerUnreadable : IOException("nest sealed answer unreadable")

    private class PieceCall(val raw: ByteArray?, var plainWay: Boolean = false)

    private val random = SecureRandom()
    /** When each origin was last asked for its v2 key (at most every 10 minutes). */
    private val seal2Asked = HashMap<String, Long>()

    /** The own Nest addresses, in the stored order. */
    fun endpoints(): List<Endpoint> {
        val arr = runCatching { JSONArray(core.local(ENDPOINTS_KEY) ?: "[]") }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val e = arr.optJSONObject(i) ?: return@mapNotNull null
            val url = e.opt("url") as? String ?: return@mapNotNull null
            if (e.optBoolean("guest")) null else Endpoint(url, (e.opt("deviceId") as? String)?.ifEmpty { null })
        }
    }

    /** The account's Nest material (`deriveNestByteMaterial`); null before the account has its anchor and secret. */
    fun keys(): NestKeys? {
        val anchor = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "eudiHash")) as? String
        val secret = core.ask(CARD_ACCOUNT, "secret", JSONObject().put("q", "current")) as? String
        if (anchor.isNullOrEmpty() || secret.isNullOrEmpty()) return null
        return runCatching { NestKeys(anchor, secret) }.getOrNull()
    }

    /** Is this Nest (any URL on it) in its backoff right now? */
    fun unreachable(url: String): Boolean =
        runCatching { auth(JSONObject().put("q", "isUnreachable").put("origin", originOf(url)).put("now", now())) == true }.getOrDefault(false)

    /** Back online: every Nest gets asked again at once. */
    fun resetReachability() {
        runCatching { authAct(JSONObject().put("op", "reset")) }
    }

    /**
     * `nestFetch(url, init, authToken, {force, piece})`: the request to the own
     * Nest at `url` (its base plus path and query). Throws [Unreachable] while
     * the Nest is held back, [SealedAnswerUnreadable], or the [IOException] of
     * a request that reached nothing.
     */
    fun fetch(
        url: String,
        keys: NestKeys,
        method: String = "GET",
        headers: Map<String, String> = emptyMap(),
        body: ByteArray? = null,
        piece: Piece? = null,
        force: Boolean = false,
        timeoutMs: Int = DEFAULT_TIMEOUT_MS,
    ): Answer {
        val call = if (piece != null) PieceCall(body) else null
        val sent = if (piece != null && body != null) keys.sealPiece(body) else body
        val res = fetchWay(url, keys, method.uppercase(), headers, sent, force, call, timeoutMs)
        if (piece == null || !piece.answer || !res.ok || call?.plainWay == true) return res
        val plain = keys.openPiece(res.body) ?: return Answer(502, mapOf("x-nest-piece" to "unopened"), ByteArray(0))
        return Answer(res.status, res.headers, plain)
    }

    private fun fetchWay(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, force: Boolean, call: PieceCall?, timeoutMs: Int): Answer {
        val origin = originOf(url)
        val retryAt = auth(JSONObject().put("q", "held").put("origin", origin).put("now", now()).put("force", force), act = true)
        if (retryAt is Number) throw Unreachable(origin, retryAt.toLong())
        try {
            val res = signedFetch(url, keys, method, headers, body, call, timeoutMs)
            log(authAct(JSONObject().put("op", "reachable").put("origin", origin).put("now", now())))
            return res
        } catch (e: IOException) {
            if (e !is SealedAnswerUnreadable) log(authAct(JSONObject().put("op", "unreachable").put("origin", origin).put("now", now())))
            throw e
        }
    }

    private fun signedFetch(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, call: PieceCall?, timeoutMs: Int): Answer {
        val origin = originOf(url)
        val healthDown = probe(origin)
        val sealed = auth(JSONObject().put("q", "seals").put("origin", origin).put("now", now())) == true
        val once = {
            val authorization = signature(keys, method, url)
            if (sealed) sealedFetch(url, keys, method, headers, body, authorization, call, timeoutMs)
            else http(url, method, headers + mapOf("authorization" to authorization) + sig2Header(keys, method, url), body, timeoutMs)
        }
        var res = try {
            once()
        } catch (e: IOException) {
            if (e is SealedAnswerUnreadable || flow("retry", JSONObject().put("aborted", false).put("healthDown", healthDown)) != true) throw e
            once() // a dead keep-alive line after the Nest restarted
        }
        if (res.status == 401) {
            val skew = authAct(JSONObject().put("op", "clockSkew").put("origin", origin).put("nestTime", res.header("x-nest-time") ?: JSONObject.NULL).put("now", now()))
            if (skew == true) res = once()
        }
        return res
    }

    /** `probeSigns`: the open health once while the core asks for it; answers whether it reached nothing. */
    private fun probe(origin: String): Boolean {
        if (auth(JSONObject().put("q", "plan").put("origin", origin).put("now", now())) == "signs") return false
        var outcome: String
        var text: String? = null
        try {
            val h = http("$origin/nest/health", "GET", emptyMap(), null, healthMs())
            outcome = if (h.ok) "ok" else "notOk"
            if (h.ok) text = h.text()
        } catch (_: IOException) {
            outcome = "unreachable"
        }
        val out = authAct(JSONObject().put("op", "health").put("origin", origin).put("now", now()).put("outcome", outcome).put("body", text ?: JSONObject.NULL)) as? JSONObject
        return out?.optBoolean("healthDown") ?: false
    }

    private fun signature(keys: NestKeys, method: String, url: String): String {
        val u = URL(url)
        return auth(JSONObject().put("q", "signature").put("origin", originOf(url)).put("token", keys.authToken()).put("method", method).put("target", target(u)).put("now", now())) as String
    }

    private fun sig2Header(keys: NestKeys, method: String, url: String): Map<String, String> {
        val sig2 = runCatching {
            auth(JSONObject().put("q", "signature2").put("origin", originOf(url)).put("token", keys.authToken()).put("method", method).put("target", target(URL(url))).put("now", now())) as? String
        }.getOrNull()
        return if (sig2.isNullOrEmpty()) emptyMap() else mapOf("x-nest-sig2" to sig2)
    }

    /** `sealedFetch`: the request inside the envelope — v2 to the Nest's key when known, else v1. */
    private fun sealedFetch(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, authorization: String, call: PieceCall?, timeoutMs: Int): Answer {
        val origin = originOf(url)
        val id = ByteArray(12).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val inner = JSONObject()
        headers.forEach { (k, v) -> inner.put(k.lowercase(), v) }
        inner.put("authorization", authorization)
        sig2Header(keys, method, url).forEach { (k, v) -> inner.put(k, v) }
        fun head(v: Int, plain: Boolean) = JSONObject().put("v", v).apply { if (plain) put("plain", 1) }
            .put("id", id).put("method", method).put("path", target(URL(url))).put("headers", inner)
        val bytes = body ?: ByteArray(0)
        val post = { envelope: ByteArray -> http("$origin/nest/sealed", "POST", mapOf("content-type" to "application/octet-stream"), envelope, timeoutMs) }

        var opened: NestOpened? = null
        call?.plainWay = false
        val nest2 = seal2(origin)
        if (nest2 != null) {
            val plainWay = call != null && nest2.optInt("plain") == 1
            val v2 = keys.sealV2(nest2.getString("deviceId"), nest2.getString("x"), nest2.getString("y"), head(2, plainWay).toString(), if (plainWay) call?.raw ?: ByteArray(0) else bytes)
            val res = post(v2.sealed)
            if (res.status == 401) {
                forgetSeal2(origin)
            } else {
                if (plainWay) call?.plainWay = true
                if (res.status != 200) return res
                opened = v2.answer.open(res.body) ?: throw SealedAnswerUnreadable()
            }
        }
        if (opened == null) {
            val res = post(keys.sealV1(head(1, false).toString(), bytes))
            if (res.status != 200) return res
            opened = keys.openV1(res.body) ?: throw SealedAnswerUnreadable()
            if (flow("envelopeHead", JSONObject().put("head", opened.head)) != true) throw SealedAnswerUnreadable()
        }
        return answerOf(opened, id)
    }

    /** `answerResponse`: the opened answer as the inner request's — the core checks id and status. */
    private fun answerOf(opened: NestOpened, id: String): Answer {
        val head = runCatching { JSONObject(opened.head) }.getOrNull() ?: throw SealedAnswerUnreadable()
        val a = JSONObject(flow("sealedAnswer", JSONObject().put("headId", fj(head.opt("id"))).put("id", id).put("status", fj(head.opt("status")))) as String)
        if (!a.optBoolean("ok")) throw SealedAnswerUnreadable()
        val pairs = JSONArray(flow("answerHeaders", JSONObject().put("h", fj(head.opt("headers")))) as String)
        val out = LinkedHashMap<String, String>()
        for (i in 0 until pairs.length()) pairs.optJSONArray(i)?.let { out[it.optString(0).lowercase()] = it.optString(1) }
        return Answer(a.getInt("status"), out, if (a.optBoolean("noBody")) ByteArray(0) else opened.body)
    }

    // ── 6116aj: the Nest's own key (v2) ─────────────────────────────────────

    /** The checked v2 key of this address, asking the open health at most every 10 minutes while none is known. */
    private fun seal2(origin: String): JSONObject? {
        val known = storedSeal2().optJSONObject(origin)
        if (known != null && known.optInt("plain") == 1) return known
        val ep = endpoints().firstOrNull { runCatching { originOf(it.url) }.getOrNull() == origin }
        val nestId = ep?.deviceId ?: return known
        synchronized(seal2Asked) {
            if (now() - (seal2Asked[origin] ?: 0L) < SEAL2_ASK_MS) return known
            seal2Asked[origin] = now()
        }
        val health = try {
            http("$origin/nest/health", "GET", emptyMap(), null, healthMs()).takeIf { it.ok }?.text()
        } catch (_: IOException) {
            null
        } ?: return known
        val s = runCatching { JSONObject(health).optJSONObject("seal2") }.getOrNull() ?: return known
        val deviceId = s.opt("deviceId") as? String ?: return known
        val x = s.opt("x") as? String ?: return known
        val y = s.opt("y") as? String ?: return known
        // The id certifies the key, and it is the Nest this account bound to the address.
        val derived = runCatching { KeyMath.deviceId(KeyMath.unb64(x), KeyMath.unb64(y)) }.getOrNull() ?: return known
        val certifies = core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "selfCertifies").put("derived", derived).put("claimed", deviceId)) == true
        val ours = core.ask(CARD_CLOUD, "nestCarry", JSONObject().put("q", "sameDevice").put("a", fj(deviceId)).put("b", fj(nestId))) == true
        if (!certifies || !ours) return known
        val k = JSONObject().put("deviceId", deviceId).put("x", x).put("y", y)
        if (s.optInt("plain") == 1) k.put("plain", 1)
        keepSeal2(origin, k)
        return k
    }

    private fun forgetSeal2(origin: String) {
        keepSeal2(origin, null)
        synchronized(seal2Asked) { seal2Asked[origin] = now() }
    }

    private fun storedSeal2(): JSONObject =
        runCatching { JSONObject(core.ownNestKept(SEAL2_KEY) ?: "{}") }.getOrNull() ?: JSONObject()

    private fun keepSeal2(origin: String, k: JSONObject?) {
        val all = storedSeal2()
        if (k != null) all.put(origin, k) else all.remove(origin)
        runCatching { core.ownNestKeep(SEAL2_KEY, all.toString()) }
    }

    // ── the wire ─────────────────────────────────────────────────────────────

    private fun http(url: String, method: String, headers: Map<String, String>, body: ByteArray?, timeoutMs: Int): Answer {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = timeoutMs
            c.readTimeout = timeoutMs
            c.instanceFollowRedirects = false
            c.useCaches = false
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            if (body != null && method != "GET") {
                c.doOutput = true
                c.setFixedLengthStreamingMode(body.size)
                c.outputStream.use { it.write(body) }
            }
            val status = c.responseCode
            val stream = if (status >= 400) c.errorStream else c.inputStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            val out = LinkedHashMap<String, String>()
            c.headerFields.forEach { (k, v) -> if (k != null && !v.isNullOrEmpty()) out[k.lowercase()] = v.joinToString(", ") }
            return Answer(status, out, bytes)
        } finally {
            c.disconnect()
        }
    }

    // ── the core ─────────────────────────────────────────────────────────────

    private fun auth(q: JSONObject, act: Boolean = false): Any? =
        if (act) authAct(q) else core.ask(CARD_CLOUD, "nestAuth", q)?.orNull()

    private fun authAct(a: JSONObject): Any? =
        JSONTokener(core.act(CARD_CLOUD, JSONObject().put("nestAuth", a).toString())).nextValue()?.orNull()

    private fun flow(q: String, args: JSONObject): Any? = core.ask(CARD_CLOUD, "nestAuthFlow", args.put("q", q))?.orNull()

    private fun healthMs(): Int = runCatching { JSONObject(flow("limits", JSONObject()) as String).getInt("healthMs") }.getOrDefault(10_000)

    /** The core's diagnostics line (`{event, detail}`), logged. */
    private fun log(d: Any?) {
        val o = d as? JSONObject ?: return
        Log.i(TAG, "${o.optString("event")} ${o.optString("detail")}")
    }

    companion object {
        private const val TAG = "aregoland-nest"
        const val ENDPOINTS_KEY = "aregoland_nest_endpoints"
        const val SEAL2_KEY = "aregoland_nest_seal2"
        const val DEFAULT_TIMEOUT_MS = 15_000
        private const val SEAL2_ASK_MS = 10 * 60 * 1000L

        private fun now(): Long = System.currentTimeMillis()

        /** `new URL(url).origin`. */
        fun originOf(url: String): String {
            val u = URL(url)
            val port = if (u.port == -1 || u.port == u.defaultPort) "" else ":${u.port}"
            return "${u.protocol}://${u.host}$port"
        }

        /** The request target: path plus `?query`. */
        private fun target(u: URL): String = (u.path.ifEmpty { "/" }) + (u.query?.let { "?$it" } ?: "")

        /** `JSON.stringify(v ?? null)`. */
        internal fun fj(v: Any?): String = when (v) {
            null, JSONObject.NULL -> "null"
            is String -> JSONObject.quote(v)
            else -> v.toString()
        }
    }
}
