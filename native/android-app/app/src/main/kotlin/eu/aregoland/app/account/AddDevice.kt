package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import eu.aregoland.core.sealForRecipient
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * This phone brings another device into the account (card 2 „Adding a device
 * on Android", cover 4476bw): the counterpart of [JoinAccount], the web's
 * `sendAccountAnchorToNewDevice` and `waitForAccountAnchorAck`
 * (`device-pairing.ts`) with `requestDeviceHold` (`device-hold.ts`).
 *
 *  1. The server has to know the account, else the new device finds nothing
 *     ([OwnAccount.ensureRegistered]); a child linked without an anchor gets one.
 *  2. The server is asked BEFORE anything leaves (1951b): a child under 12
 *     needs a guardian's yes. No answer is a no (S10).
 *  3. The anchor — hash, account secret, the number the acknowledgement is
 *     proven over, the short code, the proof fingerprint, this device's
 *     voucher — sealed for the scanned key, into the new device's inbox room.
 *  4. The short code is shown here and typed there (1301ab).
 *  5. Only an acknowledgement whose proof fits is success (1301aq); the id the
 *     device really joined under enters the own list, proven twice (1989s,
 *     1989y).
 *
 * Every rule and stored value is the core's (card 2 `pairing`, `deviceHold`,
 * `roster`, `proofFp`, `secret`). Blocking: off the main thread.
 */
class AddDevice(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    private val account: OwnAccount,
    /** `relayToInbox`: a frame into another device's inbox room ([OwnSession.relayToInbox]). */
    private val relay: (target: String, frame: String) -> Boolean,
    private val random: SecureRandom = SecureRandom(),
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** The new device belongs to the account: the own-device line asks for the list at once (`refreshOwnDeviceList`, 4476bx). */
    @Volatile var onJoined: () -> Unit = {}

    sealed interface Outcome {
        /** The new device proved that it belongs to the account now. */
        object Confirmed : Outcome
        /** The anchor went out, no proven answer came in time. */
        object Unconfirmed : Outcome
        /** Nothing left this phone: a guardian has to say yes first; [guardians] by name, as this phone calls them. */
        class Held(val guardians: List<String>) : Outcome
        /** Nothing was reached; [why] is for the log, never a text for the person. */
        class Failed(val why: String) : Outcome
    }

    private class Stop(val why: String) : Exception(why)

    private class HeldBack : Exception()

    private class Waiter(val scanner: String, val target: String) {
        val done = CountDownLatch(1)
    }

    private val waiters = CopyOnWriteArrayList<Waiter>()
    private val guardians = GuardianFacts(core)

    /**
     * Adds the device of a scanned code ([target], the core's `deviceCode`:
     * `{deviceId, publicKeyJwk, sealPublicKeyJwk?}`). [onCode] gets the short
     * code to show as soon as the anchor is out; then this waits for the
     * acknowledgement — a person types the code meanwhile.
     */
    fun add(target: JSONObject, onCode: (String) -> Unit): Outcome {
        var waiter: Waiter? = null
        return try {
            val me = keys.current() ?: throw Stop("no_identity")
            val id = target.getString("deviceId")
            // Listening starts before the anchor leaves, and so does the time.
            val until = now() + ACK_TIMEOUT_MS
            waiter = Waiter(me.deviceId, id).also(waiters::add)
            onCode(send(me, id, target))
            val confirmed = waiter.done.await((until - now()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
            if (confirmed) forgetHeld(id)
            Log.i(TAG, "device added confirmed=${if (confirmed) 1 else 0}")
            if (confirmed) runCatching { onJoined() }
            if (confirmed) Outcome.Confirmed else Outcome.Unconfirmed
        } catch (_: HeldBack) {
            Log.i(TAG, "held for a guardian, nothing went out")
            Outcome.Held(runCatching { guardians.names(shareable = false) }.getOrDefault(emptyList()))
        } catch (e: Stop) {
            Log.w(TAG, "add failed ${e.why}")
            Outcome.Failed(e.why)
        } catch (e: Exception) {
            Log.w(TAG, "add failed ${e.javaClass.simpleName}")
            Outcome.Failed(e.javaClass.simpleName)
        } finally {
            waiter?.let(waiters::remove)
        }
    }

    /** `sendAccountAnchorToNewDevice`: the short code the new device asks for. */
    private fun send(me: DeviceKeys.Identity, target: String, code: JSONObject): String {
        val hash = account.anchorFor(me) ?: throw Stop("no_eudi_hash")
        requestHold(me, target, code)
        val secret = account.ensureSecret() ?: throw Stop("storage_full")
        val nonce = KeyMath.b64url(ByteArray(32).also(random::nextBytes))
        act("pairing", JSONObject().put("op", "remember").put("kind", "device").put("target", target).put("nonce", nonce))
        val pairCode = newPairCode()
        val anchor = JSONObject().put("v", ANCHOR_VERSION).put("eudi_hash", hash).put("account_secret", secret)
            .put("ack_nonce", nonce).put("pair_code", pairCode)
        proofFingerprint()?.let { anchor.put("proof_fp", it) }
        anchor.put("link_proof", voucher(me, target, hash))
        if (!relay(target, frame("device_add_anchor", me, seal(target, code, anchor)))) throw Stop("not_sent")
        return pairCode
    }

    /** `requestDeviceHold`: throws unless the server lets the anchor go. */
    private fun requestHold(me: DeviceKeys.Identity, target: String, code: JSONObject) {
        val body = JSONArray()
            .put(JSONArray().put("action").put("request"))
            .put(JSONArray().put("new_device_id").put(target))
        val answer = try {
            NetProbe.timed("identity-device-hold", body) { b ->
                line.call("identity-device-hold", me.deviceId, emptyList(), "[]", b, me.publicKeyJwk, null, keys.signer(me))
            }
        } catch (_: CoreFault) {
            throw Stop("hold_no_answer")
        }
        if (answer.status.toInt() !in 200..299) throw Stop("hold_${answer.status}")
        val word = runCatching { JSONTokener(answer.body).nextValue() as? JSONObject }.getOrNull()?.opt("status") ?: JSONObject.NULL
        when (core.ask(CARD_ACCOUNT, "deviceHold", JSONObject().put("q", "status").put("answer", word)).orNull() as? String) {
            null -> throw Stop("hold_bad_answer")
            "pending" -> {
                act("deviceHold", JSONObject().put("op", "rememberSent").put("target", code.toString()).put("at", now()))
                // Without the notice the new device tells the reason without names once it asks.
                runCatching { holdNotice(me, target, code) }.onFailure { Log.w(TAG, "hold notice failed: ${it.javaClass.simpleName}") }
                throw HeldBack()
            }
            "linked" -> forgetHeld(target)
            else -> Unit
        }
    }

    /** `sendHoldNotice`: only the guardians' names, never my nickname for one (1727al). */
    private fun holdNotice(me: DeviceKeys.Identity, target: String, code: JSONObject) {
        val notice = JSONObject().put("v", 1).put("guardian_names", JSONArray(guardians.names(shareable = true)))
        relay(target, frame("device_hold_notice", me, seal(target, code, notice)))
    }

    private fun forgetHeld(target: String) {
        act("deviceHold", JSONObject().put("op", "forgetSent").put("id", target))
    }

    /** Sealed for the seal key where the code carries one (a hardware identity opens nothing, 876y). */
    private fun seal(target: String, code: JSONObject, content: JSONObject): String =
        sealForRecipient(target, (code.optJSONObject("sealPublicKeyJwk") ?: code.getJSONObject("publicKeyJwk")).toString(), content.toString())

    private fun frame(type: String, me: DeviceKeys.Identity, sealed: String): String =
        JSONObject().put("type", type).put("sealed", sealed).put("from", me.deviceId).toString()

    /** The account's proof fingerprint without its chain: a fresh device has nothing to replace (2941cq, 5356o). */
    private fun proofFingerprint(): JSONObject? {
        val text = core.ask(CARD_ACCOUNT, "proofFp", JSONObject().put("q", "get")).orNull() as? String ?: return null
        return JSONObject(text).also { it.put(if (it.optInt("v") == 2) "links" else "reveals", JSONArray()) }
    }

    /** `signPersonVoucher` (5713): this device vouches for the shown id. */
    private fun voucher(me: DeviceKeys.Identity, target: String, hash: String): JSONObject {
        val at = iso(now())
        val signature = keys.signer(me).sign(me.deviceId + "identity_link_person" + target + hash + at) ?: throw Stop("sign")
        return JSONObject().put("kind", "person").put("device_id", me.deviceId).put("public_key_jwk", JSONObject(me.publicKeyJwk))
            .put("for", target).put("signature", signature).put("timestamp", at)
    }

    /** 256 is a multiple of the alphabet's 32: the remainder keeps every character equally likely. */
    private fun newPairCode(): String =
        ByteArray(PAIR_CODE_LENGTH).also(random::nextBytes).joinToString("") { PAIR_CODE_CHARSET[(it.toInt() and 0xff) % PAIR_CODE_CHARSET.length].toString() }

    // ── the acknowledgement ─────────────────────────────────────────────────

    /** The signed-in line's frames ([ServerFrames]). */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != "device_add_anchor_ack" || waiters.isEmpty()) return
        val from = normalized(frame.opt("from") as? String ?: return)
        if (from.isEmpty()) return
        for (w in waiters) {
            if (normalized(w.target) != from) continue
            val verdict = pairing(
                JSONObject().put("q", "judgeAck").put("kind", "device").put("scanner", w.scanner).put("target", w.target)
                    .put("proof", frame.opt("proof") ?: JSONObject.NULL),
            )
            // A proof that does not fit comes from no real device: keep waiting.
            if (verdict != "accept") {
                Log.w(TAG, "acknowledgement without a fitting proof dropped")
                continue
            }
            runCatching { noteJoined(w, frame.optJSONObject("joined")) }.onFailure { Log.w(TAG, "joined device not noted: ${it.javaClass.simpleName}") }
            w.done.countDown()
        }
    }

    /**
     * 1989s/1989y: the id the device joined under, into the own list — named
     * by the scanned device (its proof) and held by the joined one (its own
     * key's signature). Without both nothing is written; the device sync
     * brings the entry then.
     */
    private fun noteJoined(w: Waiter, joined: JSONObject?) {
        val id = (joined?.opt("device_id") as? String).orEmpty()
        val key = joined?.optJSONObject("public_key_jwk")
        if (joined == null || id.isEmpty() || key == null) return
        val named = pairing(
            JSONObject().put("q", "judgeJoined").put("scanner", w.scanner).put("qrTarget", w.target).put("joined", id)
                .put("proof", joined.opt("proof") ?: JSONObject.NULL),
        ) == "accept"
        val holds = named && pairing(
            JSONObject().put("q", "joinedHolds").put("scanner", w.scanner).put("qrTarget", w.target).put("joined", id)
                .put("key", key).put("proof", joined.opt("key_proof") ?: JSONObject.NULL),
        ) == true
        // `isKeySelfCertifying`: the key has to be the id's own (1949).
        val fits = holds && core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", id).put("jwk", key.toString())) == true
        if (!fits) {
            Log.w(TAG, "joined id not proven, not noted")
            return
        }
        val device = JSONObject().put("deviceId", id).put("publicKeyJwk", key).put("isMain", false).put("updatedAt", iso(now())).toString()
        val admitted = core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "admit").put("device", device).put("forgotten", false).put("selfId", w.scanner)) == true
        if (admitted) act("roster", JSONObject().put("op", "merge").put("device", device).put("selfId", w.scanner))
        Log.i(TAG, "joined device noted=${if (admitted) 1 else 0}")
    }

    private fun normalized(id: String): String = pairing(JSONObject().put("q", "normalizedId").put("id", id)) as String

    private fun pairing(question: JSONObject): Any? = core.ask(CARD_ACCOUNT, "pairing", question)

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue().orNull()

    private companion object {
        const val TAG = "AddDevice"
        const val ANCHOR_VERSION = 1

        /** `pairing-code-gate.ts`; the core's `PAIR_CODE_*` and `PAIR_ACK_TIMEOUT_MS`. */
        const val PAIR_CODE_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        const val PAIR_CODE_LENGTH = 6
        const val ACK_TIMEOUT_MS = 180_000L

        /** `new Date(ms).toISOString()`. */
        fun iso(ms: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
