package eu.aregoland.app.people

import android.util.Log
import eu.aregoland.app.core.CARD_CIRCLE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.TaskPhotos
import eu.aregoland.app.day.TaskStore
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

    /** The photos the waiting shares name. */
    fun photos(core: AppCore): List<String> = named(core).map { it.optString("photo") }

    /** `{share, task, photo}` of each photo the waiting shares name, or only of the share [id]. */
    private fun named(core: AppCore, id: String? = null): List<JSONObject> {
        val list = JSONArray(core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "photos")) as String)
        return (0 until list.length()).map { list.getJSONObject(it) }.filter { id == null || it.optString("share") == id }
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
        val had = named(core, id)
        val r = end()
        if (core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "get").put("id", id)).let { it.orNull() != null && it != "null" }) return r
        synchronized(behind) { behind.remove(id) }
        if (had.isNotEmpty()) runCatching { drop(core, had.associate { it.optString("photo") to it.optString("task") } - photos(core).toSet()) }.onFailure { Log.w("HeldShares", "the photos of the share stay for the orphan run", it) }
        return r
    }

    /** Deletes those of [taskOf] (photo to task) no stored task carries, and what waits to be sent of them. */
    private fun drop(core: AppCore, taskOf: Map<String, String>) {
        if (taskOf.isEmpty()) return
        val said = TaskStore(core).ask("loosePhotos", JSONObject().put("ids", JSONArray(taskOf.keys))) as? JSONArray ?: return
        // The share names its photos itself: only what came here as a photo of exactly that task may go.
        val loose = (0 until said.length()).mapNotNull { said.opt(it) as? String }.filter { cameFor(core, it, taskOf[it]) }
        if (loose.isEmpty()) return
        loose.forEach { runCatching { core.mediaDrop(it) } }
        core.act(CARD_CIRCLE, JSONObject().put("attachments", JSONObject().put("op", "drop").put("ids", JSONArray(loose).toString())).toString())
    }

    private fun cameFor(core: AppCore, id: String, task: String?): Boolean {
        val meta = core.mediaMeta(id)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return false
        return !task.isNullOrEmpty() && meta.optString("scope") == TaskPhotos.SCOPE && meta.optString("container") == task
    }
}
