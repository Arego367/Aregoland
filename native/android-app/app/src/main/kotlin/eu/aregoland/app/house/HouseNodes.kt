package eu.aregoland.app.house

import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.core.AppCore
import eu.aregoland.core.ChangeListener
import eu.aregoland.core.HouseNodeLines
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * This device's own lines to its houses' nodes (card 6 6.73, 6.23 „Native",
 * cover 4478cz) — the web's `house-line.ts`. The lines, their login, ping and
 * redial are the core's ([HouseNodeLines]), and so is which house dials which
 * address ([AppCore.houseLinesFollow]). Here the core is told when to look
 * again — a house changed, the network or the app is back, an event of a line
 * asks for it — and what came in goes to [HouseInbox], what came open to
 * [HouseLine].
 */
class HouseNodes(
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val session: OwnSession,
    private val line: HouseLine,
) {
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "house-nodes").apply { isDaemon = true } }
    @Volatile private var lines: HouseNodeLines? = null
    @Volatile private var stopped = false
    private var lookNext: ScheduledFuture<*>? = null
    private var again: ScheduledFuture<*>? = null
    /** The next look for a house that waits for its server; only while the app is in front. */
    private var waits: ScheduledFuture<*>? = null
    @Volatile private var inFront = false

    /** What a house's line brought. */
    var onFrame: (JSONObject) -> Unit = {}

    private val watch = core.subscribe(object : ChangeListener {
        override fun changed(card: UByte) {
            // Nothing may leave a callback the core calls (4477ay).
            if (card == CARD_HOUSE) runCatching { lookSoon() }
        }
    })

    /** Several changes in a row are one look. */
    @Synchronized
    private fun lookSoon() {
        if (stopped || lookNext?.isDone == false) return
        lookNext = later(LOOK_GAP_MS) { follow("look") }
    }

    /** At the start of the app and at every sign-in (the first run has no identity before). */
    fun look() = lookSoon()

    /** The app is in front: a waiting line dials now, an open one shows whether it still lives. */
    fun front() {
        inFront = true
        lines?.wake()
        lookSoon()
    }

    /** The app left the front. */
    fun away() {
        inFront = false
    }

    /** Our server says that a node of [house] came or went: the list says whether it has a server (5530dz). */
    fun listed(house: String) {
        later(0) { follow("listed", house) }
    }

    /** [house] took me in (again): a refused line knocks now. */
    fun knock(house: String) {
        lines?.knock(house)
    }

    /** The device has a network again. */
    fun back() {
        lines?.network(true)
        front()
    }

    /** The device has no network: a line that breaks now is not the node's trouble. */
    fun offline() {
        lines?.network(false)
    }

    /** The lines where they stand, for a sending. */
    fun current(): HouseNodeLines? = lines

    fun stop() {
        stopped = true
        core.unsubscribe(watch)
        runner.shutdownNow()
        lines?.stop()
    }

    private fun follow(why: String, house: String? = null) {
        val held = lines ?: open() ?: return
        val server = session.ensure() ?: return
        val done = JSONObject(core.houseLinesFollow(held, server, why, house, line.side))
        if (!done.isNull("again")) {
            again?.cancel(false)
            again = later(done.getDouble("again").toLong()) { follow("look") }
        }
        waits?.cancel(false)
        waits = if (done.isNull("waits")) null else later(done.getDouble("waits").toLong()) { if (inFront) follow("look") }
    }

    private fun open(): HouseNodeLines? {
        val id = keys.current() ?: return null
        if (stopped) return null
        return HouseNodeLines.start(id.deviceId, id.publicKeyJwk, keys.signer(id)).also { made ->
            lines = made
            Thread({ read(made) }, "house-nodes-in").apply { isDaemon = true }.start()
        }
    }

    private fun read(from: HouseNodeLines) {
        while (!stopped) {
            for (text in runCatching { from.nextEvents(WAIT_MS.toULong()) }.getOrDefault(emptyList())) {
                try {
                    said(JSONObject(text))
                } catch (e: Exception) {
                    Log.w(TAG, "event not taken: ${e.javaClass.simpleName}")
                }
            }
        }
    }

    private fun said(event: JSONObject) {
        val house = event.getString("house")
        when (event.getString("event")) {
            "frame" -> onFrame(event.getJSONObject("frame"))
            "state" -> {
                val state = event.getString("state")
                val why = if (event.isNull("why")) "" else " ${event.optString("why")}"
                Log.i(TAG, "${house.takeLast(8)} node ${event.optString("node").takeLast(8)} $state$why")
                // Another house's server answers there now: its refusal was never this house's word (5530ld).
                if (event.optString("why") == "wrong-house") letIn(event)
                if (state == "open") {
                    letIn(event)
                    line.houseOpen(house, cleared = event.optBoolean("left"), without = event.optBoolean("without"))
                }
            }
            "refused" -> {
                Log.i(TAG, "${house.takeLast(8)} keeps refusing this person: ${event.optString("why")}")
                letIn(event)
            }
            else -> later(0) { follow(event.getString("event"), house) }
        }
    }

    /** What the line says of the way in; the core keeps it. */
    private fun letIn(event: JSONObject) {
        later(0) { core.houseLineSaid(event.toString(), line.side) }
    }

    private fun later(ms: Long, job: () -> Unit): ScheduledFuture<*>? = runCatching {
        runner.schedule({
            try {
                if (!stopped) job()
            } catch (e: Exception) {
                Log.w(TAG, "not followed: ${e.javaClass.simpleName}")
            }
        }, ms, TimeUnit.MILLISECONDS)
    }.getOrNull()

    private companion object {
        const val TAG = "HouseNodes"
        const val WAIT_MS = 60_000L
        const val LOOK_GAP_MS = 300L
    }
}
