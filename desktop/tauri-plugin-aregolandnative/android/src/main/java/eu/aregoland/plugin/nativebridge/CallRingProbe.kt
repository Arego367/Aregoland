package eu.aregoland.plugin.nativebridge

import android.app.NotificationManager
import android.content.Context
import android.os.Build
import org.json.JSONObject

/**
 * 6216g: the test devices' way to the one-ringtone rule (card 2.4.11, P321).
 * A device cannot place a call to itself, and the locked path (push → call
 * notification → app over the lock screen → banner ringtone) needs a second
 * device and a hand. What the 6216 fix decides lives here in the shell: a
 * standing call notification and the in-app ringtone never sound together.
 * This probe drives exactly those two pieces for a made-up room, in both
 * orders, and says which channel the notification stands on — the scenario
 * `calls.one-ring` reads it.
 *
 * Steps (`call_ring_probe` {step}):
 *  - `notice` — post the call notification for the probe room (what the push
 *    path does with the app hidden; logs `probe:notif-show`)
 *  - `ring`   — start the in-app ringtone (what the banner does)
 *  - `cancel-foreign` — 6751: ask the push path's own question for a cancel
 *    whose room did not resolve and one for another room, and post a ring
 *    without a room: the probe room's ring must stand through all three
 *    (`foreignEnds` in the answer = a foreign cancel would end it)
 *  - `state`  — only read
 *  - `end`    — stop the ringtone, take the notification away
 * Every step answers the state as JSON: notice (standing), channel, ringing,
 * busy, ringError (why the last start rang nothing) and ringtone (6478: false
 * when the phone's ringtone is „None" — then nothing rings by the person's
 * choice and there is no sound to hand over). A real call is never touched: while one rings (notification of another
 * room, or a ringtone the probe did not start) the probe answers busy and does
 * nothing.
 */
object CallRingProbe {
    const val PROBE_ROOM = "testlauf-one-ring"
    private var probeRang = false

    @Synchronized
    fun run(ctx: Context, step: String): String {
        val foreignNotice = IncomingCallNotifier.ringingRoom().let { it != null && it != PROBE_ROOM }
        val foreignRing = RingtonePlayer.isActive() && !probeRang
        if (step != "state" && (foreignNotice || foreignRing)) return state(ctx, busy = true)
        when (step) {
            "notice" -> {
                CallDiagStore.log(ctx, "probe:notif-show", "room=$PROBE_ROOM ring=${RingtonePlayer.isActive()}")
                IncomingCallNotifier.show(ctx, PROBE_ROOM, "audio")
            }
            "ring" -> {
                probeRang = true
                RingtonePlayer.start(ctx)
            }
            "cancel-foreign" -> {
                val spared = IncomingCallNotifier.isRingingOtherThan("") && IncomingCallNotifier.isRingingOtherThan("$PROBE_ROOM-other")
                IncomingCallNotifier.show(ctx, "", "audio")
                return JSONObject(state(ctx, busy = false)).put("foreignEnds", !spared).toString()
            }
            "end" -> {
                if (probeRang) RingtonePlayer.stop()
                probeRang = false
                if (IncomingCallNotifier.ringingRoom() == PROBE_ROOM) IncomingCallNotifier.cancel(ctx)
            }
            "state" -> {}
            else -> return JSONObject().put("error", "unknown step $step").toString()
        }
        return state(ctx, busy = false)
    }

    private fun state(ctx: Context, busy: Boolean): String {
        val out = JSONObject()
            .put("busy", busy)
            .put("ringing", RingtonePlayer.isActive())
            .put("ringError", RingtonePlayer.lastError ?: JSONObject.NULL)
            .put("ringtone", RingtonePlayer.hasChosenRingtone(ctx))
            .put("room", IncomingCallNotifier.ringingRoom() ?: JSONObject.NULL)
        var standing = false
        var channel: String? = null
        try {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val n = nm.activeNotifications.firstOrNull { it.id == IncomingCallNotifier.CALL_NOTIFICATION_ID }
            if (n != null) {
                standing = true
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) channel = n.notification.channelId
            }
        } catch (_: Throwable) { /* unreadable = not standing */ }
        out.put("notice", standing)
        out.put("channel", channel ?: JSONObject.NULL)
        return out.toString()
    }
}
