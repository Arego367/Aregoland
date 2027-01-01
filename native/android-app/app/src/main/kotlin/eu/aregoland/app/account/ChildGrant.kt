package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.RequestAnswer
import eu.aregoland.app.people.RequestReceive
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * A guardian releases a contact for this child account (card 11 11.80, card 2
 * 2.5; cover 7283v) — the web's `applyApprovedContact`
 * (`use-child-actions.ts`), the counterpart of [ChildRevoke]. The frame
 * `child_contact_approved` comes through the child's own inbox room, where
 * anybody can lay one.
 *
 * Every check is the core's (card 2 `contactGrants` q `childGrant`: this
 * child, the signature fields, one of my guardians, confirmed, the key, the
 * signature that covers the sealed name too), then the replay ledger (card 4
 * `family` `admit`), then the contact's key, which must certify its id
 * (`sealKeys` `keyFits`): the guardian's signature does not cover it.
 *
 * What is acknowledged ends at the guardian, so the ack goes only when the
 * contact stands here; else the guardian delivers again. From 12 on nothing is
 * taken, but the ack goes, or the guardian would send without end. An older
 * release than the last word is acked as superseded; what can never pass is
 * refused, signed ([GuardianReceipts]).
 *
 * A new contact gets my pairing ([RequestAnswer.acceptShared]), so the other
 * side can hold me too. Not here: the contact request to somebody who had not
 * asked, and asking again (7283z, `release-ask.ts`); a toast.
 */
class ChildGrant(
    private val core: AppCore,
    private val seal: DeviceSealKey,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
    private val receipts: GuardianReceipts,
    private val answers: () -> RequestAnswer,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "child-grant").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)

    /** A recorded change the guardians are to hear of ([ChildGuardianState.changed]). */
    @Volatile var stateChanged: () -> Unit = {}

    /** Releases taken in this run, `<contact>|<signed time>` (5734i): one yes comes as several copies. Touched on [runner] alone. */
    private val taken = HashSet<String>()

    /** The line's frames ([ServerFrames]). */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE) return
        runner.execute {
            try {
                take(frame)
            } catch (e: Exception) {
                Log.w(TAG, "release failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(msg: JSONObject) {
        val child = me() ?: return
        val parent = msg.opt("parent_id") as? String ?: ""
        val named = msg.opt("contact_device_id") as? String ?: ""
        val key = if (named.isEmpty()) "" else account("guardianOutbox", JSONObject().put("q", "key").put("kind", "contact").put("id", named)) as? String ?: ""
        val deliveryAt = msg.opt("delivery_at")
        val via = msg.opt("via")
        val mine = guardians.myGuardian(parent)
        if (own.selfDetermined()) {
            if (mine) receipts.ack(child, parent, key, deliveryAt, via, "acked, self-determined")
            return
        }
        val v = account(
            "contactGrants",
            JSONObject().put("q", "childGrant").put("msg", msg).put("me", child).put("myGuardian", mine)
                .put("confirmed", guardians.confirmed()).put("known", guardians.knownKey(parent) ?: JSONObject.NULL),
        ) as? JSONObject ?: return
        v.optString("drop").takeIf { it.isNotEmpty() }?.let { why ->
            Log.i(TAG, "release dropped: $why")
            when (why) {
                "unsigned" -> receipts.refuse(child, parent, key, deliveryAt, "unsigned", null)
                // A device my guardians' list names can still turn: its proof may come after its yes (3356c).
                "not_guardian" -> if (!guardians.claimed(parent)) {
                    val proof = JSONObject().put("jwk", msg.opt("parent_public_key_jwk") ?: JSONObject.NULL)
                        .put("signature", msg.opt("signature") ?: JSONObject.NULL).put("signedData", v.optString("signedData"))
                    receipts.refuse(child, parent, key, deliveryAt, "not_my_guardian", proof)
                }
            }
            return
        }
        val contact = v.getString("contact")
        val timestamp = v.getString("timestamp")
        (v.opt("learn") as? JSONObject)?.let { guardians.learn(parent, it) }
        val subject = people("family", JSONObject().put("q", "subject").put("kind", "contact").put("id", contact)) as? String ?: return
        if (actOf(CARD_PEOPLE, "family", JSONObject().put("op", "admit").put("subject", subject).put("ts", timestamp)) != true) {
            receipts.ack(child, parent, key, deliveryAt, via, "superseded")
            return
        }
        val before = stored(contact)
        if ("$contact|$timestamp" in taken && before != null) {
            receipts.ack(child, parent, key, deliveryAt, via, "acked, repeated")
            return
        }
        receipts.recordVerified(parent, "contact_approval", "approve_contact", timestamp)
        // Only the name the guardian signed and sealed; without one what this device knows, never an id.
        val said = (msg.opt("display_name_encrypted") as? String)?.takeIf { it.isNotEmpty() }?.let { open(child, it) }?.ifEmpty { null }
        val name = said ?: NameFacts(core).requestKnown(contact, null) ?: ""
        val jwk = msg.optJSONObject("contact_public_key_jwk") ?: guardians.knownKey(contact)
        if (jwk != null) {
            if (account("sealKeys", JSONObject().put("q", "keyFits").put("device", contact).put("jwk", jwk.toString())) != true) {
                Log.i(TAG, "release dropped: contact_key_mismatch")
                return
            }
            guardians.learn(contact, jwk)
            // 6682: what the person's app opens with; the core checks it against their key.
            msg.opt("contact_seal_cert").orNull()?.let {
                RequestReceive.learnSenderSeal(core, JSONObject().put("deviceId", contact).put("publicKeyJwk", jwk).put(RequestReceive.SENDER_SEAL, it))
            }
        }
        actOf(CARD_ACCOUNT, "guardianLock", JSONObject().put("op", "approve").put("id", contact))
        if (before == null) {
            val share = jwk?.let { JSONObject().put("deviceId", contact).put("displayName", name).put("publicKeyJwk", it) }
            if (share == null || answers().acceptShared(share, null, "") == null) {
                Log.i(TAG, "release not stored: ${if (share == null) "no key" else "refused"}")
                return
            }
        } else if (said != null && nameless(before)) {
            actOf(CARD_PEOPLE, "contacts", JSONObject().put("op", "updateName").put("id", contact).put("name", JSONObject.quote(said)).put("me", child))
        }
        if (stored(contact) == null) return
        taken.add("$contact|$timestamp")
        receipts.ack(child, parent, key, deliveryAt, via, "acked")
        record(contact, timestamp, name, jwk, fresh = before == null)
        Log.i(TAG, "release applied, new=${before == null} named=${name.isNotEmpty()}")
    }

    /**
     * `recordGuardianContact` and `noteReleaseAnswer`: every guardian sees the
     * release. A guardian's own device holds me already; of anybody else a
     * new contact's answer is waited for.
     */
    private fun record(contact: String, timestamp: String, name: String, jwk: JSONObject?, fresh: Boolean) {
        val entry = JSONObject().put("op", "recordContact").put("contact", contact).put("granted", true).put("at", timestamp)
        if (name.isNotEmpty()) entry.put("name", name)
        if (jwk != null) entry.put("jwk", jwk.toString())
        if (fresh) entry.put("fresh", true)
        var send = sends(entry)
        val guardian = guardians.claimed(contact) || contact in guardians.guardians()
        if (guardian || fresh) {
            val answer = if (guardian) "accepted" else "waiting"
            send = sends(JSONObject().put("op", "contactAnswer").put("contact", contact).put("answer", answer).put("now", System.currentTimeMillis()).put("anew", true)) || send
        }
        if (send) stateChanged()
    }

    private fun sends(action: JSONObject): Boolean = (actOf(CARD_ACCOUNT, "guardianState", action) as? JSONObject)?.optBoolean("send") == true

    private fun stored(id: String): JSONObject? = NameFacts(core).contacts().firstOrNull { it.optString("deviceId") == id }

    /** 3329as: the contact came in before without a name; a real one is never overwritten. */
    private fun nameless(contact: JSONObject): Boolean {
        val was = (contact.opt("displayName").orNull() as? String).orEmpty().trim()
        return was.isEmpty() || was.startsWith("AL-", ignoreCase = true) || people("small", JSONObject().put("q", "isDeviceId").put("id", was)) == true
    }

    /** The guardian's sealed value, or null when it does not open here. */
    private fun open(child: String, payload: String): String? = runCatching {
        seal.openingKey()?.let { actOf(CARD_ACCOUNT, "guardianApply", JSONObject().put("op", "open").put("deviceId", child).put("jwk", it).put("payload", payload)) as? String }
    }.getOrNull()

    private fun account(part: String, q: JSONObject): Any? = core.ask(CARD_ACCOUNT, part, q).orNull()

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    private fun actOf(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    private companion object {
        const val TAG = "ChildGrant"
        const val TYPE = "child_contact_approved"
    }
}
