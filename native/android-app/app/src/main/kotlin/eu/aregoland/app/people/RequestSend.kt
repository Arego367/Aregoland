package eu.aregoland.app.people

import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.ConcurrentHashMap

/**
 * My contact request to somebody (card 4 4.28/4.29, the web's
 * `sendContactRequest` in `contact-pairing.ts`; cover 7109): nobody is
 * connected by it, the other side decides. Every rule is the core's:
 *
 *  * may it go, and which key seals it: card 4 `pairing` `request` — the key
 *    learned here, else the handed one, else the saved contact's, the last
 *    two checked against the id (454r). Without one it waits in the outbox;
 *  * that I asked is noted before anything goes out (`offers` `asked`, 1859):
 *    the answer, a pairing, connects here only because of that note;
 *  * the job stands in the outbox before the post (4351k) and ends by the
 *    answer of the target ([PairingReceive]), by the server's word
 *    (`outbox` `reconcile`, `pairing` `settle`) or after seven days;
 *  * beside it goes the heal ask (4936ax): a pairing that connects nobody and
 *    reaches a target that still holds me although its switch is off;
 *  * refused at the target's switch (403, 6660w): told at the tap, and told
 *    late when a resend met it (7187) — only while somebody looks;
 *  * taken but not handed over: one content-free wake a day (`outbox` `wake`).
 *
 * The post, its seal, its count and the resend schedule are [PairingSend]'s.
 * Not here: a request out of a house asked on this device (4478), a further
 * identity's request (this app holds no such keys). Blocking: off the main thread.
 */
class RequestSend internal constructor(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val sender: PairingSend,
) {
    /** What came of it (`ContactRequestResult`): [refused] = the target switched requests on this way off. */
    data class Result(val ok: Boolean, val refused: Boolean = false)

    /** What is told although nobody tapped. */
    interface Told {
        /** A resend met the target's switch; [name] as it was called where it was asked. */
        fun refusedLate(target: String, name: String?, house: Boolean)

        /** These jobs are no longer tried (seven days). */
        fun ended(jobs: List<JSONObject>)
    }

    @Volatile var told: Told? = null

    /** One content-free wake-up of kind `contact` to a target. */
    @Volatile var wake: ((String) -> Unit)? = null

    /** The answer of a person a guardian released changed — the guardians read it (6682). */
    @Volatile var releaseChanged: (() -> Unit)? = null

    /** Whether somebody looks at the app right now. */
    @Volatile var visible: () -> Boolean = { true }

    private val own = OwnFacts(core)

    /** A tapped request whose first post is still on its way: the resends parking it wakes are that same request (6660). */
    private val underWay = ConcurrentHashMap.newKeySet<String>()

    /** Ask [target] for contact; [name] is what it is called here, [handed] the key the caller holds for it. */
    fun send(target: String, name: String?, handed: JSONObject? = null, fromOutbox: Boolean = false): Result {
        if (!underWay.add(target)) return Result(ok = true)
        try {
            return post(target, name, handed, fromOutbox)
        } finally {
            underWay.remove(target)
        }
    }

    private fun post(target: String, name: String?, handed: JSONObject?, fromOutbox: Boolean): Result {
        val now = System.currentTimeMillis()
        if (keys.current() == null) return Result(ok = false)
        val queued = job(target)
        val saved = sender.savedContact(target)
        val savedKey = saved?.optJSONObject("publicKeyJwk")?.takeIf { fits(target, it) }
        val handedKey = handed?.takeIf { fits(target, it) }
        val learned = (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", target)).orNull() as? String)
            ?.let { runCatching { JSONObject(it) }.getOrNull() }
        val plan = people(
            "pairing",
            JSONObject().put("q", "request").put("fromOutbox", fromOutbox).put("profile", false)
                .put("unverified", own.fsk("unverified") == true)
                .put("approved", core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "isApproved").put("id", target)) == true)
                .put("touch", false).put("learned", learned != null).put("handed", handedKey != null).put("saved", savedKey != null)
                .put("space", JSONObject.NULL).put("queuedSpace", queued?.opt("spaceId") ?: JSONObject.NULL),
        ) as JSONObject
        if (plan.optBoolean("restart")) act("outbox", JSONObject().put("op", "restart").put("kind", KIND).put("target", target).put("from", JSONObject.NULL).put("now", now))
        if (plan.optBoolean("refuse")) return Result(ok = false)
        act("offers", JSONObject().put("op", "asked").put("target", target).put("by", JSONObject.NULL).put("now", now))

        val key = when (plan.opt("key").orNull()) {
            "learned" -> learned
            "handed" -> handedKey
            "saved" -> savedKey
            else -> null
        }
        val house = plan.opt("space").orNull() as? String
        val called = listOf(saved?.opt("displayName"), name, queued?.opt("targetDisplayName")).firstNotNullOfOrNull { (it as? String)?.ifEmpty { null } }
        val item = JSONObject().put("kind", KIND).put("targetDeviceId", target)
        val members = mutableListOf("kind", "targetDeviceId")
        called?.let { item.put("targetDisplayName", it); members += "targetDisplayName" }
        house?.let { item.put("spaceId", it); members += "spaceId" }
        item.put("queuedAt", now)
        members += "queuedAt"
        val park = { act("outbox", JSONObject().put("op", "add").put("item", item.toString()).put("keys", JSONArray(members)).put("now", now)) }
        if (key == null) {
            park()
            note("waits for a key", target)
            return Result(ok = true)
        }
        // 7101: a resend has the key of the tap, also where the server knows none of the target.
        if (plan.optBoolean("keepHanded") && handedKey != null) {
            item.put("recipientPublicKeyJwk", handedKey)
            members += "recipientPublicKeyJwk"
        }
        val parkedNow = queued == null
        if (parkedNow) park()

        val answer = sender.deliver(target, key, kind = KIND, house = house)
        val asked = sender.deliver(target, key, healAsk = true).let { it.ok && it.delivered == true }
        val coMember = core.ask(CARD_CIRCLE, "groups", JSONObject().put("q", "any").put("device", target)) == true
        var r = answer
        if (answer.status == 403 && answer.error == REFUSED) {
            // A co-member's request arrives all the same, as the heal ask (6660).
            if (coMember) {
                r = PairingSend.Sent(ok = true, status = 202, error = null, delivered = asked)
            } else {
                // Nobody is at the tap of a resend any more; a job that ended meanwhile says nothing (7187).
                val tell = fromOutbox && !parkedNow && released(target) == null && job(target) != null
                // Nobody would read it: the job stays and the next resend asks again.
                if (tell && !visible()) return Result(ok = false, refused = true)
                act("offers", JSONObject().put("op", "refused").put("target", target).put("by", JSONObject.NULL).put("now", now))
                if (tell) runCatching { told?.refusedLate(target, called, house != null) }
            }
        }
        if (r.ok || r.status == 403) noteRelease(target, if (r.ok) "waiting" else "off", now)
        val settled = if (r.delivered == true && coMember && !asked) r.copy(delivered = false) else r
        sender.settle(settled, item, members, parkedNow, now)
        note("sent", target, "status=${answer.status} delivered=${answer.delivered} heal=${if (asked) 1 else 0}")

        val after = people(
            "pairing",
            JSONObject().put("q", "requestAfter").put("ok", r.ok).put("status", r.status).put("error", r.error ?: JSONObject.NULL).put("delivered", r.delivered ?: JSONObject.NULL),
        ) as JSONObject
        if (after.optBoolean("wake")) {
            val due = act("outbox", JSONObject().put("op", "wake").put("kind", KIND).put("target", target).put("from", JSONObject.NULL).put("now", now)) as? JSONObject
            if (due?.opt("wake") == true) runCatching { wake?.invoke(target) }
        }
        val ret = after.getJSONObject("ret")
        // Held back by the server's brake (7008) or without a network: the waiting job sends it by itself.
        if (!ret.optBoolean("ok") && ret.opt("reason") != REFUSED && job(target) != null) return Result(ok = true)
        return Result(ok = ret.optBoolean("ok"), refused = ret.opt("reason") == REFUSED)
    }

    /** `expireContactOutbox`: what ended is told once, and only while somebody looks (1874). */
    internal fun tellEnded(now: Long = System.currentTimeMillis()) {
        if (!visible()) return
        act("outbox", JSONObject().put("op", "deadlines").put("now", now))
        val ended = JSONArray((act("outbox", JSONObject().put("op", "ended").put("now", now)) as JSONObject).getString("ended"))
        val jobs = (0 until ended.length()).map(ended::getJSONObject)
            // 6682x: a person a guardian released — the child asked nothing itself, the guardian reads it at the release.
            .filter { it.optString("kind") == "contact-share" || released(it.optString("targetDeviceId")) == null }
        if (jobs.isNotEmpty()) runCatching { told?.ended(jobs) }
    }

    /** `releaseAnswerHere`: what a released person answered on this child's device; null = not released here, or never asked. */
    private fun released(target: String): String? {
        if (!own.childAccount()) return null
        val state = JSONObject(core.ask(CARD_ACCOUNT, "guardianState", JSONObject().put("q", "state")) as String)
        return state.optJSONObject("contacts")?.optJSONObject(target)?.takeIf { it.opt("granted") == true }?.opt("answer")?.orNull() as? String
    }

    /** `noteReleaseAnswer`: the core takes it only for a contact a guardian released. */
    private fun noteRelease(target: String, answer: String, now: Long) {
        if (!own.childAccount()) return
        val action = JSONObject().put("op", "contactAnswer").put("contact", target).put("answer", answer).put("now", now).put("anew", false)
        val r = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("guardianState", action).toString())).nextValue() as? JSONObject
        if (r?.optBoolean("send") == true) releaseChanged?.invoke()
    }

    private fun job(target: String): JSONObject? {
        val jobs = JSONArray(people("outbox", JSONObject().put("q", "forTarget").put("target", target).put("from", JSONObject.NULL)) as String)
        return (0 until jobs.length()).map(jobs::getJSONObject).firstOrNull { it.optString("kind") == KIND }
    }

    private fun fits(target: String, key: JSONObject): Boolean =
        core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", target).put("jwk", key.toString())) == true

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    /** Content-free: the outcome and the target's short id. */
    private fun note(event: String, target: String, detail: String = "") {
        Log.i(TAG, "request $event to=${target.take(8)}${if (detail.isNotEmpty()) " $detail" else ""}")
    }

    internal companion object {
        const val KIND = "contact-request"
        private const val REFUSED = "requests_disabled"
        private const val TAG = "RequestSend"
    }
}
