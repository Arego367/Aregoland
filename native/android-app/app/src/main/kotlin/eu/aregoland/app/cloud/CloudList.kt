package eu.aregoland.app.cloud

import android.icu.text.Collator
import android.icu.text.RuleBasedCollator
import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

/*
 * The own Wolke, one level at a time (card 10 10.5, 10.6; cover 7282b), a read
 * model. What stands in a folder, what the two filters leave, the size a
 * person reads, the date group and the view a folder opens in are the core's
 * (`indexRules` `page`, `folderMode`).
 */

/** How a folder shows its files (10.6); [wire] = the core's name. */
enum class CloudMode(val wire: String) { LIST("list"), GALLERY("gallery"), VIDEO("video-gallery") }

/** The date groups of the gallery, in their order; [wire] = the core's name. */
enum class CloudGroup(val wire: String) { TODAY("today"), YESTERDAY("yesterday"), WEEK("last7"), MONTH("last30"), OLDER("older") }

data class CloudFolder(val id: String, val name: String)

/** One file. [house] = where a copy came from; [deletable] = the date from which it may go, [ready] = that date has come; [link] = a bookmark, no file of ours; [auto] = a tile may fetch it in full by itself; [content] names its bytes. */
data class CloudFile(
    val id: String,
    val name: String,
    val mime: String,
    val size: String,
    val created: Long?,
    val group: CloudGroup,
    val link: Boolean,
    val house: String?,
    val received: Long?,
    val deletable: Long?,
    val ready: Boolean,
    val tags: List<String>,
    val auto: Boolean,
    val content: String,
) {
    val image get() = mime.startsWith("image/")
    val video get() = mime.startsWith("video/")
}

/** The open level. [path] = the way to it, empty at the top; [any] = the folder holds files, whatever the filters leave. */
data class CloudLevel(val path: List<CloudFolder>, val folders: List<CloudFolder>, val files: List<CloudFile>, val any: Boolean, val mode: CloudMode)

/** Reads block on the core's store: off the main thread. */
class CloudList(private val core: AppCore, val files: CloudFiles, val pictures: CloudPictures) {

    /** The level of [folder] (null = the top); null when that folder is gone. */
    fun read(folder: String?, tags: String, ready: Boolean, locale: Locale): CloudLevel? {
        val now = System.currentTimeMillis()
        val today = Calendar.getInstance().apply {
            for (part in listOf(Calendar.HOUR_OF_DAY, Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND)) set(part, 0)
        }.timeInMillis
        val page = core.ask(
            CARD_CLOUD, "indexRules",
            JSONObject().put("q", "page").put("folder", folder ?: JSONObject.NULL).put("tags", tags).put("ready", ready).put("now", now).put("today", today),
        ) as? JSONObject ?: return null
        val names = names(locale)
        return CloudLevel(
            path = rows(page.optJSONArray("path")).map(::folderOf),
            folders = rows(page.optJSONArray("folders")).map(::folderOf).sortedWith { a, b -> names.compare(a.name, b.name) },
            files = rows(page.optJSONArray("files")).map(::fileOf),
            any = page.optBoolean("any"),
            mode = CloudMode.entries.firstOrNull { it.wire == page.optString("mode") } ?: CloudMode.LIST,
        )
    }

    /** The person's own choice for [folder]; it wins over the guess from then on, on this device. */
    fun choose(folder: String, mode: CloudMode) {
        core.act(CARD_CLOUD, JSONObject().put("folderMode", JSONObject().put("op", "save").put("folderId", folder).put("mode", mode.wire)).toString())
    }

    /** Calls [onChange] whenever the Wolke changed, also by an own device; the answer stops it. */
    fun subscribe(onChange: () -> Unit): () -> Unit {
        val id = core.subscribe(object : ChangeListener {
            override fun changed(card: UByte) {
                // Nothing may leave a callback the core calls: a Throwable crossing back into Rust aborts the process (4477ay).
                if (card == CARD_CLOUD) runCatching { onChange() }
            }
        })
        return { core.unsubscribe(id) }
    }

    /** `localeCompare` with `numeric` and `sensitivity: base`: „Teil 2" before „Teil 10". */
    private fun names(locale: Locale): Collator = Collator.getInstance(locale).apply {
        strength = Collator.PRIMARY
        (this as? RuleBasedCollator)?.numericCollation = true
    }

    private fun folderOf(o: JSONObject) = CloudFolder(o.optString("id"), o.optString("name"))

    private fun fileOf(o: JSONObject): CloudFile {
        val tags = o.optJSONArray("tags") ?: JSONArray()
        return CloudFile(
            id = o.optString("id"),
            name = o.optString("name"),
            mime = o.optString("mime"),
            size = o.optString("size"),
            created = o.ms("created"),
            group = CloudGroup.entries.firstOrNull { it.wire == o.optString("group") } ?: CloudGroup.OLDER,
            link = o.optBoolean("link"),
            house = if (o.isNull("house")) null else o.optString("house"),
            received = o.ms("received"),
            deletable = o.ms("deletable"),
            ready = o.optBoolean("ready"),
            tags = (0 until tags.length()).map { tags.optString(it) },
            auto = o.optBoolean("auto"),
            content = if (o.isNull("content")) "" else o.optString("content"),
        )
    }

    private fun JSONObject.ms(key: String): Long? = if (isNull(key)) null else optLong(key)

    private fun rows(list: JSONArray?): List<JSONObject> = list?.let { l -> (0 until l.length()).mapNotNull { l.optJSONObject(it) } } ?: emptyList()
}
