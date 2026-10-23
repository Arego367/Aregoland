package eu.aregoland.plugin.nativebridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * The keys of the muted chats (3495cd), mirrored by the page through
 * `set_muted_chats` (`muted-wake-mirror.ts`): the pair rooms of muted 1:1
 * chats and the ids of muted groups — opaque ids the device holds anyway, no
 * names. App-private SharedPreferences, never sent anywhere. The FCM service
 * reads them through [MutedWakeLogic] before it posts a message/file notice.
 */
object MutedChatsStore {
    private const val PREFS = "aregoland_muted_chats"
    private const val KEY_KEYS = "keys"

    /** `{"keys":[…]}` from the page. */
    fun save(ctx: Context, mutedJson: String?) {
        val keys = HashSet<String>()
        try {
            val arr = JSONObject(mutedJson ?: "{}").optJSONArray("keys") ?: JSONArray()
            for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotEmpty() }?.let { keys.add(it) }
        } catch (_: Throwable) {}
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet(KEY_KEYS, keys).apply()
    }

    fun keys(ctx: Context): Set<String> =
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet(KEY_KEYS, emptySet()) ?: emptySet()
}
