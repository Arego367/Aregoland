package eu.aregoland.app.help

import android.util.Log

import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.URI

/**
 * The network probe's writer for the native app (card 2 2.3.6; 6097ay): every
 * call of the core's route table the app places goes through [timed], which
 * notes the route, its answer and the time it took — the web's `fetch` wrapper
 * in `diagnostics.ts` (`request`/`requestFailed`). The line itself is the
 * core's (`routeRequest`, path and method from the route table, a foreign
 * host never in clear). A call the core refuses before sending (no identity,
 * no session) sent nothing and writes nothing.
 *
 * [start] hands it the diagnostics and the world's server once the app runs;
 * before that, and in previews, nothing is written.
 */
object NetProbe {
    @Volatile private var diag: Diagnostics? = null
    @Volatile private var host: String = ""

    fun start(diagnostics: Diagnostics, server: String) {
        host = runCatching { URI(server).let { u -> if (u.port > 0) "${u.host}:${u.port}" else u.host } }.getOrNull() ?: ""
        diag = diagnostics
    }

    /**
     * Places one call of route [route] through [call] and notes it. [body] is
     * the core's form, an array of `[name, value]` pairs, and reaches [call]
     * as its text: a JSON object, which the core refuses before sending, does
     * not compile here (7035).
     */
    fun timed(route: String, body: JSONArray, call: (body: String) -> ServerAnswer): ServerAnswer {
        val text = body.toString()
        val d = diag
        val begin = System.currentTimeMillis()
        val answer = try {
            call(text)
        } catch (fault: CoreFault.Refused) {
            throw fault
        } catch (e: Exception) {
            d?.let { runCatching { it.requestFailed(route, host, e.message ?: e.javaClass.simpleName) } }
            throw e
        }
        d?.let {
            val status = answer.status.toInt()
            val refusal = if (status in 400..499) refusal(answer.body) else null
            runCatching { it.request(route, host, status, if (body.length() == 0) 0 else text.toByteArray().size, System.currentTimeMillis() - begin, refusal) }
        }
        return answer
    }

    /**
     * 6147gn: a call that was NOT sent — no identity, or the session holds no
     * token ([why] names the session's state: `connecting`, `down`,
     * `unproven`, `refused <error>`). Before, such a call wrote nothing, and
     * „server not reachable" on the screen had three causes that looked alike.
     * One Diagnose line (`routeFailed`, error `not sent: <why>`) and one log line.
     */
    fun notSent(route: String, why: String) {
        Log.w(TAG, "$route not sent: $why")
        diag?.let { runCatching { it.requestFailed(route, host, "not sent: $why") } }
    }

    private const val TAG = "NetProbe"

    /** The refusal body's raw `error` (the core checks its form). */
    private fun refusal(body: String): Any? = runCatching { (JSONTokener(body).nextValue() as? JSONObject)?.opt("error") }.getOrNull()
}
