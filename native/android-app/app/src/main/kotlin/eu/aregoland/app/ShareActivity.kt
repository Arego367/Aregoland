package eu.aregoland.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.util.Log
import eu.aregoland.app.people.SharedIn

/**
 * „Teilen" → „Aregoland" in another app (card 10 10.15b, 7428d). It shows
 * nothing itself: what was shared goes on to [MainActivity] together with the
 * right to read it, and „An wen senden?" asks there.
 */
class ShareActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The running app comes forward with its one page; it is never started a second time.
        fun open(shared: SharedIn?) = startActivity(
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .also { shared?.into(it) },
        )
        val shared = SharedIn.received(this, intent)
        try {
            open(shared)
        } catch (e: Exception) {
            // The other app named a file it may not pass on itself.
            Log.w("ShareActivity", "share not handed on: ${e.javaClass.simpleName}")
            runCatching { open(null) }
        }
        finish()
    }
}
