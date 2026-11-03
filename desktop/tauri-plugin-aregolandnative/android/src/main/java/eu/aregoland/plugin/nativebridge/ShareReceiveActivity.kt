package eu.aregoland.plugin.nativebridge

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log

/**
 * „Teilen" → „Aregoland" (cover sheet 4317). No screen of its own: it takes
 * what the other app shared into [SharedInbox], opens Aregoland and ends once
 * the files are copied.
 *
 * Android's access to the shared files belongs to this activity: it ends when
 * the activity ends. So the activity stays (invisible, behind the app it
 * opened) until the copy is through, and the app it opens gets the same read
 * grant handed on, in case Android ends this one early.
 */
class ShareReceiveActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uris = sharedUris(intent)
        val text = if (uris.isEmpty()) intent?.getStringExtra(Intent.EXTRA_TEXT)?.takeIf { it.isNotBlank() } else null
        Log.i(TAG, "share action=${intent?.action} files=${uris.size} text=${text != null}")
        openApp(uris)
        if (uris.isEmpty() && text == null) {
            finishQuietly()
            return
        }
        SharedInbox.receive(applicationContext, uris, text) {
            runOnUiThread { finishQuietly() }
        }
    }

    private fun openApp(uris: List<Uri>) {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
        launch.action = ACTION_SHARED
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (uris.isNotEmpty()) {
            val clip = ClipData.newRawUri("", uris.first())
            for (u in uris.drop(1)) clip.addItem(ClipData.Item(u))
            launch.clipData = clip
            launch.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            startActivity(launch)
        } catch (t: Throwable) {
            Log.w(TAG, "open app failed", t)
        }
    }

    private fun finishQuietly() {
        if (isFinishing) return
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }

    companion object {
        private const val TAG = "AregolandShare"
        /** The action the app is opened with after a share; the page reads the inbox either way. */
        const val ACTION_SHARED = "eu.aregoland.plugin.nativebridge.SHARED"

        /** The files of a share: EXTRA_STREAM (one or a list), else the clip data. */
        fun sharedUris(intent: Intent?): List<Uri> {
            if (intent == null) return emptyList()
            val out = ArrayList<Uri>()
            when (intent.action) {
                Intent.ACTION_SEND -> streamOne(intent)?.let { out += it }
                Intent.ACTION_SEND_MULTIPLE -> out += streamList(intent)
            }
            if (out.isEmpty()) {
                val clip = intent.clipData
                if (clip != null) for (i in 0 until clip.itemCount) clip.getItemAt(i)?.uri?.let { out += it }
            }
            // Only content:// — a file:// path would read the app's own storage for the sender.
            return out.filter { it.scheme == "content" }.distinct()
        }

        private fun streamOne(intent: Intent): Uri? =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }

        private fun streamList(intent: Intent): List<Uri> =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) ?: emptyList()
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
            }
    }
}
