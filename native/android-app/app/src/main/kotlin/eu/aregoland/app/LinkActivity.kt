package eu.aregoland.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import eu.aregoland.app.system.RootDetector

/**
 * A tapped Aregoland link (`https://app.aregoland.eu/?…`; Aras 31.12.2026: it
 * opens the installed app, not the browser; card 6 6.14 „Native", cover
 * 4478ei). It shows nothing itself. A house invitation (`?invite=`) goes to
 * [MainActivity]; an address the native app has no page for yet, and every
 * link on a rooted phone, goes on to the browser, where it always went.
 */
class LinkActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val link = intent?.data
        val invite = link?.let(::inviteOf)
        when {
            link == null -> Unit
            invite != null && !RootDetector.rooted -> startActivity(
                Intent(this, MainActivity::class.java).putExtra(INVITE, invite)
                    // The running app comes forward with its one page; it is never started a second time.
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
            else -> browse(this, link)
        }
        finish()
    }

    companion object {
        private const val TAG = "LinkActivity"

        /** The extra that carries an invitation's code to [MainActivity]. */
        const val INVITE = "eu.aregoland.app.INVITE"

        /** Longer than any invitation the app makes, old ones with their content inside included. */
        private const val MAX_INVITE = 4096

        private fun inviteOf(link: Uri): String? =
            runCatching { link.getQueryParameter("invite") }.getOrNull()?.trim()?.takeIf { it.isNotEmpty() && it.length <= MAX_INVITE }

        /** Opens [address] in a browser: the selector asks for one, so our own address never comes back to us. */
        fun browse(context: Context, address: Uri) {
            val browser = Intent(Intent.ACTION_VIEW, Uri.fromParts("https", "", null)).addCategory(Intent.CATEGORY_BROWSABLE)
            try {
                context.startActivity(Intent(Intent.ACTION_VIEW, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).apply { selector = browser })
            } catch (e: Exception) {
                Log.w(TAG, "no browser: ${e.javaClass.simpleName}")
            }
        }
    }
}
