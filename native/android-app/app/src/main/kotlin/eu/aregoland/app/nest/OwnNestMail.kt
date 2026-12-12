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
 * opened with the Nest's mail key ([mailKeyFor]). Mail with a body and the own
 * card stay with the next parts (6147ft). One round at a time, off the main
 * thread.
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
    private val mailKeys = ConcurrentHashMap<String, JSONObject>()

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
            if (nest.unreachable(base)) continue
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

    private class Tally(var taken: Int = 0, var left: Int = 0, var nestId: String = "")

    /**
     * The pages of one list: [sealed] = the mail key's private JWK for the
     * `v=2` list, or null for the plain rows. Answers the first page's answer.
     */
    private fun pages(base: String, keys: NestKeys, ep: OwnNest.Endpoint, mine: String, sealed: JSONObject?, tally: Tally): JSONObject? {
        var since = 0.0
        var first: JSONObject? = null
        for (page in 0 until pages()) {
            val res = try {
                nest.fetch("$base/nest/mail?since=${num(since)}${if (sealed != null) "&v=2" else ""}", keys, piece = OwnNest.Piece(answer = true))
            } catch (e: Exception) {
                Log.i(TAG, "list failed: ${e::class.simpleName}")
                break
            }
            if (!res.ok) {
                if (res.status == 404) noMailboxAt[base] = System.currentTimeMillis()
                else Log.i(TAG, "list failed: status=${res.status}")
                break
            }
            noMailboxAt.remove(base)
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
                when (one(item, tally.nestId, mine)) {
                    true -> row.optString("id").takeIf { it.isNotEmpty() }?.let(done::add)
                    false -> tally.left++
                    null -> Unit
                }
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
            nest.fetch("$base/nest/mail/key", keys, method = "POST", headers = mapOf("Content-Type" to "application/octet-stream"), body = body, piece = OwnNest.Piece())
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

    /** `decryptFromSender` (PWv1, card 10 `crossOwner` `open`): the head names key and iv, AES-GCM opens the rest. */
    private fun openFromSender(priv: JSONObject, buf: ByteArray): ByteArray? {
        if (buf.size < HEADER_LEN) return null
        val head = buf.copyOfRange(0, HEADER_LEN).joinToString("") { "%02x".format(it.toInt() and 0xff) }
        val q = JSONObject().put("q", "open").put("my", priv.toString()).put("deviceId", MAIL_SEAL_ID).put("head", head).put("len", buf.size)
        val a = core.ask(CARD_CLOUD, "crossOwner", q)?.orNull()
        val opened = (if (a is String) runCatching { JSONObject(a) }.getOrNull() else a as? JSONObject) ?: return null
        if (opened.has("throws")) return null
        val key = hex(opened.optString("key"))
        val iv = hex(opened.optString("iv"))
        if (key.isEmpty() || iv.isEmpty()) return null
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        return c.doFinal(buf, HEADER_LEN, buf.size - HEADER_LEN)
    }

    /** One item: true = it may leave the Nest, false = it stays, null = the body kind, left for 6147ft. */
    private fun one(item: JSONObject, nestId: String, mine: String): Boolean? {
        if (!holds(item, nestId)) {
            Log.i(TAG, "nest mail dropped: signature")
            return true
        }
        val inner = take("innerPacket", JSONObject().put("inner", item.optString("inner"))) as? String
        val packet = inner?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return true
        val tag = packet.optString("tag")
        if (tag == BODY_TAG) return false
        val from = item.optString("from")
        val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", from)) as? String ?: return false
        return runCatching { sink(room, tag, packet.optString("payload")) }.getOrDefault(false)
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
            nest.fetch("$base/nest/mail/taken", keys, method = "POST", headers = mapOf("Content-Type" to "application/octet-stream"), body = body, piece = OwnNest.Piece())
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

        private fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

        /** ECDSA P-256 over SHA-256; [sig] raw `r‖s` (64 bytes, TS `signData`). */
        private fun verify(x: ByteArray, y: ByteArray, sig: ByteArray, data: ByteArray): Boolean {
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
