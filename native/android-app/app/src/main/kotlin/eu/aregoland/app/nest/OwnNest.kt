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
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * The request to the account's OWN Nest (card 10 „Nest — signing in", cover
 * 6256, part 6256e) — the web's `nestFetch` (`nest-auth.ts`) with its piece
 * seal, for native callers (6147di takes mail from it, 6147dh carries for it).
 *
 * Every request is signed with `X-Nest-Sig2` alone (card 10 `nestAuth`
 * `signature2`, the clock offset there too) and goes inside ONE sealed
 * envelope v2, `POST /nest/sealed`, to the Nest's own key when its open health
 * names one that certifies itself and is the Nest the account's address list
 * binds to that address (`aregoland_nest_endpoints`). 6116cp: the envelope v1
 * under the account token, the `Authorization: Nest-Sig` line and the byte
 * key's body layer are gone (Nest 1.96 keeps none of that, rule draft 831);
 * without a known key the request does not go (503 `x-nest-seal2: unknown`).
 * A route that once had the byte-key layer (`plain`) goes with `plain: 1`,
 * its body and answer plain inside the envelope.
 * A Nest that reached nothing is held back (card 10 `nestAuth` `held`,
 * 30 s doubling to 15 min); `force` asks anyway. A 401 with `X-Nest-Time`
 * signs once more with the corrected clock; a dead keep-alive line is tried
 * once more unless the health call reached nothing either.
 *
 * 6591b: when the address is held back, reaches nothing, or names no key of
 * ours (503 `x-nest-seal2: unknown`), the same request goes to the Nest's
 * internet address (`netUrl` of its list entry, 6264p) and then over its
 * direct line ([lineRoute], the own-device mesh `nbrtc:`, frames `nb2`/`nr`,
 * 4220ax/6116bg/6587) — the web's `nestFetchWay` order. 6775b: before both,
 * where the Nest was found in the home network ([NestHomeWay], al-nest.local).
 *
 * Not here (the web has them): the secret hand-over after a 401
 * `unauthorized` (2949f), a guest place's own health (6116ap). Blocking
 * calls — never on the main thread.
 */
class OwnNest(private val core: AppCore) {

    /** One own Nest address (`aregoland_nest_endpoints`, guests' places left out); `netUrl` = its internet address (6264p). */
    data class Endpoint(val url: String, val deviceId: String?, val netUrl: String? = null)

    /**
     * 6591b: the way over the direct line to an own Nest (`OwnNestLine`, the
     * web's `setNestLineRoute`). Each answers the Nest's status and bytes, or
     * null (no line to that Nest, no answer in time). Blocking.
     */
    interface LineRoute {
        /** The envelope v2 as `POST /nest/sealed` takes it — frame `nb2`. */
        fun sealed(nestId: String, envelope: ByteArray): Answer?
        /** `GET`/`POST /nest/rotate` plain — frame `nr` (Nest 1.94+). */
        fun rotate(nestId: String, method: String, body: String?, timeoutMs: Int): Answer?
        /** 7285: does the line to this Nest stand open right now? */
        fun open(nestId: String): Boolean
    }

    /** 6591b: set by `OwnNestLine` while it stands; null = no line way. */
    @Volatile var lineRoute: LineRoute? = null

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

    /** 6775b: the own Nest found in the home network under al-nest.local. */
    private val atHome = NestHomeWay(::flow) { base, ms ->
        try {
            http("$base/nest/health", "GET", emptyMap(), null, ms).takeIf { it.ok }?.text()
        } catch (_: IOException) {
            null
        }
    }

    private val random = SecureRandom()
    /**
     * 6775x (the web's `anothers`): stored addresses where another Nest answers,
     * with the time until which that stands without a new look. `al-nest.local`
     * is a different machine in every home. A new network forgets it.
     */
    private val anothers = ConcurrentHashMap<String, Long>()
    /** When each origin was last asked for its v2 key (at most every 10 minutes). */
    private val seal2Asked = HashMap<String, Long>()

    /**
     * 6591c (the web's 6280d `standIns`): the account's storage devices as the
     * server last listed them — each without an entry in the stored list gets
     * a stand-in address. Memory only, never written to the list: the list
     * travels to the sister devices as a whole, and a stand-in there would
     * replace a sister's real address.
     */
    @Volatile private var accountNests: List<String> = emptyList()

    /**
     * The own Nest addresses, in the stored order, then the stand-ins for the
     * account's Nests the list lacks (`getShownEndpoints`, 6590b).
     */
    fun endpoints(): List<Endpoint> {
        val arr = runCatching { JSONArray(core.local(ENDPOINTS_KEY) ?: "[]") }.getOrNull() ?: JSONArray()
        val known = HashSet<String>()
        val stored = (0 until arr.length()).mapNotNull { i ->
            val e = arr.optJSONObject(i) ?: return@mapNotNull null
            val url = e.opt("url") as? String ?: return@mapNotNull null
            val id = (e.opt("deviceId") as? String)?.ifEmpty { null }
            id?.let { known.add(idHex(it)) }
            if (e.optBoolean("guest")) null
            else Endpoint(url, id, (e.opt("netUrl") as? String)?.ifEmpty { null })
        }
        return stored + standIns(known, accountNests)
    }

    /** 6591c `noteAccountNests`: the account's storage devices from a list that names this device. */
    fun noteAccountNests(ids: List<String>) {
        val next = ids.distinct().sorted()
        if (next == accountNests) return
        accountNests = next
        Log.i(TAG, "nest stand-ins account=${next.size}")
    }

    /**
     * 6591b: is there a way to this Nest beside its address — an internet
     * address, where it was found at home (6775b), or a line route (`nestHasLineRoute`)? An address in its backoff
     * is then still worth a call: [fetch] goes the other ways.
     */
    fun hasOtherWay(url: String): Boolean {
        if (netUrlFor(url) != null) return true
        val origin = runCatching { originOf(url) }.getOrNull() ?: return false
        val nestId = endpointOf(origin)?.deviceId ?: return false
        return lineRoute != null || atHome.at(origin, nestId) != null
    }

    /** The account's Nest material (`deriveNestByteMaterial`); null before the account has its anchor and secret. */
    fun keys(): NestKeys? {
        val anchor = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "eudiHash")) as? String
        val secret = core.ask(CARD_ACCOUNT, "secret", JSONObject().put("q", "current")) as? String
        if (anchor.isNullOrEmpty() || secret.isNullOrEmpty()) return null
        return runCatching { NestKeys(anchor, secret) }.getOrNull()
    }

    /** 6591c: the body of the account's device list call (`identity-list`: `eudi_hash`, as `[name, value]` pairs); null before the account has its anchor. */
    fun listBody(): JSONArray? {
        val anchor = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "eudiHash")) as? String
        return if (anchor.isNullOrEmpty()) null else JSONArray().put(JSONArray().put("eudi_hash").put(anchor))
    }

    /** Is this Nest (any URL on it) in its backoff right now? */
    fun unreachable(url: String): Boolean =
        runCatching { auth(JSONObject().put("q", "isUnreachable").put("origin", originOf(url)).put("now", now())) == true }.getOrDefault(false)

    /** Back online: every Nest gets asked again at once. */
    fun resetReachability() {
        atHome.reset() // 6775b: what was found belongs to the old network
        anothers.clear()
        runCatching { authAct(JSONObject().put("op", "reset")) }
    }

    /**
     * `nestFetch(url, init, authToken, {force, plain})`: the request to the own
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
        plain: Boolean = false,
        force: Boolean = false,
        timeoutMs: Int = DEFAULT_TIMEOUT_MS,
    ): Answer = fetchWay(url, keys, method.uppercase(), headers, body, force, plain, timeoutMs)

    private fun fetchWay(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, force: Boolean, plain: Boolean, timeoutMs: Int): Answer {
        val origin = originOf(url)
        // 6615 (card 10 10.66): the 6264i form resolves nowhere — never asked at
        // the address; its internet address or its line, else unreachable.
        if (lineOnlyAddress(url)) {
            otherWays(url, keys, method, headers, body, force, plain, timeoutMs)?.let { return it }
            throw Unreachable(origin, now() + LINE_ONLY_RETRY_MS)
        }
        val retryAt = auth(JSONObject().put("q", "held").put("origin", origin).put("now", now()).put("force", force), act = true)
        if (retryAt is Number) {
            // 4220ax/6264p: its address is out of reach — its internet address, then its line.
            otherWays(url, keys, method, headers, body, force, plain, timeoutMs)?.let { return it }
            throw Unreachable(origin, retryAt.toLong())
        }
        // 7285: the line stands and the address says nothing — the request does not wait for it.
        if (!addressCarries(origin)) {
            log(authAct(JSONObject().put("op", "unreachable").put("origin", origin).put("now", now())))
            otherWays(url, keys, method, headers, body, force, plain, timeoutMs)?.let { return it }
            throw Unreachable(origin, now() + LINE_ONLY_RETRY_MS)
        }
        val res = try {
            signedFetch(url, keys, method, headers, body, plain, timeoutMs).also { addressAnsweredAt[origin] = now() }
        } catch (e: IOException) {
            if (e is SealedAnswerUnreadable) throw e
            log(authAct(JSONObject().put("op", "unreachable").put("origin", origin).put("now", now())))
            otherWays(url, keys, method, headers, body, force, plain, timeoutMs)?.let { return it }
            throw e
        }
        // 6587: no key known — nothing went; its internet address and its line may still carry it.
        if (keyUnknown(res)) {
            return otherWays(url, keys, method, headers, body, force, plain, timeoutMs, needKey = true) ?: res
        }
        log(authAct(JSONObject().put("op", "reachable").put("origin", origin).put("now", now())))
        return res
    }

    /** 7285: when each address last answered, and the look running at it. */
    private val addressAnsweredAt = ConcurrentHashMap<String, Long>()
    private val addressLooks = ConcurrentHashMap<String, CompletableFuture<Boolean>>()

    /**
     * 7285 (the web's `addressCarries`): is a request at this address worth its
     * wait? Away from home the home address answers nothing, and every request
     * waited its full time limit there while the line stood open. The open
     * health is asked first (one look for all callers); once it has been silent
     * for [ADDRESS_GRACE_MS] and the line is open, the answer is no. Without an
     * open line it waits as before. A late answer ends the backoff again.
     */
    private fun addressCarries(origin: String): Boolean {
        val route = lineRoute ?: return true
        val nestId = endpointOf(origin)?.deviceId ?: return true
        if (now() - (addressAnsweredAt[origin] ?: 0L) < ADDRESS_FRESH_MS) return true
        val fresh = CompletableFuture<Boolean>()
        val look = addressLooks.putIfAbsent(origin, fresh) ?: fresh.also {
            Thread({
                val carries = try {
                    http("$origin/nest/health", "GET", emptyMap(), null, healthMs())
                    addressAnsweredAt[origin] = now()
                    runCatching { log(authAct(JSONObject().put("op", "reachable").put("origin", origin).put("now", now()))) }
                    true
                } catch (_: Exception) {
                    false
                }
                addressLooks.remove(origin, fresh)
                fresh.complete(carries)
            }, "nest-address-look").start()
        }
        val since = now()
        while (true) {
            try {
                return look.get(ADDRESS_POLL_MS, TimeUnit.MILLISECONDS)
            } catch (_: TimeoutException) {
                if (now() - since >= ADDRESS_GRACE_MS && route.open(nestId)) return false
            }
        }
    }

    /**
     * 6775b (the web's `otherWays`): where the Nest was found at home, its
     * internet address, its line. Not found at home yet: the look runs beside
     * the request; only when no other way carries it, its answer is waited for.
     * [needKey]: an internet address naming no key of ours is no answer (6587).
     */
    private fun otherWays(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, force: Boolean, plain: Boolean, timeoutMs: Int, needKey: Boolean = false): Answer? {
        val entry = originOf(url)
        val nestId = endpointOf(entry)?.deviceId
        val home = nestId?.let { atHome.at(entry, it) }
        if (home != null) overHome(url, home, keys, method, headers, body, plain, timeoutMs)?.let { return it }
        val look = nestId?.let { atHome.look(entry, it, force) }
        val viaNet = overNet(url, keys, method, headers, body, force, plain, timeoutMs)
        if (viaNet != null && !(needKey && keyUnknown(viaNet))) return viaNet
        overLine(url, keys, method, headers, body, plain)?.let { return it }
        val late = runCatching { look?.get(LOOK_WAIT_MS, TimeUnit.MILLISECONDS) }.getOrNull() ?: return null
        return overHome(url, late, keys, method, headers, body, plain, timeoutMs)
    }

    /**
     * 6775b: the same request at the address the Nest was found under at home,
     * sealed to the key it was recognised by. null = that address carries
     * nothing (any more): it is given up and looked for again later.
     */
    private fun overHome(url: String, home: NestHomeWay.Found, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, plain: Boolean, timeoutMs: Int): Answer? {
        val entry = originOf(url)
        // The line looks the key up under the entry; it has passed the same two checks.
        if (storedSeal2().optJSONObject(entry) == null) keepSeal2(entry, home.key)
        return try {
            signedFetch(home.origin + target(URL(url)), keys, method, headers, body, plain, timeoutMs, home.key)
        } catch (_: IOException) {
            atHome.forget(entry)
            null
        }
    }

    /**
     * 6264p: the same request at the Nest's internet address (its own backoff
     * per origin, as every address). null = none, held, or not reached.
     */
    private fun overNet(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, force: Boolean, plain: Boolean, timeoutMs: Int): Answer? {
        val net = netUrlFor(url) ?: return null
        val origin = originOf(net)
        if (auth(JSONObject().put("q", "held").put("origin", origin).put("now", now()).put("force", force), act = true) is Number) return null
        if (!addressCarries(origin)) {
            log(authAct(JSONObject().put("op", "unreachable").put("origin", origin).put("now", now())))
            return null
        }
        return try {
            signedFetch(net, keys, method, headers, body, plain, timeoutMs).also {
                addressAnsweredAt[origin] = now()
                log(authAct(JSONObject().put("op", "reachable").put("origin", origin).put("now", now())))
            }
        } catch (e: IOException) {
            if (e is SealedAnswerUnreadable) throw e
            log(authAct(JSONObject().put("op", "unreachable").put("origin", origin).put("now", now())))
            null
        }
    }

    /**
     * 4220ax/6116bg: the same request over the Nest's direct line, sealed like
     * the direct one (`nb2`). Only to a Nest whose v2 key is known — learned
     * over the line itself when not ([lineSeal2], 6587). No health first: it
     * would need the very address that is out of reach. null = no line, no key,
     * or no answer in time.
     */
    private fun overLine(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, plain: Boolean): Answer? {
        val route = lineRoute ?: return null
        val origin = originOf(url)
        val nestId = endpointOf(origin)?.deviceId ?: return null
        val nest2 = storedSeal2().optJSONObject(origin) ?: lineSeal2(origin, nestId, route) ?: return null
        val (sealed, open) = seal(url, keys, method, headers, body, plain, nest2)
        val r = route.sealed(nestId, sealed) ?: return null
        Log.i(TAG, "nest over line peer=${nestId.takeLast(6)} status=${r.status}")
        if (r.status == 401) forgetSeal2(origin)
        if (r.status != 200) return r
        return open(r.body)
    }

    /** 503 `x-nest-seal2: unknown`: no key of this Nest known, nothing went (6615: callers name it so, not „503"). */
    fun keyUnknown(res: Answer): Boolean = res.status == 503 && res.header("x-nest-seal2") == "unknown"

    /** [homeKey] (6775b): the checked key of a Nest found at home — its health has just answered, and nothing about that address is kept. */
    private fun signedFetch(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, plain: Boolean, timeoutMs: Int, homeKey: JSONObject? = null): Answer {
        val origin = originOf(url)
        val healthDown = if (homeKey != null) false else probe(origin)
        // 4308/5130/6116cp: every request goes inside the envelope v2.
        val once = { sealedFetch(url, keys, method, headers, body, plain, timeoutMs, homeKey) }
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

    private fun sig2Header(keys: NestKeys, method: String, url: String): Map<String, String> {
        val sig2 = runCatching {
            auth(JSONObject().put("q", "signature2").put("origin", originOf(url)).put("token", keys.authToken()).put("method", method).put("target", target(URL(url))).put("now", now())) as? String
        }.getOrNull()
        return if (sig2.isNullOrEmpty()) emptyMap() else mapOf("x-nest-sig2" to sig2)
    }

    /**
     * `sealedFetch`: the request inside the envelope v2 to the Nest's key.
     * 6116cp: no v1 — without a known key nothing goes (503 `x-nest-seal2:
     * unknown`); a door that does not open it (401) makes the key forgotten.
     */
    private fun sealedFetch(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, plain: Boolean, timeoutMs: Int, homeKey: JSONObject?): Answer {
        val origin = originOf(url)
        val noKeyHere = { Answer(503, mapOf("x-nest-seal2" to "unknown"), ByteArray(0)) }
        val nest2 = homeKey ?: seal2(origin) ?: return noKeyHere()
        // 6775x: another Nest answers at the stored address — nothing goes there.
        if (homeKey == null && anothers.containsKey(origin) && anotherAnswers(origin, nest2.getString("deviceId"))) return noKeyHere()
        val (sealed, open) = seal(url, keys, method, headers, body, plain, nest2)
        val res = http("$origin/nest/sealed", "POST", mapOf("content-type" to "application/octet-stream"), sealed, timeoutMs)
        // 6775b: a door that does not open what was sealed to our Nest, or none: another device has this address now.
        if (homeKey != null && (res.status == 401 || res.status == 404)) throw SealedAnswerUnreadable()
        if (res.status == 401) {
            // 6775x: refused by another Nest under the same name: our Nest's key still holds for the other ways.
            if (anotherAnswers(origin, nest2.getString("deviceId"))) return noKeyHere()
            forgetSeal2(origin)
        }
        if (res.status != 200) return res
        return open(res.body)
    }

    /**
     * 6775x (`anotherNestAnswers`): whose Nest answers at this stored address?
     * true only when its open health names a Nest of its own that is not ours;
     * no answer or an unreadable one is no „another".
     */
    private fun anotherAnswers(origin: String, nestId: String): Boolean {
        if ((anothers[origin] ?: 0L) > now()) return true
        val text = try {
            http("$origin/nest/health", "GET", emptyMap(), null, healthMs()).takeIf { it.ok }?.text()
        } catch (_: IOException) {
            null
        }
        val v = JSONObject(flow("homeCheck", JSONObject().put("want", nestId).put("health", text ?: "null")) as String)
        val other = v.optString("is") == "foreign"
        if (other != anothers.containsKey(origin)) {
            Log.i(TAG, "nest address peer=${nestId.takeLast(6)} ${if (other) "another Nest answers there" else "its own again"}")
        }
        if (other) anothers[origin] = now() + ANOTHERS_MS else anothers.remove(origin)
        return other
    }

    /** `sealRequest`: the envelope v2 for this request, and how its answer opens. */
    private fun seal(url: String, keys: NestKeys, method: String, headers: Map<String, String>, body: ByteArray?, plain: Boolean, nest2: JSONObject): Pair<ByteArray, (ByteArray) -> Answer> {
        val id = ByteArray(12).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val inner = JSONObject()
        headers.forEach { (k, v) -> inner.put(k.lowercase(), v) }
        sig2Header(keys, method, url).forEach { (k, v) -> inner.put(k, v) }
        val head = JSONObject().put("v", 2).apply { if (plain) put("plain", 1) }
            .put("id", id).put("method", method).put("path", target(URL(url))).put("headers", inner)
        val v2 = keys.sealV2(nest2.getString("deviceId"), nest2.getString("x"), nest2.getString("y"), head.toString(), body ?: ByteArray(0))
        return v2.sealed to { bytes: ByteArray -> answerOf(v2.answer.open(bytes) ?: throw SealedAnswerUnreadable(), id) }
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
        val nestId = endpointOf(origin)?.deviceId ?: return known
        if (!askNow(origin)) return known
        val health = try {
            http("$origin/nest/health", "GET", emptyMap(), null, healthMs()).takeIf { it.ok }?.text()
        } catch (_: IOException) {
            null
        } ?: return known
        val s = runCatching { JSONObject(health).optJSONObject("seal2") }.getOrNull() ?: return known
        return checkedSeal2(origin, nestId, s.opt("deviceId"), s.opt("x"), s.opt("y"), s.optInt("plain") == 1) ?: known
    }

    /**
     * 6587/6591b `lineSeal2`: the v2 key of a Nest reached only over its line —
     * its open health needs the address; the line's hand-over door `GET
     * /nest/rotate` (frame `nr`) names its device id and identity key. The
     * same two checks, its own wait apart from the address's.
     */
    private fun lineSeal2(origin: String, nestId: String, route: LineRoute): JSONObject? {
        if (!askNow("$origin line")) return null
        val r = route.rotate(nestId, "GET", null, healthMs()) ?: return null
        if (r.status != 200) return null
        val b = runCatching { JSONObject(r.text()) }.getOrNull() ?: return null
        val jwk = b.optJSONObject("publicKeyJwk") ?: return null
        return checkedSeal2(origin, nestId, b.opt("deviceId"), jwk.opt("x"), jwk.opt("y"), true)
    }

    /** At most every 10 minutes per slot. */
    private fun askNow(slot: String): Boolean = synchronized(seal2Asked) {
        if (now() - (seal2Asked[slot] ?: 0L) < SEAL2_ASK_MS) false else true.also { seal2Asked[slot] = now() }
    }

    /** The id certifies the key, and it is the Nest this account bound to the address — then kept. */
    private fun checkedSeal2(origin: String, nestId: String, id: Any?, xv: Any?, yv: Any?, plain: Boolean): JSONObject? {
        val deviceId = id as? String ?: return null
        val x = xv as? String ?: return null
        val y = yv as? String ?: return null
        val derived = runCatching { KeyMath.deviceId(KeyMath.unb64(x), KeyMath.unb64(y)) }.getOrNull() ?: return null
        val certifies = core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "selfCertifies").put("derived", derived).put("claimed", deviceId)) == true
        val ours = core.ask(CARD_CLOUD, "nestCarry", JSONObject().put("q", "sameDevice").put("a", fj(deviceId)).put("b", fj(nestId))) == true
        if (!certifies || !ours) return null
        val k = JSONObject().put("deviceId", deviceId).put("x", x).put("y", y)
        if (plain) k.put("plain", 1)
        keepSeal2(origin, k)
        return k
    }

    /** The own Nest entry at this origin — its home address or its internet address. */
    private fun endpointOf(origin: String): Endpoint? = endpoints().firstOrNull { ep ->
        runCatching { originOf(ep.url) }.getOrNull() == origin || ep.netUrl?.let { n -> runCatching { originOf(n) }.getOrNull() } == origin
    }

    /** 6264p `netUrlFor`: the same request at the Nest's internet address; null = none. */
    private fun netUrlFor(url: String): String? = runCatching {
        val u = URL(url)
        val origin = originOf(url)
        val net = endpoints().firstOrNull { runCatching { originOf(it.url) }.getOrNull() == origin }?.netUrl ?: return null
        val nOrigin = originOf(net)
        if (nOrigin == origin) null else nOrigin + target(u)
    }.getOrNull()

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
        /** 6775b: how long a request no other way carried waits for a running look (the search and one health). */
        private const val LOOK_WAIT_MS = 10_000L
        /** 7285: an address that answered within this time is asked without a look first. */
        private const val ADDRESS_FRESH_MS = 20_000L
        /** 7285: how long an address may stay silent while the line to the same Nest stands open. */
        private const val ADDRESS_GRACE_MS = 1_500L
        private const val ADDRESS_POLL_MS = 200L
        private const val SEAL2_ASK_MS = 10 * 60 * 1000L
        /** 6775x: how long „another Nest answers there" stands without a new look. */
        private const val ANOTHERS_MS = 5 * 60 * 1000L

        private fun now(): Long = System.currentTimeMillis()

        /** A device id in its bare form: without `AC-` and dashes, upper case. */
        private fun idHex(id: String): String = id.replace(Regex("^AC-", RegexOption.IGNORE_CASE), "").replace("-", "").uppercase()

        /**
         * `nestStandIns`: for each id without an entry in [known] (bare forms) —
         * `http://nest-<16 hex of the id>.local:8765`, the 6264i form, which
         * resolves nowhere and is reached over the line by id. Each id once.
         */
        /** 6615: the web's `lineOnlyAddress` — `nest-<16 hex>.local`, reached only over the line. */
        internal fun lineOnlyAddress(url: String): Boolean =
            runCatching { Regex("^nest-[0-9a-f]{16}\\.local$", RegexOption.IGNORE_CASE).matches(java.net.URI(url).host ?: "") }.getOrDefault(false)

        /** 6615: the web's `LINE_ONLY_RETRY_MS` — when a line-only Nest is asked again. */
        private const val LINE_ONLY_RETRY_MS = 30_000L

        internal fun standIns(known: MutableSet<String>, ids: List<String>): List<Endpoint> {
            val out = ArrayList<Endpoint>()
            for (id in ids) {
                val h = idHex(id)
                if (h.isEmpty() || !known.add(h)) continue
                out += Endpoint("http://nest-${h.lowercase().take(16)}.local:8765", id)
            }
            return out
        }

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
