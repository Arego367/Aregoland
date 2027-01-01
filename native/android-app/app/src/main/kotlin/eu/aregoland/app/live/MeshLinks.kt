package eu.aregoland.app.live

import android.content.Context
import android.util.Log
import eu.aregoland.core.MeshIn
import eu.aregoland.core.MeshLine
import eu.aregoland.core.MeshOut
import eu.aregoland.core.PairNote
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The WebRTC driver of one core mesh (card 0 App Module.md 0.135, „The mesh
 * links"; cover 6147, part 6147dy) — the web's `DeviceSyncMesh` peer
 * connections. The core's [MeshLine] decides (which rooms, who offers, when
 * to try again, the pieces); this class acts: it joins and leaves the rooms
 * on the pair line, builds one peer connection with an ordered data channel
 * (`dsync`) per peer, speaks the mesh's room frames (`{type:'offer', sdp}`,
 * `{type:'answer', sdp}`, `{type:'ice', candidate:{candidate, sdpMid,
 * sdpMLineIndex}}`) and reports back what the line and the connection did.
 * The ICE list is the app's ([IceServers], with TURN). A relay frame through
 * the server room goes only where the [MeshLine] allows it — the Nest line
 * (prefix `ncl:`) does not.
 *
 * What comes: [onFrame] gets each whole frame of a peer, [onReachable] a
 * peer whose direct channel just opened. Everything runs on one thread of
 * its own; WebRTC's callbacks hand over to it. [stop] ends every link.
 */
class MeshLinks(
    context: Context,
    private val line: PairLineHost,
    private val ice: IceServers,
    private val mesh: MeshLine,
    private val onFrame: (peer: String, text: String) -> Unit,
    private val onReachable: (peer: String) -> Unit = {},
) {
    private class Link(val peer: String) {
        var room: String? = null
        var pc: PeerConnection? = null
        var channel: DataChannel? = null
        var saidOpen: DataChannel? = null
        var gen = 0
        var hasRemote = false
        val pendingIce = ArrayDeque<IceCandidate>()
    }

    private val appContext = context.applicationContext
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-meshlinks").apply { isDaemon = true } }
    private val links = HashMap<String, Link>()
    private val roomPeer = HashMap<String, String>()
    private var stopHearing: (() -> Unit)? = null
    private var ticker: ScheduledFuture<*>? = null

    /** Links to [peers] (the mesh joins their rooms); starts hearing the line and the clock. */
    fun start(peers: List<String>) = thread.execute {
        if (stopHearing == null) stopHearing = line.listen { note -> runCatching { thread.execute { heard(note) } } }
        if (ticker == null) ticker = thread.scheduleWithFixedDelay({ step { mesh.tick() } }, TICK_MS, TICK_MS, TimeUnit.MILLISECONDS)
        step { mesh.setPeers(peers) }
    }

    /** One frame to [peer] (in pieces when large); false when no way stands. */
    fun send(peer: String, raw: String): Boolean = runCatching {
        thread.submit<Boolean> { var ok = false; step { ok = mesh.sendTo(peer, raw) }; ok }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    /** Whether a direct channel to [peer] is open now (`hasDirectChannel`). */
    fun isDirect(peer: String): Boolean = runCatching {
        thread.submit<Boolean> { links[peer]?.channel?.state() == DataChannel.State.OPEN }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    /** The own devices that are there now (`presentPeerIds`). */
    fun present(): List<String> = runCatching {
        thread.submit<List<String>> { mesh.present() }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(emptyList())

    /** Whether a frame to [peer] would leave now — a direct channel, or the relay where allowed (`isReachable`). */
    fun isReachable(peer: String): Boolean = runCatching {
        thread.submit<Boolean> { var ok = false; step { ok = mesh.isReachable(peer) }; ok }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    /** Ends every link: rooms left, connections closed. */
    fun stop() = thread.execute {
        step { mesh.stop() }
        ticker?.cancel(false)
        ticker = null
        stopHearing?.invoke()
        stopHearing = null
        for (l in links.values) teardown(l)
        links.clear()
        roomPeer.clear()
    }

    // ── the core decides, this acts ────────────────────────────────────────

    /** Runs [work] on the mesh, then does what it asks. */
    private fun step(work: () -> Unit) {
        runCatching(work).onFailure { Log.w(TAG, "mesh call failed: ${it::class.simpleName}") }
        for (o in runCatching { mesh.drain() }.getOrDefault(emptyList())) runCatching { act(o) }.onFailure { Log.w(TAG, "mesh output failed: ${it::class.simpleName}") }
    }

    private fun act(o: MeshOut) {
        when (o) {
            is MeshOut.JoinRoom -> {
                roomPeer[o.room] = o.peer
                link(o.peer).room = o.room
                line.join(o.room)
            }
            is MeshOut.LeaveRoom -> {
                roomPeer.remove(o.room)?.let { links[it]?.room = null }
                line.leave(o.room)
            }
            is MeshOut.Room -> {
                if (o.afterMs == 0u) line.send(o.room, o.text)
                else thread.schedule({ line.send(o.room, o.text) }, o.afterMs.toLong(), TimeUnit.MILLISECONDS)
            }
            is MeshOut.WakeLine -> line.wake()
            is MeshOut.StartDirect -> build(link(o.peer), o.initiator, o.offer)
            is MeshOut.CloseDirect -> links[o.peer]?.let(::teardown)
            is MeshOut.Direct -> {
                val ch = links[o.peer]?.channel?.takeIf { it.state() == DataChannel.State.OPEN }
                ch?.send(DataChannel.Buffer(ByteBuffer.wrap(o.frame.toByteArray(Charsets.UTF_8)), false))
            }
            is MeshOut.Reachable -> runCatching { onReachable(o.peer) }
            is MeshOut.Frame -> runCatching { onFrame(o.peer, o.text) }
        }
    }

    private fun link(peer: String): Link = links.getOrPut(peer) { Link(peer) }

    // ── the pair line's notes ──────────────────────────────────────────────

    private fun heard(note: PairNote) {
        when (note) {
            is PairNote.LineDown -> step { mesh.take(MeshIn.LineDown) }
            is PairNote.Joined -> if (note.room in roomPeer) step { mesh.take(MeshIn.Joined(note.room, (note.peers ?: 1.0).toUInt())) }
            is PairNote.PeerJoined -> if (note.room in roomPeer) step { mesh.take(MeshIn.PeerJoined(note.room)) }
            is PairNote.PeerLeft -> if (note.room in roomPeer) step { mesh.take(MeshIn.PeerLeft(note.room)) }
            is PairNote.Rejected -> if (note.room in roomPeer) step { mesh.take(MeshIn.Rejected(note.room, note.reason)) }
            is PairNote.Signal -> roomPeer[note.room]?.let { peer -> signal(peer, note.room, note.text) }
            else -> Unit
        }
    }

    /** A room frame: the answer and ice are this driver's; the offer and the relay the mesh's. */
    private fun signal(peer: String, room: String, text: String) {
        val o = runCatching { JSONObject(text) }.getOrNull() ?: return
        when (o.optString("type")) {
            "answer" -> answer(link(peer), o.optString("sdp"))
            "ice" -> o.optJSONObject("candidate")?.let { addOrHoldIce(link(peer), it) }
            else -> step { mesh.take(MeshIn.Signal(room, text)) }
        }
    }

    // ── the peer connection ────────────────────────────────────────────────

    private fun build(l: Link, initiator: Boolean, offer: String?) {
        teardown(l)
        val gen = ++l.gen
        // The credentials may need the login: fetched off the mesh's thread.
        Thread({
            val servers = ice.get()
            runCatching { thread.execute { if (l.gen == gen) buildWith(l, gen, initiator, offer, servers) } }
        }, "aregoland-mesh-ice").apply { isDaemon = true }.start()
    }

    private fun buildWith(l: Link, gen: Int, initiator: Boolean, offer: String?, servers: List<PeerConnection.IceServer>) {
        val room = l.room ?: return
        val config = PeerConnection.RTCConfiguration(servers).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val pc = RtcFactory.get(appContext).createPeerConnection(config, observer(l, gen)) ?: return Unit.also {
            Log.w(TAG, "${room.takeLast(8)} WebRTC not available")
            step { mesh.take(MeshIn.DirectFailed(l.peer)) }
        }
        l.pc = pc
        l.hasRemote = false
        if (initiator) {
            bind(l, gen, pc.createDataChannel(CHANNEL_LABEL, DataChannel.Init().apply { ordered = true }))
            pc.createOffer(created(l, gen) { desc ->
                pc.setLocalDescription(set(l, gen) { line.send(room, JSONObject().put("type", "offer").put("sdp", desc.description).toString()) }, desc)
            }, MediaConstraints())
        } else {
            val sdp = offer?.let { runCatching { JSONObject(it).optString("sdp") }.getOrNull() }.orEmpty()
            if (sdp.isEmpty()) return
            pc.setRemoteDescription(set(l, gen) {
                l.hasRemote = true
                flushIce(l)
                pc.createAnswer(created(l, gen) { desc ->
                    pc.setLocalDescription(set(l, gen) { line.send(room, JSONObject().put("type", "answer").put("sdp", desc.description).toString()) }, desc)
                }, MediaConstraints())
            }, SessionDescription(SessionDescription.Type.OFFER, sdp))
        }
    }

    private fun answer(l: Link, sdp: String) {
        val pc = l.pc ?: return
        if (sdp.isEmpty() || pc.signalingState() != PeerConnection.SignalingState.HAVE_LOCAL_OFFER) return
        val gen = l.gen
        pc.setRemoteDescription(set(l, gen) {
            l.hasRemote = true
            flushIce(l)
        }, SessionDescription(SessionDescription.Type.ANSWER, sdp))
    }

    private fun addOrHoldIce(l: Link, c: JSONObject) {
        val candidate = IceCandidate(c.optString("sdpMid", ""), c.optInt("sdpMLineIndex", 0), c.optString("candidate"))
        val pc = l.pc
        if (pc != null && l.hasRemote) pc.addIceCandidate(candidate)
        else {
            if (l.pendingIce.size >= ICE_HOLD_MAX) l.pendingIce.removeFirst()
            l.pendingIce.addLast(candidate)
        }
    }

    private fun flushIce(l: Link) {
        val pc = l.pc ?: return
        while (l.pendingIce.isNotEmpty()) pc.addIceCandidate(l.pendingIce.removeFirst())
    }

    private fun bind(l: Link, gen: Int, ch: DataChannel) {
        l.channel = ch
        ch.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previous: Long) = Unit

            override fun onStateChange() {
                val state = runCatching { ch.state() }.getOrNull() ?: return
                onThread(l, gen) {
                    if (l.channel !== ch) return@onThread
                    when (state) {
                        DataChannel.State.OPEN -> opened(l, ch)
                        DataChannel.State.CLOSED -> {
                            l.channel = null
                            step { mesh.take(MeshIn.DirectClosed(l.peer)) }
                        }
                        else -> Unit
                    }
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining()).also { buffer.data.get(it) }
                if (buffer.binary) return
                val text = String(bytes, Charsets.UTF_8)
                onThread(l, gen) { if (l.channel === ch) step { mesh.take(MeshIn.DirectFrame(l.peer, text)) } }
            }
        })
        // 4476bx: the other side's channel can be open before this one listens; no state change comes any more then.
        if (runCatching { ch.state() }.getOrNull() == DataChannel.State.OPEN) opened(l, ch)
    }

    /** The channel is open; said to the mesh once per channel. */
    private fun opened(l: Link, ch: DataChannel) {
        if (l.saidOpen === ch) return
        l.saidOpen = ch
        step { mesh.take(MeshIn.DirectOpen(l.peer)) }
    }

    private fun teardown(l: Link) {
        l.gen++
        l.channel?.let { runCatching { it.unregisterObserver(); it.close(); it.dispose() } }
        l.channel = null
        l.saidOpen = null
        l.pc?.let { runCatching { it.close(); it.dispose() } }
        l.pc = null
        l.hasRemote = false
        l.pendingIce.clear()
    }

    private fun observer(l: Link, gen: Int) = object : PeerConnection.Observer {
        override fun onIceCandidate(c: IceCandidate) = onThread(l, gen) {
            val room = l.room ?: return@onThread
            val cand = JSONObject().put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex)
            line.send(room, JSONObject().put("type", "ice").put("candidate", cand).toString())
        }

        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = onThread(l, gen) {
            if (state == PeerConnection.IceConnectionState.CHECKING) step { mesh.take(MeshIn.DirectChecking(l.peer)) }
        }

        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) = onThread(l, gen) {
            // `disconnected` often heals by itself; only `failed` is final (as the web's mesh).
            if (state == PeerConnection.PeerConnectionState.FAILED) {
                teardown(l)
                step { mesh.take(MeshIn.DirectFailed(l.peer)) }
            }
        }

        override fun onDataChannel(dc: DataChannel) = onThread(l, gen) { bind(l, gen, dc) }
        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit
    }

    private fun created(l: Link, gen: Int, then: (SessionDescription) -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription) = onThread(l, gen) { then(desc) }
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = onThread(l, gen) { failed(l, error) }
        override fun onSetFailure(error: String?) = Unit
    }

    private fun set(l: Link, gen: Int, then: () -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription) = Unit
        override fun onSetSuccess() = onThread(l, gen) { then() }
        override fun onCreateFailure(error: String?) = Unit
        override fun onSetFailure(error: String?) = onThread(l, gen) { failed(l, error) }
    }

    private fun failed(l: Link, error: String?) {
        Log.i(TAG, "${l.room?.takeLast(8)} session failed ${error.orEmpty().take(120)}")
        teardown(l)
        step { mesh.take(MeshIn.DirectFailed(l.peer)) }
    }

    /** A WebRTC callback hands over to the mesh's thread; a stale build's is dropped. */
    private fun onThread(l: Link, gen: Int, work: () -> Unit) {
        runCatching { thread.execute { if (l.gen == gen && links[l.peer] === l) work() } }
    }

    companion object {
        private const val TAG = "MeshLinks"

        /** The rooms of the line to a contact's Nest (`LINE_ROOM_PREFIX`): the peer links leave them alone. */
        const val NEST_LINE_PREFIX = "ncl:"
        /** 6591b: the rooms of the own-device mesh to the own Nest (`ROOM_PREFIX` of the byte transport): the peer links leave them alone. */
        const val OWN_NEST_PREFIX = "nbrtc:"
        /** 4476bx: the rooms of the own-device sync mesh (`ROOM_PREFIX` of `device-sync-mesh.ts`): the peer links leave them alone. */
        const val OWN_DEVICE_PREFIX = "dsrtc:"
        const val CHANNEL_LABEL = "dsync"
        private const val TICK_MS = 1_000L
        private const val SEND_WAIT_MS = 5_000L
        private const val ICE_HOLD_MAX = 64
    }
}
