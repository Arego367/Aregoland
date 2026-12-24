package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.applyGuardianReward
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
 * A guardian's setting taken over on this child account (card 11, cover
 * 4478q) — the web's `handleChildSettingsUpdate` (`use-child-actions.ts`,
 * 1301i/1855/1979f/3356b). The frame `child_settings_update` comes in through
 * the child's own inbox room ([ServerFrames]), live or as the guardian's held
 * delivery.
 *
 * Every rule is the core's:
 *
 *  * the door (card 2 `guardianAdmission`, q `precheck` then op `admit`):
 *    the fields, the format, one of my guardians ([GuardianFacts.myGuardian]),
 *    confirmed by the server, the key ([GuardianFacts.resolveKey]), the
 *    signature over the value and the replay ledger per category;
 *  * opening the sealed value (card 2 `guardianApply` op `open`) with this
 *    device's seal key ([DeviceSealKey.openingKey], 6331);
 *  * the take-over (`guardianApply` op `apply`, then q `settle`) and the lock
 *    hint (`guardianLock` op `record`);
 *  * the receipts (card 2 `guardianOutbox`): the signed ack
 *    `guardian_delivery_ack` (q `deliveryAt`, `ackData`, `ackFrame`, also to the
 *    delivering sister device when it is one of my guardians') and the signed
 *    refusal `guardian_delivery_refused` (op `mayRefuse`, q `refusalData`,
 *    op `refusalSent`).
 *
 * The answers, as on the web:
 *
 *  * no signature → refused `unsigned`; an older setting than the one that
 *    stands → acked as superseded; a signer no roster of my guardians names →
 *    refused `not_my_guardian` with the package's own proof (a device a roster
 *    names but no proof reached yet stays open, it can still turn);
 *  * an envelope that does not open with this device's key → refused
 *    `unreadable`;
 *  * taken over → acked. Acked ONLY after the take-over stood (P16: the
 *    guardian then drops his held delivery).
 *
 * A package of a newer format or with a value this app does not know
 * (4478r): from 12 acked only (nothing of it would take effect); else kept
 * for the updated app (card 2 `guardianLock` `keep`, replayed once at the
 * first `auth_ok` of a run), the category put into its safe state
 * (`guardianApply` q `safeState`, marked `markSafe` only when written), no
 * ack. A later real take-over of the category drops the kept one.
 *
 * What a category writes onto another card's store (4478s) is written here
 * with the value the core decided, before the ack: the guardian's four
 * notification switches merged into card 0's record, the guardian's quiet
 * hours, card 0's age level, card 5's weekly reward (4477wy); the language code
 * the core stores itself. A value that really changed gets the
 * child's notice with the guardian's name ([notice]).
 *
 * After a real take-over (4478t, the web's 1375h/1707): the child's history
 * entry of the verified action ([recordVerified]) and the setting recorded
 * for the state the guardians are shown ([recordSetting], reported by [ChildGuardianState]).
 */
class ChildSettings(
    private val core: AppCore,
    private val session: OwnSession,
    private val seal: DeviceSealKey,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
    /** `signData` by the device key; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key, null before sign-in. */
    private val publicJwk: () -> JSONObject?,
    /** The child's notice of a changed setting: the category and the guardian's id (`childSettingToastText`). */
    private val notice: (kategorie: String, guardianId: String) -> Unit,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "child-settings").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)
    @Volatile private var replayed = false

    /** A recorded change the guardians are to hear of ([ChildGuardianState.changed]). */
    @Volatile var stateChanged: () -> Unit = {}

    /** The line's frames ([ServerFrames]): only a guardian's setting is taken. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type == "auth_ok" && !replayed) {
            // Once per run: the web replays its kept packages at the start (1979f).
            replayed = true
            runner.execute {
                try {
                    if (me() != null) replay()
                } catch (e: Exception) {
                    Log.w(TAG, "setting replay failed: ${e.javaClass.simpleName}")
                }
            }
            return
        }
        if (type != TYPE) return
        runner.execute {
            try {
                take(frame)
            } catch (e: Exception) {
                Log.w(TAG, "setting failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun take(msg: JSONObject) {
        val child = me() ?: return
        val kategorie = msg.opt("kategorie") as? String ?: ""
        val payload = msg.opt("payload_encrypted") as? String ?: ""
        val guardianId = msg.opt("guardian_id") as? String ?: ""
        val signature = msg.opt("signature") as? String ?: ""
        val timestamp = msg.opt("timestamp") as? String ?: ""
        val pkg = JSONObject().put("childDeviceId", child).put("kategorie", kategorie).put("guardianId", guardianId)
            .put("signature", signature).put("timestamp", timestamp).put("payloadEncrypted", payload)
            .put("myGuardian", guardians.myGuardian(guardianId)).put("confirmed", guardians.confirmed())
        // Absent stays absent; any other value crosses as the frame carried it.
        for ((frame, field) in listOf("fsk_level" to "fskLevel", "format" to "format", "head_signature" to "headSignature", "head_devices" to "headDevices")) {
            if (msg.has(frame)) pkg.put(field, msg.get(frame))
        }
        val verdict = admit(pkg, guardianId, msg.optJSONObject("guardian_public_key_jwk"))
        val reason = verdict?.optString("reason") ?: "refused"
        val key = deliveryKey(kategorie)
        val deliveryAt = msg.opt("delivery_at")
        val via = msg.opt("via")
        if (reason == "newer-format") {
            // 1979aj: from 12 nothing of it would take effect — acked, so the
            // guardian's row ends; the frozen head proved it is his.
            if (selfDeterminedCategory(kategorie)) {
                Log.i(TAG, "setting ignored: self-determined")
                ack(child, guardianId, key, deliveryAt, via, "acked")
                return
            }
            keepUnreadable(kategorie, guardianId, timestamp, msg, reason)
            return
        }
        if (verdict?.optBoolean("ok") != true) {
            Log.i(TAG, "setting refused: $reason")
            when (reason) {
                "no-signature" -> refuse(child, guardianId, key, deliveryAt, "unsigned", null)
                "replay" -> ack(child, guardianId, key, deliveryAt, via, "superseded")
                "not-a-guardian" -> if (guardians.claimed(guardianId)) {
                    Log.i(TAG, "setting not_my_guardian: roster_unproven")
                } else {
                    val signed = core.ask(
                        CARD_ACCOUNT, "guardianAdmission",
                        JSONObject().put("q", "signedData").put("childId", child).put("kategorie", kategorie).put("timestamp", timestamp)
                            .put("fskLevel", fskField(msg.opt("fsk_level"))).put("payloadEncrypted", payload),
                    ) as? String
                    if (signed != null) {
                        val proof = JSONObject().put("jwk", msg.opt("guardian_public_key_jwk") ?: JSONObject.NULL)
                            .put("signature", msg.opt("signature") ?: JSONObject.NULL).put("signedData", signed)
                        refuse(child, guardianId, key, deliveryAt, "not_my_guardian", proof)
                    }
                }
                // The others (unconfirmed guardian, no key, bad signature …) can still turn.
            }
            return
        }
        val plain = open(child, payload)
        if (plain == null) {
            Log.i(TAG, "setting apply_null · unopened")
            refuse(child, guardianId, key, deliveryAt, "unreadable", null)
            return
        }
        val result = apply(kategorie, plain, guardianId) ?: return
        if (result.optBoolean("unknown")) {
            // Verified, but this app does not know the category or the value —
            // kept for the updated app, safe state meanwhile, neither ack nor history.
            keepUnreadable(kategorie, guardianId, timestamp, msg, "unknown")
            return
        }
        Log.i(TAG, if (result.optBoolean("applied")) "setting applied" else "setting apply_null")
        // What lay unreadable for this category is superseded by a real take-over.
        val stands = result.optBoolean("applied") && !result.optBoolean("ignored")
        if (stands) {
            // 1375h: the child's history entry — only now, where the setting really holds (1979f).
            recordVerified(guardianId, kategorie, timestamp)
            lockAct(JSONObject().put("op", "drop").put("kategorie", kategorie))
        }
        if (result.optBoolean("applied")) ack(child, guardianId, key, deliveryAt, via, "acked")
        // 1707: what really took effect, every guardian gets to see (an ignored order does not hold here).
        if (stands) recordSetting(kategorie, plain, timestamp)
        // Forgejo #51: the child hears of it only when the value really changed.
        if (result.optBoolean("changed")) notice(kategorie, guardianId)
    }

    /**
     * One take-over of an opened value (`applyGuardianSettingValue`): the
     * core's apply over the facts it names, the write onto the store the
     * effect belongs to, then settle and the lock hint. Null when the take-over
     * did not stand here — it is then not acked, so the guardian delivers again.
     */
    private fun apply(kategorie: String, plain: String, guardianId: String): JSONObject? {
        val names = core.ask(CARD_ACCOUNT, "guardianApply", JSONObject().put("q", "factNames").put("kategorie", kategorie)) as? JSONArray ?: JSONArray()
        val facts = JSONObject()
        for (i in 0 until names.length()) {
            val name = names.optString(i)
            if (name !in FACTS) {
                Log.i(TAG, "setting held: $kategorie needs fact $name")
                return null
            }
            facts.put(name, fact(name) ?: JSONObject.NULL)
        }
        val plan = actOf(
            "guardianApply",
            JSONObject().put("op", "apply").put("kategorie", kategorie).put("payload", plain).put("facts", facts),
        ) as? JSONObject ?: return null
        var result = plan.get("result").toString()
        val effect = plan.opt("effect").orNull() as? JSONObject
        if (effect?.has("rewards") == true) {
            // Card 5 reads it strictly: an unknown field or a value out of bounds is not understood.
            val changed = core.applyGuardianReward(plain)
            result = JSONObject().put("applied", changed != null).put("changed", changed == true).apply { if (changed == null) put("unknown", true) }.toString()
        } else if (effect != null && !write(effect)) {
            Log.i(TAG, "setting held: $kategorie writes ${effect.keys().asSequence().firstOrNull()}")
            return null
        }
        // The writes threw if a store refused them: nothing was refused here.
        val settled = core.ask(
            CARD_ACCOUNT, "guardianApply",
            JSONObject().put("q", "settle").put("result", result).put("rejected", false),
        ) as? JSONObject ?: return null
        if (settled.optBoolean("record")) {
            actOf("guardianLock", JSONObject().put("op", "record").put("kategorie", kategorie).put("guardianId", guardianId))
        }
        return JSONObject(settled.getString("result"))
    }

    /**
     * `recordVerifiedGuardianAction`: the child's history entry of a verified
     * guardian action (card 2 `guardianAudit` q `admits`, op `recordVerified`),
     * a new entry noted for the account's other devices (`sync` `upsert` of
     * the pot `child_guardian_audit`, as the web's `syncUpsert`).
     */
    private fun recordVerified(guardianId: String, kategorie: String, timestamp: String) {
        val audit = { q: JSONObject -> core.ask(CARD_ACCOUNT, "guardianAudit", q) }
        if (audit(JSONObject().put("q", "admits").put("guardian", guardianId).put("kategorie", kategorie).put("aktion", AKTION)) != true) return
        val out = actOf(
            "guardianAudit",
            JSONObject().put("op", "recordVerified").put("guardian", guardianId).put("kategorie", kategorie).put("aktion", AKTION).put("timestamp", timestamp),
        ) as? JSONObject ?: return
        if (!out.optBoolean("inserted")) return
        val entry = JSONTokener(out.opt("entry") as? String ?: return).nextValue() as? JSONObject ?: return
        val id = audit(JSONObject().put("q", "potId").put("entry", entry)) as? String ?: return
        val at = audit(JSONObject().put("q", "potAt").put("entry", entry)) as? String ?: ""
        val origin = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
        actOf(
            "sync",
            JSONObject().put("op", "upsert").put("pot", POT_CHILD_AUDIT).put("id", id).put("stamp", at)
                .put("hidden", false).put("vol", false).put("origin", origin).put("resend", false),
        )
        Log.i(TAG, "setting history entry")
    }

    /**
     * `recordGuardianSetting`: the setting as the child state shows it to the
     * guardians (card 2 `guardianState` op `recordSetting`); when it says so,
     * the report to the guardians is scheduled ([stateChanged], [ChildGuardianState]).
     */
    private fun recordSetting(kategorie: String, plain: String, timestamp: String) {
        val out = actOf("guardianState", JSONObject().put("op", "recordSetting").put("kategorie", kategorie).put("payload", plain).put("at", timestamp)) as? JSONObject
        if (out?.optBoolean("send") == true) stateChanged()
    }

    /** How each fact the core names is read on this device (`APPLY_FACTS`). */
    private fun fact(name: String): Any? = when (name) {
        "self" -> own.selfDetermined()
        // Card 0's language list, its codes (`LANGUAGE_CODES`).
        "languages" -> JSONArray().also { out ->
            val list = JSONArray(core.ask(CARD_APP, "settings", JSONObject().put("q", "languages")) as String)
            for (i in 0 until list.length()) out.put(list.getJSONObject(i).getString("code"))
        }
        // The start screens behind an age tile this account lacks.
        "blockedScreens" -> JSONArray().also { out ->
            val screens = (core.ask(CARD_ACCOUNT, "guardianApply", JSONObject().put("q", "lists")) as JSONObject).getJSONArray("startScreens")
            for (i in 0 until screens.length()) {
                val screen = screens.getString(i)
                if (core.ask(CARD_APP, "fsk", JSONObject().put("q", "screenBlocked").put("screen", screen)) == true) out.put(screen)
            }
        }
        "quiet" -> core.ask(CARD_APP, "notif", JSONObject().put("q", "guardianQuiet"))
        "fsk" -> own.fsk("load").orNull()
        else -> null
    }

    /**
     * The effect written onto the store of the card it belongs to, with the
     * value the core decided. False when this app does not take it over. The
     * weekly reward is written where its answer is needed ([apply]).
     */
    private fun write(effect: JSONObject): Boolean = when {
        // Card 0.30: the core stored the code; it holds at the next language load.
        effect.has("language") -> true
        // Only the guardian's four switches — the rest of the record stays.
        effect.has("notifications") -> {
            val current = core.ask(CARD_APP, "notif", JSONObject().put("q", "settings").put("child", own.childAccount())) as String
            val merged = core.ask(
                CARD_ACCOUNT, "guardianApply",
                JSONObject().put("q", "mergeNotif").put("current", current).put("switches", effect.getJSONObject("notifications").toString()),
            ) as String
            appAct("notif", JSONObject().put("op", "saveSettings").put("record", merged))
            true
        }
        effect.has("quietHours") -> {
            appAct("notif", JSONObject().put("op", "saveGuardianQuiet").put("record", effect.getString("quietHours")))
            true
        }
        effect.has("fsk") -> {
            appAct("fsk", JSONObject().put("op", "guardian").put("level", effect.get("fsk")))
            true
        }
        else -> false
    }

    private fun appAct(part: String, action: JSONObject) {
        core.act(CARD_APP, JSONObject().put(part, action).toString())
    }

    /**
     * 1979f: a genuine package this app cannot read — kept for the updated app
     * (card 2 `guardianLock` `keep`, replayed at the next start) and the
     * category put into its safe state meanwhile, marked only when it was
     * really written (1979ar). No ack: the guardian keeps seeing „not arrived".
     */
    private fun keepUnreadable(kategorie: String, guardianId: String, timestamp: String, msg: JSONObject, why: String) {
        Log.i(TAG, "setting kept: $why")
        lockAct(
            JSONObject().put("op", "keep").put("kategorie", kategorie).put("guardianId", guardianId).put("timestamp", timestamp)
                .put("frame", msg.toString()).put("self", own.selfDetermined()),
        )
        val safe = core.ask(CARD_ACCOUNT, "guardianApply", JSONObject().put("q", "safeState").put("kategorie", kategorie)).orNull() as? String ?: return
        if (apply(kategorie, safe, guardianId)?.optBoolean("applied") == true) lockAct(JSONObject().put("op", "markSafe").put("kategorie", kategorie))
    }

    /** `isGuardianCategorySelfDetermined`: card 2 `guardianLock` q `selfDetermined`. */
    private fun selfDeterminedCategory(kategorie: String): Boolean =
        core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "selfDetermined").put("kategorie", kategorie).put("self", own.selfDetermined())) == true

    /** `replayUnreadableGuardianSettings`: the kept packages once more through the door — an updated app reads them now. */
    private fun replay() {
        val frames = (lockAct(JSONObject().put("op", "unreadable").put("ask", "replay")) as? JSONArray) ?: return
        if (frames.length() > 0) Log.i(TAG, "setting replay: ${frames.length()}")
        for (i in 0 until frames.length()) {
            val text = frames.opt(i) as? String ?: continue
            try {
                take(JSONObject(text))
            } catch (e: Exception) {
                Log.w(TAG, "setting replay failed: ${e.javaClass.simpleName}")
            }
        }
    }

    /** `guardianLock` actions answer `{answer, notices}`; the answer. */
    private fun lockAct(action: JSONObject): Any? = (actOf("guardianLock", action) as? JSONObject)?.opt("answer")?.orNull()

    /** `admitGuardianSetting`: the precheck, else the door with the resolved key. */
    private fun admit(pkg: JSONObject, guardianId: String, fallback: JSONObject?): JSONObject? {
        val early = core.ask(CARD_ACCOUNT, "guardianAdmission", JSONObject(pkg.toString()).put("q", "precheck")).orNull()
        if (early is JSONObject) return early
        val key = guardians.resolveKey(guardianId, fallback)
        return actOf("guardianAdmission", JSONObject(pkg.toString()).put("op", "admit").put("key", key ?: JSONObject.NULL)) as? JSONObject
    }

    /** The opened value, or null when it does not open here (no seal key, sealed to another key). */
    private fun open(child: String, payload: String): String? {
        val jwk = seal.openingKey() ?: return null
        return try {
            actOf("guardianApply", JSONObject().put("op", "open").put("deviceId", child).put("jwk", jwk).put("payload", payload)) as? String
        } catch (_: Exception) {
            null
        }
    }

    private fun fskField(value: Any?): String =
        core.ask(CARD_ACCOUNT, "guardianAdmission", JSONObject().put("q", "fskField").apply { if (value != null) put("value", value) }) as? String ?: ""

    private fun deliveryKey(kategorie: String): String =
        core.ask(CARD_ACCOUNT, "guardianOutbox", JSONObject().put("q", "key").put("kind", "setting").put("id", kategorie)) as? String ?: ""

    /** `sendGuardianDeliveryAck`: signed, to the guardian's device and its delivering sister when that is one of my guardians'. */
    private fun ack(child: String, guardianId: String, key: String, deliveryAt: Any?, via: Any?, why: String) {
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
        if (!session.relayToInbox(guardianId, message)) Log.w(TAG, "setting ack not sent: no line")
        val sister = out.optString("sister")
        if (sister.isNotEmpty() && guardians.myGuardian(sister)) session.relayToInbox(sister, message)
        Log.i(TAG, "setting $why")
    }

    /** `refuseGuardianDelivery`: only what the core lets through, once a minute per package and reason. */
    private fun refuse(child: String, guardianId: String, key: String, deliveryAt: Any?, reason: String, proof: JSONObject?) {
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
        if (session.relayToInbox(guardianId, frame.toString())) Log.i(TAG, "setting refused back: $reason") else Log.w(TAG, "setting refusal not sent: no line")
    }

    private fun actOf(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue()

    private companion object {
        const val TAG = "ChildSettings"
        const val TYPE = "child_settings_update"
        const val AKTION = "update"
        const val POT_CHILD_AUDIT = "child_guardian_audit"
        val FACTS = setOf("self", "languages", "blockedScreens", "quiet", "fsk")

        /** `new Date().toISOString()` (no java.time: minSdk 24). */
        fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
