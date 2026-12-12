package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.PersonPurge
import eu.aregoland.app.people.personInputs
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * A guardian takes a contact back on this child account (card 11, cover
 * 4478k) — the web's `handleChildContactRevoked` (`use-child-actions.ts`,
 * 454z/835/2943 D14/4616c). The frame `child_contact_revoked` comes in through
 * the child's own inbox room ([ServerFrames], 6147fy).
 *
 * Every check is the core's (card 2 `contactGrants` q `childRevoke`): the
 * contact, this child, the signature fields, one of my guardians (card 4
 * `consent` q `device` over the anchored guardians and whether the signer is
 * of the same person in the proven index), the key (the contact's, the
 * learned one, or the frame's own when it certifies itself — then learned,
 * card 2 `sealKeys` `store`) and the signature over
 * `child + "revoke_contact_child" + contact + timestamp`. A refused frame is
 * dropped unanswered, as on the web.
 *
 * What happens then:
 *
 *  * from 12 (self-determined) nothing is removed — the outcome is `self`;
 *  * else card 4 `family` `admit` (the replay ledger per contact, 835): an
 *    older revoke than the last guardian state is `failed`; a fresh one
 *    removes the approval (card 2 `guardianLock` `unapprove`), the contact
 *    and its chat row ([PersonPurge.revoked]) and records it for the other
 *    guardians (card 2 `guardianState` `recordContact`, granted `false` —
 *    the state's send itself is 4478n);
 *  * always the signed ack `child_contact_revoked_ack` back to the guardian's
 *    device over [OwnSession.relayToInbox] (string: card 2 `contactGrants`
 *    q `signed` kind `ack`, bound to the package's `delivery_at`, with the
 *    outcome), or none when this device would not sign.
 *
 * Not here: a toast (child accounts show none, 454ay).
 */
class ChildRevoke(
    private val core: AppCore,
    private val session: OwnSession,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
    /** `signData` by the device key; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key, null before sign-in. */
    private val publicJwk: () -> JSONObject?,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "child-revoke").apply { isDaemon = true } }
    private val own = OwnFacts(core)

    /** The line's frames ([ServerFrames]): only a guardian's revoke is taken. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE || frame.opt("contact_device_id") !is String) return
        runner.execute {
            try {
                take(frame)
            } catch (e: Exception) {
                Log.w(TAG, "revoke failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(msg: JSONObject) {
        val child = me() ?: return
        val parent = msg.opt("parent_id") as? String ?: ""
        val q = JSONObject().put("q", "childRevoke").put("msg", msg).put("me", child)
            .put("myGuardian", parent.isNotEmpty() && myGuardian(parent))
            .put("known", knownKey(parent) ?: JSONObject.NULL)
        val v = core.ask(CARD_ACCOUNT, "contactGrants", q) as? JSONObject ?: return
        v.optString("drop").takeIf { it.isNotEmpty() }?.let {
            Log.i(TAG, "revoke dropped: $it")
            return
        }
        val contact = v.getString("contact")
        val timestamp = v.getString("timestamp")
        (v.opt("learn") as? JSONObject)?.let { learn(parent, it) }
        val outcome = when {
            own.selfDetermined() -> "self"
            else -> remove(contact, timestamp)
        }
        Log.i(TAG, "revoke taken: ${outcome.ifEmpty { "removed" }}")
        ack(child, parent, contact, v.optString("deliveryAt"), outcome)
    }

    /** The removal, or `failed` when the ledger holds a newer state or a write was refused. */
    private fun remove(contact: String, timestamp: String): String {
        val subject = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "subject").put("kind", "contact").put("id", contact)) as? String ?: return "failed"
        if (actOf(CARD_PEOPLE, "family", JSONObject().put("op", "admit").put("subject", subject).put("ts", timestamp)) != true) {
            Log.i(TAG, "revoke older than the last guardian state")
            return "failed"
        }
        actOf(CARD_ACCOUNT, "guardianLock", JSONObject().put("op", "unapprove").put("id", contact))
        PersonPurge(core).revoked(contact)
        actOf(CARD_ACCOUNT, "guardianState", JSONObject().put("op", "recordContact").put("contact", contact).put("granted", false).put("at", timestamp))
        // The removal landed when the contact no longer stands (the web counts refused writes).
        return if (NameFacts(core).contacts().any { it.optString("deviceId") == contact }) "failed" else ""
    }

    private fun ack(child: String, parent: String, contact: String, at: String, outcome: String) {
        val ts = iso(System.currentTimeMillis())
        val data = core.ask(
            CARD_ACCOUNT, "contactGrants",
            JSONObject().put("q", "signed").put("kind", "ack").put("child", child).put("contact", contact).put("ts", ts).put("deliveryAt", at).put("outcome", outcome),
        ) as? String ?: return
        val signature = sign(data) ?: return
        val frame = JSONObject().put("type", "${TYPE}_ack").put("child_id", child).put("contact_device_id", contact)
            .put("child_public_key_jwk", publicJwk() ?: JSONObject.NULL).put("signature", signature).put("timestamp", ts)
        if (at.isNotEmpty()) frame.put("delivery_at", at)
        if (outcome.isNotEmpty()) frame.put("outcome", outcome)
        if (!session.relayToInbox(parent, frame.toString())) Log.w(TAG, "revoke ack not sent: no line")
    }

    /**
     * `isMyGuardianDevice`: card 4 `consent` q `device` — each guardian with
     * its anchor and whether [signer] is of the same person (card 4 `persons`
     * `targets` over the proven index, the native `isSenderAccountProven`).
     */
    private fun myGuardian(signer: String): Boolean {
        val guardians = (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")) as? String)?.let(::JSONArray) ?: return false
        val facts = JSONArray()
        for (i in 0 until guardians.length()) {
            val id = guardians.opt(i)?.takeIf { it != JSONObject.NULL }?.toString() ?: continue
            val anchored = core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "anchored").put("id", id)) == true
            val proven = id == signer || samePerson(id).contains(signer)
            facts.put(JSONObject().put("id", id).put("anchored", anchored).put("proven", proven))
        }
        return core.ask(
            CARD_PEOPLE, "consent",
            JSONObject().put("q", "device").put("signer", JSONObject.quote(signer)).put("child", own.childAccount()).put("guardians", facts.toString()),
        ) == true
    }

    private fun samePerson(id: String): Set<String> {
        val input = core.personInputs()
        val q = JSONObject().put("q", "targets").put("id", id).put("extra", JSONArray())
            .put("rosters", input.getJSONArray("rosters").toString())
            .put("verbund", input.getJSONArray("verbund").toString())
            .put("pairs", input.getJSONArray("pairs").toString())
        val a = core.ask(CARD_PEOPLE, "persons", q).orNull() as? JSONArray ?: return emptySet()
        return (0 until a.length()).map { a.getString(it) }.toSet()
    }

    /** `resolveGuardianPublicKey` before the frame's own key: the contact's, else the learned one. */
    private fun knownKey(id: String): JSONObject? {
        if (id.isEmpty()) return null
        NameFacts(core).contacts().firstOrNull { it.optString("deviceId") == id }?.optJSONObject("publicKeyJwk")?.let { return it }
        return (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", id)).orNull() as? String)?.let(::JSONObject)
    }

    /** `storeLearnedIdentityKey`: the frame's self-certifying key, the core checked it. */
    private fun learn(id: String, jwk: JSONObject) {
        runCatching { core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", JSONObject().put("op", "store").put("device", id).put("jwk", jwk.toString())).toString()) }
    }

    private fun actOf(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue()

    private companion object {
        const val TAG = "ChildRevoke"
        const val TYPE = "child_contact_revoked"

        /** `new Date().toISOString()` (no java.time: minSdk 24). */
        fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
