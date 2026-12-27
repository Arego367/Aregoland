package eu.aregoland.app.people

import android.util.Log
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.app.day.askDay
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/**
 * What comes here before the yes to a shared task (7128, card 4 4.81; the
 * web's `heldPhotos`, `endingShare` and `keepBehindShare` in
 * `share-consent.ts`). The photos a waiting share names are taken in at once
 * (card 11's sender binding) and go with a no or a withdrawal. The answers of
 * other members are kept in memory and taken right after the yes; no receipt
 * goes out for them, so their sender still has each should the app end.
 */
internal object HeldShares {
    private const val CAP = 100
    private val behind = HashMap<String, LinkedHashMap<String, () -> Unit>>()

    /** The photos the waiting shares name, or only those of the share [id]. */
    fun photos(core: AppCore, id: String? = null): List<String> {
        val list = JSONArray(core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "photos")) as String)
        return (0 until list.length()).map { list.getJSONObject(it) }.filter { id == null || it.optString("share") == id }.map { it.optString("photo") }
    }

    /** Keeps [take] for right after the yes; a newer one of the same [key] replaces it. True when a waiting share carries the task: no receipt then. */
    fun keep(core: AppCore, taskId: String, listId: String?, key: String, take: () -> Unit): Boolean {
        val q = JSONObject().put("q", "carrier").put("taskId", taskId)
        listId?.let { q.put("listId", it) }
        val id = core.ask(CARD_PEOPLE, "consent", q).orNull() as? String ?: return false
        synchronized(behind) {
            val kept = behind.getOrPut(id) { LinkedHashMap() }
            kept.remove(key)
            if (kept.size >= CAP) return true
            kept[key] = take
        }
        return true
    }

    /** The share [id] was taken over: now what waited behind it. */
    fun accepted(id: String) {
        val kept = synchronized(behind) { behind.remove(id) } ?: return
        kept.values.forEach { take ->
            runCatching(take).onFailure { Log.w("HeldShares", "an answer behind the share was not taken", it) }
        }
    }

    /** Runs what ends the waiting share [id] without a yes; the photos only it named go with it. */
    fun <T> ending(core: AppCore, id: String, end: () -> T): T {
        val had = photos(core, id)
        val r = end()
        if (core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "get").put("id", id)).let { it.orNull() != null && it != "null" }) return r
        synchronized(behind) { behind.remove(id) }
        if (had.isNotEmpty()) runCatching { drop(core, had - photos(core).toSet()) }.onFailure { Log.w("HeldShares", "the photos of the share stay for the orphan run", it) }
        return r
    }

    /** Deletes those of [ids] no stored task carries, and what waits to be sent of them. */
    private fun drop(core: AppCore, ids: List<String>) {
        if (ids.isEmpty()) return
        val said = core.askDay("tasks", "loosePhotos", JSONObject().put("ids", JSONArray(ids))) as? JSONArray ?: return
        // The share names its photos itself: only what lies here as a task's photo may go, never a chat's picture.
        val loose = (0 until said.length()).mapNotNull { said.opt(it) as? String }.filter { isTaskPhoto(core, it) }
        if (loose.isEmpty()) return
        loose.forEach { runCatching { core.mediaDrop(it) } }
        core.act(CARD_CIRCLE, JSONObject().put("attachments", JSONObject().put("op", "drop").put("ids", JSONArray(loose).toString())).toString())
    }

    private fun isTaskPhoto(core: AppCore, id: String): Boolean =
        core.mediaMeta(id)?.let { runCatching { JSONObject(it).optString("scope") }.getOrNull() } == TaskPhotos.SCOPE
}
