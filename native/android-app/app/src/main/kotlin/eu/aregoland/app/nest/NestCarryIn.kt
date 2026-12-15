package eu.aregoland.app.nest

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.KeyMath
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * A packet a contact's Nest brings for that contact while all of their
 * devices are off (card 0 App Module.md 0.135 „Carried packets (6147fu)") —
 * the web's `nest-carry-receive.ts` `handleNestCarry` on the native app.
 *
 * It comes into my inbox room (`inbox:<me>`, handed out by the session's
 * frame reader, 6147fy) as
 * `{type:'nest_carry', v:1, id, from, jwk, sealed, carrier}`: `sealed` is
 * PWv1 to THIS device's sealing key of `{inner, sig, to, at}`, `inner` the
 * packet `{tag, payload}` exactly as the line carries it, `sig` the contact
 * device's identity key over the core's `carrySigned` string.
 *
 * Checked, not believed — every rule is the core's (card 10 part
 * `nestCarry`): the frame's shape (`frame`), `from` is the fingerprint of
 * `jwk` (`sameDevice`), the seal opens with this device's opening key (the
 * seal key of 6331, [DeviceSealKey][eu.aregoland.app.account.DeviceSealKey])
 * and names this device (`opened`), the signature holds, and the packet's way
 * (`route`). Only the `mail` way is taken here: the packet runs through the
 * line's own readers for the pair room to `from` ([sink], `LineInbox.fromNest`
 * — the same blocked/unknown checks and de-duplication as a line frame).
 *
 * Not here yet: a house leave (`leave`, needs the native houses of 4478) and
 * what comes with a body over a line from the contact's Nest (`body`, `copy`):
 * those stay unanswered, so the Nest keeps the order and tries again.
 *
 * The receipt: only for what was FILED, `nest_carry_ack` signed by this
 * device into `inbox:<carrier>` once ([relay]); the Nest then takes the order
 * out of the contact's outbox. Every packet not taken leaves a content-free
 * log line with its reason (the web's Diagnose „sync" lines, 6314).
 */
class NestCarryIn(
    private val core: AppCore,
    /** This device's id, null before an identity stands. */
    private val me: () -> String?,
    /** The private seal JWK's text that opens what is sealed to this device; null = none laid. */
    private val openingKey: () -> String?,
    /** `signData` by the device key, raw `r‖s` base64; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key. */
    private val publicJwk: () -> JSONObject?,
    /** The line's intake for one packet of a pair room: true = filed. */
    private val sink: (room: String, tag: String, payload: String) -> Boolean,
    /** One frame's text into `inbox:<target>`, sent once. */
    private val relay: (target: String, frame: String) -> Boolean,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "nest-carry-in").apply { isDaemon = true } }

    /** The session's frames: only `nest_carry` is taken, off the reader's thread. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE) return
        runner.execute {
            val outcome = try {
                take(frame)
            } catch (e: Exception) {
                notTaken("not-filed", "error ${e.javaClass.simpleName}", frame.opt("from"))
            }
            Log.i(TAG, "nest carry outcome=$outcome")
        }
    }

    /** One frame: `filed`, `refused` or `not-filed`. */
    private fun take(msg: JSONObject): String {
        val from0 = msg.opt("from")
        val ok = carry("frame", JSONObject().put("msg", msg.toString()).put("sealedMax", SEALED_MAX))
        if (ok != true) return notTaken("refused", "frame", from0)
        val id = msg.getString("id")
        val from = msg.getString("from")
        val carrier = msg.getString("carrier")
        val jwk = msg.getJSONObject("jwk")
        val mine = me() ?: return notTaken("refused", "no-identity", from)
        if (same(from, mine)) return notTaken("refused", "own", from)
        val x = unb64url(jwk.getString("x"))
        val y = unb64url(jwk.getString("y"))
        if (x == null || y == null || !same(KeyMath.deviceId(x, y), from)) return notTaken("refused", "author-key", from)
        val opening = openingKey() ?: return notTaken("refused", "no-opening-key", from)
        val sealed = runCatching { Base64.decode(msg.getString("sealed"), Base64.DEFAULT) }.getOrNull()
            ?: return notTaken("refused", "seal", from)
        // Sealed to a key this device does not open with (another device, or a key it holds no more).
        val plain = OwnNestMail.openSealed(core, opening, mine, sealed) ?: return notTaken("refused", "seal", from)
        val opened = runCatching { JSONObject(String(plain, Charsets.UTF_8)) }.getOrNull() ?: return notTaken("refused", "seal", from)
        if (carry("opened", JSONObject().put("opened", opened.toString()).put("me", mine)) != true) return notTaken("refused", "not-for-me", from)
        val inner = opened.getString("inner")
        val signed = carry("carrySigned", JSONObject().put("to", opened.getString("to")).put("from", from).put("id", id)
            .put("sha", OwnNestMail.sha256Hex(inner.toByteArray(Charsets.UTF_8)))) as? String ?: return notTaken("refused", "signature", from)
        val sig = runCatching { Base64.decode(opened.getString("sig"), Base64.DEFAULT) }.getOrNull()
        if (sig == null || !runCatching { OwnNestMail.verify(x, y, sig, signed.toByteArray(Charsets.UTF_8)) }.getOrDefault(false)) {
            return notTaken("refused", "signature", from)
        }
        val packet = runCatching { JSONObject(inner) }.getOrNull() ?: return notTaken("refused", "packet", from)
        val way = carry("route", JSONObject().put("packet", packet.toString()).put("from", from).put("further", false).put("hasBody", false))
        if (way == "refused" || way !is String) return notTaken("refused", "route", from)
        // A leave needs the native houses (4478); the order stays at the Nest.
        if (way != "mail") return notTaken("not-filed", way, from)
        val room = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "room").put("a", mine).put("b", from)) as? String
            ?: return notTaken("not-filed", "no-room", from)
        val filed = runCatching { sink(room, packet.getString("tag"), packet.getString("payload")) }.getOrDefault(false)
        if (!filed) return notTaken("not-filed", way, from)
        receipt(id, from, mine, carrier)
        Log.i(TAG, "nest carry taken from=${short(from)}")
        return "filed"
    }

    /** `nest_carry_ack` into `inbox:<carrier>`; none when this device would not sign (the line's own receipt clears it later). */
    private fun receipt(id: String, from: String, mine: String, carrier: String) {
        try {
            val at = OwnNestCard.isoNow()
            val data = carry("ackSigned", JSONObject().put("id", id).put("from", mine).put("to", from).put("at", at)) as? String ?: return
            val sig = sign(data) ?: return
            val pub = publicJwk() ?: return
            val key = JSONObject().put("kty", pub.optString("kty")).put("crv", pub.optString("crv")).put("x", pub.optString("x")).put("y", pub.optString("y"))
            val ack = JSONObject().put("type", "nest_carry_ack").put("v", 1).put("id", id).put("from", mine).put("to", from)
                .put("at", at).put("jwk", key).put("sig", sig)
            if (!relay(carrier, ack.toString())) Log.i(TAG, "nest carry receipt not sent to=${short(carrier)}")
        } catch (e: Exception) {
            Log.i(TAG, "nest carry receipt failed: ${e.javaClass.simpleName}")
        }
    }

    private fun carry(q: String, args: JSONObject): Any? = core.ask(CARD_CLOUD, "nestCarry", args.put("q", q))?.orNull()

    private fun same(a: String, b: String): Boolean =
        carry("sameDevice", JSONObject().put("a", JSONObject.quote(a)).put("b", JSONObject.quote(b))) == true

    /** Content-free: the outcome, the reason and the author's short id (the web's `notTaken`, 6314). */
    private fun notTaken(outcome: String, why: String, from: Any?): String {
        val who = (from as? String)?.takeIf { it.isNotEmpty() }?.let { " from=${short(it)}" }.orEmpty()
        Log.i(TAG, (if (outcome == "refused") "nest carry dropped: " else "nest carry not filed: ") + why + who)
        return outcome
    }

    private companion object {
        const val TAG = "NestCarryIn"
        const val TYPE = "nest_carry"
        /** TS `NEST_MAIL_MAX_SEALED_CHARS`: ceil(8 MiB · 16 / 9) + 128 KiB. */
        const val SEALED_MAX = 15_044_153.0

        fun short(id: String): String = id.replace(Regex("^AC-", RegexOption.IGNORE_CASE), "").replace("-", "").uppercase().take(6)

        fun unb64url(t: String): ByteArray? =
            runCatching { Base64.decode(t, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP) }.getOrNull()
    }
}
