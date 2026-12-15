package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.sealForRecipient
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * A child account reports to its guardians what they set on it (card 11,
 * cover 4478n) — the web's `scheduleChildGuardianStateSend`,
 * `sendChildGuardianState` and `handleGuardianPullChildState`
 * (`child-guardian-state.ts`, 1707). A guardian who missed the last report
 * gets it this way as soon as both are there; the second guardian sees what
 * the first set.
 *
 * Every rule is the core's (card 2 `guardianState`):
 *
 *  * when a send goes (q `schedule`): a change is coalesced, a sign-in or a
 *    guardian's pull keeps a minimum gap since the last send — the pull comes
 *    over the open relay and must not make this device send all the time. A
 *    pull in the gap is served at its end;
 *  * a pull is answered only for THIS child device from a child account
 *    (q `pullAnswered`); who may report at all (q `open`); an empty state goes
 *    only as the answer to a pull (q `emptyStop`);
 *  * the signed body (q `body`, signed with the device key) and its sealed
 *    plaintext (q `sealed`), sealed per guardian device (proven devices with
 *    their own key, card 2 `guardianRelay` q `devices` purpose `state`; the
 *    seal key when certified, else the identity key) with the core's PWCv1
 *    ([sealForRecipient]) and relayed to its inbox (`child_guardian_state`).
 *
 * Triggers: every sign-in (`auth_ok`), a guardian's `guardian_pull_child_state`
 * ([ServerFrames]) and a recorded change ([changed], from [ChildSettings] and
 * [ChildRevoke]).
 *
 * Not on Android: the one-time move of what guardians set before 1707
 * (`migrateLegacyGuardianState`) — that is a web store from before the native
 * app existed; when the core says a move is still due, it is logged and the
 * state goes as it stands.
 */
class ChildGuardianState(
    private val core: AppCore,
    private val session: OwnSession,
    private val relay: GuardianRelay,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
    /** `signData` by the device key; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key, null before sign-in. */
    private val publicJwk: () -> JSONObject?,
) {
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "child-guardian-state").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)
    private val lock = Any()
    private var armed: ScheduledFuture<*>? = null
    private var lastSentAt = 0L
    /** A pull waits with it — then an empty state goes out too. */
    private var pullPending = false

    /** The line's roomless frames: a report at sign-in, an answer to a guardian's pull. */
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "auth_ok" -> runner.execute { guarded("connect") { if (me() != null && own.childAccount()) schedule("connect") } }
            PULL_TYPE -> runner.execute {
                guarded("pull") {
                    val answered = core.ask(
                        CARD_ACCOUNT, "guardianState",
                        JSONObject().put("q", "pullAnswered").put("childId", frame.opt("child_id") ?: JSONObject.NULL)
                            .put("me", me().orEmpty()).put("isChild", own.childAccount()),
                    ) == true
                    if (answered) schedule("pull")
                }
            }
        }
    }

    /** A recorded change (`recordSetting`, `recordContact` answered `send`). */
    fun changed() {
        runner.execute { guarded("change") { schedule("change") } }
    }

    private fun schedule(reason: String) {
        synchronized(lock) {
            if (reason == "pull") pullPending = true
            val waiting = armed?.let { !it.isDone } == true
            val plan = core.ask(
                CARD_ACCOUNT, "guardianState",
                JSONObject().put("q", "schedule").put("reason", reason).put("armed", waiting).put("last", lastSentAt).put("now", System.currentTimeMillis()),
            ) as? JSONObject ?: return
            if (plan.optBoolean("ignore")) return
            armed?.cancel(false)
            val wait = (plan.opt("wait") as? Number)?.toLong() ?: 0L
            armed = runner.schedule({
                val answerEmpty = synchronized(lock) {
                    armed = null
                    pullPending.also { pullPending = false }
                }
                guarded("send") { send(answerEmpty) }
            }, wait, TimeUnit.MILLISECONDS)
        }
    }

    private fun send(answerEmpty: Boolean) {
        val child = me() ?: return
        val isChild = own.childAccount()
        val count = guardians.guardians().size
        if (state(JSONObject().put("q", "open").put("child", child).put("isChild", isChild).put("guardians", count)) != true) return
        val needs = state(JSONObject().put("q", "migrateNeeds").put("child", isChild).put("guardians", count).put("selfDetermined", own.selfDetermined())) as? JSONObject
        if (needs != null && needs.optString("skip") !in SETTLED) Log.i(TAG, "state: a move from before 1707 is due — not on Android, sent as it stands")
        if (state(JSONObject().put("q", "emptyStop").put("child", child).put("answerEmpty", answerEmpty)) == true) return
        val recipients = relay.sealingKeys(relay.recipients("state"))
        if (recipients.length() == 0) return
        synchronized(lock) { lastSentAt = System.currentTimeMillis() }
        val made = state(JSONObject().put("q", "body").put("child", child).put("sentAt", iso(System.currentTimeMillis()))) as? JSONObject ?: return
        val signature = sign(made.getString("data")) ?: return
        val sealedQ = JSONObject().put("q", "sealed").put("body", made.getString("body")).put("sig", signature)
        publicJwk()?.let { sealedQ.put("jwk", it.toString()) }
        val plain = state(sealedQ) as? String ?: return
        var sent = 0
        for (i in 0 until recipients.length()) {
            val r = recipients.getJSONObject(i)
            val device = r.optString("deviceId")
            val key = r.optJSONObject("jwk") ?: continue
            // This device gets nothing — the others still do.
            val sealed = try {
                sealForRecipient(device, key.toString(), plain).removePrefix(PW1)
            } catch (_: CoreFault) {
                continue
            }
            val frame = JSONObject().put("type", STATE_TYPE).put("child_id", child).put("sealed", sealed)
            if (session.relayToInbox(device, frame.toString())) sent++
        }
        Log.i(TAG, "state sent to $sent of ${recipients.length()} guardian devices${if (answerEmpty) " (pull)" else ""}")
    }

    private fun state(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "guardianState", q)

    private fun guarded(what: String, job: () -> Unit) {
        try {
            job()
        } catch (e: Exception) {
            Log.w(TAG, "state $what failed: ${e.javaClass.simpleName}")
        }
    }

    private companion object {
        const val TAG = "ChildGuardianState"
        const val STATE_TYPE = "child_guardian_state"
        const val PULL_TYPE = "guardian_pull_child_state"
        /** `encryptStringForRecipient`'s prefix; the frame carries the bare base64 of the sealed bytes. */
        const val PW1 = "enc:pw1:"
        val SETTLED = setOf("done", "none", "self")

        fun iso(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
    }
}
