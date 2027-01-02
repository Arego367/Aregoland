package eu.aregoland.app.people

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle

/**
 * What another app shared with Aregoland (card 10 10.15b, 7428d): the
 * addresses of its files, or a text where it shared no file. Nothing is
 * copied: Android lets the activity that got them read the files, and they go
 * from there straight into the core's sealed store once a chat is chosen
 * ([ChatFiles]). Nothing of a share that is cancelled was ever here.
 */
data class SharedIn(val files: List<Uri>, val text: String?) {
    /** The files one share takes; the ones behind them are named as not arrived. */
    val taken: List<Uri> get() = files.take(MAX_FILES)

    /** Hands this on to our own activity, with the right to read the files. */
    fun into(intent: Intent) {
        intent.putParcelableArrayListExtra(FILES, ArrayList(files)).putExtra(TEXT, text)
        if (files.isEmpty()) return
        intent.clipData = ClipData.newRawUri("", files.first()).also { clip -> files.drop(1).forEach { clip.addItem(ClipData.Item(it)) } }
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    fun into(state: Bundle) {
        state.putParcelableArrayList(FILES, ArrayList(files))
        state.putString(TEXT, text)
    }

    companion object {
        const val MAX_FILES = 100
        private const val FILES = "eu.aregoland.app.SHARED_FILES"
        private const val TEXT = "eu.aregoland.app.SHARED_TEXT"

        /** What another app's „Teilen" carries: EXTRA_STREAM (one or a list), else the clip's addresses, else its text. */
        fun received(context: Context, intent: Intent?): SharedIn? {
            if (intent == null) return null
            val named = when (intent.action) {
                Intent.ACTION_SEND -> listOfNotNull(one(intent))
                Intent.ACTION_SEND_MULTIPLE -> many(intent, Intent.EXTRA_STREAM)
                else -> return null
            }
            val clip = intent.clipData
            val files = named.ifEmpty { if (clip == null) emptyList() else (0 until clip.itemCount).mapNotNull { clip.getItemAt(it)?.uri } }
            return of(context, files, intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
        }

        /** What [into] handed on. */
        fun handed(context: Context, intent: Intent?): SharedIn? =
            if (intent == null) null else runCatching { of(context, many(intent, FILES), intent.getStringExtra(TEXT)) }.getOrNull()

        fun kept(context: Context, state: Bundle): SharedIn? {
            @Suppress("DEPRECATION")
            val files = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) state.getParcelableArrayList(FILES, Uri::class.java) else state.getParcelableArrayList<Uri>(FILES)
            return of(context, files.orEmpty(), state.getString(TEXT))
        }

        private fun of(context: Context, files: List<Uri>, text: String?): SharedIn? {
            val good = files.filter { foreign(context, it) }.distinct()
            val words = if (good.isEmpty()) text?.takeIf { it.isNotBlank() } else null
            return if (good.isEmpty() && words == null) null else SharedIn(good, words)
        }

        /** Only another app's `content:` address: a path, or an address of our own, would have us read our own storage for the sender. */
        private fun foreign(context: Context, uri: Uri): Boolean {
            val authority = uri.authority?.substringAfterLast('@')
            if (uri.scheme != "content" || authority.isNullOrEmpty() || authority.startsWith(context.packageName)) return false
            @Suppress("DEPRECATION")
            return runCatching { context.packageManager.resolveContentProvider(authority, 0)?.packageName }.getOrNull() != context.packageName
        }

        private fun one(intent: Intent): Uri? = runCatching {
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
        }.getOrNull()

        private fun many(intent: Intent, key: String): List<Uri> = runCatching {
            @Suppress("DEPRECATION")
            val list = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableArrayListExtra(key, Uri::class.java) else intent.getParcelableArrayListExtra<Uri>(key)
            list?.filterNotNull()
        }.getOrNull().orEmpty()
    }
}
