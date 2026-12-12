package eu.aregoland.app.nest

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.KeyMath
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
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
 * again for an hour (`mailboxSkip`). Mail with a body, the sealed list and the
 * own card stay with the next parts (6147fs, ft). One round at a time, off the
 * main thread.
 */
class OwnNestMail(
    private val core: AppCore,
    private val nest: OwnNest,
    private val me: () -> String?,
    private val sink: (room: String, tag: String, payload: String) -> Boolean,
) {
    private val running = AtomicBoolean(false)
    private val noMailboxAt = ConcurrentHashMap<String, Long>()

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
            var taken = 0
            var left = 0
            var since = 0.0
            var nestId = ""
            for (page in 0 until pages()) {
                val res = try {
                    nest.fetch("$base/nest/mail?since=${num(since)}", keys, piece = OwnNest.Piece(answer = true))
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
                    val named = answer.optJSONObject("nest")?.let { n -> JSONObject().put("nest", JSONObject().put("id", n.opt("id") ?: JSONObject.NULL)) }
                        ?: JSONObject().put("nest", answer.opt("nest") ?: JSONObject.NULL)
                    nestId = take("nestIdOf", JSONObject().put("answer", named.toString()).put("epId", ep.deviceId?.let(JSONObject::quote) ?: "null")) as? String ?: ""
                }
                // An older Nest that does not name itself, at an address without a known id: nothing can be checked.
                if (nestId.isEmpty()) break
                val items = answer.optJSONArray("items") ?: JSONArray()
                val done = mutableListOf<String>()
                for (i in 0 until items.length()) {
                    val row = items.optJSONObject(i)
                    since = (take("nextSince", JSONObject().put("seq", row?.opt("seq")?.let(::jsonText) ?: "null").put("since", since)) as? Number)?.toDouble() ?: since
                    if (row == null) continue
                    when (one(row, nestId, mine)) {
                        true -> row.optString("id").takeIf { it.isNotEmpty() }?.let(done::add)
                        false -> left++
                        null -> Unit
                    }
                }
                taken += tell(base, keys, done)
                if (take("pageEnd", JSONObject().put("more", answer.opt("more")?.let(::jsonText) ?: "null").put("count", items.length())) == true) break
            }
            if (taken > 0 || left > 0) Log.i(TAG, "nest mail taken: taken=$taken left=$left")
        }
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
    private fun tell(base: String, keys: eu.aregoland.core.NestKeys, done: List<String>): Int {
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
