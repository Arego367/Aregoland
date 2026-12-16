package eu.aregoland.app.people

import android.util.Base64
import eu.aregoland.app.account.GuardianRelay
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONObject
import org.json.JSONTokener
import java.text.Normalizer

/**
 * A typed short code redeemed (card 4 adding a contact, 4.29; cover 4477di)
 * — the web's `redeemShortCode` (share.ts) and `AddView.processPayloadNow`
 * (AddContactScreen.tsx) with `acceptContactPayload` (contact-accept.ts).
 * Every rule and every seal is the core's:
 *
 *  * the gates: in-person only (card 2 `guardianLock` `limit`
 *    `inPersonOnly`, 441k — a typed code is no in-person scan), the child
 *    lock ([OwnFacts.childLocked]) and the verify wall (card 0 `fsk`
 *    `unverified`);
 *  * `GET /code/<code>` (route `code-redeem`) with no presence proof — a
 *    typed code has none (1349e); 404 not found, 403 with feature
 *    `contact:code-redeem` „only in person", any other 403 blocked, other
 *    errors „try later", no answer „no connection";
 *  * the name, AL-ID, pairing secret and seal certificate sealed with the
 *    code: card 4 `pairing` `codeOpen` (366x); the secret kept for the issuer
 *    (`offers` `remember`, 1859), the seal certificate learned (card 2
 *    `sealKeys` `learnSeal`, 3202ab) before the pairing goes out;
 *  * expired, nonce used (`contacts` `nonceUsed`, then `markNonce`), the key
 *    self-certifying onto the id (`sealKeys` `keyFits`, 454r);
 *  * the contact added mutually with its pairing back: [RequestAnswer.acceptShared].
 *
 * Not on native yet: learning the issuer's signal bundle from the payload
 * (`learnPairedSignalBundle`, no Signal store on native) and the reseal
 * queue a newly learned seal key would wake (`resealFor`).
 *
 * [redeem] blocks on the server: call it off the main thread.
 */
class ShortCodeRedeem(
    private val core: AppCore,
    private val answer: RequestAnswer,
    /** A locked child's scan goes to its guardians as an ask (4477ff); null refuses it. */
    private val guardian: GuardianRelay? = null,
    /** The redeem call: the code and a scanned code's presence proof (null when typed) → the answer. */
    private val call: (String, String?) -> ServerAnswer,
) {
    private val own = OwnFacts(core)

    /** How it ended: added (name, AL-ID, pairing back taken by the server) or refused with the text's key. */
    sealed class Outcome {
        data class Added(val name: String, val alId: String?, val sent: Boolean, val inPerson: Boolean = false) : Outcome()
        data class Refused(val text: String) : Outcome()
        /** A locked child's scan: the ask lies with its guardians (1349e, 2158). */
        data class Asked(val name: String) : Outcome()
    }

    /** Whether this account may only add in person (no typed code at all). */
    fun inPersonOnly(): Boolean = core.ask(
        CARD_ACCOUNT, "guardianLock",
        JSONObject().put("q", "limit").put("what", "inPersonOnly").put("f", JSONObject().put("level", own.level())),
    ) == true

    /** The locked child's page shows the pink card and adds nothing. */
    fun childLocked(): Boolean = own.childLocked()

    /** `isAccountUnverified`: the page shows the verify wall's notice (1056n). */
    fun unverified(): Boolean = own.fsk("unverified") == true

    /** What the person names us at the wall: the AL-ID, else the device id (`loadAlId() ?? deviceId`). */
    fun wallId(): String? =
        (own.identity("alId").orNull() as? String)?.takeIf { it.isNotEmpty() }
            ?: runCatching {
                (JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String)
                    ?.let { JSONObject(it).optString("deviceId").ifEmpty { null } }
            }.getOrNull()

    /** A code fetched from the server: its payload (opened, with whether it was scanned in person), or why not. */
    sealed class Fetched {
        data class Payload(val payload: JSONObject, val inPerson: Boolean) : Fetched()
        data class Refused(val text: String) : Fetched()
    }

    /**
     * `redeemAndProcess(code)`: [code] as typed, or scanned with its
     * [presence] proof (1349e: then the in-person gate holds, not the typed
     * one, and the outcome says `inPerson`); [unknown] names a nameless person.
     */
    fun redeem(code: String, unknown: String, now: Long = System.currentTimeMillis(), presence: String? = null): Outcome =
        when (val f = fetch(code, now, presence)) {
            is Fetched.Payload -> add(f.payload, unknown, now, f.inPerson)
            is Fetched.Refused -> Outcome.Refused(f.text)
        }

    /**
     * `redeemShortCode(code, presence)` alone (share.ts): the server's payload
     * with its sealed part opened, nothing added yet — the scanner shows the
     * person first and adds at the tap ([add]).
     */
    fun fetch(code: String, now: Long = System.currentTimeMillis(), presence: String? = null): Fetched {
        val proof = presence?.takeIf { PRESENCE.matches(it) }
        if (proof == null && inPersonOnly()) return Fetched.Refused(QR_ONLY)
        val normalized = code.uppercase().replace(Regex("\\s"), "")
        if (normalized.length != CODE_LENGTH) return Fetched.Refused(NOT_FOUND)
        // Only a failed connection is „no connection" (the web's fetch throwing);
        // a call the app could not send (no login yet) is „try again shortly" (4477fq).
        val res = try {
            call(normalized, proof)
        } catch (_: CoreFault.Net) {
            return Fetched.Refused(OFFLINE)
        } catch (_: Exception) {
            return Fetched.Refused(RETRY_LATER)
        }
        val status = res.status.toInt()
        if (status == 0) return Fetched.Refused(OFFLINE)
        if (status == 404) return Fetched.Refused(NOT_FOUND)
        if (status == 403) {
            val feature = runCatching { (JSONTokener(res.body).nextValue() as? JSONObject)?.optString("feature") }.getOrNull().orEmpty()
            return Fetched.Refused(if (feature == "contact:code-redeem") QR_ONLY else BLOCKED)
        }
        if (status !in 200..299) return Fetched.Refused(RETRY_LATER)
        val body = runCatching { JSONTokener(res.body).nextValue() as? JSONObject }.getOrNull() ?: return Fetched.Refused(NOT_FOUND)
        val p = decode(body.optString("payload")) ?: return Fetched.Refused(NOT_FOUND)
        (body.opt("sealed").orNull() as? String)?.takeIf { it.isNotEmpty() }?.let { open(normalized, it, p, now) }
        return Fetched.Payload(p, proof != null)
    }

    /** `acceptContactPayload` after the checks: a fetched (or fully written) payload added mutually. */
    fun add(payload: JSONObject, unknown: String, now: Long = System.currentTimeMillis(), inPerson: Boolean = false): Outcome =
        when (val out = process(payload, unknown, now, inPerson)) {
            is Outcome.Added -> out.copy(inPerson = inPerson)
            else -> out
        }

    /** `decodePayload`: a fully written share payload (an older app's QR, a share link); null when it is none. */
    fun decodeShared(encoded: String): JSONObject? = decode(encoded)

    /**
     * `processPayloadNow`: the checks, then the mutual add. The verify wall
     * lets a scan in person through, and only that (1349e, 1354): two fresh
     * accounts holding their phones to each other must find each other.
     */
    private fun process(p: JSONObject, unknown: String, now: Long, inPerson: Boolean): Outcome = try {
        val locked = own.childLocked()
        when {
            locked && (!inPerson || guardian == null) -> Outcome.Refused(CHILD_LOCKED)
            own.fsk("unverified") == true && !inPerson -> Outcome.Refused(BLOCKED)
            p.getDouble("exp") < now -> Outcome.Refused(EXPIRED)
            nonceUsed(p.getString("n")) -> Outcome.Refused(USED)
            !keyFits(p.getString("deviceId"), p.getJSONObject("publicKeyJwk")) -> Outcome.Refused(KEY_MISMATCH)
            locked -> askGuardians(p, guardian!!)
            else -> {
                // `acceptContactPayload`: the nonce is spent before the save.
                if (nonceUsed(p.getString("n"))) {
                    Outcome.Refused(USED)
                } else {
                    core.act(CARD_PEOPLE, JSONObject().put("contacts", JSONObject().put("op", "markNonce").put("nonce", p.getString("n"))).toString())
                    val alId = p.opt("al_id").orNull() as? String
                    val added = answer.acceptShared(p, alId, unknown, now)
                    if (added == null) Outcome.Refused(USED) else Outcome.Added(added.name, alId, added.sent)
                }
            }
        }
    } catch (_: Exception) {
        Outcome.Refused(ERROR)
    }

    /**
     * 1349e/2158: a child under 12 does not add the person it scanned — it
     * asks its guardians. Without a guardian nobody could answer (the verify
     * wall's sentence); an ask that does not really wait gives its reason and
     * leaves the code unspent; one that waits spends the nonce.
     */
    private fun askGuardians(p: JSONObject, guardian: GuardianRelay): Outcome {
        if (!guardian.guardiansAny()) return Outcome.Refused(BLOCKED)
        val name = (p.opt("displayName") as? String).orEmpty()
        val sent = guardian.askForContact(p.getString("deviceId"), name, p.getJSONObject("publicKeyJwk"), normalizeAlId(p.opt("al_id")))
        guardian.reasonKey(sent)?.let { return Outcome.Refused(it) }
        core.act(CARD_PEOPLE, JSONObject().put("contacts", JSONObject().put("op", "markNonce").put("nonce", p.getString("n"))).toString())
        return Outcome.Asked(name)
    }

    /** `decodePayload`: base64 UTF-8 JSON of a v1 payload with its fields, the AL-ID normalised or dropped. */
    private fun decode(encoded: String): JSONObject? = runCatching {
        val text = String(Base64.decode(encoded.trim(), Base64.DEFAULT), Charsets.UTF_8)
        val p = JSONTokener(text).nextValue() as? JSONObject ?: return null
        val ok = p.optInt("v") == 1 && p.opt("deviceId") is String && p.opt("displayName") is String &&
            p.optJSONObject("publicKeyJwk") != null && p.opt("exp") is Number && p.opt("n") is String
        if (!ok) return null
        val alId = normalizeAlId(p.opt("al_id"))
        if (alId != null) p.put("al_id", alId) else p.remove("al_id")
        p
    }.getOrNull()

    /** The fields sealed with the code (366x); an unreadable blob keeps the payload's values. */
    private fun open(code: String, sealed: String, p: JSONObject, now: Long) {
        runCatching {
            val text = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "codeOpen").put("code", code).put("stored", sealed)).orNull() as? String
                ?: return
            val parsed = JSONObject(text)
            (parsed.opt("displayName") as? String)?.takeIf { it.isNotEmpty() }?.let { p.put("displayName", it) }
            normalizeAlId(parsed.opt("al_id"))?.let { p.put("al_id", it) }
            if (parsed.has("pairing_key")) {
                core.act(
                    CARD_PEOPLE,
                    JSONObject().put("offers", JSONObject().put("op", "remember").put("issuer", p.getString("deviceId"))
                        .put("k", JSONObject.wrap(parsed.get("pairing_key")).let { k -> if (k is String) JSONObject.quote(k) else k.toString() }).put("now", now)).toString(),
                )
            }
            parsed.opt("seal_cert").orNull()?.let { cert ->
                runCatching {
                    core.act(
                        CARD_ACCOUNT,
                        JSONObject().put("sealKeys", JSONObject().put("op", "learnSeal").put("device", p.getString("deviceId"))
                            .put("identity", p.getJSONObject("publicKeyJwk").toString()).put("cert", cert.toString())).toString(),
                    )
                }
            }
        }
    }

    private fun nonceUsed(n: String): Boolean =
        core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "nonceUsed").put("nonce", n)) == true

    private fun keyFits(device: String, jwk: JSONObject): Boolean =
        core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", device).put("jwk", jwk.toString())) == true

    companion object {
        const val CODE_LENGTH = 6
        /** `PRESENCE_PROOF_RE`: the proof a contact QR carries beside its code. */
        val PRESENCE = Regex("^[A-Z2-9]{28}$")

        // The outcome texts, by their keys in the strings (designer order 4477df).
        const val QR_ONLY = "addContact.qrOnlyHint"
        const val NOT_FOUND = "addContact.codeNotFound"
        const val OFFLINE = "addContact.connectionError"
        const val RETRY_LATER = "addContact.serverRetryLater"
        const val BLOCKED = "verifyWall.socialBlocked"
        const val CHILD_LOCKED = "childLock.addContactBlocked"
        const val EXPIRED = "addContact.codeExpired"
        const val USED = "addContact.codeUsed"
        const val KEY_MISMATCH = "addContact.keyMismatch"
        const val ERROR = "common.error"

        /** `AL_ID_SHAPE`: digits and Latin letters in parts joined by single hyphens, 1–37 long. */
        private val AL_ID = Regex("^(?=[0-9\\p{IsLatin}-]{1,37}$)[0-9\\p{IsLatin}]+(-[0-9\\p{IsLatin}]+)*$")

        /** `normalizeAlId`: NFC, trimmed, of the AL-ID's shape — else null. */
        fun normalizeAlId(raw: Any?): String? {
            if (raw !is String) return null
            val trimmed = Normalizer.normalize(raw, Normalizer.Form.NFC).trim()
            return trimmed.takeIf { AL_ID.matches(it) }
        }
    }
}
