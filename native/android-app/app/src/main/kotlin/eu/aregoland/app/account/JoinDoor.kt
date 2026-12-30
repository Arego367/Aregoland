package eu.aregoland.app.account

import eu.aregoland.core.AppCore
import eu.aregoland.core.ServerLine

/**
 * The joining phone's own line while its code is shown (card 2 „Joining an
 * account on Android", cover 4476bv). The first run has no signed-in line of
 * its own; the anchor comes into the inbox room of the id in the code, so one
 * stands from [open] to [close]. The acknowledgement goes over a socket of its
 * own and outlives [close].
 */
class JoinDoor(
    core: AppCore,
    private val keys: DeviceKeys,
    line: ServerLine,
    private val server: String,
    private val seal: DeviceSealKey,
    challenge: () -> ByteArray,
    deviceName: String,
) {
    private var session: OwnSession? = null
    private var frames: ServerFrames? = null

    val join = JoinAccount(core, keys, line, seal, challenge, deviceName, { target, frame -> relay(target, frame) })

    private fun relay(target: String, frame: String): Boolean = session?.relayToInbox(target, frame) ?: false

    /** The code to show, with the line that waits for the answer; null when none can be made. Blocking. */
    @Synchronized
    fun open(): String? {
        close()
        val code = join.code() ?: return null
        val s = OwnSession(keys, server, seal)
        session = s
        frames = ServerFrames(s).also {
            it.listen(join::onFrame)
            it.start()
        }
        return code
    }

    /** Ends the line and forgets what was collected. Blocking. */
    @Synchronized
    fun close() {
        frames?.stop()
        frames = null
        session?.shut()
        session = null
        join.clear()
    }
}
