package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.core.PairLine
import eu.aregoland.core.PairNote
import eu.aregoland.core.PairSend
import eu.aregoland.core.RequestSigner
import java.util.concurrent.CopyOnWriteArrayList

/**
 * This device's pair line (card 0 App Module.md 0.135, „The pair line";
 * cover 6147, part 6147d): the ONE shared signaling line of the pair rooms,
 * the web's `signaling-mux.ts`. The core does all of it ([PairLine]: join
 * proofs with the device key, join and `full` retries, ping/pong, reconnect);
 * this class only opens it for the stored identity, reads its notes on a
 * thread of its own and hands them to the listeners (the pair rooms 6147e,
 * the peer links 6147g).
 *
 * The socket stands only while a room is joined (Vision rule 140): an app
 * that joined nothing holds no line. Nothing is opened before the first run
 * made an identity: [join] does nothing then and [send] answers
 * [PairSend.CLOSED]. Blocking calls ([send], [isJoined]): off the main thread.
 */
class PairLineHost(
    private val keys: DeviceKeys,
    private val server: String,
    private val open: (String, String, String, RequestSigner) -> PairLine = { base, id, jwk, signer -> PairLine.open(base, id, jwk, signer) },
) {
    private var line: PairLine? = null
    private val listeners = CopyOnWriteArrayList<(PairNote) -> Unit>()

    /** Hears every note of the line, in order, on the reader thread. Returns the way to stop hearing. */
    fun listen(listener: (PairNote) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    /** The running line; opened (with its reader) when there is an identity and none runs. */
    @Synchronized
    fun ensure(): PairLine? {
        line?.takeIf { !it.isClosed() }?.let { return it }
        val identity = keys.current() ?: return null
        val opened = open(server, identity.deviceId, identity.publicKeyJwk, keys.signer(identity))
        line = opened
        Thread({ read(opened) }, "aregoland-pairline-notes").apply { isDaemon = true }.start()
        return opened
    }

    /** Joins [room]; the answer comes as a note (`Joined`, `Rejected`, `Refused`). */
    fun join(room: String) = ensure()?.join(room)

    /** Leaves [room]; the last room gone closes the socket. */
    fun leave(room: String) = current()?.leave(room)

    /** Sends one frame (a JSON object as text) into a joined [room]. */
    fun send(room: String, frame: String): PairSend = current()?.send(room, frame) ?: PairSend.CLOSED

    /** Whether the server confirmed [room] on this line. */
    fun isJoined(room: String): Boolean = current()?.isJoined(room) ?: false

    /** Whether the socket stands (a room is registered and the server answered). */
    fun isOpen(): Boolean = current()?.isOpen() ?: false

    /** The network came back or the app came to the front. */
    fun wake() = current()?.wake()

    /** Ends the line for good (account gone, app torn down); [ensure] opens anew. */
    @Synchronized
    fun shut() {
        line?.shut()
        line = null
    }

    @Synchronized
    private fun current(): PairLine? = line

    /** The reader: takes the notes until the line ends; a listener that throws loses only its own note. */
    private fun read(of: PairLine) {
        while (!of.isClosed()) {
            for (note in of.nextNotes(READ_WAIT_MS.toULong())) {
                // 6147hf: the line's own state in logcat (tag PairLine), so a capture with no peer traffic can be read.
                when (note) {
                    is PairNote.LineOpen -> Log.i(TAG, "line open")
                    is PairNote.LineDown -> Log.i(TAG, "line down")
                    else -> Unit
                }
                for (l in listeners) {
                    try {
                        l(note)
                    } catch (e: Exception) {
                        Log.w(TAG, "a listener failed on ${note::class.simpleName}: ${e::class.simpleName}")
                    }
                }
            }
        }
    }

    companion object {
        private const val TAG = "PairLine"

        /** How long one wait for notes lasts before the reader looks whether the line ended. */
        const val READ_WAIT_MS = 1_000L
    }
}
