package eu.aregoland.app.live

import android.os.SystemClock
import android.util.Log
import eu.aregoland.app.account.OwnSession
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.PeerConnection

/**
 * The ICE servers of a peer link (card 0 App Module.md 0.135, „The peer
 * link"; cover 6147, part 6147g) — the web's `turn-credentials.ts`
 * (`buildIceServers`): only our own coturn, STUN without and TURN with the
 * short-lived credentials `/turn-credentials` hands out to a session; never
 * Google's or anyone else's STUN (550a).
 *
 * The answer is kept until five minutes before its `ttl` runs out; a failed
 * fetch is not asked again for 30 s (the web's failure memory) and the link
 * builds without servers then — host candidates still find a phone in the
 * same network. Blocking: call it off the main thread.
 */
class IceServers(private val session: OwnSession) {
    private var kept: List<PeerConnection.IceServer>? = null
    private var keptUntil = 0L
    private var failedUntil = 0L

    @Synchronized
    fun get(): List<PeerConnection.IceServer> {
        val now = SystemClock.elapsedRealtime()
        kept?.takeIf { now < keptUntil }?.let { return it }
        if (now < failedUntil) return emptyList()
        return runCatching { fetch(now) }.getOrElse {
            Log.w(TAG, "no turn credentials: ${it::class.simpleName}")
            failedUntil = now + FAILURE_MEMORY_MS
            emptyList()
        }
    }

    private fun fetch(now: Long): List<PeerConnection.IceServer> {
        val answer = session.call("turn-credentials", emptyList(), "[]", JSONArray(), waitMs = TURN_WAIT_MS)
        check(answer.status.toInt() == 200) { "turn-credentials ${answer.status}" }
        val o = JSONObject(answer.body)
        val urls = o.getJSONArray("urls").strings()
        val servers = mutableListOf<PeerConnection.IceServer>()
        o.optJSONArray("stunUrls")?.strings()?.takeIf { it.isNotEmpty() }?.let {
            servers += PeerConnection.IceServer.builder(it).createIceServer()
        }
        val user = o.optString("username")
        val credential = o.optString("credential")
        if (urls.isNotEmpty() && user.isNotEmpty() && credential.isNotEmpty()) {
            servers += PeerConnection.IceServer.builder(urls).setUsername(user).setPassword(credential).createIceServer()
        }
        val ttlMs = o.optLong("ttl", 0L) * 1000L
        kept = servers
        keptUntil = now + ttlMs - REFRESH_MARGIN_MS
        failedUntil = 0L
        return servers
    }

    private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

    private companion object {
        const val TAG = "IceServers"

        /** Renewed this long before the credentials run out (the web's margin). */
        const val REFRESH_MARGIN_MS = 5 * 60 * 1000L

        /** A failed fetch is not asked again for this long (769). */
        const val FAILURE_MEMORY_MS = 30_000L

        /** How long a build waits for the first login before it builds without TURN. */
        const val TURN_WAIT_MS = 5_000L
    }
}
