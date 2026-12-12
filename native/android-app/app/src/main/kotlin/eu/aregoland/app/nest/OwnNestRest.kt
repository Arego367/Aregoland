package eu.aregoland.app.nest

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.NestKeys
import eu.aregoland.core.NestRestKeys
import eu.aregoland.core.nestRestNewSecret
import eu.aregoland.core.nestRestUnwrap
import eu.aregoland.core.nestRestWrap
import eu.aregoland.core.nestRestWrapKid
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException

/**
 * The own Nest's keys at rest (card 10 „Nest — content sealed at rest",
 * cover 6256, part 6256f) — the web's `nestRestKeysFor` (`nest-rest-secret.ts`).
 * Each Nest has its own rest secret R; on the Nest it lies only wrapped under
 * the account secret (`GET /nest/rest-wraps`, `POST /nest/rest-wrap`), on this
 * device in `aregoland_nest_rest_secrets` (secret, kept by the core). The way
 * to R is card 10 `nestSeal`'s (`restTry`, `restDecide`: the wrap of the
 * current secret, else of the one before (the rotation's read grace), else
 * the cached R checked against the Nest's sealed objects, a fresh R only while
 * no wrap lies there, else waiting — never a second R). The answer is a
 * [NestRestKeys]: `sealMeta`/`openMeta`, `address`, `sealObject`/`openObject`.
 * Blocking — never on the main thread.
 */
class OwnNestRest(private val core: AppCore, private val nest: OwnNest) {

    private class Memo(val keys: NestRestKeys, val at: Long)

    private val memo = HashMap<String, Memo>()
    private val lock = Any()

    /**
     * `nestRestKeysFor(url, mat, secret, prev)`: the rest keys of the own Nest
     * at `url`, or null while they cannot be had (the Nest out of reach, or R
     * there only under an account secret this device does not know yet).
     * Never throws.
     */
    fun keysFor(url: String, keys: NestKeys): NestRestKeys? {
        val origin = runCatching { OwnNest.originOf(url) }.getOrNull() ?: return null
        val secret = core.ask(CARD_ACCOUNT, "secret", JSONObject().put("q", "current")) as? String
        if (secret.isNullOrEmpty()) return null
        val prev = runCatching {
            JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("secret", JSONObject().put("op", "prev")).toString())).nextValue() as? String
        }.getOrNull()?.ifEmpty { null }
        val kid = runCatching { nestRestWrapKid(secret) }.getOrNull() ?: return null
        val slot = "$origin\n$kid"
        // One finder per process at a time: a second caller waits and takes the memo.
        synchronized(lock) {
            memo[slot]?.let { hit -> if (seal("memoFresh", JSONObject().put("at", hit.at).put("now", System.currentTimeMillis())) == true) return hit.keys }
            val found = runCatching { find(url, keys, secret, prev, origin, kid) }.getOrNull() ?: return null
            memo[slot] = Memo(found, System.currentTimeMillis())
            return found
        }
    }

    /** Forget what this process found (a new account secret, the Nest removed). */
    fun forget() {
        synchronized(lock) { memo.clear() }
    }

    private fun find(url: String, keys: NestKeys, secret: String, prev: String?, origin: String, kid: String): NestRestKeys? {
        repeat(2) {
            val wraps = readWraps(url, keys) ?: return null // not reachable now — the caller tries again later
            val prevKid = prev?.let { runCatching { nestRestWrapKid(it) }.getOrNull() }
            val tryQ = JSONObject().put("wraps", wraps.toString()).put("kid", kid)
            if (prevKid != null) tryQ.put("prevKid", prevKid)
            val tries = JSONObject(seal("restTry", tryQ) as String)
            var r: String? = null
            var fromWrap = false
            // 1. the wrap of the current secret
            val cur = tries.optJSONArray("cur") ?: JSONArray()
            for (i in 0 until cur.length()) {
                r = nestRestUnwrap(secret, kid, cur.optString(i))
                if (r != null) { fromWrap = true; break }
            }
            // 2. the wrap of the secret before (read grace of the rotation)
            val pw = tries.optJSONArray("prev") ?: JSONArray()
            if (r == null && prev != null && prevKid != null) for (i in 0 until pw.length()) {
                r = nestRestUnwrap(prev, prevKid, pw.optString(i))
                if (r != null) { fromWrap = true; break }
            }
            // 3.–5. what the core says next: R, the cache (checked first), a fresh R, or waiting.
            val cached = if (r == null) cache().opt(origin) as? String else null
            fun decide(cachedOpens: Boolean?): JSONObject {
                val q = JSONObject().put("wraps", wraps.length()).put("r", OwnNest.fj(r)).put("fromWrap", fromWrap)
                    .put("hasKid", tries.optBoolean("hasKid")).put("cached", OwnNest.fj(cached))
                if (cachedOpens != null) q.put("cachedOpens", cachedOpens)
                return JSONObject(seal("restDecide", q) as String)
            }
            var next = decide(null)
            if (next.optString("do") == "check") next = decide(opensThisNest(url, keys, NestRestKeys(cached!!)))
            when (next.optString("do")) {
                "mismatch" -> { log("state=cached-mismatch"); return null }
                "create" -> {
                    val fresh = nestRestNewSecret()
                    when (postWrap(url, keys, secret, fresh, true)) {
                        "exists" -> return@repeat // another device was first — read its wrap
                        "ok" -> {
                            remember(origin, fresh)
                            log("state=created")
                            return NestRestKeys(fresh)
                        }
                        else -> return null
                    }
                }
                "wait" -> { log("state=waiting wraps=${wraps.length()}"); return null }
                "use" -> {
                    val useR = next.getString("r")
                    if (next.optBoolean("rewrap")) {
                        val out = postWrap(url, keys, secret, useR, next.optBoolean("create"))
                        if (out == "exists") return@repeat
                        if (out == "ok") log("state=rewrapped from=${if (fromWrap) "prev" else "cache"}")
                        // A failed re-wrap does not stop this device: it knows R; it tries again next time.
                    }
                    remember(origin, useR)
                    return NestRestKeys(useR)
                }
                else -> return null
            }
        }
        return null
    }

    /** The wraps the Nest holds, or null when it cannot be asked now. */
    private fun readWraps(url: String, keys: NestKeys): JSONArray? = try {
        val res = nest.fetch("${base(url)}/nest/rest-wraps", keys, piece = OwnNest.Piece(answer = true))
        if (!res.ok) null else (seal("wraps", JSONObject().put("body", res.text())) as? String)?.let { JSONArray(it) }
    } catch (_: IOException) {
        null
    }

    /** Lays one wrap: "ok", "exists" (create met a wrap), or null (not reachable / refused). */
    private fun postWrap(url: String, keys: NestKeys, secret: String, r: String, create: Boolean): String? = try {
        val w = nestRestWrap(secret, r)
        val body = JSONObject().put("kid", w.kid).put("wrapped", w.wrapped).put("create", create).toString().toByteArray(Charsets.UTF_8)
        val res = nest.fetch(
            "${base(url)}/nest/rest-wrap", keys, method = "POST",
            headers = mapOf("content-type" to "application/octet-stream"), body = body, piece = OwnNest.Piece(),
        )
        when {
            res.ok -> "ok"
            res.status == 409 && runCatching { JSONObject(res.text()).optString("error") }.getOrNull() == "exists" -> "exists"
            else -> null
        }
    } catch (_: Exception) {
        null
    }

    /** Does R open the sealed objects the Nest lists (or does it list none)? */
    private fun opensThisNest(url: String, keys: NestKeys, rest: NestRestKeys): Boolean = try {
        val res = nest.fetch("${base(url)}/nest/objects", keys, piece = OwnNest.Piece(answer = true))
        val text = if (res.ok) seal("sealedMetas", JSONObject().put("body", res.text())) as? String else null
        val metas = text?.let { JSONArray(it) }
        metas != null && (metas.length() == 0 || (0 until metas.length()).any { rest.openMeta(metas.optString(it)) != null })
    } catch (_: IOException) {
        false
    }

    private fun cache(): JSONObject =
        runCatching { JSONObject(core.ownNestKept(CACHE_KEY) ?: "{}") }.getOrNull() ?: JSONObject()

    private fun remember(origin: String, r: String) {
        val all = cache()
        if (all.opt(origin) == r) return
        all.put(origin, r)
        runCatching { core.ownNestKeep(CACHE_KEY, all.toString()) }
    }

    private fun seal(q: String, args: JSONObject): Any? = core.ask(CARD_CLOUD, "nestSeal", args.put("q", q))?.orNull()

    private fun log(detail: String) {
        Log.i(TAG, "nest rest secret $detail")
    }

    companion object {
        private const val TAG = "aregoland-nest"
        const val CACHE_KEY = "aregoland_nest_rest_secrets"

        private fun base(url: String) = url.trimEnd('/')
    }
}
