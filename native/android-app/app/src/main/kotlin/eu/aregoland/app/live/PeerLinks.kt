package eu.aregoland.app.live

import android.content.Context
import android.os.SystemClock
import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.PairNote
import eu.aregoland.core.PeerChannelIn
import eu.aregoland.core.PeerIntro
import eu.aregoland.core.PeerIntroduced
import eu.aregoland.core.PeerKey
import eu.aregoland.core.PeerRelayIn
import eu.aregoland.core.PeerSdpKind
import eu.aregoland.core.PeerSignal
import eu.aregoland.core.peerIceFrame
import eu.aregoland.core.peerReadSignal
import eu.aregoland.core.peerReofferFrame
import eu.aregoland.core.peerSdpFrame
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import java.nio.ByteBuffer
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The peer links of the pair rooms (card 0 App Module.md 0.135, „The peer
 * link"; cover 6147, part 6147g) — the WebRTC half of the web's
 * `p2p-manager.ts` (`startWebRTC`, `handleSignal`, `scheduleRenegotiate`,
 * `armRenegotiateCleanup`, `armBuildHangWatch`, `bindChannel`) on the
 * self-built libwebrtc (Aras Q1538): one PeerConnection per pair room with
 * ONE ordered data channel `chat`, no media.
 *
 * Who offers is the web's rule: the side that sees the other one join
 * (`PeerJoined`) offers; the side that joins a room the other stands in
 * waits for its offer. Every frame is the core's (`peerSdpFrame`,
 * `peerIceFrame`, `peerReofferFrame`, `peerReadSignal`), every decision of
 * the ladder too (card 0 part `line`: `pairInitiator`, `renegotiateGate`,
 * `renegotiateDelay`, `renegotiateNext`, `renegotiateAfterCleanup`,
 * `buildFresh`, `buildHangNote`, `pauseNote`, `roomPauseNote`, `pcChange`,
 * `channelClose`, `names`; part `restrx`: `reoffer`, `answer`; part
 * `idframe`: `iceHold`). Each build carries a fresh ephemeral key
 * ([PeerKey], its `ek` in the offer or answer).
 *
 * The line key and the introduction (6147h, core `transport::peer` through
 * [PeerIntro]): the answerer derives the line key when the offer comes, the
 * offerer when its answer is taken; the own introduction then goes over the
 * open channel or, before it opens, the room's blind relay (`id_relay`), and
 * again when the channel opens. A peer's introduction is read by the core
 * against the room's peer and its self-certifying key; a key it may teach
 * is learned (`sealKeys` `store`), its capabilities are kept on the link.
 * Olm, and with it the name and the contact, is the next part (6147i).
 *
 * Bytes: what a channel carries beside the introduction goes to the
 * listeners ([listen]) as it came; [send] puts bytes on an open channel. Everything runs on one thread
 * of its own; WebRTC's callbacks hand over to it.
 */
/**
 * The identity payload an introduction carries (`setIdentityPayload` of
 * BackgroundPiece): the id, the STORED name (a rename goes out at the next
 * introduction; an emptied one stands in as the id, which the receiver never
 * shows as a name) and the identity key. Null before sign-in.
 */
fun introIdentity(core: AppCore, identity: DeviceKeys.Identity?): String? {
    identity ?: return null
    val stored = runCatching {
        (JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String)?.let(::JSONObject)
    }.getOrNull()
    val name = stored?.takeIf { it.optString("deviceId") == identity.deviceId }?.optString("displayName").orEmpty()
    val jwk = runCatching { JSONObject(identity.publicKeyJwk) }.getOrNull() ?: return null
    return JSONObject().put("deviceId", identity.deviceId).put("displayName", name.ifEmpty { identity.deviceId }).put("publicKeyJwk", jwk).toString()
}

class PeerLinks(
    context: Context,
    private val core: AppCore,
    private val line: PairLineHost,
    private val rooms: PairRooms,
    private val ice: IceServers,
    /** This device's id (the pair room names it), null before sign-in. */
    private val me: () -> String?,
    /** The identity payload `{deviceId, displayName, publicKeyJwk}` (JSON text), null before sign-in. */
    private val identity: () -> String?,
) {
    /** What a link tells its listeners. */
    sealed interface Note {
        val room: String

        /** The data channel of [room] opened: bytes can go. */
        data class Open(override val room: String) : Note

        /** The data channel of [room] is gone (the line rebuilds it by itself). */
        data class Closed(override val room: String) : Note

        /** Bytes the other side sent on [room]'s channel. */
        class Bytes(override val room: String, val bytes: ByteArray) : Note
    }

    private class Link(val room: String) {
        var pc: PeerConnection? = null
        var channel: DataChannel? = null
        var key: PeerKey? = null
        var intro: PeerIntro? = null
        /** The peer's capabilities from its introduction (JSON text, `readIdCaps` shape). */
        var caps: String? = null
        var gen = 0
        var status = "waiting"
        var handshakeAt: Long? = null
        var step: String? = null
        val pendingIce = ArrayDeque<IceCandidate>()
        var hasRemote = false
        var timer: ScheduledFuture<*>? = null
        var dueAt = 0L
        var attempts = 0.0
        var slow = false
        var refused = false
    }

    private val appContext = context.applicationContext
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-peerlinks").apply { isDaemon = true } }
    private val links = HashMap<String, Link>()
    private val listeners = CopyOnWriteArrayList<(Note) -> Unit>()
    private var stopHearing: (() -> Unit)? = null
    private var factory: PeerConnectionFactory? = null
    private val numbers: JSONObject by lazy { (lineAsk(JSONObject().put("q", "names")) as JSONObject).getJSONObject("renegotiate") }

    /** Hears every note of every link, on the links' thread. Returns the way to stop hearing. */
    fun listen(listener: (Note) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    /** Starts hearing the pair line (with the rooms). */
    fun start() = thread.execute {
        if (stopHearing == null) stopHearing = line.listen { note -> runCatching { thread.execute { heard(note) } } }
    }

    /** Tears every link down (the rooms are left by [PairRooms.stop]). */
    fun stop() = thread.execute {
        stopHearing?.invoke()
        stopHearing = null
        for (l in links.values) {
            cancelRenegotiate(l, true)
            teardown(l)
        }
        links.clear()
    }

    /** Puts [bytes] on [room]'s open channel; false when none is open or the buffer refused. */
    fun send(room: String, bytes: ByteArray): Boolean = runCatching {
        thread.submit<Boolean> {
            val ch = links[room]?.channel?.takeIf { it.state() == DataChannel.State.OPEN } ?: return@submit false
            ch.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), true))
        }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    /** Whether [room]'s data channel is open. */
    fun isOpen(room: String): Boolean = runCatching {
        thread.submit<Boolean> { links[room]?.channel?.state() == DataChannel.State.OPEN }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    // ── the pair line's notes ──────────────────────────────────────────────

    private fun heard(note: PairNote) {
        when (note) {
            is PairNote.Joined -> link(note.room).let { l ->
                l.refused = false
                if (lineAsk(JSONObject().put("q", "toWaiting").put("event", "joined").put("channelOpen", isOpen(l)).put("status", l.status)) == true) l.status = "waiting"
            }
            is PairNote.PeerJoined -> link(note.room).let { l ->
                cancelRenegotiate(l, false)
                l.slow = false
                build(l, initiator = true, offer = null)
            }
            is PairNote.PeerLeft -> links[note.room]?.let { l ->
                log(l, "peer left room still=${rooms.state(l.room)?.peersInRoom}")
                teardown(l)
                l.status = "waiting"
                cancelRenegotiate(l, true)
                if ((rooms.state(l.room)?.peersInRoom ?: 0.0) > 0.0) scheduleRenegotiate(l)
            }
            is PairNote.Refused -> links[note.room]?.let { l ->
                l.refused = true
                cancelRenegotiate(l, true)
                teardown(l)
                l.status = "waiting"
            }
            is PairNote.Rejected -> links[note.room]?.let { l ->
                log(l, "join rejected ${note.reason}")
                cancelRenegotiate(l, true)
                teardown(l)
                l.status = "waiting"
            }
            is PairNote.LineDown -> for (l in links.values) {
                cancelRenegotiate(l, false)
                teardown(l)
                l.status = "disconnected"
            }
            is PairNote.LineOpen -> for (l in links.values) {
                if (lineAsk(JSONObject().put("q", "toWaiting").put("event", "lineOpen").put("channelOpen", isOpen(l)).put("status", l.status)) == true) l.status = "waiting"
            }
            is PairNote.Signal -> signal(link(note.room), note.text)
        }
    }

    /** One frame of the room (`handleSignal`). */
    private fun signal(l: Link, text: String) {
        when (val s = peerReadSignal(text)) {
            is PeerSignal.Refused -> log(l, "signal refused ${s.reason}")
            is PeerSignal.Sdp -> if (s.kind == PeerSdpKind.OFFER) {
                cancelRenegotiate(l, false)
                build(l, initiator = false, offer = s)
            } else {
                answer(l, s)
            }
            is PeerSignal.Reoffer -> {
                val go = rest("reoffer", JSONObject().put("initiator", initiator(l)).put("fresh", buildFresh(l)))
                if (go == true) {
                    cancelRenegotiate(l, false)
                    log(l, "renegotiate (reoffer received)")
                    build(l, initiator = true, offer = null)
                }
            }
            is PeerSignal.Ice -> addOrHoldIce(l, s.candidate)
            is PeerSignal.Relay -> if (s.call) {
                log(l, "call relay held back (calls come with 4481)")
            } else {
                when (val r = introOf(l).relayIn(s.payload)) {
                    is PeerRelayIn.Read -> introduced(l, r.intro)
                    is PeerRelayIn.Held -> log(l, "introduction held (no line key yet)")
                    is PeerRelayIn.Dropped -> log(l, "introduction dropped (four held)")
                    is PeerRelayIn.Unread -> log(l, "introduction unread ${r.reason}")
                }
            }
            is PeerSignal.Other -> Unit
        }
    }

    // ── building a link (`startWebRTC`) ────────────────────────────────────

    private fun build(l: Link, initiator: Boolean, offer: PeerSignal.Sdp?) {
        teardown(l)
        val gen = ++l.gen
        l.handshakeAt = SystemClock.elapsedRealtime()
        l.status = "handshake"
        l.step = if (initiator) "session (offerer)" else "session (answerer)"
        val key = runCatching { PeerKey.fresh() }.getOrElse { log(l, "no ephemeral key ${it::class.simpleName}"); l.status = "waiting"; return }
        l.key = key
        l.step = "ICE servers"
        // The credentials may need the login: fetched off the links' thread.
        Thread({
            val servers = ice.get()
            runCatching { thread.execute { if (l.gen == gen) buildWith(l, gen, initiator, offer, key, servers) } }
        }, "aregoland-ice").apply { isDaemon = true }.start()
    }

    private fun buildWith(l: Link, gen: Int, initiator: Boolean, offer: PeerSignal.Sdp?, key: PeerKey, servers: List<PeerConnection.IceServer>) {
        val config = PeerConnection.RTCConfiguration(servers).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val pc = factory().createPeerConnection(config, observer(l, gen))
        if (pc == null) {
            log(l, "WebRTC not available")
            l.status = "waiting"
            return
        }
        l.pc = pc
        l.hasRemote = false
        if (initiator) {
            bind(l, gen, pc.createDataChannel("chat", DataChannel.Init().apply { ordered = true }))
            l.step = "build offer"
            pc.createOffer(created(l, gen, "createOffer") { desc ->
                pc.setLocalDescription(set(l, gen, "setLocal") {
                    sendRoom(l, peerSdpFrame(PeerSdpKind.OFFER, desc.description, key.publicJwk(), false))
                    l.step = "offer sent, answer open"
                }, desc)
            }, MediaConstraints())
        } else if (offer != null) {
            l.step = "build answer"
            // 379e: the answerer's line key comes with the offer.
            val read = runCatching { introOf(l).keyed(key, offer.ek) }.getOrElse { log(l, "no line key ${it::class.simpleName}"); return }
            read.forEach { introduced(l, it) }
            pc.setRemoteDescription(set(l, gen, "setRemote") {
                l.hasRemote = true
                flushIce(l)
                pc.createAnswer(created(l, gen, "createAnswer") { desc ->
                    pc.setLocalDescription(set(l, gen, "setLocal") {
                        sendRoom(l, peerSdpFrame(PeerSdpKind.ANSWER, desc.description, key.publicJwk(), false))
                        l.step = "answer sent"
                    }, desc)
                }, MediaConstraints())
            }, SessionDescription(SessionDescription.Type.OFFER, offer.sdp))
        }
        armBuildHangWatch(l, gen)
    }

    /** The other side's answer to OUR open offer (the core's `answer` gate). */
    private fun answer(l: Link, s: PeerSignal.Sdp) {
        val pc = l.pc ?: return
        val state = signalingState(pc)
        if (rest("answer", JSONObject().put("state", state)) != true) return
        val gen = l.gen
        pc.setRemoteDescription(set(l, gen, "setRemote") {
            l.hasRemote = true
            l.step = "answer taken"
            flushIce(l)
            // 2912w: the key only once the answer was accepted; 538/550y: then the introduction.
            val key = l.key ?: return@set
            val read = runCatching { introOf(l).keyed(key, s.ek) }.getOrElse { log(l, "no line key ${it::class.simpleName}"); return@set }
            sendIntro(l)
            // 3309: the responder's introduction that came before the key.
            read.forEach { introduced(l, it) }
        }, SessionDescription(SessionDescription.Type.ANSWER, s.sdp))
    }

    /** A candidate of the other side: added, or held until the remote description stands (538, 5399). */
    private fun addOrHoldIce(l: Link, json: String) {
        val c = runCatching { JSONObject(json) }.getOrNull() ?: return
        val candidate = IceCandidate(c.optString("sdpMid", ""), c.optInt("sdpMLineIndex", 0), c.optString("candidate"))
        val pc = l.pc
        if (pc != null && l.hasRemote) {
            pc.addIceCandidate(candidate)
            return
        }
        val drop = (idFrame("iceHold", JSONObject().put("held", l.pendingIce.size)) as? Number)?.toInt() ?: 0
        repeat(drop.coerceAtMost(l.pendingIce.size)) { l.pendingIce.removeFirst() }
        l.pendingIce.addLast(candidate)
    }

    private fun flushIce(l: Link) {
        val pc = l.pc ?: return
        while (l.pendingIce.isNotEmpty()) pc.addIceCandidate(l.pendingIce.removeFirst())
    }

    private fun observer(l: Link, gen: Int) = object : PeerConnection.Observer {
        override fun onIceCandidate(c: IceCandidate) = onThread(l, gen) {
            if (c.serverUrl?.startsWith("turn") == true) log(l, "ICE relay (TURN)")
            val json = JSONObject().put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex)
            sendRoom(l, peerIceFrame(json.toString()))
        }

        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) = onThread(l, gen) {
            val s = state.name.lowercase()
            log(l, "peer state $s")
            when (lineAsk(JSONObject().put("q", "pcChange").put("state", s).put("channelOpen", isOpen(l)))) {
                "connected" -> {
                    cancelRenegotiate(l, true)
                    l.status = "connected"
                }
                "connectedQuiet" -> cancelRenegotiate(l, true)
                "drop" -> {
                    teardown(l)
                    l.status = "waiting"
                    scheduleRenegotiate(l)
                }
            }
        }

        override fun onDataChannel(dc: DataChannel) = onThread(l, gen) { bind(l, gen, dc) }

        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit
    }

    /** The channel of this build (`bindChannel`). */
    private fun bind(l: Link, gen: Int, ch: DataChannel) {
        l.channel = ch
        ch.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previous: Long) = Unit

            override fun onStateChange() {
                val state = runCatching { ch.state() }.getOrNull() ?: return
                onThread(l, gen) {
                    if (state == DataChannel.State.OPEN) {
                        log(l, "data channel open")
                        cancelRenegotiate(l, true)
                        l.status = "connected"
                        // `idAgain` „open": the introduction goes again on the open channel.
                        if (idFrame("idAgain", JSONObject().put("why", "open").put("channelOpen", true).put("session", false)) == true) sendIntro(l)
                        tell(Note.Open(l.room))
                    } else if (state == DataChannel.State.CLOSED) channelClosed(l, ch)
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining()).also { buffer.data.get(it) }
                val text = !buffer.binary
                runCatching { thread.execute { if (l.channel === ch) heardBytes(l, bytes, text) } }
            }
        })
    }

    /** A channel frame: an introduction is read here, everything else goes to the listeners. */
    private fun heardBytes(l: Link, bytes: ByteArray, text: Boolean) {
        if (text) {
            when (val r = introOf(l).channelIn(String(bytes, Charsets.UTF_8))) {
                is PeerChannelIn.Read -> return introduced(l, r.intro)
                is PeerChannelIn.Frame, is PeerChannelIn.Unread -> Unit
            }
        }
        tell(Note.Bytes(l.room, bytes))
    }

    // ── the introduction (6147h) ───────────────────────────────────────────

    private fun introOf(l: Link): PeerIntro = l.intro ?: PeerIntro(l.room, me()).also { l.intro = it }

    /** `sendIdHandshake`: the own introduction over the open channel, else the room's relay. */
    private fun sendIntro(l: Link) {
        val payload = identity() ?: return
        val out = introOf(l).intro(payload, isOpen(l), line.isJoined(l.room)) ?: return
        if (out.relay) {
            sendRoom(l, out.frame)
            log(l, "introduction sent (relay)")
        } else {
            val sent = l.channel?.send(DataChannel.Buffer(ByteBuffer.wrap(out.frame.toByteArray(Charsets.UTF_8)), false)) == true
            log(l, "introduction sent (channel) $sent")
        }
    }

    /** `processIdFrame`: what the core let the peer's introduction change. */
    private fun introduced(l: Link, i: PeerIntroduced) {
        log(l, "introduction read learnKey=${i.learnKey} caps=${i.caps != null} contact=${i.contact}")
        if (i.learnKey) {
            // 374-A: the peer's identity key, proven to be its id's (2943 K MED 2: a withheld name drops the kept one).
            val store = JSONObject().put("op", "store").put("device", i.deviceId).put("jwk", i.publicKeyJwk)
            i.displayName?.let { store.put("name", it) }
            if (i.dropName) store.put("dropName", true)
            runCatching { core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", store).toString()) }
                .onFailure { log(l, "key not learned ${it::class.simpleName}") }
        }
        if (i.caps != null) l.caps = i.caps
    }

    private fun channelClosed(l: Link, ch: DataChannel) {
        log(l, "data channel close")
        when (lineAsk(JSONObject().put("q", "channelClose").put("current", l.channel === ch).put("destroyed", false).put("status", l.status))) {
            "ignore" -> return
            "rebuild" -> {
                l.status = "waiting"
                scheduleRenegotiate(l)
            }
        }
        tell(Note.Closed(l.room))
    }

    // ── the ladder (680, 896, 4185) ────────────────────────────────────────

    private fun scheduleRenegotiate(l: Link) {
        if (l.timer != null) return
        val gate = JSONObject().put("q", "renegotiateGate").put("destroyed", false).put("pending", false).put("refused", l.refused)
            .put("peersInRoom", rooms.state(l.room)?.peersInRoom ?: JSONObject.NULL).put("roomId", l.room).put("me", me() ?: JSONObject.NULL)
        if (lineAsk(gate) != true) return
        val delay = (lineAsk(JSONObject().put("q", "renegotiateDelay").put("attempts", l.attempts).put("slow", l.slow)) as? Number)?.toLong() ?: return
        l.dueAt = SystemClock.elapsedRealtime() + delay
        l.timer = thread.schedule({ renegotiateDue(l) }, delay, TimeUnit.MILLISECONDS)
    }

    private fun renegotiateDue(l: Link) {
        l.timer = null
        if (links[l.room] !== l) return
        val late = lineAsk(JSONObject().put("q", "lateNote").put("lateMs", SystemClock.elapsedRealtime() - l.dueAt)) as? String ?: ""
        if (isOpen(l)) {
            l.attempts = 0.0
            return
        }
        if (buildFresh(l)) {
            scheduleRenegotiate(l)
            return
        }
        val state = rooms.state(l.room)
        val pause = (lineAsk(JSONObject().put("q", "pauseNote").put("lineOpen", line.isOpen()).put("peersInRoom", state?.peersInRoom ?: JSONObject.NULL)) as? String)
            ?: (lineAsk(JSONObject().put("q", "roomPauseNote").put("roomJoined", line.isJoined(l.room)).put("rejection", state?.shut ?: JSONObject.NULL)) as? String)
        if (pause != null) {
            log(l, "renegotiate paused $pause$late")
            return
        }
        l.attempts++
        if (initiator(l)) {
            log(l, "renegotiate (re-offer) try=${l.attempts.toInt()}$late")
            build(l, initiator = true, offer = null)
        } else {
            log(l, "renegotiate (reoffer-request) try=${l.attempts.toInt()}$late")
            sendRoom(l, peerReofferFrame())
        }
        if (lineAsk(JSONObject().put("q", "renegotiateNext").put("attempts", l.attempts).put("slow", l.slow)) == "ladder") scheduleRenegotiate(l) else armCleanup(l)
    }

    private fun armCleanup(l: Link) {
        if (l.timer != null) return
        l.timer = thread.schedule({
            l.timer = null
            if (links[l.room] !== l || isOpen(l)) return@schedule
            teardown(l)
            l.status = "waiting"
            val after = lineAsk(JSONObject().put("q", "renegotiateAfterCleanup").put("attempts", l.attempts).put("slow", l.slow)) as JSONObject
            l.attempts = after.getDouble("attempts")
            l.slow = after.getBoolean("slow")
            scheduleRenegotiate(l)
        }, numbers.getLong("cleanupMs"), TimeUnit.MILLISECONDS)
    }

    private fun cancelRenegotiate(l: Link, reset: Boolean) {
        l.timer?.cancel(false)
        l.timer = null
        if (reset) {
            val fresh = lineAsk(JSONObject().put("q", "renegotiateReset")) as JSONObject
            l.attempts = fresh.getDouble("attempts")
            l.slow = fresh.getBoolean("slow")
        }
    }

    /** 4185: a build that has not opened its channel is looked at once more; still hung → the ladder. */
    private fun armBuildHangWatch(l: Link, gen: Int) {
        thread.schedule({
            if (links[l.room] !== l || l.gen != gen || l.timer != null || l.pc == null) return@schedule
            val hung = lineAsk(
                JSONObject().put("q", "buildHangNote").put("channelState", channelState(l) ?: JSONObject.NULL)
                    .put("pcState", l.pc?.connectionState()?.name?.lowercase() ?: JSONObject.NULL).put("step", l.step ?: JSONObject.NULL),
            ) as? String ?: return@schedule
            log(l, "build hung $hung")
            scheduleRenegotiate(l)
        }, numbers.getLong("buildHangMs"), TimeUnit.MILLISECONDS)
    }

    private fun buildFresh(l: Link): Boolean = lineAsk(
        JSONObject().put("q", "buildFresh")
            .put("ageMs", l.handshakeAt?.let { SystemClock.elapsedRealtime() - it } ?: JSONObject.NULL)
            .put("channelState", channelState(l) ?: JSONObject.NULL)
            .put("status", l.status)
            .put("pcState", l.pc?.connectionState()?.name?.lowercase() ?: JSONObject.NULL),
    ) == true

    private fun initiator(l: Link): Boolean = lineAsk(JSONObject().put("q", "pairInitiator").put("roomId", l.room).put("me", me() ?: JSONObject.NULL)) == true

    // ── helpers ────────────────────────────────────────────────────────────

    private fun link(room: String): Link = links.getOrPut(room) { Link(room) }

    private fun teardown(l: Link) {
        l.gen++
        l.channel?.let { ch ->
            runCatching { ch.unregisterObserver() }
            runCatching { ch.close() }
            runCatching { ch.dispose() }
        }
        l.channel = null
        l.pc?.let { pc ->
            runCatching { pc.close() }
            runCatching { pc.dispose() }
        }
        l.pc = null
        l.key = null
        l.intro?.reset()
        l.hasRemote = false
        l.pendingIce.clear()
        l.handshakeAt = null
        l.step = null
    }

    private fun isOpen(l: Link): Boolean = l.channel?.state() == DataChannel.State.OPEN

    private fun channelState(l: Link): String? = runCatching { l.channel?.state()?.name?.lowercase() }.getOrNull()

    private fun signalingState(pc: PeerConnection): String =
        pc.signalingState().name.lowercase().replace('_', '-')

    private fun sendRoom(l: Link, frame: String) {
        line.send(l.room, frame)
    }

    private fun tell(note: Note) {
        for (listener in listeners) {
            try {
                listener(note)
            } catch (e: Exception) {
                Log.w(TAG, "a listener failed on ${note::class.simpleName}: ${e::class.simpleName}")
            }
        }
    }

    /** A WebRTC callback handed to the links' thread; a stale build's is dropped. */
    private fun onThread(l: Link, gen: Int, work: () -> Unit) {
        runCatching { thread.execute { if (l.gen == gen && links[l.room] === l) work() } }
    }

    /** Creating an offer or answer; the description goes on on the links' thread, a failure lets the ladder take over. */
    private fun created(l: Link, gen: Int, what: String, then: (SessionDescription) -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription) = onThread(l, gen) { then(desc) }
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = onThread(l, gen) { failed(l, what, error) }
        override fun onSetFailure(error: String?) = Unit
    }

    /** Setting a description; what follows goes on on the links' thread, a failure lets the ladder take over. */
    private fun set(l: Link, gen: Int, what: String, then: () -> Unit) = object : SdpObserver {
        override fun onCreateSuccess(desc: SessionDescription) = Unit
        override fun onSetSuccess() = onThread(l, gen) { then() }
        override fun onCreateFailure(error: String?) = Unit
        override fun onSetFailure(error: String?) = onThread(l, gen) { failed(l, what, error) }
    }

    private fun failed(l: Link, what: String, error: String?) {
        log(l, "$what failed ${error.orEmpty().take(120)}")
        teardown(l)
        l.status = "waiting"
        scheduleRenegotiate(l)
    }

    @Synchronized
    private fun factory(): PeerConnectionFactory = factory ?: run {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(appContext).createInitializationOptions())
        PeerConnectionFactory.builder().createPeerConnectionFactory().also { factory = it }
    }

    private fun log(l: Link, text: String) = Log.i(TAG, "${l.room.takeLast(8)} $text")

    /** One question to card 0's part `line`; its answer is JSON text, read once more. */
    private fun lineAsk(question: JSONObject): Any? = JSONArray("[${core.ask(CARD_APP, "line", question) as String}]").get(0)

    /** One question to card 0's part `restrx` (`{q, a: <JSON text>}`). */
    private fun rest(q: String, a: JSONObject): Any? = core.ask(CARD_APP, "restrx", JSONObject().put("q", q).put("a", a.toString()))

    /** One question to card 0's part `idframe` (`{q, a: <JSON text>}`). */
    private fun idFrame(q: String, a: JSONObject): Any? = core.ask(CARD_APP, "idframe", JSONObject().put("q", q).put("a", a.toString()))

    private companion object {
        const val TAG = "PeerLinks"

        /** How long a caller waits for the links' thread to put bytes on a channel. */
        const val SEND_WAIT_MS = 2_000L
    }
}
