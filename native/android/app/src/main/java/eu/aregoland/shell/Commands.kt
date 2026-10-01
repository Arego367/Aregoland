package eu.aregoland.shell

import android.util.Base64
import eu.aregoland.shell.core.AppStore
import eu.aregoland.shell.core.CommandError
import eu.aregoland.shell.core.NativeHttp
import org.json.JSONArray
import org.json.JSONObject

/**
 * The commands this shell answers — ONE CLOSED LIST (0.91 „One closed list").
 * Every name not in the `when` below is refused with `not_supported: <name>`;
 * there is no generic dispatcher. Names, arguments and answers are the
 * contract's, so the page runs unchanged.
 *
 * Stage 1 answers what the page needs to load, keep its data and reach the
 * backend:
 *   - `shell_info` → null: the page treats this shell as a non-phone shell, so
 *     it calls none of the 38 other plugin commands (push, hardware key, calls…).
 *     Those come together in stage 2, with `shell_info` reporting a phone.
 *   - `app_storage_*`: the mirror of the browser storage (0.11–0.13).
 *   - `native_http_request`: every backend call of the embedded page (0.14).
 *   - `ota_*` → null: no over-the-air update yet; the shell serves only the
 *     bundle it was built with (stage 2). The page handles null as „nothing
 *     staged" (src/app/lib/native/ota.ts).
 * tests/native-shell-contract.smoke.mjs checks that every name here is one of
 * the contract's and that the refusal stays in place.
 */
class Commands(private val store: AppStore, private val http: NativeHttp) {

    /** One request from the page (wire format in native/shared/ipc-shim.js) → the reply. */
    fun handle(raw: String): String {
        val id: Long
        val cmd: String
        val args: JSONObject
        try {
            val req = JSONObject(raw)
            id = req.getLong("id")
            cmd = req.getString("cmd")
            args = req.optJSONObject("args") ?: JSONObject()
        } catch (e: Exception) {
            // Without an id no promise can be settled. The shim never sends this.
            return JSONObject().put("kind", "reply").put("id", -1).put("ok", false).put("error", "ipc_bad_request").toString()
        }
        val reply = JSONObject().put("kind", "reply").put("id", id)
        return try {
            reply.put("ok", true).put("value", dispatch(cmd, args) ?: JSONObject.NULL).toString()
        } catch (e: CommandError) {
            reply.put("ok", false).put("error", e.message ?: "native_error").toString()
        } catch (e: Exception) {
            reply.put("ok", false).put("error", "internal: ${e.javaClass.simpleName}").toString()
        }
    }

    private fun dispatch(cmd: String, args: JSONObject): Any? = when (cmd) {
        "plugin:aregolandnative|shell_info" -> null

        "app_storage_write" -> {
            store.write(args.str("storageKey"), decode(args.str("dataB64")), args.bool("append"))
            null
        }
        "app_storage_read" -> store.read(args.str("storageKey"), args.long("offset"), args.int("maxLen"))?.let { encode(it) }
        "app_storage_stat" -> store.stat(args.str("storageKey"))
        "app_storage_delete" -> {
            store.delete(args.str("storageKey"))
            null
        }
        "app_storage_rename" -> {
            store.rename(args.str("fromKey"), args.str("toKey"))
            null
        }
        "app_storage_list" -> JSONArray(store.list(args.optString("prefix", "")))

        "native_http_request" -> {
            val req = args.optJSONObject("request") ?: throw CommandError("invalid args: request")
            val headers = HashMap<String, String>()
            req.optJSONObject("headers")?.let { h -> h.keys().forEach { headers[it] = h.getString(it) } }
            val bodyB64 = if (req.isNull("bodyB64")) "" else req.optString("bodyB64", "")
            val res = http.request(
                req.str("method"),
                req.str("url"),
                headers,
                if (bodyB64.isEmpty()) null else decode(bodyB64),
            )
            JSONObject()
                .put("status", res.status)
                .put("headers", JSONObject(res.headers))
                .put("bodyB64", encode(res.body))
        }

        "ota_staged_version", "ota_check_now" -> null

        else -> throw CommandError("not_supported: $cmd")
    }

    private fun decode(b64: String): ByteArray = try {
        Base64.decode(b64, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
        throw CommandError("bad_base64: ${e.message}")
    }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun JSONObject.str(name: String): String =
        if (has(name) && !isNull(name)) getString(name) else throw CommandError("invalid args: $name")

    private fun JSONObject.bool(name: String): Boolean =
        if (has(name)) optBoolean(name) else throw CommandError("invalid args: $name")

    private fun JSONObject.long(name: String): Long =
        if (has(name)) getLong(name) else throw CommandError("invalid args: $name")

    private fun JSONObject.int(name: String): Int =
        if (has(name)) getInt(name) else throw CommandError("invalid args: $name")
}
