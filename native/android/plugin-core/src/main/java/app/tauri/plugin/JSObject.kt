package app.tauri.plugin

import org.json.JSONObject

/**
 * Stand-in for Tauri's `JSObject` in the Kotlin shell (2711, stage 2).
 *
 * One reused plugin file, PhotoBackupObserver.kt, hands its batches over as a
 * Tauri `JSObject` — which in Tauri is nothing but a `JSONObject` subclass.
 * Rather than change that file under desktop/ (the Tauri build must stay as it
 * is until the switch-over), the shell supplies the same name with the same
 * shape. It exists only in this build; delete it the day the plugin file takes
 * a plain JSONObject.
 */
open class JSObject : JSONObject {
    constructor() : super()
    constructor(json: String) : super(json)
}
