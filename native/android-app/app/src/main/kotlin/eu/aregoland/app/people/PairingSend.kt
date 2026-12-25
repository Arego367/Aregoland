package eu.aregoland.app.people

import android.util.Base64
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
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
import java.util.concurrent.Executor
import java.util.concurrent.Executors

/**
 * The pairing back to a person whose request I accepted (card 4 4.17, the
 * web's `sendSymPairing`/`deliverShare` in `contact-pairing.ts`; cover
 * 4477ba). Every rule is the core's:
 *
 *  * my share payload: card 4 `pairing` `payload` (`createSharePayload` —
 *    my name only when „personal" is open to a new contact, card 4
 *    `visibility` `visible` for `["friends"]`; my AL-ID only then; 24 h);
 *  * which key seals: the job's, else the saved contact's (`pairing`
 *    `deliver`, 2943 H10); the sealed content: `pairing` `sealName`; the seal
 *    itself: the core's PWCv1 (`sealForRecipient`, 366x) — no key, no send:
 *    my name never goes out in clear;
 *  * what the server reads: `pairing` `strip` (no name, no AL-ID), base64;
 *    the request over the core's signed line, route `sym-pairing` (the core
 *    signs `sym-pairing|me|target|time` with the device key);
 *  * what an answer means and when to try again: `pairing` `postAnswer`
 *    (3 tries), then the outbox's `reconcile` (live handed → the job ends;
 *    target away, no information, no network → it stays), `pairing`
 *    `symAfter`/`symRetry` for the short resend after `delivered:false`
 *    (448bw); the drain: `outbox` `running`, `pairing` `redeliver`.
 *
 * The proof of a redeemed code (1859): each send reads the secret of the
 * target's code I redeemed ([ShortCodeRedeem]) and proves it in the seal, so
 * a resend and the outbox prove it too (4477aag). Without one the target
 * connects because it asked me.
 *
 * Not on Android yet: the Signal bundle in the payload (no native Signal),
 * my account key with its two proofs (the native app holds no account key —
 * the contact pairs without the anchor, as the web does without them, P14).
 * Profiles' jobs are left to the profile's keys, which this app does not hold.
 *
 * Blocking (the line, the key store, the resend's pauses): off the main thread.
 */
class PairingSend(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val line: ServerLine,
    /** One background thread: the sends go one after the other and outlive the screen that asked. */
    private val worker: Executor = Executors.newSingleThreadExecutor { r -> Thread(r, "pairing-send").apply { isDaemon = true } },
    private val pause: (Long) -> Unit = { Thread.sleep(it) },
    private val random: SecureRandom = SecureRandom(),
) {
    /** One post's outcome (`PostResult`): `delivered` true = handed live, false = target away, null = no information. */
    data class Sent(val ok: Boolean, val status: Int, val error: String?, val delivered: Boolean?)

    /** [drain] in the background (at start, when the network is back). */
    fun drainLater() {
        worker.execute { runCatching { drain() } }
    }

    /** The waiting pairings once each (`redeliverOutboxItem`, path `sym`, no nested resend). */
    fun drain(now: Long = System.currentTimeMillis()) {
        val running = JSONArray(people("outbox", JSONObject().put("q", "running").put("now", now)) as String)
        for (i in 0 until running.length()) {
            val job = running.getJSONObject(i)
            if (job.opt("fromIdentityId").orNull() != null) continue
            val way = people(
                "pairing",
                JSONObject().put("q", "redeliver").put("kind", job.optString("kind")).put("profile", false)
                    .put("hasKey", job.opt("recipientPublicKeyJwk").orNull() != null).put("hasRecommended", job.opt("recommended").orNull() != null),
            ) as JSONObject
            val target = job.getString("targetDeviceId")
            when (way.opt("path")) {
                "sym" -> runCatching { sendSym(target, job.optJSONObject("recipientPublicKeyJwk"), active = false) }
                "share" -> job.optJSONObject("recommended")?.let { rec ->
                    runCatching {
                        sendShare(target, rec.getString("deviceId"), rec.optString("displayName"), rec.opt("publicKeyJwk").orNull() as? JSONObject, fromOutbox = true)
                    }
                }
            }
        }
    }

    /** `sendSymPairing`: one send now; `active` (a fresh accept) restarts the job's deadline and may resend briefly. True when the server took it. */
    fun sendSym(target: String, key: JSONObject?, active: Boolean = true, now: Long = System.currentTimeMillis()): Boolean {
        val plan = people("pairing", JSONObject().put("q", "sym").put("active", active)) as JSONObject
        if (plan.optBoolean("restart")) act("outbox", JSONObject().put("op", "restart").put("kind", SYM).put("target", target).put("from", JSONObject.NULL).put("now", now))
        val sent = deliver(target, key)
        val item = JSONObject().put("kind", SYM).put("targetDeviceId", target).put("recipientPublicKeyJwk", key ?: JSONObject.NULL).put("queuedAt", now)
        reconcile(sent, item, SYM_KEYS, now)
        val after = people(
            "pairing",
            JSONObject().put("q", "symAfter").put("active", active).put("ok", sent.ok).put("delivered", sent.delivered ?: JSONObject.NULL).put("touch", false),
        ) as JSONObject
        // The short resend runs behind the answer (the web's `void retry…`): the accept sheet does not wait for it.
        if (after.optBoolean("retry")) worker.execute { runCatching { resend(target, key) } }
        return sent.ok
    }

    /** `retrySymPairingDelivery`: after `delivered:false`, a few more tries in the core's gaps while the job still waits. */
    private fun resend(target: String, key: JSONObject?) {
        val gaps = (people("pairing", JSONObject().put("q", "tables")) as JSONObject).getJSONArray("symGapsMs")
        for (i in 0 until gaps.length()) {
            pause(gaps.getLong(i))
            if (!stillWaiting(target)) return
            val sent = deliver(target, key)
            val next = people("pairing", JSONObject().put("q", "symRetry").put("delivered", sent.delivered ?: JSONObject.NULL).put("status", sent.status)) as String
            if (next == "remove") act("outbox", JSONObject().put("op", "remove").put("kind", SYM).put("target", target).put("from", JSONObject.NULL).put("now", System.currentTimeMillis()))
            if (next != "again") return
        }
    }

    private fun stillWaiting(target: String): Boolean = stillQueued(target, SYM)

    /** `deliverShare("sym-pairing", …)`: sealed or not at all. */
    internal fun deliver(target: String, handedKey: JSONObject?, now: Long = System.currentTimeMillis()): Sent {
        val identity = keys.current() ?: return NOTHING
        val plan = people("pairing", JSONObject().put("q", "deliver").put("kind", SYM).put("hasKey", handedKey != null)) as JSONObject
        val key = if (plan.optBoolean("lookContact")) savedKey(target) else handedKey
        key ?: return NOTHING
        val full = payload(identity, now)
        val sealed = try {
            val proof = if (plan.optBoolean("proof")) codeProof(identity.deviceId, target, now) else null
            val content = people("pairing", JSONObject().put("q", "sealName").put("payload", full).put("proof", proof ?: JSONObject.NULL)) as String
            sealForRecipient(target, key.toString(), content)
        } catch (_: CoreFault) {
            return NOTHING
        }
        val stripped = people("pairing", JSONObject().put("q", "strip").put("payload", full)) as String
        val body = JSONArray()
            .put(JSONArray().put("payload").put(Base64.encodeToString(stripped.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)))
            .put(JSONArray().put("sealed").put(sealed))
        return post(SYM, identity, target, body.toString())
    }

    /** The proof that I redeemed a code of [target] (`redeemedPairingKeyFor`, `pairingProof`); null when I redeemed none. */
    private fun codeProof(me: String, target: String, now: Long): String? {
        val k = people("offers", JSONObject().put("q", "redeemedFor").put("issuer", target).put("now", now)).orNull() as? String ?: return null
        return people("offers", JSONObject().put("q", "proof").put("k", k).put("sender", me).put("target", target)) as String
    }

    /**
     * `sendContactShare` (343b „Teilen", card 4 4.29, cover 4477bk): the card
     * of [recId] recommended to my contact [target]; the target decides
     * itself whether to ask. Every rule is the core's (`pairing` `share`,
     * `recKey`, `shareSealed`, `settle`); my name and the recommended
     * person's name and key travel only sealed to the target's key — without
     * that key (or on a crypto error) the job stays queued, nothing goes out
     * in clear (2943 H10). True when the server took it.
     */
    fun sendShare(target: String, recId: String, recName: String, recKey: JSONObject? = null, fromOutbox: Boolean = false, now: Long = System.currentTimeMillis()): Boolean {
        val plan = people("pairing", JSONObject().put("q", "share").put("fromOutbox", fromOutbox).put("locked", OwnFacts(core).childLocked())) as JSONObject
        if (plan.optBoolean("restart")) act("outbox", JSONObject().put("op", "restart").put("kind", SHARE).put("target", target).put("from", JSONObject.NULL).put("now", now))
        if (plan.optBoolean("refuse")) return false
        val identity = keys.current() ?: return false
        val key = recommendedKey(recId, recKey)
        val item = JSONObject().put("kind", SHARE).put("targetDeviceId", target)
        val members = mutableListOf("kind", "targetDeviceId")
        savedContact(target)?.opt("displayName")?.orNull()?.let { item.put("targetDisplayName", it); members.add("targetDisplayName") }
        item.put("recommended", JSONObject().put("deviceId", recId).put("displayName", recName).put("publicKeyJwk", key ?: JSONObject.NULL)).put("queuedAt", now)
        members += listOf("recommended", "queuedAt")
        // 4351k: the job stands before anything goes out (`parkBeforeSend`).
        val parkedNow = stillQueued(target, SHARE).not().also { fresh ->
            if (fresh) act("outbox", JSONObject().put("op", "add").put("item", item.toString()).put("keys", JSONArray(members)).put("now", now))
        }
        val sent = shareSealed(identity, target, recId, recName, key, now)
        if (sent == null) {
            reconcile(NOTHING, item, members, now)
            return false
        }
        reconcile(sent, item, members, now)
        val settle = people(
            "pairing",
            JSONObject().put("q", "settle").put("ok", sent.ok).put("status", sent.status).put("delivered", sent.delivered ?: JSONObject.NULL).put("parked", parkedNow),
        ) as JSONObject
        if (settle.optBoolean("remove")) act("outbox", JSONObject().put("op", "remove").put("kind", SHARE).put("target", target).put("from", JSONObject.NULL).put("now", now))
        return sent.ok
    }

    /** The sealed share and its post; null when nothing could go out (no target key, a crypto error, no key to sign). */
    private fun shareSealed(identity: DeviceKeys.Identity, target: String, recId: String, recName: String, recKey: JSONObject?, now: Long): Sent? {
        val targetKey = savedContact(target)?.optJSONObject("publicKeyJwk") ?: return null
        val full = payload(identity, now)
        val sealed = try {
            val content = people(
                "pairing",
                JSONObject().put("q", "shareSealed").put("personal", personalVisibleTo(target)).put("name", JSONObject.quote(storedName()))
                    .put("recId", recId).put("recName", JSONObject.quote(recName)).put("recKey", recKey?.toString() ?: "null")
                    .put("recAlId", savedContact(recId)?.opt("alId")?.orNull() ?: JSONObject.NULL),
            ) as String
            sealForRecipient(target, targetKey.toString(), content)
        } catch (_: CoreFault) {
            return null
        }
        val stripped = people("pairing", JSONObject().put("q", "strip").put("payload", full)) as String
        val body = JSONArray()
            .put(JSONArray().put("payload").put(Base64.encodeToString(stripped.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)))
            .put(JSONArray().put("sealed").put(sealed))
        return post(SHARE, identity, target, body.toString()).takeIf { it !== NOTHING }
    }

    /** `recommendedKey`: handed, my contact's, learned — the order is the core's (`recKey`). */
    private fun recommendedKey(recId: String, handed: JSONObject?): JSONObject? {
        val contact = savedContact(recId)?.optJSONObject("publicKeyJwk")
        val learned = (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", recId)).orNull() as? String)
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
        val which = people("pairing", JSONObject().put("q", "recKey").put("passed", handed != null).put("contact", contact != null).put("learned", learned != null))
        return when (which) {
            "passed" -> handed
            "contact" -> contact
            "learned" -> learned
            else -> null
        }
    }

    /** `profileFieldsVisibleTo({kind: "contact", deviceId}).has("personal")`: nothing for a blocked one; else its categories, „friends" when none. */
    private fun personalVisibleTo(target: String): Boolean {
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", target)) == true) return false
        val map = JSONObject(people("categories", JSONObject().put("q", "map")) as String)
        val categories = map.optJSONArray(target) ?: JSONArray(NEW_CONTACT_CATEGORIES)
        return people("visibility", JSONObject().put("q", "visible").put("field", "personal").put("categories", categories.toString()).put("vis", "null")) == true
    }

    private fun stillQueued(target: String, kind: String): Boolean {
        val jobs = JSONArray(people("outbox", JSONObject().put("q", "forTarget").put("target", target).put("from", JSONObject.NULL)) as String)
        return (0 until jobs.length()).any { jobs.getJSONObject(it).optString("kind") == kind }
    }

    /** `postWithRetry`: the core says what each answer means and how long to wait. */
    private fun post(route: String, identity: DeviceKeys.Identity, target: String, body: String): Sent {
        var last = 0.0
        var attempt = 0
        while (true) {
            var status: Int? = null
            var delivered: Any = JSONObject.NULL
            var error: Any = JSONObject.NULL
            try {
                val answer = NetProbe.timed(route, body) { line.call(route, identity.deviceId, listOf(target), "[]", body, identity.publicKeyJwk, null, keys.signer(identity)) }
                status = answer.status.toInt()
                if (status in 200..299 || status in 400..499) {
                    (runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject)?.let {
                        delivered = it.opt("delivered") ?: JSONObject.NULL
                        error = it.opt("error") ?: JSONObject.NULL
                    }
                }
            } catch (_: CoreFault.Refused) {
                // The key would not sign: nothing went out (`signOwnership` null).
                return NOTHING
            } catch (_: CoreFault) {
                // No answer: the core decides whether to try again.
            }
            val step = people(
                "pairing",
                JSONObject().put("q", "postAnswer").put("attempt", attempt).put("status", status ?: JSONObject.NULL)
                    .put("delivered", delivered).put("error", error).put("last", last),
            ) as JSONObject
            step.optJSONObject("result")?.let { r ->
                return Sent(r.optBoolean("ok"), r.optInt("status"), r.opt("error").orNull() as? String, r.opt("delivered").orNull() as? Boolean)
            }
            last = step.optDouble("last", last)
            pause(step.optLong("wait"))
            attempt++
        }
    }

    /** `createSharePayload(identity)` through the core (card 4 `pairing` `payload`). */
    private fun payload(identity: DeviceKeys.Identity, now: Long): String {
        val name = storedName()
        val alId = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull() as? String
        val personal = people(
            "visibility",
            JSONObject().put("q", "visible").put("field", "personal").put("categories", JSONArray(NEW_CONTACT_CATEGORIES).toString()).put("vis", "null"),
        ) == true
        val n = ByteArray(8).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        return people(
            "pairing",
            JSONObject().put("q", "payload").put("deviceId", identity.deviceId).put("name", name).put("publicKeyJwk", identity.publicKeyJwk)
                .put("alId", alId ?: JSONObject.NULL).put("personal", personal).put("now", now).put("n", n),
        ) as String
    }

    /** The stored identity's name (`loadIdentity().displayName`). */
    private fun storedName(): String {
        val stored = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        return stored?.let(::JSONObject)?.optString("displayName").orEmpty()
    }

    /** The saved contact's key (`loadContacts().find(…)?.publicKeyJwk`). */
    private fun savedKey(target: String): JSONObject? = savedContact(target)?.optJSONObject("publicKeyJwk")

    /** `loadContacts().find((c) => c.deviceId === id)`. */
    private fun savedContact(id: String): JSONObject? {
        val r = people("contacts", JSONObject().put("q", "list").put("me", JSONObject.NULL)) as JSONObject
        val all = JSONArray(r.getString("list"))
        for (i in 0 until all.length()) {
            val c = all.optJSONObject(i) ?: continue
            if (c.optString("deviceId") == id) return c
        }
        return null
    }

    /** `reconcileOutbox`: the core's rule for what this answer does to the job. */
    private fun reconcile(sent: Sent, item: JSONObject, keys: List<String>, now: Long) {
        act(
            "outbox",
            JSONObject().put("op", "reconcile").put("ok", sent.ok).put("status", sent.status).put("delivered", sent.delivered ?: JSONObject.NULL)
                .put("item", item.toString()).put("keys", JSONArray(keys)).put("now", now),
        )
    }

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    companion object {
        private const val SYM = "sym-pairing"
        private const val SHARE = "contact-share"
        private val NOTHING = Sent(ok = false, status = 0, error = null, delivered = null)

        /** `NEW_CONTACT_CATEGORIES`: what a contact without an assignment sees (2943 K2). */
        private val NEW_CONTACT_CATEGORIES = listOf("friends")

        /** The members of a pairing job, in the web's order (`jobKeys`). */
        private val SYM_KEYS = listOf("kind", "targetDeviceId", "recipientPublicKeyJwk", "queuedAt")
    }
}
