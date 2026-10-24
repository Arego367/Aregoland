package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.util.Log

/**
 * 3522cj: what a tapped notice opens first — no screen of its own. It keeps the
 * notice's target ([TappedTargetStore]), opens the app as the launcher does,
 * and ends. The target then reaches the page however Android brings the app
 * up (a fresh start, or a re-created activity in a task that stood in the
 * recent apps, where the tap's own intent never reaches the plugin). An
 * activity, not a receiver: Android 12+ refuses to start an activity from a
 * receiver or service a notice started („notification trampoline").
 */
class NotificationTapActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val target = intent?.getStringExtra(WakeupNotifier.EXTRA_TARGET)?.takeIf { it.isNotBlank() }
        if (target != null) TappedTargetStore.put(applicationContext, target)
        Log.i(
            "AregoWakeupNotifier",
            "tap target=${WakeupNotifier.screenOf(target) ?: "none"} tagged=${target?.contains("\"ct\"") == true} via=tap-activity",
        )
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        if (launch != null) {
            // The shells still read the extra where the intent reaches them
            // (a fresh start); the stored copy covers the rest.
            launch.action = WakeupNotifier.ACTION_NOTIFICATION_TAP
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (target != null) launch.putExtra(WakeupNotifier.EXTRA_TARGET, target)
            startActivity(launch)
        }
        finish()
        overridePendingTransition(0, 0)
    }
}
