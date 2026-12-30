package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.people.RequestReceive
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Door C of the first run without its screen: this phone joins an account that
 * already exists (card 2 „Joining an account on Android", cover 4476bu) — the
 * receiving half of the web's `OnboardingScreen` door C, `device-pairing.ts`,
 * `pairing-code-gate.ts` and `addThisDeviceToEudi` (auth/identity.ts).
 *
 *  1. [code]: what this phone shows, `AG1d:<id>:<key>:<seal key>`. The third
 *     part is there because the identity key lies in the key store and opens
 *     nothing: the other device seals the account's anchor to the seal key.
 *  2. [onFrame] `device_add_anchor`: the sealed anchor, opened here. It is
 *     COLLECTED, never taken: anybody who saw the code can send one (1301ab).
 *  3. [join]: the person types the short code the other device shows; only the
 *     anchor carrying it counts (the core's `pairing` `pick`).
 *  4. The account behind the anchor (`/eudi/recover`), its secret and proof
 *     fingerprint, then a NEW key for this phone, staged in the core until the
 *     server took the link (`/identity/link`, 2942c). Only then it replaces
 *     the stored identity.
 *  5. The acknowledgement to the other device, with the proofs over the number
 *     that lay in the anchor (1301u, 1989s, 1989y).
 *
 * A child account under 12 takes a further device only with a guardian's yes
 * (1951b): [Outcome.Held], and [onFrame] keeps the notice who is asked.
 *
 * Every rule and every stored value is the core's (card 2 `pairing`,
 * `identity`, `deviceHold`, `proofFp`, `restore`); here stand the key store,
 * the requests and the order of the steps. Blocking: off the main thread.
 */
class JoinAccount(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    private val seal: DeviceSealKey,
    /** The server's attestation nonce ([OwnAccount.challenge]). */
    private val challenge: () -> ByteArray,
    /** What this phone is called in the device list until the person renames it (`deviceProfile.kind.android`). */
    private val deviceName: String,
    /** `relayToInbox`: a frame into another device's inbox room ([OwnSession.relayToInbox]). */
    private val relay: (target: String, frame: String) -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
) {
    sealed interface Outcome {
        /** Nothing came from the other device yet. */
        object Empty : Outcome
        /** Only anchors without a code came: the other device runs an old version. */
        object OnlyLegacy : Outcome
        object WrongCode : Outcome
        /** This phone belongs to the account; [acknowledged] = the other device is being told. */
        class Joined(val identity: DeviceKeys.Identity, val acknowledged: Boolean) : Outcome
        /** A guardian has to say yes first. */
        object Held : Outcome
        /** Nothing changed on this phone; [why] is a rule's word for the log, never a text for the person. */
        class Failed(val why: String) : Outcome
    }

    /** What became of a link the server may have taken before the answer came (2942aj). */
    enum class Staged { NONE, ADOPTED, NOT_LINKED, UNKNOWN }

    /** What lies in the inbox: an anchor with a code, one without. */
    class Seen(val coded: Boolean, val legacy: Boolean)

    /** Told on the frame reader's thread when an anchor came in. */
    @Volatile
    var onSeen: (Seen) -> Unit = {}

    /** Told when the waiting for a guardian changed. */
    @Volatile
    var onHold: () -> Unit = {}

    private var inbox: Any? = null

    /**
     * The code this phone shows. Makes the onboarding identity and the seal
     * key when there are none; null when the stored identity does not read or
     * the store keeps no seal key. Starts a new collection of anchors.
     */
    @Synchronized
    fun code(): String? {
        val me = when (val made = keys.ensure("", challenge())) {
            is DeviceKeys.Made.Existing -> made.identity
            is DeviceKeys.Made.Created -> made.identity
            DeviceKeys.Made.Unreadable -> return null
        }
        val sealKey = seal.ensureKey() ?: return null
        clear()
        inbox = act("pairing", JSONObject().put("op", "inboxOpen"))
        val body = "${me.deviceId}:${rawPoint(me.publicKeyJwk)}:${rawPoint(sealKey)}"
        val stamped = core.ask(CARD_PEOPLE, "wire", JSONObject().put("q", "stamp").put("type", "device").put("body", JSONObject.quote(body)))
        return JSONTokener(stamped as String).nextValue() as String
    }

    /** The screen went: what was collected goes. */
    @Synchronized
    fun clear() {
        inbox?.let { act("pairing", JSONObject().put("op", "inboxClear").put("inbox", it)) }
        inbox = null
    }

    /** The signed-in line's frames ([ServerFrames]). */
    fun onFrame(type: String, frame: JSONObject) {
        try {
            when (type) {
                "device_add_anchor" -> collect(frame)
                "device_hold_notice" -> holdNotice(frame.opt("sealed") as? String ?: return)
                "device_hold_changed" -> holdNudge()
            }
        } catch (e: Exception) {
            Log.w(TAG, "$type failed: ${e.javaClass.simpleName}")
        }
    }

    private fun collect(frame: JSONObject) {
        val sealed = (frame.opt("sealed") as? String).orEmpty()
        val me = keys.current() ?: return
        if (sealed.isEmpty()) return
        val plain = RequestReceive.open(core, seal.openingKey(), me.deviceId, sealed)
        if (plain == null) {
            // A stranger's or a broken one: it was not for this phone.
            Log.i(TAG, "anchor not opened")
            return
        }
        val anchor = try {
            JSONObject(core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "readAnchor").put("plain", plain.toString())) as String)
        } catch (_: CoreFault.Refused) {
            Log.i(TAG, "anchor opened, but is none")
            return
        }
        voucher(plain.opt("link_proof"))?.let { anchor.put("linkProof", it) }
        (frame.opt("from") as? String)?.takeIf { it.isNotEmpty() }?.let { anchor.put("from", it) }
        val seen = synchronized(this) {
            val box = inbox ?: return
            act("pairing", JSONObject().put("op", "inboxAdd").put("inbox", box).put("anchor", anchor.toString()))
            val flags = core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "inbox").put("inbox", box)) as JSONObject
            Seen(flags.optBoolean("hasCoded"), flags.optBoolean("hasLegacy"))
        }
        Log.i(TAG, "anchor opened code=${if (anchor.opt("pairCode") is String) 1 else 0}")
        onSeen(seen)
    }

    /** What the person typed in the code's form (its alphabet, at most its length). */
    fun normalize(typed: String): String =
        core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "normalizeCode").put("input", typed)) as String

    /** Joins with the code the person typed. */
    fun join(typed: String): Outcome {
        val anchor = synchronized(this) {
            val box = inbox ?: return Outcome.Empty
            val pick = core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "pick").put("inbox", box).put("typed", typed)) as JSONObject
            Log.i(TAG, "join tapped pick=${pick.optString("kind")}")
            when (pick.optString("kind")) {
                "match" -> JSONObject(pick.getString("anchor"))
                "only-legacy" -> return Outcome.OnlyLegacy
                "no-match" -> return Outcome.WrongCode
                else -> return Outcome.Empty
            }
        }
        return try {
            take(anchor)
        } catch (e: Stop) {
            Log.w(TAG, "join failed ${e.why}")
            if (e.why == HELD) Outcome.Held else Outcome.Failed(e.why)
        } catch (e: Exception) {
            Log.w(TAG, "join failed ${e.javaClass.simpleName}")
            Outcome.Failed(e.javaClass.simpleName)
        }
    }

    private fun take(anchor: JSONObject): Outcome {
        val hash = anchor.getString("eudiHash").trim()
        // The id the other device waits for is the one in the shown code; the link makes a new one.
        val shown = keys.current() ?: throw Stop("no_identity")
        val account = recover(hash) ?: throw Stop("account_not_found")
        // 876: a child's replacement phone gets its guardians witnessed by the
        // guardian's own device, before the first `auth_ok` names them.
        val guardians = anchor.optJSONArray("guardianIds") ?: JSONArray()
        for (i in 0 until guardians.length()) {
            act("family", JSONObject().put("op", "addAnchor").put("id", guardians.getString(i)).put("now", now()), CARD_PEOPLE)
        }
        // 2942c: the secret stands before the link; the other way round a crash
        // in between leaves a linked phone with a wrong secret of its own.
        (anchor.opt("accountSecret") as? String)?.let(::putSecret)
        val fp = anchor.opt("proofFp")?.orNull()
        act("proofFp", JSONObject().put("op", "take").apply { if (fp != null) put("raw", if (fp is String) JSONObject.quote(fp) else fp.toString()) })
        val joined = link(hash, account, shown, anchor.optJSONObject("linkProof"))
        val from = (anchor.opt("from") as? String).orEmpty()
        val told = from.isNotEmpty() && acknowledge(from, shown, joined, anchor.opt("ackNonce") as? String)
        Log.i(TAG, "linked, confirming to the other device ack=${if (told) 1 else 0}")
        clear()
        return Outcome.Joined(joined, told)
    }

    /** `recoverByEudiHash`: the account behind the anchor, null when there is none. Any other answer says nothing about it. */
    private fun recover(hash: String): JSONObject? {
        val body = JSONArray().put(JSONArray().put("eudi_hash").put(hash))
        val answer = send("eudi-recover", "", body, null, null) ?: throw Stop("recover_no_answer")
        if (answer.status.toInt() !in 200..299) throw Stop("recover_${answer.status}")
        val data = json(answer.body) ?: throw Stop("recover_unreadable")
        return data.takeIf { it.opt("found") == true && (it.opt("device_id") as? String).orEmpty().isNotEmpty() }
    }

    /** `addThisDeviceToEudi`: the new identity, staged until the server's yes, then stored. */
    private fun link(hash: String, account: JSONObject, previous: DeviceKeys.Identity, voucher: JSONObject?): DeviceKeys.Identity {
        val lying = staged()
        if (lying != null && lying.hash != hash) {
            // 2942aj: the server may have taken that link. Never thrown away unasked.
            when (resume()) {
                Staged.NOT_LINKED -> discard()
                Staged.UNKNOWN -> throw Stop("link_pending")
                else -> Unit
            }
        }
        val again = lying?.takeIf { it.hash == hash }
        val record: StagedLink = again ?: run {
            val name = account.optJSONObject("profile")?.opt("displayName") as? String
            val f = keys.fresh(name, challenge())
            val chain = f.attestationChain?.let(::JSONArray)
            val kept = act("identity", JSONObject().put("op", "stage").put("hash", hash).put("text", f.text).put("chain", chain ?: JSONObject.NULL))
            if (kept != true) {
                keys.drop(f.identity.keystoreAlias)
                throw Stop("storage_full")
            }
            StagedLink(hash, f.identity, f.text, chain)
        }
        val nameBefore = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceNameRaw")).orNull()
        act("identity", JSONObject().put("op", "setDeviceName").put("name", deviceName))
        try {
            val answer = send("identity-link", record.identity.deviceId, linkBody(record, previous, voucher), record.identity.publicKeyJwk, record.identity)
                ?: throw Stop("link_no_answer")
            if (answer.status.toInt() !in 200..299) {
                val held = json(answer.body)?.opt("error") == HELD
                // The server said no: the staged identity is worth nothing.
                discard()
                if (held) {
                    act("deviceHold", JSONObject().put("op", "markOwnHeld").put("me", previous.deviceId).put("now", now()))
                    onHold()
                }
                throw Stop(if (held) HELD else "link_${answer.status}")
            }
            adopt(record, account)
            return record.identity
        } catch (t: Throwable) {
            act("identity", JSONObject().put("op", "restoreDeviceName").put("raw", nameBefore ?: JSONObject.NULL))
            throw t
        }
    }

    private fun linkBody(record: StagedLink, previous: DeviceKeys.Identity, voucher: JSONObject?): JSONArray {
        val id = record.identity
        val at = iso(now())
        val body = JSONArray()
            .put(JSONArray().put("eudi_hash").put(record.hash))
            // 3409: the device's name stays on the devices, never to the server.
            .put(JSONArray().put("device_id").put(id.deviceId))
            .put(JSONArray().put("key_material").put(id.keyMaterial ?: "software"))
            // The hold claim signs over the request's own time, so it is named here (the core takes it as its stamp).
            .put(JSONArray().put("timestamp").put(at))
        id.hardwareSecurityLevel?.let { body.put(JSONArray().put("hardware_security_level").put(it)) }
        record.chain?.let { body.put(JSONArray().put("attestation_chain").put(it)) }
        holdClaim(previous, id.deviceId, record.hash, at)?.let { body.put(JSONArray().put("hold_claim").put(it)) }
        voucher?.let { body.put(JSONArray().put("link_proof").put(it)) }
        return body
    }

    /** `signDeviceHoldClaim` (1951b): the id this phone showed in its code vouches for the new one. */
    private fun holdClaim(previous: DeviceKeys.Identity, next: String, hash: String, at: String): JSONObject? {
        if (previous.deviceId == next) return null
        val text = core.ask(
            CARD_ACCOUNT, "deviceHold",
            JSONObject().put("q", "signed").put("kind", "claim").put("args", JSONArray().put(previous.deviceId).put(next).put(hash).put(at)),
        ) as String
        val sig = keys.signer(previous).sign(text) ?: return null
        return JSONObject().put("device_id", previous.deviceId).put("signature", sig).put("public_key_jwk", JSONObject(previous.publicKeyJwk))
    }

    /** The staged identity becomes the stored one, with what the server holds for the account (`applyRecoverState`). */
    private fun adopt(record: StagedLink, account: JSONObject) {
        // Not stored (a full store): the staged copy stays, the next attempt takes it.
        if (act("identity", JSONObject().put("op", "store").put("text", record.text)) != true) throw Stop("storage_full")
        act("identity", JSONObject().put("op", "dropStaged"))
        val isChild = truthy(account.opt("is_child"))
        val claimed = JSONArray()
        val anchored = JSONArray()
        for (k in listOf("guardian_1", "guardian_2")) {
            val id = (account.opt(k) as? String)?.takeIf { it.isNotEmpty() } ?: continue
            claimed.put(id)
            if (core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true) anchored.put(id)
        }
        act("identity", JSONObject().put("op", "recovered").put("hash", record.hash).put("isChild", isChild).put("guardianIds", claimed).put("anchors", anchored))
        act("guardianNotes", if (isChild) JSONObject().put("op", "noteClaimed").put("claimed", claimed).put("anchored", anchored) else JSONObject().put("op", "clearDropped"))
        val level = (account.opt("fsk_level") as? Number)?.toInt() ?: 0
        val known = level > 0
        val fsk = JSONObject().put("level", level).put("verified", known)
            .put("verifiedAt", if (known) iso(now()) else JSONObject.NULL)
            // 2942c: the server keeps no origin — a self-chosen 18 must not read as an EUDI check here.
            .put("method", if (known) "account" else JSONObject.NULL)
            .put("eudiHash", record.hash)
        act("fsk", JSONObject().put("op", "save").put("record", fsk.toString()), CARD_APP)
        val profileName = account.optJSONObject("profile")?.opt("displayName")?.orNull()
        act(
            "identity",
            JSONObject().put("op", "recoveredName").put("identityName", JSONObject(record.text).opt("displayName") ?: JSONObject.NULL)
                .put("profileName", profileName ?: JSONObject.NULL),
        )
        act("deviceHold", JSONObject().put("op", "clearWaiting"))
        // 607g/869: this phone is empty; the own-device sync asks for the first full state, and what to bring back is asked first.
        act("pairing", JSONObject().put("op", "joined"))
        act("restore", JSONObject().put("op", "begin"))
        act("fsk", JSONObject().put("op", "markOnboarding"), CARD_APP)
    }

    /** `resumeStagedLink`: what became of a link this phone never saw finished. The server decides. */
    fun resume(): Staged {
        val s = staged() ?: return Staged.NONE
        val answer = send("whoami-proof", s.identity.deviceId, JSONArray(), s.identity.publicKeyJwk, s.identity, listOf(s.identity.deviceId))
        return when (answer?.status?.toInt()) {
            404, 410 -> Staged.NOT_LINKED
            200 -> {
                val account = runCatching { recover(s.hash) }.getOrNull() ?: return Staged.UNKNOWN
                adopt(s, account)
                Staged.ADOPTED
            }
            else -> Staged.UNKNOWN
        }
    }

    /** [resume] for the entrance: a link the server never took goes, so the doors stand as before it. */
    fun settle(): Staged = resume().also { if (it == Staged.NOT_LINKED) discard() }

    /** `discardStagedLink`: the copy and its key go. */
    fun discard() {
        keys.drop(act("identity", JSONObject().put("op", "discardStaged")) as? String)
    }

    /** `sendAccountAnchorAck`: the id of the code, proven, and the id this phone really joined under, proven twice. */
    private fun acknowledge(scanner: String, shown: DeviceKeys.Identity, joined: DeviceKeys.Identity, nonce: String?): Boolean {
        val frame = JSONObject().put("type", "device_add_anchor_ack").put("from", shown.deviceId)
        if (!nonce.isNullOrEmpty()) {
            // A failed proof does not hold the word back: the join itself stands.
            runCatching { ackProof(ACK_DOMAIN, nonce, scanner, shown.deviceId) }.getOrNull()?.let { frame.put("proof", it) }
            runCatching { joinedPart(scanner, shown, joined, nonce) }.getOrNull()?.let { frame.put("joined", it) }
        }
        return relay(scanner, frame.toString())
    }

    /** 1989s/1989y: the new id over the same number, and its own key's signature that it is this phone's. */
    private fun joinedPart(scanner: String, shown: DeviceKeys.Identity, joined: DeviceKeys.Identity, nonce: String): JSONObject? {
        if (joined.deviceId == shown.deviceId) return null
        val data = core.ask(
            CARD_ACCOUNT, "pairing",
            JSONObject().put("q", "joinedKeyData").put("scanner", scanner).put("qrTarget", shown.deviceId).put("joined", joined.deviceId),
        ) as String
        val sig = keys.signer(joined).sign(data) ?: return null
        return JSONObject().put("device_id", joined.deviceId).put("public_key_jwk", JSONObject(joined.publicKeyJwk))
            .put("proof", ackProof(JOINED_DOMAIN, nonce, scanner, joined.deviceId)).put("key_proof", sig)
    }

    private fun ackProof(domain: String, nonce: String, scanner: String, target: String): String =
        core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "ackProof").put("domain", domain).put("nonce", nonce).put("scanner", scanner).put("target", target)) as String

    // ── waiting for a guardian (1951b) ──────────────────────────────────────

    /** What this phone waits for: `{guardianNames, approved, …}` as the core keeps it, or null. */
    fun waiting(): JSONObject? {
        val me = keys.current() ?: return null
        val text = core.ask(CARD_ACCOUNT, "deviceHold", JSONObject().put("q", "waiting").put("me", me.deviceId).put("now", now())).orNull() as? String
        return text?.let(::JSONObject)
    }

    /** Whether the last waiting ended without a yes; for this run only, nothing of it is stored. */
    @Volatile
    var declined = false
        private set

    /** `acceptDeviceHoldNotice`: taken only when the server says this phone really waits (S13). */
    private fun holdNotice(sealed: String) {
        val me = keys.current() ?: return
        val plain = RequestReceive.open(core, seal.openingKey(), me.deviceId, sealed) ?: return
        val names = core.ask(CARD_ACCOUNT, "deviceHold", JSONObject().put("q", "noticeNames").put("plain", plain.toString())).orNull() as? JSONArray ?: return
        val status = holdStatus(me) ?: return
        act("deviceHold", JSONObject().put("op", "acceptNotice").put("me", me.deviceId).put("names", names).put("status", status).put("now", now()))
        onHold()
    }

    private var lastNudge = 0L
    private val nudgeWaits = AtomicBoolean(false)

    /** `onDeviceHoldChanged`: a flood of wake frames makes no flood of questions; the gap is the core's (2943 C12). */
    private fun holdNudge() {
        val at = now()
        val gap = core.ask(CARD_ACCOUNT, "deviceHold", JSONObject().put("q", "nudge").put("now", at).put("last", lastNudge)) as JSONObject
        val wait = (gap.opt("wait") as? Number)?.toLong()
        if (wait == null) {
            lastNudge = at
            refreshHold()
        } else if (nudgeWaits.compareAndSet(false, true)) {
            // One trailing run catches a real second change inside the gap.
            Thread({
                Thread.sleep(wait.coerceIn(0, 10_000))
                nudgeWaits.set(false)
                onFrame("device_hold_changed", JSONObject())
            }, "device-hold-nudge").apply { isDaemon = true }.start()
        }
    }

    /** `refreshOwnDeviceHold`: asks only while this phone waits. */
    fun refreshHold() {
        val me = keys.current() ?: return
        if (waiting() == null) return
        val status = holdStatus(me) ?: return
        val r = act("deviceHold", JSONObject().put("op", "refresh").put("me", me.deviceId).put("status", status).put("now", now())) as? JSONObject
        if (r?.optBoolean("declined") == true) declined = true
        onHold()
    }

    /** The server's word on this phone; its kind goes along so the guardian knows which device is meant. */
    private fun holdStatus(me: DeviceKeys.Identity): String? {
        val body = JSONArray()
            .put(JSONArray().put("action").put("status"))
            .put(JSONArray().put("new_device_id").put(me.deviceId))
            .put(JSONArray().put("device_name").put(deviceName))
        val answer = send("identity-device-hold", me.deviceId, body, me.publicKeyJwk, me) ?: return null
        if (answer.status.toInt() !in 200..299) return null
        val word = json(answer.body)?.opt("status") ?: JSONObject.NULL
        return core.ask(CARD_ACCOUNT, "deviceHold", JSONObject().put("q", "status").put("answer", word)).orNull() as? String
    }

    // ── the small half ──────────────────────────────────────────────────────

    private class Stop(val why: String) : Exception(why)

    private class StagedLink(val hash: String, val identity: DeviceKeys.Identity, val text: String, val chain: JSONArray?)

    private fun staged(): StagedLink? {
        val text = act("identity", JSONObject().put("op", "staged")) as? String ?: return null
        val o = JSONObject(text)
        val identity = o.getJSONObject("identity").toString()
        return StagedLink(o.getString("hash"), keys.read(identity), identity, o.optJSONArray("attestationChain"))
    }

    /** `setAccountSecret`: the same one again changes nothing. */
    private fun putSecret(secret: String) {
        val clean = secret.trim()
        if (clean.isEmpty() || core.ask(CARD_ACCOUNT, "secret", JSONObject().put("q", "current")) == clean) return
        act("secret", JSONObject().put("op", "put").put("secret", clean))
    }

    /** One request of the core's route table; null without an answer. */
    private fun send(route: String, signerId: String, body: JSONArray, jwk: String?, signer: DeviceKeys.Identity?, path: List<String> = emptyList()): ServerAnswer? = try {
        NetProbe.timed(route, body) { b -> line.call(route, signerId, path, "[]", b, jwk, null, keys.signer(signer ?: NOBODY)) }
    } catch (f: CoreFault) {
        Log.w(TAG, "$route: ${f.javaClass.simpleName}")
        null
    }

    private fun act(part: String, action: JSONObject, card: UByte = CARD_ACCOUNT): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    private companion object {
        const val TAG = "JoinAccount"
        const val HELD = "device_held_for_guardian"

        /** `pairing-ack-proof.ts`; the core's `DEVICE_ADD_*_DOMAIN`. */
        const val ACK_DOMAIN = "aregoland/device-add-ack/v1"
        const val JOINED_DOMAIN = "aregoland/device-add-joined/v1"

        /** An open route asks no signer; this one could not sign anyway. */
        val NOBODY = DeviceKeys.Identity("", null, null, "")

        fun json(body: String): JSONObject? = runCatching { JSONTokener(body).nextValue() as? JSONObject }.getOrNull()

        /** JavaScript's `!!v` for what the server sends as a flag. */
        fun truthy(v: Any?): Boolean = when (v) {
            is Boolean -> v
            is Number -> v.toDouble() != 0.0
            else -> false
        }

        /** The uncompressed point `04‖x‖y`, base64url. */
        fun rawPoint(jwk: String): String {
            val o = JSONObject(jwk)
            return KeyMath.b64url(byteArrayOf(4) + KeyMath.fixed32(KeyMath.unb64(o.getString("x"))) + KeyMath.fixed32(KeyMath.unb64(o.getString("y"))))
        }

        /** `personVoucherOf` (5713): the form only — the server judges the voucher. */
        fun voucher(v: Any?): JSONObject? {
            val o = v as? JSONObject ?: return null
            if (o.opt("kind") != "person" && o.opt("kind") != "guardian") return null
            val out = JSONObject().put("kind", o.get("kind")).put("public_key_jwk", o.optJSONObject("public_key_jwk") ?: return null)
            for (k in listOf("device_id", "for", "signature", "timestamp")) {
                val t = o.opt(k) as? String ?: return null
                if (t.isEmpty() || t.length > 512) return null
                out.put(k, t)
            }
            return out
        }

        /** `new Date(ms).toISOString()`. */
        fun iso(ms: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
