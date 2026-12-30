package eu.aregoland.app.people

import android.util.Log
import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.settings.NoticeGate
import eu.aregoland.app.day.tombstonedAt
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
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
 *  * expired (`exp`), blocked (card 4 `blocked` `has`), the nonce spent (card 4
 *    `contacts` `nonceUsed`, then `markNonce`) — dropped;
 *  * the key must certify the id (card 2 `sealKeys` `keyFits`, 454r);
 *  * the sealed part (366x) opened with this device's opening key (the seal
 *    key, 6331; [OwnNestMail.openSealed]): the name, the AL-ID, the proof of a
 *    redeemed code (`pairing_proof`, 1859) and a heal ask (4936ax);
 *  * why may this sender become my contact: card 4 `offers` `judge` — the
 *    proof of one of my codes, or I asked exactly them;
 *  * a heal ask from a contact I hold with that key: answered with a pairing
 *    back ([PairingSend.sendSym]) at most once an hour (5734), nothing saved;
 *    from anyone else it connects only with the proof of one of my codes —
 *    that I asked them too is no yes of theirs (card 4 `pairing` `healAsk`, 6853);
 *  * no evidence: a contact I hold stays as it is; a stranger becomes at most
 *    a contact request ([RequestReceive.show], 6473), and only when the
 *    server says one would have got through (`request_allowed`);
 *  * evidence, but this is a locked child and the sender neither approved
 *    (card 2 `guardianLock` `isApproved`) nor its guardian
 *    ([GuardianFacts.myGuardian], 5734): nothing is saved, the guardians are
 *    asked ([RequestReceive.show], 7124);
 *  * evidence: the open request and recommendation from them go (card 4
 *    `requests`/`shares` `remove`), the contact is saved and marked mutual
 *    with its 1:1 row ([RequestAnswer.takePairing], the anchor only when
 *    proven), and my own pairing and request jobs to them end (card 4
 *    `pairing` `tables` `answerEnds`, 1377f);
 *  * a person who was not my contact when the frame came is announced once,
 *    after the save (card 4 `added` `claim`/`announce`, 3328; [newContact],
 *    6958k), when the contact notices are on ([NoticeGate]).
 *
 * The family handover (`contact_reverse`, 448ax/1859, cover 4478b): right after
 * a link each side hands its own card to the other; the server builds the
 * frame only for a pair it knows as guardian and child, with the card of the
 * proven sender. Taken without evidence ([family]); a card without a name
 * leaves the one known here, and the children's list takes the child's name
 * ([familyCard]). On a locked child it waits for the child's own view (4478by).
 *
 * Not on Android yet: the Signal bundle (no native Signal), profiles (no further identities).
 * Each exit writes one content-free line (`pairing <outcome>`) to the log.
 */
class PairingReceive(
    private val core: AppCore,
    private val answer: RequestAnswer,
    /** The request path and the held contact's answer (5734), shared with the `contact_request` frame. */
    private val requests: RequestReceive,
    /** This device's id, null before an identity stands. */
    private val me: () -> String?,
    /** This device's opening key (the seal key's private JWK), null when there is none. */
    private val openingKey: () -> String?,
    /** 7101: this frame was dealt with ([eu.aregoland.app.account.OwnSession.taken]); a failed one is not named and comes again. */
    private val taken: (JSONObject) -> Unit,
    /** The announcement of a new contact (`contactRequest.nowContactToast`): the name, null for „unknown". */
    private val newContact: (name: String?) -> Unit,
    /** A family member's card was saved (4478b). */
    private val familyCard: () -> Unit = {},
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "pairing-receive").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)
    private val names = NameFacts(core)
    private val gate = NoticeGate(core)

    /** The line's frames: only `sym_pairing` with its payload. */
    fun onFrame(type: String, frame: JSONObject) {
        if ((type != TYPE && type != FAMILY) || frame.opt("payload") !is String) return
        runner.execute {
            try {
                if (type == FAMILY) family(frame) else take(frame)
                taken(frame)
            } catch (e: Exception) {
                Log.w(TAG, "pairing failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(msg: JSONObject, now: Long = System.currentTimeMillis()) {
        val p = RequestReceive.decode(msg.getString("payload")) ?: return note("dropped", "-", "why=payload")
        val from = p.getString("deviceId")
        if (p.getDouble("exp") < now) return note("dropped", from, "why=expired")
        // 7124: decided here, acted on only once the key, the seal and the evidence are read.
        val forGuardians = !lockedChildTakes(from)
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
        val opened = sealed?.let { RequestReceive.open(core, openingKey(), mine, it) }
        if (sealed != null && opened == null) note("seal unreadable", from)
        (opened?.opt("displayName") as? String)?.takeIf { it.isNotEmpty() }?.let { p.put("displayName", it) }
        (opened?.opt("al_id") as? String)?.takeIf { it.isNotEmpty() }?.let { p.put("al_id", it) }
        opened?.opt("seal_cert")?.orNull()?.let { p.put(RequestReceive.SENDER_SEAL, it) }
        val proof = opened?.opt("pairing_proof")?.orNull()
        val healAsk = opened?.opt("heal_ask") == true

        val evidence = judge(from, mine, proof, now)
        note("in", from, "evidence=$evidence heal=${if (healAsk) 1 else 0} sealed=${if (sealed != null) 1 else 0} allowed=${if (msg.opt("request_allowed") == true) 1 else 0}")
        if (healAsk) {
            val outcome = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "healAsk").put("held", requests.holds(from, key) || requests.kin(p).held).put("evidence", evidence))
            if (outcome == "answer") {
                RequestReceive.learnSenderSeal(core, p)
                people("requests", JSONObject().put("op", "remove").put("id", from))
                return note("heal", from, if (requests.answerKnown(from, key, now)) "answered" else "not-answered (hour gap or send failed)")
            }
            if (outcome != "connect") return note("heal", from, "not-held")
        }
        if (evidence == NONE) {
            if (known(from)) return note("kept", from, "why=no-evidence-known")
            if (msg.opt("request_allowed") != true) return note("dropped", from, "why=no-evidence-switch")
            note("as request", from)
            return requests.show(p, p.optString("displayName"), ShortCodeRedeem.normalizeAlId(p.opt("al_id")), now)
        }

        if (forGuardians) {
            // 7124: they redeemed the child's code — to the guardians, as a contact request is.
            note("to guardians", from, "evidence=$evidence")
            return requests.show(p, p.optString("displayName"), ShortCodeRedeem.normalizeAlId(p.opt("al_id")), now)
        }

        RequestReceive.learnSenderSeal(core, p)
        people("requests", JSONObject().put("op", "remove").put("id", from))
        people("shares", JSONObject().put("op", "remove").put("id", from))
        val alId = p.opt("al_id")?.orNull() as? String
        val noticeDue = runCatching { claimNotice(from) }.getOrDefault(false)
        val saved = answer.takePairing(p, alId, now)
        note(if (saved) "saved" else "save refused", from, "evidence=$evidence")
        answered(from)
        if (saved && noticeDue) runCatching { announce(from, p.opt("displayName").orNull() as? String, alId) }
    }

    /** The family handover: the web's branch `contact_reverse`. */
    private fun family(msg: JSONObject, now: Long = System.currentTimeMillis()) {
        val p = RequestReceive.decode(msg.getString("payload")) ?: return note("family dropped", "-", "why=payload")
        val from = p.getString("deviceId")
        if (p.getDouble("exp") < now) return note("family dropped", from, "why=expired")
        if (msg.opt("family") != true) return note("family dropped", from, "why=no-family")
        if (own.childLocked()) return note("family dropped", from, "why=locked-child")
        val nonce = p.getString("n")
        if (core.ask(CARD_PEOPLE, "contacts", JSONObject().put("q", "nonceUsed").put("nonce", nonce)) == true) return note("family dropped", from, "why=nonce-used")
        if (core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", from)) == true) return note("family dropped", from, "why=blocked")
        val key = p.getJSONObject("publicKeyJwk").toString()
        if (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", from).put("jwk", key)) != true) {
            return note("family dropped", from, "why=key-not-self-certifying")
        }
        people("contacts", JSONObject().put("op", "markNonce").put("nonce", nonce))
        val noticeDue = runCatching { claimNotice(from) }.getOrDefault(false)
        // 448bd: a card without a name never takes away the name or AL-ID known here.
        val held = names.contacts().firstOrNull { it.optString("deviceId") == from }
        fun word(o: JSONObject?, k: String) = (o?.opt(k) as? String)?.trim()?.takeIf { it.isNotEmpty() && it != from }
        val alId = word(p, "al_id") ?: word(held, "alId")
        val name = word(p, "displayName") ?: word(p, "al_id") ?: word(held, "displayName") ?: alId.orEmpty()
        val saved = answer.takePairing(p.put("displayName", name), alId, now)
        note(if (saved) "family saved" else "family save refused", from)
        if (!saved) return
        runCatching { familyCard() }
        if (noticeDue) runCatching { announce(from, name, alId) }
    }

    /** `claimContactAddedNotice`: whether this person is new to me right now; never a device of my own account. */
    private fun claimNotice(from: String): Boolean {
        val roster = JSONArray(core.ask(CARD_ACCOUNT, "roster", JSONObject().put("q", "list")) as String)
        val devices = JSONArray()
        for (i in 0 until roster.length()) devices.put(roster.optJSONObject(i)?.opt("deviceId") ?: JSONObject.NULL)
        val self = core.ask(
            CARD_PEOPLE, "added",
            JSONObject().put("q", "ownPeer").put("deviceId", from).put("identity", false).put("identityDevice", false).put("roster", devices),
        ) == true
        val held = names.contacts().any { it.optString("deviceId") == from }
        return people(
            "added",
            JSONObject().put("op", "claim").put("deviceId", from).put("furtherId", JSONObject.NULL).put("own", self).put("known", held),
        ) == true
    }

    /** `showContactAddedNotice`: once per person, gated by the contact switch and quiet hours. */
    private fun announce(from: String, displayName: String?, alId: String?) {
        if (people("added", JSONObject().put("op", "announce").put("deviceId", from).put("furtherId", JSONObject.NULL)) != true) return
        if (!gate.shows("contact", from)) return
        newContact(names.requestKnown(from, displayName, alId))
    }

    /** 5734 (`lockedChildTakesPairingFrom`): a locked child connects by a pairing only with an approved person or a guardian. */
    private fun lockedChildTakes(from: String): Boolean {
        if (!own.childLocked()) return true
        if (core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "isApproved").put("id", from)) == true) return true
        return guardians.myGuardian(from)
    }

    /** `judgePairing`: card 4 `offers` `judge`; any doubt is `none` (S10). */
    private fun judge(from: String, mine: String, proof: Any?, now: Long): String = runCatching {
        people(
            "offers",
            JSONObject().put("op", "judge").put("sender", from).put("my", mine)
                .put("proof", if (proof == null) "null" else JSONObject.wrap(proof).let { if (it is String) JSONObject.quote(it) else it.toString() })
                .put("further", false).put("removed", core.tombstonedAt("contact", from)).put("now", now),
        ) as? String
    }.getOrNull() ?: NONE

    /** A contact entry not marked removed (the web's `known` for a pairing without evidence). */
    private fun known(from: String): Boolean =
        names.contacts().any { it.optString("deviceId") == from } && status(from) != "removed"

    private fun status(id: String): String? {
        val text = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONTokener(text).nextValue() as? String }.getOrNull()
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

    private fun people(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put(part, action).toString())).nextValue()

    /** Content-free: the outcome, the sender's short id and the reason (the web's `pairDiag`, 4936bm). */
    private fun note(event: String, from: String, detail: String = "") {
        Log.i(TAG, "pairing $event from=${from.take(8)}${if (detail.isNotEmpty()) " $detail" else ""}")
    }

    private companion object {
        const val TAG = "PairingReceive"
        const val TYPE = "sym_pairing"
        const val FAMILY = "contact_reverse"
        const val NONE = "none"
    }
}
