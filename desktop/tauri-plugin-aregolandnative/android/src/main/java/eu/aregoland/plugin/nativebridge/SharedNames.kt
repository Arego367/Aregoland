package eu.aregoland.plugin.nativebridge

/**
 * The pure rules of the share inbox (4317) — no Android class, so
 * [SharedNamesCheck] runs them on the plain JVM.
 */
object SharedNames {

    private val ENTRY_ID = Regex("^[0-9]{1,15}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    const val MAX_NAME = 200

    /** An inbox id is exactly the folder name SharedInbox makes — never a path. */
    fun isEntryId(id: String): Boolean = ENTRY_ID.matches(id)

    /**
     * The file name a source app gave, made safe to show and to store: no path
     * (only the last part after / or \), no control characters, no leading
     * dots, trimmed, at most [MAX_NAME] characters with the extension kept.
     * Empty when nothing usable is left — the page then names it itself.
     */
    fun clean(raw: String): String {
        var name = raw.substringAfterLast('/').substringAfterLast('\\')
        name = name.filter { it >= ' ' && it != '\u007f' }.trim().trimStart('.').trim()
        if (name.length > MAX_NAME) {
            val dot = name.lastIndexOf('.')
            val ext = if (dot > 0 && name.length - dot <= 16) name.substring(dot) else ""
            name = name.take(MAX_NAME - ext.length).trimEnd() + ext
        }
        return name
    }
}
