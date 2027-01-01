package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * A child account asks its guardians for what they hold for it (card 11,
 * cover 4478m) — the web's `pullFromGuardians` and
 * `pullFromProvenGuardianDevices` (`guardian-relay-outbox.ts`, 483h, 3329l,
 * 3356c). The guardian keeps his deliveries (settings, contact revokes) and
 * sends them again when asked; no server holds them.
 *
 *  * At every sign-in (`auth_ok` on [ServerFrames], after [ChildStatus] set
 *    the guardians): the pull frames (card 2 `guardianRelay` q `pullFrames`)
 *    to every device of a guardian now (q `devices`, purpose `pulls`, through
 *    [GuardianRelay.deviceIds]).
 *  * When devices of a contact become proven on the line ([eu.aregoland.app.live.LineRoster.onProven]):
 *    the same frames once more to those of them that belong to one of my
 *    guardians (q `provenTargets`) — the yes of a guardian's second device came
 *    before the proof and was refused for a moment.
 *
 *  * When a guardian is added after the sign-in, his anchor came later
 *    ([ChildStatus.onLate], 4477apn): that sign-in had nobody to ask.
 *
 * Only on a child account ([OwnFacts.childAccount]). Each send is
 * [OwnSession.relayToInbox] with its few repeats. What comes back is taken by
 * [ChildSettings] and [ChildRevoke].
 */
class ChildPulls(
    private val core: AppCore,
    private val session: OwnSession,
    private val relay: GuardianRelay,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "child-pulls").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)

    init {
        ChildStatus.onLate = { pull("late") }
    }

    /** The line's roomless frames: a pull at every sign-in. */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        if (type == "auth_ok") pull("connect")
    }

    private fun pull(why: String) = later("pull") {
        val child = me() ?: return@later
        if (own.childAccount()) send(child, relay.deviceIds("pulls"), why)
    }

    /** Devices of [contact] proven just now: asked once more when they are my guardian's. */
    fun onProven(contact: String, added: List<String>) {
        later("proven pull") {
            val child = me() ?: return@later
            val ids = core.ask(
                CARD_ACCOUNT, "guardianRelay",
                JSONObject().put("q", "provenTargets").put("child", child).put("isChild", own.childAccount())
                    .put("guardians", JSONArray(guardians.guardians()))
                    .put("detail", JSONObject().put("contactDeviceId", contact).put("added", JSONArray(added))),
            ) as? JSONArray ?: return@later
            send(child, (0 until ids.length()).map { ids.getString(it) }, "proven")
        }
    }

    private fun send(child: String, targets: List<String>, why: String) {
        if (targets.isEmpty()) return
        val frames = core.ask(CARD_ACCOUNT, "guardianRelay", JSONObject().put("q", "pullFrames").put("child", child)) as? JSONArray ?: return
        var sent = 0
        for (id in targets) for (i in 0 until frames.length()) {
            if (session.relayToInbox(id, frames.getJSONObject(i).toString())) sent++
        }
        Log.i(TAG, "pull $why: ${frames.length()} frames to ${targets.size} guardian devices, $sent sent")
    }

    private fun later(what: String, work: () -> Unit) {
        runner.execute {
            try {
                work()
            } catch (e: Exception) {
                Log.w(TAG, "$what failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private companion object {
        const val TAG = "ChildPulls"
    }
}
