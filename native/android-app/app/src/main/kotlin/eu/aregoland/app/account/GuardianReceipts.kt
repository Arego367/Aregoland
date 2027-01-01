package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * What a child's device answers its guardian about a held delivery (card 2
 * 2.5, card 11; covers 4478q, 4478du): the signed ack `guardian_delivery_ack`
 * (card 2 `guardianOutbox` q `deliveryAt`, `ackData`, `ackFrame`), the signed
 * refusal `guardian_delivery_refused` (op `mayRefuse`, q `refusalData`, op
 * `refusalSent`), and the child's own history entry of a verified action. The
 * same for a setting ([ChildSettings]) and for a yes to a house
 * ([eu.aregoland.app.house.HouseJoin]). Off the main thread.
 */
class GuardianReceipts(
    private val core: AppCore,
    private val session: OwnSession,
    /** `signData` by the device key; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key, null before sign-in. */
    private val publicJwk: () -> JSONObject?,
) {
    private val guardians = GuardianFacts(core)

    /** `sendGuardianDeliveryAck`: signed, to the guardian's device and its delivering sister when that is one of my guardians'. */
    fun ack(child: String, guardianId: String, key: String, deliveryAt: Any?, via: Any?, why: String) {
        if (guardianId.isEmpty() || key.isEmpty()) return
        val ts = iso(System.currentTimeMillis())
        val forPackage = core.ask(CARD_ACCOUNT, "guardianOutbox", JSONObject().put("q", "deliveryAt").apply { if (deliveryAt != null) put("value", deliveryAt) }) as? String ?: return
        val data = core.ask(
            CARD_ACCOUNT, "guardianOutbox",
            JSONObject().put("q", "ackData").put("child", child).put("key", key).put("timestamp", ts).put("deliveryAt", forPackage),
        ) as? String ?: return
        val signature = sign(data) ?: return
        val q = JSONObject().put("q", "ackFrame").put("child", child).put("key", key).put("signature", signature).put("timestamp", ts)
            .put("deliveryAt", forPackage).put("guardian", guardianId)
        publicJwk()?.let { q.put("jwk", it.toString()) }
        if (via != null) q.put("via", via)
        val out = core.ask(CARD_ACCOUNT, "guardianOutbox", q) as? JSONObject ?: return
        val message = out.getString("message")
        if (!session.relayToInbox(guardianId, message)) Log.w(TAG, "ack not sent: no line")
        val sister = out.optString("sister")
        if (sister.isNotEmpty() && guardians.myGuardian(sister)) session.relayToInbox(sister, message)
        Log.i(TAG, "${key.substringBefore(':')} $why")
    }

    /** `refuseGuardianDelivery`: only what the core lets through, once a minute per package and reason. */
    fun refuse(child: String, guardianId: String, key: String, deliveryAt: Any?, reason: String, proof: JSONObject?) {
        if (guardianId.isEmpty() || key.isEmpty()) return
        val a = JSONObject().put("op", "mayRefuse").put("guardianId", guardianId).put("key", key).put("reason", reason)
            .put("myGuardian", guardians.myGuardian(guardianId)).put("claimed", guardians.claimed(guardianId)).put("confirmed", guardians.confirmed())
        if (deliveryAt != null) a.put("deliveryAt", deliveryAt)
        if (proof != null) a.put("proof", proof)
        val may = (actOf("guardianOutbox", a) as? JSONObject)?.opt("answer") as? JSONObject ?: return
        val stamp = may.getString("deliveryAt")
        val ts = iso(System.currentTimeMillis())
        val data = core.ask(
            CARD_ACCOUNT, "guardianOutbox",
            JSONObject().put("q", "refusalData").put("child", child).put("key", key).put("timestamp", ts).put("deliveryAt", stamp).put("reason", reason),
        ) as? String ?: return
        val signature = sign(data) ?: return
        actOf("guardianOutbox", JSONObject().put("op", "refusalSent").put("once", may.getString("once")))
        val frame = JSONObject().put("type", "guardian_delivery_refused").put("child_id", child).put("key", key).put("reason", reason)
            .put("child_public_key_jwk", publicJwk() ?: JSONObject.NULL).put("signature", signature).put("timestamp", ts).put("delivery_at", stamp)
        if (session.relayToInbox(guardianId, frame.toString())) Log.i(TAG, "refused back: $reason") else Log.w(TAG, "refusal not sent: no line")
    }

    /**
     * `recordVerifiedGuardianAction`: the child's history entry of a verified
     * guardian action (card 2 `guardianAudit` q `admits`, op `recordVerified`),
     * a new entry noted for the account's other devices (`sync` `upsert` of
     * the pot `child_guardian_audit`, as the web's `syncUpsert`).
     */
    fun recordVerified(guardianId: String, kategorie: String, aktion: String, timestamp: String) {
        val audit = { q: JSONObject -> core.ask(CARD_ACCOUNT, "guardianAudit", q) }
        if (audit(JSONObject().put("q", "admits").put("guardian", guardianId).put("kategorie", kategorie).put("aktion", aktion)) != true) return
        val out = actOf(
            "guardianAudit",
            JSONObject().put("op", "recordVerified").put("guardian", guardianId).put("kategorie", kategorie).put("aktion", aktion).put("timestamp", timestamp),
        ) as? JSONObject ?: return
        if (!out.optBoolean("inserted")) return
        val entry = JSONTokener(out.opt("entry") as? String ?: return).nextValue() as? JSONObject ?: return
        val id = audit(JSONObject().put("q", "potId").put("entry", entry)) as? String ?: return
        val at = audit(JSONObject().put("q", "potAt").put("entry", entry)) as? String ?: ""
        core.syncChanged(POT_CHILD_AUDIT, id, at)
        Log.i(TAG, "history entry: $kategorie")
    }

    private fun actOf(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue()

    internal companion object {
        private const val TAG = "GuardianReceipts"
        const val POT_CHILD_AUDIT = "child_guardian_audit"

        /** `new Date().toISOString()` (no java.time: minSdk 24). */
        fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
