package eu.aregoland.app.cloud

import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.app.live.SyncPot
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import org.json.JSONArray
import org.json.JSONObject

/**
 * The index of the own Wolke on its way between the person's own devices
 * (card 10 „Cloud index local"; the web's `cloud-index-sync.ts`): folders,
 * files, versions, tags, who holds what, the settings and the storage
 * accounts without their secrets. Only what stands ABOUT the files travels
 * here, never a file. Which record wins and which removal is final is the
 * core's (`index.rs`).
 */
internal fun cloudPots(core: AppCore): List<SyncPot> = listOf(
    "cloudidx_folder" to "folder",
    "cloudidx_file" to "file",
    "cloudidx_version" to "fileVersion",
    "cloudidx_tag" to "fileTag",
    "cloudidx_replica" to "replica",
    "cloudidx_settings" to "settings",
    "cloudidx_provider" to "providerAccountRef",
).map { (pot, kind) -> IndexPot(core, pot, kind) } + SecretPot(core)

/** What opens the storage places (`cloud-folder-secret-sync.ts`, `secrets.rs`): only from device to device, never over a server of ours. */
private class SecretPot(private val core: AppCore) : SyncPot("cloud_folder_secret") {
    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read(): List<JSONObject> {
        val all = JSONArray(core.ask(CARD_CLOUD, "secrets", JSONObject().put("q", "list")) as String)
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    override fun take(item: JSONObject) = act(JSONObject().put("op", "save").put("record", item.toString()))

    override fun drop(id: String) = act(JSONObject().put("op", "remove").put("id", id))

    private fun act(op: JSONObject) = JSONObject(core.act(CARD_CLOUD, JSONObject().put("secrets", op).toString())).optBoolean("ret")
}

private class IndexPot(private val core: AppCore, pot: String, private val kind: String) : SyncPot(pot) {
    override fun idOf(item: JSONObject) = item.opt("id") as? String

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun read(): List<JSONObject> {
        val all = JSONArray(core.ask(CARD_CLOUD, "index", JSONObject().put("q", "records").put("kind", kind)) as String)
        return (0 until all.length()).mapNotNull { all.optJSONObject(it) }
    }

    override fun take(item: JSONObject) = act(JSONObject().put("op", "save").put("kind", kind).put("record", item.toString()))

    override fun drop(id: String) = act(JSONObject().put("op", "remove").put("kind", kind).put("id", id))

    /** A write the device refused is a fault: the engine then lets the entry come again (1708). */
    private fun act(op: JSONObject): Boolean {
        val done = JSONObject(core.act(CARD_CLOUD, JSONObject().put("index", op).toString()))
        if (done.optBoolean("refused")) throw CoreFault.Store("cloud index: $kind not stored")
        return done.optBoolean("ret")
    }
}
