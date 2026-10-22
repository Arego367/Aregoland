package eu.aregoland.shell

import eu.aregoland.shell.core.CommandError
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * One command from the page, answered exactly once — resolved or rejected,
 * from whatever thread the work ends on (a permission dialog, a location fix,
 * a worker). A second answer is dropped. Wire format: native/shared/ipc-shim.js.
 *
 * The argument readers follow the Rust signatures in
 * desktop/tauri-plugin-aregolandnative/src/commands.rs: a required argument that
 * is missing is a refusal, an `Option` one may be absent.
 */
class Call(val id: Long, val args: JSONObject, private val send: (String) -> Unit) {

    private val answered = AtomicBoolean(false)

    fun resolve(value: Any? = null) {
        if (!answered.compareAndSet(false, true)) return
        send(JSONObject().put("kind", "reply").put("id", id).put("ok", true).put("value", value ?: JSONObject.NULL).toString())
    }

    fun reject(message: String) {
        if (!answered.compareAndSet(false, true)) return
        send(JSONObject().put("kind", "reply").put("id", id).put("ok", false).put("error", message).toString())
    }

    fun str(name: String): String =
        if (args.has(name) && !args.isNull(name)) args.get(name).toString() else throw CommandError("invalid args: $name")

    fun optStr(name: String): String? =
        if (args.has(name) && !args.isNull(name)) args.get(name).toString() else null

    fun bool(name: String): Boolean =
        if (args.has(name) && !args.isNull(name)) args.getBoolean(name) else throw CommandError("invalid args: $name")

    fun optBool(name: String): Boolean? =
        if (args.has(name) && !args.isNull(name)) args.getBoolean(name) else null

    fun long(name: String): Long =
        if (args.has(name) && !args.isNull(name)) args.getDouble(name).toLong() else throw CommandError("invalid args: $name")

    fun optDouble(name: String): Double? =
        if (args.has(name) && !args.isNull(name)) args.optDouble(name).takeIf { !it.isNaN() } else null

    fun int(name: String): Int =
        if (args.has(name) && !args.isNull(name)) args.getInt(name) else throw CommandError("invalid args: $name")
}
