package eu.aregoland.shell

import android.os.Handler
import android.os.Looper
import androidx.webkit.JavaScriptReplyProxy
import eu.aregoland.shell.core.CommandError
import org.json.JSONObject

/**
 * Events from the shell into the page (0.91 „Events from the shell into the
 * page"), in the two forms the bundle listens with:
 *
 *  - plugin events — `addPluginListener('aregolandnative', event, cb)` sends
 *    `register_listener` with a Channel (`"__CHANNEL__:<id>"`); [trigger] then
 *    hands each listening channel `{index, message}` with its own running index,
 *    which is how Tauri's Channel keeps the order;
 *  - global events — `listen(event, cb)` from `@tauri-apps/api/event` sends
 *    `plugin:event|listen` with a callback id; [emit] hands it
 *    `{event, id, payload}`, the shape of a Tauri event. Only `regal-ask` uses it.
 *
 * Both go out through the reply proxy of the page's main frame — the one the
 * bridge saw last ([attach]). A page that loads anew starts with no listeners
 * ([pageStarted]); what must survive a reload is buffered by the commands
 * themselves and handed out again at `drain_pending_call_events`.
 */
class ShellEvents {

    private val main = Handler(Looper.getMainLooper())
    private val lock = Any()

    @Volatile
    private var proxy: JavaScriptReplyProxy? = null

    private class Channel(val id: Long, var nextIndex: Int)

    private val channels = HashMap<String, MutableList<Channel>>()
    private val listeners = HashMap<String, MutableList<Pair<Long, Long>>>() // event → (eventId, callbackId)
    private var nextEventId = 1L

    /** The main frame's proxy; called by the bridge with every message. */
    fun attach(replyProxy: JavaScriptReplyProxy) {
        proxy = replyProxy
    }

    /** A new document: whatever listened in the old one is gone. */
    fun pageStarted() {
        synchronized(lock) {
            channels.clear()
            listeners.clear()
        }
        proxy = null
    }

    fun registerChannel(event: String, handler: String) {
        val id = handler.removePrefix(CHANNEL_PREFIX).toLongOrNull()
        if (!handler.startsWith(CHANNEL_PREFIX) || id == null) throw CommandError("invalid args: handler")
        synchronized(lock) {
            channels.getOrPut(event) { ArrayList() }.add(Channel(id, 0))
        }
    }

    fun removeChannel(event: String, channelId: Long) {
        synchronized(lock) {
            channels[event]?.removeAll { it.id == channelId }
        }
    }

    fun listen(event: String, callbackId: Long): Long = synchronized(lock) {
        val eventId = nextEventId++
        listeners.getOrPut(event) { ArrayList() }.add(eventId to callbackId)
        eventId
    }

    fun unlisten(event: String, eventId: Long) {
        synchronized(lock) {
            listeners[event]?.removeAll { it.first == eventId }
        }
    }

    fun hasListener(event: String): Boolean = synchronized(lock) { !listeners[event].isNullOrEmpty() }

    /** A plugin event to every channel listening for it. Any thread. */
    fun trigger(event: String, message: JSONObject) {
        val out = synchronized(lock) {
            channels[event].orEmpty().map { ch ->
                callback(ch.id, JSONObject().put("index", ch.nextIndex++).put("message", JSONObject(message.toString())))
            }
        }
        out.forEach { post(it) }
    }

    /** A global event (`listen`) to every listener. Any thread. */
    fun emit(event: String, payload: JSONObject) {
        val out = synchronized(lock) {
            listeners[event].orEmpty().map { (eventId, callbackId) ->
                callback(callbackId, JSONObject().put("event", event).put("id", eventId).put("payload", payload))
            }
        }
        out.forEach { post(it) }
    }

    private fun callback(callbackId: Long, payload: JSONObject): String =
        JSONObject().put("kind", "callback").put("callbackId", callbackId).put("payload", payload).toString()

    private fun post(message: String) {
        main.post { proxy?.postMessage(message) }
    }

    companion object {
        private const val CHANNEL_PREFIX = "__CHANNEL__:"
    }
}
