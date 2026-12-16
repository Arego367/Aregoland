package eu.aregoland.app.people

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.nest.OwnNestMail
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * An incoming pairing (card 4 4.17, cover 6470) — the code owner's side: a
 * person redeemed my code (or accepted my request) and their app sent
 * `sym_pairing`; I take them in as a mutual contact. The web's
 * `use-inbox-listener.ts` branch `sym_pairing`. The frame comes in through my
 * inbox room ([eu.aregoland.app.account.ServerFrames]); the core's session
 * hands it on only with the server's attestation (`inbox_proof`
 * `server-attested`, 1859).
 *
 * Every rule is the core's; the order is the web's:
 *
 *  * expired (`exp`), a locked child from someone neither approved (card 2
 *    `guardianLock` `isApproved`) nor its guardian ([GuardianFacts.myGuardian],
 *    5734), blocked (card 4 `blocked` `has`), the nonce spent (card 4
 *    `contacts` `nonceUsed`, then `markNonce`) — dropped;
 *  * the key must certify the id (card 2 `sealKeys` `keyFits`, 454r);
 *  * the sealed part (366x) opened with this device's opening key (the seal
 *    key, 6331; [OwnNestMail.openSealed]): the name, the AL-ID, the proof of a
 *    redeemed code (`pairing_proof`, 1859) and a heal ask (4936ax);
 *  * why may this sender become my contact: card 4 `offers` `judge` — the
 *    proof of one of my codes, or I asked exactly them;
 *  * a heal ask from a contact I hold with that key: answered with a pairing
 *    back ([PairingSend.sendSym]) at most once an hour (5734), nothing saved;
 *  * no evidence: a contact I hold stays as it is; a stranger is dropped;
 *  * evidence: the open request and recommendation from them go (card 4
 *    `requests`/`shares` `remove`), the contact is saved and marked mutual
 *    with its 1:1 row ([RequestAnswer.takePairing], the anchor only when
 *    proven), and my own pairing and request jobs to them end (card 4
 *    `pairing` `tables` `answerEnds`, 1377f).
 *
 * Not on Android yet: a pairing without evidence shown as a contact request
 * (the native app takes no incoming requests yet — task 6473), the contact-added notice,
 * the Signal bundle (no native Signal), profiles (no further identities).
 * Each exit writes one content-free line (`pairing <outcome>`) to the log.
 */
class PairingReceive(
    private val core: AppCore,
    private val answer: RequestAnswer,
    private val pairing: PairingSend?,
    /** This device's id, null before an identity stands. */
    private val me: () -> String?,
    /** This device's opening key (the seal key's private JWK), null when there is none. */
    private val openingKey: () -> String?,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "pairing-receive").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)
    private val names = NameFacts(core)

    /** 5734: the last answer to a heal ask, per peer (in memory, as on the web). */
    private val answeredAt = ConcurrentHashMap<String, Long>()

    /** The line's frames: only `sym_pairing` with its payload. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE || frame.opt("payload") !is String) return
        runner.execute {
            try {
                take(frame)
            } catch (e: Exception) {
                Log.w(TAG, "pairing failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(msg: JSONObject, now: Long = System.currentTimeMillis()) {
        val p = decode(msg.getString("payload")) ?: return note("dropped", "-", "why=payload")
        val from = p.getString("deviceId")
        if (p.getDouble("exp") < now) return note("dropped", from, "why=expired")
        if (!lockedChildTakes(from)) return note("dropped", from, "why=locked-child")
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", from)) == true) return note("dropped", from, "why=blocked")
        val nonce = p.getString("n")
        if (core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "nonceUsed").put("nonce", nonce)) == true) return note("dropped", from, "why=nonce-used")
        people("contacts", JSONObject().put("op", "markNonce").put("nonce", nonce))
        val key = p.getJSONObject("publicKeyJwk")
        if (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", from).put("jwk", key.toString())) != true) {
            return note("dropped", from, "why=key-not-self-certifying")
        }
        val mine = me() ?: return note("dropped", from, "why=no-identity")

        val sealed = msg.opt("sealed") as? String
        val opened = sealed?.let { open(mine, it) }
        if (sealed != null && opened == null) note("seal unreadable", from)
        (opened?.opt("displayName") as? String)?.takeIf { it.isNotEmpty() }?.let { p.put("displayName", it) }
        (opened?.opt("al_id") as? String)?.takeIf { it.isNotEmpty() }?.let { p.put("al_id", it) }
        val proof = opened?.opt("pairing_proof")?.orNull()
        val healAsk = opened?.opt("heal_ask") == true

        val evidence = judge(from, mine, proof, now)
        note("in", from, "evidence=$evidence heal=${if (healAsk) 1 else 0} sealed=${if (sealed != null) 1 else 0} allowed=${if (msg.opt("request_allowed") == true) 1 else 0}")
        if (healAsk) {
            if (holds(from, key)) {
                people("requests", JSONObject().put("op", "remove").put("id", from))
                return note("heal", from, if (answerHeal(from, key, now)) "answered" else "not-answered (hour gap or send failed)")
            }
            if (evidence == NONE) return note("heal", from, "not-held")
        }
        if (evidence == NONE) {
            if (known(from)) return note("kept", from, "why=no-evidence-known")
            // The request a web device shows here waits for native incoming requests (6473).
            return note("dropped", from, "why=no-evidence")
        }

        people("requests", JSONObject().put("op", "remove").put("id", from))
        people("shares", JSONObject().put("op", "remove").put("id", from))
        val alId = p.opt("al_id")?.orNull() as? String
        val saved = answer.takePairing(p, alId, now)
        note(if (saved) "saved" else "save refused", from, "evidence=$evidence")
        answered(from)
    }

    /** 5734 (`lockedChildTakesPairingFrom`): a locked child takes a pairing only from an approved person or a guardian. */
    private fun lockedChildTakes(from: String): Boolean {
        if (!own.childLocked()) return true
        if (core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "isApproved").put("id", from)) == true) return true
        return guardians.myGuardian(from)
    }

    /** `decryptStringFromSender`: `enc:pw1:` + base64 PWv1, opened with my opening key; null when it does not open here. */
    private fun open(mine: String, sealed: String): JSONObject? = runCatching {
        val opening = openingKey() ?: return null
        if (!sealed.startsWith(SEALED_PREFIX)) return null
        val buf = Base64.decode(sealed.substring(SEALED_PREFIX.length), Base64.DEFAULT)
        val plain = OwnNestMail.openSealed(core, opening, mine, buf) ?: return null
        JSONTokener(String(plain, Charsets.UTF_8)).nextValue() as? JSONObject
    }.getOrNull()

    /** `judgePairing`: card 4 `offers` `judge`; any doubt is `none` (S10). */
    private fun judge(from: String, mine: String, proof: Any?, now: Long): String = runCatching {
        people(
            "offers",
            JSONObject().put("op", "judge").put("sender", from).put("my", mine)
                .put("proof", if (proof == null) "null" else JSONObject.wrap(proof).let { if (it is String) JSONObject.quote(it) else it.toString() })
                .put("further", false).put("now", now),
        ) as? String
    }.getOrNull() ?: NONE

    /** `holdsContact`: an entry not marked removed, its key the sender's where it stored one (4936bn). */
    private fun holds(from: String, key: JSONObject): Boolean {
        if (status(from) == "removed") return false
        val c = names.contacts().firstOrNull { it.optString("deviceId") == from } ?: return false
        val stored = c.optJSONObject("publicKeyJwk") ?: return true
        return sameKey(stored, key)
    }

    /** A contact entry not marked removed (the web's `known` for a pairing without evidence). */
    private fun known(from: String): Boolean =
        names.contacts().any { it.optString("deviceId") == from } && status(from) != "removed"

    private fun status(id: String): String? {
        val text = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONTokener(text).nextValue() as? String }.getOrNull()
    }

    /** `answerKnownContactRequest`: a pairing back, at most once an hour per peer. */
    private fun answerHeal(from: String, key: JSONObject, now: Long): Boolean {
        val last = answeredAt[from]
        if (last != null && now - last < HEAL_GAP_MS) return false
        answeredAt[from] = now
        return pairing?.let { runCatching { it.sendSym(from, key, active = true, now = now) }.getOrDefault(false) } ?: false
    }

    /** `onPairingAnswered`: the target answered — my jobs of the kinds the core names end. */
    private fun answered(from: String) {
        val tables = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "tables")).orNull() as? JSONObject ?: return
        val kinds = tables.optJSONArray("answerEnds") ?: return
        for (i in 0 until kinds.length()) {
            people(
                "outbox",
                JSONObject().put("op", "remove").put("kind", kinds.getString(i)).put("target", from).put("from", JSONObject.NULL)
                    .put("now", System.currentTimeMillis()),
            )
        }
    }

    /** `decodePayload` for a stripped payload (no name, no AL-ID in clear): v 1, id, key, end, nonce. */
    private fun decode(encoded: String): JSONObject? = runCatching {
        val text = String(Base64.decode(encoded.trim(), Base64.DEFAULT), Charsets.UTF_8)
        val p = JSONTokener(text).nextValue() as? JSONObject ?: return null
        val ok = p.optInt("v") == 1 && p.opt("deviceId") is String && p.optJSONObject("publicKeyJwk") != null &&
            p.opt("exp") is Number && p.opt("n") is String
        if (!ok) return null
        if (p.opt("displayName") !is String) p.put("displayName", "")
        p
    }.getOrNull()

    private fun people(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    /** Content-free: the outcome, the sender's short id and the reason (the web's `pairDiag`, 4936bm). */
    private fun note(event: String, from: String, detail: String = "") {
        Log.i(TAG, "pairing $event from=${from.take(8)}${if (detail.isNotEmpty()) " $detail" else ""}")
    }

    private companion object {
        const val TAG = "PairingReceive"
        const val TYPE = "sym_pairing"
        const val NONE = "none"
        const val SEALED_PREFIX = "enc:pw1:"

        /** `KNOWN_REQUEST_ANSWER_GAP_MS`. */
        const val HEAL_GAP_MS = 60 * 60_000L

        /** `sameDeviceKey`: the public parts only. */
        fun sameKey(a: JSONObject, b: JSONObject): Boolean =
            listOf("kty", "crv", "x", "y", "n", "e").all { a.opt(it)?.orNull() == b.opt(it)?.orNull() }
    }
}
