package eu.aregoland.shell

import android.util.Base64
import eu.aregoland.shell.core.AppStore
import eu.aregoland.shell.core.CommandError
import eu.aregoland.shell.core.NativeHttp
import eu.aregoland.shell.core.ShellWorld
import org.json.JSONArray
import org.json.JSONObject

/**
 * The commands this shell answers — ONE CLOSED LIST (0.91 „One closed list").
 * Every name not below is refused with `command <name> not found`, Tauri's own
 * wording: the bundle reads exactly that as „this shell does not have the
 * command" and falls back where it can (`isMissingNativeCommand`, bridge.ts).
 * There is no generic dispatcher.
 *
 * Host commands are answered here; the plugin commands
 * (`plugin:aregolandnative|<name>`) by [NativeCommands], whose own list is
 * closed the same way. Names, arguments and answers are the contract's, so
 * the page runs unchanged.
 *
 * Not answered yet, each for a reason the plan names:
 *   - `ota_staged_version` / `ota_check_now` → null: the over-the-air path needs
 *     its signature check, and that waits for Aras' answer on Q5 (no third-party
 *     library; a second signature or Android 13 as minimum). Until then the
 *     shell serves only the bundle it was built with — never an unchecked one.
 *     The page reads null as „nothing staged" (src/app/lib/native/ota.ts).
 * tests/native-shell-contract.smoke.mjs checks that every name here is one of
 * the contract's and that the refusal stays in place.
 */
class Commands(
    private val store: AppStore,
    private val http: NativeHttp,
    private val events: ShellEvents,
    private val regal: RegalStream,
    private val native: NativeCommands,
    private val world: ShellWorld,
) {

    /** One request from the page → exactly one reply through [respond], on any thread. */
    fun handle(raw: String, respond: (String) -> Unit) {
        val req = try {
            JSONObject(raw)
        } catch (e: Exception) {
            return // without an id no promise can be settled; the shim never sends this
        }
        if (!req.has("id")) return
        val c = Call(req.optLong("id"), req.optJSONObject("args") ?: JSONObject(), respond)
        val cmd = req.optString("cmd", "")
        try {
            if (cmd.startsWith(PLUGIN_PREFIX)) {
                val name = cmd.removePrefix(PLUGIN_PREFIX)
                // 3461w: what the test world may not reach, it is told the shell lacks.
                if (!world.allowsPlugin(name)) throw CommandError("command $cmd not found")
                native.dispatch(name, c)
            } else {
                host(cmd, c)
            }
        } catch (e: CommandError) {
            c.reject(e.message ?: "native_error")
        } catch (e: Exception) {
            c.reject("internal: ${e.javaClass.simpleName}")
        }
    }

    private fun host(cmd: String, call: Call) {
        when (cmd) {
            "app_storage_write" -> {
                store.write(call.str("storageKey"), decode(call.str("dataB64")), call.bool("append"))
                call.resolve()
            }
            "app_storage_read" -> call.resolve(store.read(call.str("storageKey"), call.long("offset"), call.int("maxLen"))?.let { encode(it) })
            "app_storage_stat" -> call.resolve(store.stat(call.str("storageKey")))
            "app_storage_delete" -> {
                store.delete(call.str("storageKey"))
                call.resolve()
            }
            "app_storage_rename" -> {
                store.rename(call.str("fromKey"), call.str("toKey"))
                call.resolve()
            }
            "app_storage_list" -> call.resolve(JSONArray(store.list(call.optStr("prefix") ?: "")))

            "native_http_request" -> {
                val req = call.args.optJSONObject("request") ?: throw CommandError("invalid args: request")
                val headers = HashMap<String, String>()
                req.optJSONObject("headers")?.let { h -> h.keys().forEach { headers[it] = h.getString(it) } }
                val bodyB64 = if (req.isNull("bodyB64")) "" else req.optString("bodyB64", "")
                val method = req.optString("method", "")
                val url = req.optString("url", "")
                if (method.isEmpty() || url.isEmpty()) throw CommandError("invalid args: request")
                val res = http.request(method, url, headers, if (bodyB64.isEmpty()) null else decode(bodyB64))
                call.resolve(
                    JSONObject()
                        .put("status", res.status)
                        .put("headers", JSONObject(res.headers))
                        .put("bodyB64", encode(res.body)),
                )
            }

            "ota_staged_version", "ota_check_now" -> call.resolve(null)

            // 3461w: the two worlds. `set_world` restarts the shell into the other one.
            "get_world" -> call.resolve(world.wire)
            "set_world" -> {
                val to = ShellWorld.fromWire(call.str("world")) ?: throw CommandError("invalid args: world")
                // 3461z: the own-data copy goes along into the test world's store only.
                val copy = call.optStr("copy")
                if (copy != null && world == ShellWorld.LIVE && to == ShellWorld.TEST) native.layTestCopy(copy)
                call.resolve()
                if (to != world) native.switchWorld(to)
            }

            "regal_answer" -> {
                regal.answer(call)
                call.resolve()
            }

            // Tauri's event plugin, for `listen('regal-ask', …)` (0.91 „The seam").
            "plugin:event|listen" -> call.resolve(events.listen(call.str("event"), call.long("handler")))
            "plugin:event|unlisten" -> {
                events.unlisten(call.str("event"), call.long("eventId"))
                call.resolve()
            }

            else -> throw CommandError("command $cmd not found")
        }
    }

    private fun decode(b64: String): ByteArray = try {
        Base64.decode(b64, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
        throw CommandError("bad_base64: ${e.message}")
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    companion object {
        const val PLUGIN_PREFIX = "plugin:aregolandnative|"
    }
}
