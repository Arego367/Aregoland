package eu.aregoland.app.nest

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.KeyMath
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.NestKeys
import eu.aregoland.core.nestRestOpenPiece
import eu.aregoland.core.nestRestPieceAt
import eu.aregoland.core.nestRestPlainLen
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 6147fr: the plain mail my own Nest kept for this device, taken (TS
 * `takeNestMail`, its plain rows; card 0 App Module.md 0.135 „Mail from my own
 * Nest"). Per Nest of the account: the pages of `GET /nest/mail?since=` (each a
 * sealed piece), every item checked (card 10 part `nestMailTake` `itemShape`;
 * the sender's key names its device id; its signature over
 * `aregoland/nest-mail/v1|<nest>|<from>|<id>|sha256hex(inner)`, card 10 part
 * `nestMail` `mailSigned`), its packet (`innerPacket`) handed to [sink] for the
 * pair room with the sender, and what was filed — or does not hold — told back
 * with `POST /nest/mail/taken`. A Nest without a mailbox (404) is not asked
 * again for an hour (`mailboxSkip`). 6147fs: then the sealed list (`v=2`),
 * opened with the Nest's mail key ([mailKeyFor]). 6147ft: a mail with a body
 * ([body], [bodySink]); 6147ge: also when rest-sealed ([openRest]). One round at a time, off the main thread.
 */
class OwnNestMail(
    private val core: AppCore,
    private val nest: OwnNest,
    private val rest: OwnNestRest,
    private val me: () -> String?,
    private val sink: (room: String, tag: String, payload: String) -> Boolean,
) {
    private val running = AtomicBoolean(false)
    private val noMailboxAt = ConcurrentHashMap<String, Long>()
    /** 6615 (card 10 10.64): why the last list of an address failed — logged once per change, „no-key" = nothing sent. */
    private val listFailedWhy = ConcurrentHashMap<String, String>()
    private val mailKeys = ConcurrentHashMap<String, JSONObject>()

    /**
     * 6147ft: where a mail with a body goes (`LineInbox.fromNestBody`: room,
     * form, body size, reader by offset and length); none set = it stays.
     */
    @Volatile var bodySink: ((room: String, form: JSONObject, size: Long, read: (Long, Int) -> ByteArray?) -> Boolean)? = null

    /** Starts one round on a thread of its own, unless one runs. */
    fun poke() {
        if (!running.compareAndSet(false, true)) return
        Thread({
            try {
                round()
            } catch (e: Exception) {
                Log.i(TAG, "round failed: ${e::class.simpleName}")
            } finally {
                running.set(false)
            }
        }, "own-nest-mail").start()
    }

    private fun round() {
        val keys = nest.keys() ?: return
        val mine = me() ?: return
        for (ep in nest.endpoints()) {
            val base = ep.url.trimEnd('/')
            // 6591b: held back at its address, it may still answer at its internet address or over its line.
            if (nest.unreachable(base) && !nest.hasOtherWay(base)) continue
            if (take("mailboxSkip", JSONObject().put("asked", noMailboxAt[base] ?: JSONObject.NULL).put("now", System.currentTimeMillis())) == true) continue
            val tally = Tally()
            // The plain rows first: an older Nest's whole mailbox, or what a sealing
            // Nest keeps from before its key (it seals them itself once the key is there).
            val first = pages(base, keys, ep, mine, null, tally)
            // 6147fs (5145): a Nest that seals mail names its key (null: none yet → this device lays one).
            if (first != null && first.has("mailKey") && tally.nestId.isNotEmpty()) {
                val priv = mailKeyFor(base, keys, first.optJSONObject("mailKey"))
                if (priv != null) pages(base, keys, ep, mine, priv, tally)
                else Log.i(TAG, "nest mail key: state=none")
            }
            if (tally.taken > 0 || tally.left > 0) Log.i(TAG, "nest mail taken: taken=${tally.taken} left=${tally.left}")
        }
    }

    private class Tally(var taken: Int = 0, var left: Int = 0, var nestId: String = "", var budget: Long = BYTES_PER_ROUND)

    /**
     * The pages of one list: [sealed] = the mail key's private JWK for the
     * `v=2` list, or null for the plain rows. Answers the first page's answer.
     */
    private fun pages(base: String, keys: NestKeys, ep: OwnNest.Endpoint, mine: String, sealed: JSONObject?, tally: Tally): JSONObject? {
        var since = 0.0
        var first: JSONObject? = null
        for (page in 0 until pages()) {
            val res = try {
                nest.fetch("$base/nest/mail?since=${num(since)}${if (sealed != null) "&v=2" else ""}", keys, plain = true)
            } catch (e: Exception) {
                Log.i(TAG, "list failed: ${e::class.simpleName}")
                break
            }
            if (!res.ok) {
                if (res.status == 404) noMailboxAt[base] = System.currentTimeMillis()
                else {
                    val why = if (nest.keyUnknown(res)) "no-key" else "status=${res.status}"
                    if (listFailedWhy.put(base, why) != why) {
                        if (why == "no-key") Log.i(TAG, "list not sent: no key of this Nest known")
                        else Log.i(TAG, "list failed: $why")
                    }
                }
                break
            }
            noMailboxAt.remove(base)
            listFailedWhy.remove(base)
            val answer = runCatching { JSONObject(res.text()) }.getOrNull() ?: break
            if (page == 0) {
                first = answer
                if (sealed == null) {
                    val named = answer.optJSONObject("nest")?.let { n -> JSONObject().put("nest", JSONObject().put("id", n.opt("id") ?: JSONObject.NULL)) }
                        ?: JSONObject().put("nest", answer.opt("nest") ?: JSONObject.NULL)
                    tally.nestId = take("nestIdOf", JSONObject().put("answer", named.toString()).put("epId", ep.deviceId?.let(JSONObject::quote) ?: "null")) as? String ?: ""
                }
            }
            // An older Nest that does not name itself, at an address without a known id: nothing can be checked.
            if (tally.nestId.isEmpty()) break
            val items = answer.optJSONArray("items") ?: JSONArray()
            val done = mutableListOf<String>()
            for (i in 0 until items.length()) {
                val row = items.optJSONObject(i)
                since = (take("nextSince", JSONObject().put("seq", row?.opt("seq")?.let(::jsonText) ?: "null").put("since", since)) as? Number)?.toDouble() ?: since
                if (row == null) continue
                // 5145: a row that does not open stays on the Nest — never dropped.
                val item = if (sealed == null) row else openRow(row, sealed)
                if (item == null) {
                    tally.left++
                    Log.i(TAG, "nest mail unopened: row")
                    continue
                }
                if (one(item, tally.nestId, mine, base, keys, tally)) row.optString("id").takeIf { it.isNotEmpty() }?.let(done::add)
                else tally.left++
            }
            tally.taken += tell(base, keys, done)
            if (take("pageEnd", JSONObject().put("more", answer.opt("more")?.let(::jsonText) ?: "null").put("count", items.length())) == true) break
        }
        return first
    }

    /**
     * 6147fs (5145): the private half of the Nest's mail key (a JWK with
     * `x`, `y`, `d`), or null while it cannot be had (no rest keys yet, or what
     * lies there does not open to the key the Nest names — then nothing sealed
     * is read and nothing dropped). With no key on the Nest ([onNest] null),
     * this device makes one and lays it, wrapped under the Nest's rest keys.
     */
    private fun mailKeyFor(base: String, keys: NestKeys, onNest: JSONObject?): JSONObject? {
        val onText = onNest?.toString() ?: "null"
        mailKeys[base]?.let { hit ->
            val pub = JSONObject().put("x", hit.getString("x")).put("y", hit.getString("y"))
            if (take("keyHit", JSONObject().put("hit", pub.toString()).put("onNest", onText)) == true) return hit
        }
        val restKeys = rest.keysFor(base, keys) ?: return null
        if (onNest != null) {
            val wrapped = onNest.opt("wrapped") as? String
            val k = wrapped?.let { w -> runCatching { restKeys.openMeta(w) }.getOrNull()?.let { runCatching { JSONObject(it) }.getOrNull() } }
            val opened = k?.let {
                JSONObject().put("kind", it.opt("kind") ?: JSONObject.NULL)
                    .put("d", if (it.opt("d") is String) "d" else (it.opt("d") ?: JSONObject.NULL))
                    .put("x", it.opt("x") ?: JSONObject.NULL).put("y", it.opt("y") ?: JSONObject.NULL)
            }
            if (k == null || take("keyOpened", JSONObject().put("opened", opened?.toString() ?: "null").put("onNest", onText)) != true) {
                Log.i(TAG, "nest mail key: state=mismatch")
                return null
            }
            val priv = jwk(k.getString("x"), k.getString("y"), k.getString("d"))
            mailKeys[base] = priv
            return priv
        }
        val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val pub = pair.public as ECPublicKey
        val x = KeyMath.b64url(KeyMath.fixed32(pub.w.affineX.toByteArray()))
        val y = KeyMath.b64url(KeyMath.fixed32(pub.w.affineY.toByteArray()))
        val d = KeyMath.b64url(KeyMath.fixed32((pair.private as ECPrivateKey).s.toByteArray()))
        val wrapped = runCatching {
            restKeys.sealMeta(JSONObject().put("kind", MAIL_KEY_KIND).put("v", 1).put("d", d).put("x", x).put("y", y).toString())
        }.getOrNull() ?: return null
        val body = JSONObject().put("jwk", JSONObject().put("kty", "EC").put("crv", "P-256").put("x", x).put("y", y)).put("wrapped", wrapped)
            .toString().toByteArray(Charsets.UTF_8)
        val r = runCatching {
            nest.fetch("$base/nest/mail/key", keys, method = "POST", headers = mapOf("Content-Type" to "application/octet-stream"), body = body, plain = true)
        }.getOrNull()
        // 409: another device laid one first — this round reads nothing sealed, the next opens that one.
        if (r?.ok != true) {
            Log.i(TAG, "nest mail key: state=refused status=${r?.status}")
            return null
        }
        Log.i(TAG, "nest mail key: state=laid")
        val priv = jwk(x, y, d)
        mailKeys[base] = priv
        return priv
    }

    /** 6147fs (5145): one sealed row opened with the mail key — the item (with the row's `seq`), or null (it stays on the Nest). */
    private fun openRow(row: JSONObject, priv: JSONObject): JSONObject? = try {
        if (take("rowShape", JSONObject().put("row", row.toString())) != true) {
            null
        } else {
            val buf = Base64.decode(row.getString("sealed"), Base64.DEFAULT)
            val plain = openFromSender(priv, buf)
            val item = plain?.let { JSONObject(String(it, Charsets.UTF_8)) }
            // A row moved under another id does not count as that mail.
            if (item == null || take("rowItem", JSONObject().put("item", item.toString()).put("rowId", jsonText(row.opt("id") ?: JSONObject.NULL))) != true) null
            else item.put("seq", row.opt("seq") ?: JSONObject.NULL)
        }
    } catch (e: Exception) {
        null
    }

    /** `decryptFromSender` with the mail key under the Nest's seal id ([openSealed]). */
    private fun openFromSender(priv: JSONObject, buf: ByteArray): ByteArray? = openSealed(core, priv.toString(), MAIL_SEAL_ID, buf)

    /** One item: true = it may leave the Nest, false = it stays. */
    private fun one(item: JSONObject, nestId: String, mine: String, base: String, keys: NestKeys, tally: Tally): Boolean {
        if (!holds(item, nestId)) {
            Log.i(TAG, "nest mail dropped: signature")
            return true
        }
        // The core answers the packet as an object (6147ft: read as text before, so every mail went unfiled).
        val packet = obj(take("innerPacket", JSONObject().put("inner", item.optString("inner")))) ?: return true
        val tag = packet.optString("tag")
        val from = item.optString("from")
        val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", from)) as? String ?: return false
        if (tag == BODY_TAG) return body(item, packet.optString("payload"), room, base, keys, tally)
        return runCatching { sink(room, tag, packet.optString("payload")) }.getOrDefault(false)
    }

    /**
     * 6147ft (4353e): a mail with a body. Its form (`bodyForm`, held against
     * what the item signed), the body fetched window by window into the media
     * store ([fetchBody]), its hash checked, then [bodySink]. 6147ge: a body
     * the Nest keeps rest-sealed (`body.rest`) and a carried one whose form
     * names `rest` are opened with their object key ([openRest]); a carried
     * one that does not open is dropped from the Nest, as on the web.
     */
    private fun body(item: JSONObject, payload: String, room: String, base: String, keys: NestKeys, tally: Tally): Boolean {
        val form = runCatching { JSONObject(payload) }.getOrNull() ?: return false
        val itemBody = item.optJSONObject("body")
        if (take("bodyForm", JSONObject().put("form", form.toString()).put("itemBody", itemBody?.toString() ?: "null")) != true) return false
        val sink = bodySink ?: return false
        val b = itemBody ?: form.getJSONObject("body")
        val fetched = fetchBody(base, keys, item.getString("id"), b, tally) ?: return false
        // 6147ge (4354f): a contact's Nest handed it on rest-sealed — opened with the one object key the signed form names.
        val carried = form.opt("rest")?.takeIf { it != JSONObject.NULL }
        val plain = if (carried == null) {
            fetched
        } else {
            val want = obj(core.ask(CARD_CLOUD, "nestPieces", JSONObject().put("q", "carriedRest").put("rest", carried))?.orNull())
            val key = (carried as? JSONObject)?.optString("key")?.let { k -> runCatching { Base64.decode(k, Base64.DEFAULT) }.getOrNull() }
            val opened = if (want != null && key != null) openRest(fetched, key, want.getLong("size"), want.getString("sha")) else null
            key?.fill(0)
            runCatching { core.mediaDrop(fetched) }
            if (opened == null) {
                Log.i(TAG, "nest mail dropped: body")
                return true
            }
            opened
        }
        val size = plain.let { m -> windowsLen(m) }
        val filed = runCatching { sink(room, form, size, reader(plain)) }.getOrDefault(false)
        if (filed) runCatching { core.mediaDrop(plain) }
        return filed
    }

    /**
     * The windows of one body into the media store under a medium of their own
     * (`nb-` + sha-256 of the core's slot; a window fetched in an earlier round
     * is not asked again), within the round's budget (`limits` `bytesPerRound`).
     * 6147ge (5145): a body the Nest keeps rest-sealed (`body.rest`) is fetched
     * as it lies and opened with its object key ([openRest]). The medium id of
     * the plain body once whole and its size and hash right; null while not
     * whole (it stays on the Nest) — a wrong hash drops the windows.
     */
    private fun fetchBody(base: String, keys: NestKeys, id: String, body: JSONObject, tally: Tally): String? {
        val plan = obj(take("bodyPlan", JSONObject().put("body", body.toString()))) ?: return null
        val rest = if (plan.optBoolean("rest")) body.optJSONObject("rest") else null
        val medium = "nb-" + sha256Hex(plan.getString("slot").toByteArray(Charsets.UTF_8)).take(40)
        val windows = plan.getJSONArray("windows")
        for (i in 0 until windows.length()) {
            val w = windows.getJSONObject(i)
            val idx = w.getInt("w")
            val len = w.getLong("len").toInt()
            if (runCatching { core.mediaReadWindow(medium, idx.toUInt()) }.getOrNull()?.size == len) continue
            if (tally.budget <= 0) return null
            val res = runCatching {
                nest.fetch("$base/nest/mail/body?id=${URLEncoder.encode(id, "UTF-8")}&from=${w.getLong("from")}&len=$len", keys, plain = true)
            }.getOrNull() ?: return null
            if (!res.ok || res.body.size != len) return null
            core.mediaPutWindow(medium, idx.toUInt(), res.body)
            tally.budget -= len
        }
        if (rest != null) {
            val key = runCatching { Base64.decode(rest.getString("key"), Base64.DEFAULT) }.getOrNull()
            val opened = if (key != null && key.size == 32 && windowsLen(medium) == rest.optLong("size", -1)) {
                openRest(medium, key, body.getLong("size"), body.getString("sha"))
            } else {
                null
            }
            key?.fill(0)
            runCatching { core.mediaDrop(medium) }
            if (opened == null) Log.i(TAG, "nest mail body: rest seal did not open, windows dropped")
            return opened
        }
        val md = MessageDigest.getInstance("SHA-256")
        var total = 0L
        for (i in 0 until windows.length()) {
            val bytes = runCatching { core.mediaReadWindow(medium, i.toUInt()) }.getOrNull() ?: return null
            md.update(bytes)
            total += bytes.size
        }
        val sha = md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        if (total != body.getLong("size") || sha != body.getString("sha")) {
            runCatching { core.mediaDrop(medium) }
            Log.i(TAG, "nest mail body: hash or size wrong, windows dropped")
            return null
        }
        return medium
    }

    /**
     * 6147ge: a rest-sealed content (in [sealed]'s 4 MiB windows) opened piece by
     * piece with the object key (core `nestRestPieceAt` / `nestRestOpenPiece`,
     * the web's `nestRestOpenBlob`) into a medium of its own in 4 MiB windows;
     * its id when the plain size and sha-256 are the ones named, else null
     * (and nothing kept).
     */
    private fun openRest(sealed: String, key: ByteArray, plainSize: Long, sha: String): String? {
        val sealedLen = windowsLen(sealed)
        val n = nestRestPlainLen(sealedLen.toULong())?.toLong() ?: return null
        if (n != plainSize) return null
        val out = "np-" + sha256Hex("$sealed|$sha".toByteArray(Charsets.UTF_8)).take(40)
        runCatching { core.mediaDrop(out) }
        val read = reader(sealed)
        val md = MessageDigest.getInstance("SHA-256")
        val window = java.io.ByteArrayOutputStream()
        var wIdx = 0u
        var i = 0uL
        while (true) {
            val at = nestRestPieceAt(n.toULong(), i) ?: break
            val piece = read(at.sealedOffset.toLong(), at.sealedLen.toInt())
            val plain = piece?.let { nestRestOpenPiece(key, i, at.last, it) }
            if (plain == null) {
                runCatching { core.mediaDrop(out) }
                return null
            }
            md.update(plain)
            window.write(plain)
            if (window.size() >= NEST_WINDOW) {
                core.mediaPutWindow(out, wIdx++, window.toByteArray())
                window.reset()
            }
            i++
        }
        if (window.size() > 0) core.mediaPutWindow(out, wIdx, window.toByteArray())
        val got = md.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
        if (got != sha) {
            runCatching { core.mediaDrop(out) }
            return null
        }
        return out
    }

    /** The bytes a medium's windows hold together. */
    private fun windowsLen(medium: String): Long {
        var total = 0L
        var w = 0u
        while (true) {
            val bytes = runCatching { core.mediaReadWindow(medium, w) }.getOrNull() ?: break
            total += bytes.size
            w++
        }
        return total
    }

    /** Reads (offset, length) across the body's windows, one window held at a time. */
    private fun reader(medium: String): (Long, Int) -> ByteArray? {
        var heldIdx = -1L
        var held: ByteArray? = null
        fun window(w: Long): ByteArray? {
            if (w != heldIdx) {
                held = runCatching { core.mediaReadWindow(medium, w.toUInt()) }.getOrNull()
                heldIdx = w
            }
            return held
        }
        return { offset, length ->
            val out = ByteArray(length)
            var done = 0
            var ok = true
            while (done < length && ok) {
                val at = offset + done
                val win = window(at / NEST_WINDOW)
                val inWin = (at % NEST_WINDOW).toInt()
                if (win == null || inWin >= win.size) {
                    ok = false
                } else {
                    val n = minOf(length - done, win.size - inWin)
                    System.arraycopy(win, inWin, out, done, n)
                    done += n
                }
            }
            if (ok) out else null
        }
    }

    /** Shape, key and signature of one item (TS `nestMailItemHolds`). */
    private fun holds(item: JSONObject, nestId: String): Boolean = try {
        if (take("itemShape", JSONObject().put("item", item.toString())) != true) {
            false
        } else {
            val jwk = item.getJSONObject("jwk")
            val x = Base64.decode(jwk.getString("x"), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val y = Base64.decode(jwk.getString("y"), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            val from = item.getString("from")
            if (!KeyMath.deviceId(x, y).equals(from, ignoreCase = true)) {
                false
            } else {
                val signed = core.ask(CARD_CLOUD, "nestMail", JSONObject().put("q", "mailSigned").put("nestId", nestId).put("from", from)
                    .put("id", item.getString("id")).put("sha", sha256Hex(item.getString("inner").toByteArray(Charsets.UTF_8)))) as String
                verify(x, y, Base64.decode(item.getString("sig"), Base64.DEFAULT), signed.toByteArray(Charsets.UTF_8))
            }
        }
    } catch (e: Exception) {
        false
    }

    /** `POST /nest/mail/taken` with the ids; answers how many the Nest took back. */
    private fun tell(base: String, keys: NestKeys, done: List<String>): Int {
        if (done.isEmpty()) return 0
        val body = JSONObject().put("ids", JSONArray(done)).toString().toByteArray(Charsets.UTF_8)
        val r = runCatching {
            nest.fetch("$base/nest/mail/taken", keys, method = "POST", headers = mapOf("Content-Type" to "application/octet-stream"), body = body, plain = true)
        }.getOrNull()
        return if (r?.ok == true) done.size else 0
    }

    private fun pages(): Int = runCatching {
        val l = take("limits", JSONObject())
        (if (l is String) JSONObject(l) else l as JSONObject).getInt("pages")
    }.getOrDefault(1)

    private fun take(q: String, args: JSONObject): Any? = core.ask(CARD_CLOUD, "nestMailTake", args.put("q", q))?.orNull()

    companion object {
        private const val TAG = "OwnNestMail"
        /** The tag of a mail that came with a body (TS `BODY_TAG`). */
        const val BODY_TAG = "nest:body"
        /** The kind of the wrapped mail key (TS `MAIL_KEY_KIND`). */
        private const val MAIL_KEY_KIND = "nest-mail-key"
        /** The seal id the Nest seals its rows to (TS `NEST_MAIL_SEAL_ID`). */
        private const val MAIL_SEAL_ID = "aregoland/nest-mail-rest/v1"
        /** PWv1 head: magic, ephemeral point, iv (TS `HEADER_LEN`). */
        private const val HEADER_LEN = 4 + 65 + 12
        /** The Nest's body window (core `NEST_BODY_WINDOW`, 4 MiB) — one media window each. */
        private const val NEST_WINDOW = 4L * 1024 * 1024
        /** What one round may fetch of bodies (core `NEST_BODY_BYTES_PER_ROUND`, 256 MiB). */
        private const val BYTES_PER_ROUND = 256L * 1024 * 1024

        /** A core answer that is an object (or its JSON text), else null. */
        private fun obj(v: Any?): JSONObject? = when (v) {
            is JSONObject -> v
            is String -> runCatching { JSONObject(v) }.getOrNull()
            else -> null
        }

        private fun jwk(x: String, y: String, d: String): JSONObject =
            JSONObject().put("kty", "EC").put("crv", "P-256").put("x", x).put("y", y).put("d", d)

        private fun hex(t: String): ByteArray =
            if (t.length % 2 != 0) ByteArray(0) else ByteArray(t.length / 2) { i -> t.substring(2 * i, 2 * i + 2).toInt(16).toByte() }

        private fun num(n: Double): String = if (n == Math.floor(n) && !n.isInfinite()) n.toLong().toString() else n.toString()

        private fun jsonText(v: Any): String = when (v) {
            is String -> JSONObject.quote(v)
            JSONObject.NULL -> "null"
            else -> v.toString()
        }

        internal fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

        /**
         * `decryptFromSender` (PWv1, card 10 `crossOwner` `open`): the head names
         * key and iv for [my] (a private JWK's text) under [sealId], AES-GCM opens
         * the rest. Null when it does not open. Also used by [NestCarryIn].
         */
        internal fun openSealed(core: AppCore, my: String, sealId: String, buf: ByteArray): ByteArray? = try {
            if (buf.size < HEADER_LEN) {
                null
            } else {
                val head = buf.copyOfRange(0, HEADER_LEN).joinToString("") { "%02x".format(it.toInt() and 0xff) }
                val q = JSONObject().put("q", "open").put("my", my).put("deviceId", sealId).put("head", head).put("len", buf.size)
                val opened = obj(core.ask(CARD_CLOUD, "crossOwner", q)?.orNull())
                val key = hex(opened?.optString("key").orEmpty())
                val iv = hex(opened?.optString("iv").orEmpty())
                if (opened == null || opened.has("throws") || key.isEmpty() || iv.isEmpty()) {
                    null
                } else {
                    val c = Cipher.getInstance("AES/GCM/NoPadding")
                    c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
                    c.doFinal(buf, HEADER_LEN, buf.size - HEADER_LEN)
                }
            }
        } catch (e: Exception) {
            null
        }

        /** ECDSA P-256 over SHA-256; [sig] raw `r‖s` (64 bytes, TS `signData`). Also used by [NestCarryIn]. */
        internal fun verify(x: ByteArray, y: ByteArray, sig: ByteArray, data: ByteArray): Boolean {
            if (sig.size != 64) return false
            val params = AlgorithmParameters.getInstance("EC").apply { init(ECGenParameterSpec("secp256r1")) }
                .getParameterSpec(ECParameterSpec::class.java)
            val key = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(BigInteger(1, x), BigInteger(1, y)), params))
            return Signature.getInstance("SHA256withECDSA").run {
                initVerify(key)
                update(data)
                verify(rawToDer(sig))
            }
        }

        private fun rawToDer(raw: ByteArray): ByteArray {
            fun int(half: ByteArray): ByteArray {
                var b = half.dropWhile { it == 0.toByte() }.toByteArray()
                if (b.isEmpty()) b = byteArrayOf(0)
                if (b[0].toInt() and 0x80 != 0) b = byteArrayOf(0) + b
                return byteArrayOf(0x02, b.size.toByte()) + b
            }
            val body = int(raw.copyOfRange(0, 32)) + int(raw.copyOfRange(32, 64))
            return byteArrayOf(0x30, body.size.toByte()) + body
        }
    }
}
