package eu.aregoland.app.account

import android.util.Log
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

/**
 * The one reader of the signed-in line's roomless frames (card 0.133
 * „Roomless frames", 6147cx; cover 4477cs): `auth_ok` with who is online,
 * `presence_update`, `guardian_relay_ack`, … — read here once and handed to
 * every listener by its `type`, so no second reader steals a frame from the
 * first ([OwnSession.nextFrames] drains what it hands out).
 *
 * Its thread starts the session like the web's inbox line, which stands from
 * the start of the app; without an identity it waits and asks again.
 */
class ServerFrames(private val session: OwnSession) {
    private val listeners = CopyOnWriteArrayList<(String, JSONObject) -> Unit>()

    @Volatile
    private var thread: Thread? = null

    /** [listener] gets every frame as (type, frame). */
    fun listen(listener: (String, JSONObject) -> Unit) {
        listeners.add(listener)
    }

    /** Starts the reader once. */
    @Synchronized
    fun start() {
        if (thread != null) return
        thread = Thread({ loop() }, "server-frames").apply {
            isDaemon = true
            start()
        }
    }

    private fun loop() {
        while (true) {
            val began = System.currentTimeMillis()
            val frames = runCatching { session.nextFrames(WAIT_MS) }.getOrDefault(emptyList())
            for (text in frames) {
                val frame = runCatching { JSONObject(text) }.getOrNull() ?: continue
                val type = frame.optString("type")
                for (l in listeners) {
                    try {
                        l(type, frame)
                    } catch (e: Exception) {
                        Log.w(TAG, "listener for $type failed: ${e.javaClass.simpleName}")
                    }
                }
            }
            // No session (no identity yet) or a closed one answers at once: do not spin.
            if (frames.isEmpty() && System.currentTimeMillis() - began < IDLE_MS) Thread.sleep(IDLE_MS)
        }
    }

    private companion object {
        const val TAG = "ServerFrames"
        const val WAIT_MS = 30_000L
        const val IDLE_MS = 5_000L
    }
}
