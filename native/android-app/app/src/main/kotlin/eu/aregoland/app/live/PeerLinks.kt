package eu.aregoland.app.live

import android.content.Context
import android.os.SystemClock
import android.util.Log
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import eu.aregoland.core.PairNote
import eu.aregoland.core.PairSend
import eu.aregoland.core.PeerAgain
import eu.aregoland.core.PeerGot
import eu.aregoland.core.PeerIntro
import eu.aregoland.core.PeerIntroAsk
import eu.aregoland.core.PeerTaken
import eu.aregoland.core.PeerKey
import eu.aregoland.core.PeerPacket
import eu.aregoland.core.PeerSent
import eu.aregoland.core.PeerWire
import eu.aregoland.core.PeerSdpKind
import eu.aregoland.core.PeerSignal
import eu.aregoland.core.peerIceFrame
import eu.aregoland.core.peerReadSignal
import eu.aregoland.core.peerReofferFrame
import eu.aregoland.core.peerSdpFrame
import org.json.JSONArray
import org.json.JSONObject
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
 * The line key, the introduction and Olm (6147h, 6147az; core
 * `transport::peer` through [PeerIntro], one per link, over the profile's
 * [eu.aregoland.core.PeerOlm]): the answerer derives the line key when the
 * offer comes, the offerer when its answer is taken; the own introduction
 * (with the signed live bundle, [LineSelf]) then goes over the open channel
 * or, before it opens, the room's blind relay (`id_relay`), and again when
 * the channel opens. Every frame that comes — relay or channel, text or
 * binary — is taken by the core: an introduction is judged against the room's
 * peer and its self-certifying key, its checked bundle moves the line to
 * Olm, an Olm frame opens under the care rules; the core says when the
 * introduction goes again (on Olm, with the name as `nameVisible` allows, or
 * over ECDH to a peer stuck outside Olm).
 *
 * Sending (6147j; core `transport::peer::send` through [PeerIntro.send]):
 * [sendPacket] runs the send way's row of card 0 part `sendtable` — the
 * same table as the web (Vision rule 146) — seals it (the compact Olm frame
 * or the old text) and puts it on the channel; without the line a content
 * row waits in the link's box and goes when the channel opens or the line
 * converges on Olm ([flushOut]). A text that arms its receipt and hears none
 * in time goes back into the box, and the listeners hear [Note.Late];
 * [acked] takes the receipt (part 6147k reads it).
 *
 * Frames: every other opened frame goes to the listeners ([listen]) as
 * [Note.Frame]; [send] puts bytes on an open channel. Everything runs on one thread
 * of its own; WebRTC's callbacks hand over to it.
 */
class PeerLinks(
    context: Context,
    private val core: AppCore,
    private val line: PairLineHost,
    private val rooms: PairRooms,
    private val ice: IceServers,
    /** This side: its id, identity payload, bundle, name rule and what an introduction changes. */
    private val self: LineSelf,
) {
    /** What a link tells its listeners. */
    sealed interface Note {
        val room: String

        /** The data channel of [room] opened: bytes can go. */
        data class Open(override val room: String) : Note

        /** The data channel of [room] is gone (the line rebuilds it by itself). */
        data class Closed(override val room: String) : Note

        /** A frame the other side sent on [room]'s line, opened: its app type (null = untagged chat) and text. */
        data class Frame(override val room: String, val appType: String?, val text: String) : Note

        /** [room]'s line converged on Olm or the peer started over: what is unacknowledged goes again. */
        data class Flush(override val room: String) : Note

        /** No receipt in time for these ids on [room]: they wait in the box again (set their sign back, wake the peer). */
        data class Late(override val room: String, val ids: List<String>) : Note

        /** A held streamed send's head went at a flush (6147fa): its chunks follow ([LineFileOut]). */
        data class Head(override val room: String, val way: String, val msgId: String) : Note
    }

    private class Link(val room: String) {
        var pc: PeerConnection? = null
        var channel: DataChannel? = null
        /** The channel whose open work ran ([opened]), so a late open change does not run it twice. */
        var openedChannel: DataChannel? = null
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
        /** The timer of the next late receipt (6147j). */
        var lateTimer: ScheduledFuture<*>? = null
        /** 6491r: the grace timer of a `disconnected` pc (the core's `disconnectGraceMs`). */
        var holdTimer: ScheduledFuture<*>? = null
    }

    private val appContext = context.applicationContext
    @Volatile private var linksThread: Thread? = null
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "aregoland-peerlinks").apply { isDaemon = true; linksThread = this } }
    private val links = HashMap<String, Link>()
    private val listeners = CopyOnWriteArrayList<(Note) -> Unit>()
    private var stopHearing: (() -> Unit)? = null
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
            l.lateTimer?.cancel(false)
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

    /**
     * One plain packet on [room]'s line (6147j): the send way's row decides —
     * sealed and on the channel, held for the line, or nothing.
     */
    fun sendPacket(room: String, packet: PeerPacket): PeerSent {
        val work = {
            val l = link(room)
            val sent = introOf(l).send(packet, isOpen(l), blocked(l), now())
            put(l, packet.way, sent)
            armLate(l)
            sent
        }
        // A listener (the inbox's receipt) already runs on the links' thread.
        if (Thread.currentThread() === linksThread) return runCatching(work).getOrElse { PeerSent.Dropped("send failed") }
        return runCatching { thread.submit(java.util.concurrent.Callable { work() }).get(SEND_WAIT_MS, TimeUnit.MILLISECONDS) }.getOrElse { PeerSent.Dropped("links busy") }
    }

    // ── streamed sends (6147fa) ──────────────────────────────────────────

    /** Runs [work] on the links' thread (at once when already there); [fallback] when it cannot. */
    private fun <T> onLinks(fallback: T, work: () -> T): T {
        if (Thread.currentThread() === linksThread) return runCatching(work).getOrElse { fallback }
        return runCatching { thread.submit(java.util.concurrent.Callable { work() }).get(SEND_WAIT_MS, TimeUnit.MILLISECONDS) }.getOrElse { fallback }
    }

    /** A further piece of a streamed send on [room] (a file's chunk): sealed under [way]'s tag and on the channel. */
    fun sendMore(room: String, way: String, body: String): Boolean = onLinks(false) {
        val l = links[room] ?: return@onLinks false
        if (!isOpen(l)) return@onLinks false
        val wire = l.intro?.sealMore(way, body, now()) ?: return@onLinks false
        putWire(l, wire)
    }

    /** The bytes waiting on [room]'s channel; null without an open one. */
    fun buffered(room: String): Long? = onLinks(null) {
        links[room]?.channel?.takeIf { it.state() == DataChannel.State.OPEN }?.bufferedAmount()
    }

    /** The chunks of a streamed send went: its receipt timer as the row says ([rest]: chunks were left to send). */
    fun armFile(room: String, packet: PeerPacket, rest: Boolean) = onLinks(Unit) {
        val l = links[room] ?: return@onLinks
        val delivery = l.caps?.let { runCatching { JSONObject(it).optBoolean("deliveryCapable") }.getOrNull() } == true
        l.intro?.armFile(packet, delivery, rest, now())
        armLate(l)
    }

    /** 2943 (I MED 4): the receiver refused this send for good — it never goes again. */
    fun refuseSend(room: String, msgId: String) = onLinks(Unit) {
        links[room]?.intro?.refuseSend(msgId)
        Unit
    }

    /** The peer's receipt (`msg_ack`) for [ids] on [room]: they no longer wait. */
    fun acked(room: String, ids: List<String>) = thread.execute {
        val l = links[room] ?: return@execute
        l.intro?.acked(ids)
        armLate(l)
    }

    /**
     * `peerSupportsPlanAck`: whether the peer on [room] said in its
     * introduction that it sends receipts for plan packets
     * (`planAckCapable`) — then a parked calendar or task packet waits for its
     * receipt. False without a line or an introduction.
     */
    fun planAck(room: String): Boolean = claims(room, "planAckCapable")

    /** `peerSupportsAttachmentAck`: the same for a photo of a task (`attachmentAckCapable`, 2950q). */
    fun photoAck(room: String): Boolean = claims(room, "attachmentAckCapable")

    /** `peerMayAcknowledgeFile` (3993): a peer not introduced yet on this line counts as one that receipts files. */
    fun fileAck(room: String): Boolean = onLinks(true) {
        links[room]?.caps?.let { runCatching { JSONObject(it).optBoolean("deliveryCapable") }.getOrNull() } != false
    }

    /** `peerSupportsShoppingAck`: the same for the household's shopping list (`shoppingAckCapable`, 4350c). */
    fun shoppingAck(room: String): Boolean = claims(room, "shoppingAckCapable")

    /** The room of somebody who may be no contact is joined before a send (`manager.connect`, 4478au). */
    fun reach(room: String) = rooms.reach(room)

    /** `peerSupportsRoomTaskAck`: the same for a house's task (`roomTaskAckCapable`, 4350b). */
    fun roomTaskAck(room: String): Boolean = claims(room, "roomTaskAckCapable")

    private fun claims(room: String, capability: String): Boolean = onLinks(false) {
        links[room]?.caps?.let { runCatching { JSONObject(it).optBoolean(capability) }.getOrNull() } == true
    }

    /** Whether [room]'s line stands and is proven (on Olm) — what a `closed` way waits for. */
    fun isProven(room: String): Boolean = onLinks(false) { links[room]?.let { isOpen(it) && introOf(it).onOlm() } == true }

    /**
     * 4477vh: the head of a streamed send whose sender keeps its own queue —
     * only when the proven line stands now, so none is ever held here without
     * its pieces; the pieces follow by [sendMore].
     */
    fun sendHead(room: String, packet: PeerPacket): Boolean = onLinks(false) { isProven(room) && sendPacket(room, packet) is PeerSent.Went }

    /** Whether [room]'s data channel is open. */
    fun isOpen(room: String): Boolean = runCatching {
        thread.submit<Boolean> { links[room]?.channel?.state() == DataChannel.State.OPEN }.get(SEND_WAIT_MS, TimeUnit.MILLISECONDS)
    }.getOrDefault(false)

    /** The rooms whose line stands and is proven: who hears a change at once. */
    fun provenRooms(): List<String> = onLinks(emptyList()) { links.values.filter { isOpen(it) && introOf(it).onOlm() }.map { it.room } }

    // ── the pair line's notes ──────────────────────────────────────────────

    private fun heard(note: PairNote) {
        // 6147df: the inbox rooms (`inbox:<device>`) carry Nest mail, not a pair line — no link there.
        val room = when (note) {
            is PairNote.Joined -> note.room
            is PairNote.PeerJoined -> note.room
            is PairNote.PeerLeft -> note.room
            is PairNote.Refused -> note.room
            is PairNote.Rejected -> note.room
            is PairNote.Signal -> note.room
            else -> null
        }
        if (room?.startsWith(NestMailRoute.INBOX) == true || room?.startsWith(MeshLinks.NEST_LINE_PREFIX) == true || room?.startsWith(MeshLinks.OWN_NEST_PREFIX) == true || room?.startsWith(MeshLinks.OWN_DEVICE_PREFIX) == true) return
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
                taken(l, introOf(l).relayIn(s.payload, now()))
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
        log(l, "build ${if (initiator) "offerer" else "answerer"} gen=$gen")
        val key = runCatching { PeerKey.fresh() }.getOrElse { log(l, "no ephemeral key ${it::class.simpleName}"); l.status = "waiting"; return }
        l.key = key
        l.step = "ICE servers"
        // The credentials may need the login: fetched off the links' thread.
        Thread({
            val asked = SystemClock.elapsedRealtime()
            val servers = ice.get()
            // 6147hl: how many servers came and how long the fetch took — a slow fetch outlived by a newer build reads here.
            log(l, "ICE servers ${servers.size} (${SystemClock.elapsedRealtime() - asked} ms) gen=$gen")
            runCatching {
                thread.execute {
                    if (l.gen != gen) {
                        log(l, "build gen=$gen skipped: newer gen=${l.gen}")
                        return@execute
                    }
                    // 6147hl: the executor swallows a throw — a build that fails must say so.
                    try {
                        buildWith(l, gen, initiator, offer, key, servers)
                    } catch (t: Throwable) {
                        log(l, "build failed ${t::class.simpleName}: ${t.message.orEmpty().take(120)}")
                        l.status = "waiting"
                    }
                }
            }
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
                    sendRoom(l, peerSdpFrame(PeerSdpKind.OFFER, desc.description, key.publicJwk(), false), "offer")
                    l.step = "offer sent, answer open"
                }, desc)
            }, MediaConstraints())
        } else if (offer != null) {
            l.step = "build answer"
            // 379e: the answerer's line key comes with the offer.
            val read = runCatching { introOf(l).keyed(key, offer.ek, now()) }.getOrElse { log(l, "no line key ${it::class.simpleName}"); return }
            read.forEach { taken(l, it) }
            pc.setRemoteDescription(set(l, gen, "setRemote") {
                l.hasRemote = true
                flushIce(l)
                pc.createAnswer(created(l, gen, "createAnswer") { desc ->
                    pc.setLocalDescription(set(l, gen, "setLocal") {
                        sendRoom(l, peerSdpFrame(PeerSdpKind.ANSWER, desc.description, key.publicJwk(), false), "answer")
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
            val read = runCatching { introOf(l).keyed(key, s.ek, now()) }.getOrElse { log(l, "no line key ${it::class.simpleName}"); return@set }
            sendIntro(l)
            // 3309: the responder's introduction that came before the key.
            read.forEach { taken(l, it) }
        }, SessionDescription(SessionDescription.Type.ANSWER, s.sdp))
    }

    /** A candidate of the other side: added, or held until the remote description stands (538, 5399). */
    private fun addOrHoldIce(l: Link, json: String) {
        val c = runCatching { JSONObject(json) }.getOrNull() ?: return
        val candidate = IceCandidate(c.optString("sdpMid", ""), c.optInt("sdpMLineIndex", 0), c.optString("candidate"))
        val pc = l.pc
        if (pc != null && l.hasRemote) {
            log(l, "ICE candidate in: added ${candidateType(candidate.sdp)}")
            pc.addIceCandidate(candidate)
            return
        }
        log(l, "ICE candidate in: held ${candidateType(candidate.sdp)} (no remote description yet)")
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
            sendRoom(l, peerIceFrame(json.toString()), "ICE candidate out ${candidateType(c.sdp)}")
        }

        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) = onThread(l, gen) {
            val s = state.name.lowercase()
            log(l, "peer state $s")
            val change = lineAsk(JSONObject().put("q", "pcChange").put("state", s).put("channelOpen", isOpen(l)))
            // 6491r: `disconnected` is held for the core's grace; other states end the hold.
            if (change != "hold") clearHold(l)
            when (change) {
                "connected" -> {
                    cancelRenegotiate(l, true)
                    l.status = "connected"
                }
                "connectedQuiet" -> cancelRenegotiate(l, true)
                "hold" -> if (l.holdTimer == null) {
                    l.holdTimer = thread.schedule({
                        l.holdTimer = null
                        if (links[l.room] !== l || l.gen != gen) return@schedule
                        val now = l.pc?.connectionState()?.name?.lowercase()
                        if (now != "disconnected" && now != "failed") return@schedule
                        log(l, "peer state held too long $now")
                        teardown(l)
                        l.status = "waiting"
                        scheduleRenegotiate(l)
                    }, numbers.getLong("disconnectGraceMs"), TimeUnit.MILLISECONDS)
                }
                "drop" -> {
                    teardown(l)
                    l.status = "waiting"
                    scheduleRenegotiate(l)
                }
            }
        }

        override fun onDataChannel(dc: DataChannel) = onThread(l, gen) { bind(l, gen, dc) }

        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        // 6147hl: ICE in logcat — gathering and checking, so a link that never connects names where it stopped.
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = onThread(l, gen) { log(l, "ICE state ${state.name.lowercase()}") }
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = onThread(l, gen) { log(l, "ICE gathering ${state.name.lowercase()}") }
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
                    if (state == DataChannel.State.OPEN) opened(l, ch)
                    else if (state == DataChannel.State.CLOSED) channelClosed(l, ch)
                }
            }

            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining()).also { buffer.data.get(it) }
                val text = !buffer.binary
                runCatching {
                    thread.execute {
                        // 6147ib: every channel frame in logcat (size and kind only), and one of a channel no longer ours.
                        if (l.channel === ch) {
                            log(l, "channel frame in ${bytes.size} B ${if (text) "text" else "binary"}")
                            heardBytes(l, bytes, text)
                        } else log(l, "channel frame in on an old channel: dropped")
                    }
                }
            }
        })
        // 6147ib: the answerer's channel can already stand OPEN when onDataChannel reaches this thread —
        // its open change then came before the observer and never fires; the open work runs here instead.
        val now = runCatching { ch.state() }.getOrNull()
        log(l, "data channel bound ${now?.name?.lowercase()}")
        if (now == DataChannel.State.OPEN) opened(l, ch)
    }

    /** The channel of [l] stands open: the line's work for it, once per channel. */
    private fun opened(l: Link, ch: DataChannel) {
        if (l.channel !== ch || l.openedChannel === ch) return
        l.openedChannel = ch
        log(l, "data channel open")
        cancelRenegotiate(l, true)
        l.status = "connected"
        // `idAgain` „open": the introduction goes again on the open channel.
        if (idFrame("idAgain", JSONObject().put("why", "open").put("channelOpen", true).put("session", introOf(l).onOlm())) == true) sendIntro(l)
        flushOut(l)
        tell(Note.Open(l.room))
    }

    /** A channel frame, taken by the core. */
    private fun heardBytes(l: Link, bytes: ByteArray, text: Boolean) {
        val t = if (text) introOf(l).channelText(String(bytes, Charsets.UTF_8), now()) else introOf(l).channelBinary(bytes, now())
        taken(l, t)
    }

    // ── the introduction and Olm (6147h, 6147az) ───────────────────────────

    private fun introOf(l: Link): PeerIntro = l.intro ?: PeerIntro(l.room, self.me(), self.olm).also { l.intro = it }

    /** `sendIdHandshake`: the own introduction over the open channel, else the room's relay. */
    private fun sendIntro(l: Link, viaEcdh: Boolean = false) {
        val identity = self.identity() ?: return
        val intro = introOf(l)
        val nameVisible = if (intro.asksName(viaEcdh)) self.nameVisible(peerOf(l)) else true
        val ask = PeerIntroAsk(identity, self.bundle(), nameVisible, viaEcdh, isOpen(l), line.isJoined(l.room))
        val out = intro.intro(ask, now()) ?: return
        val on = if (intro.onOlm() && !viaEcdh) "olm" else "ecdh"
        if (out.relay) {
            sendRoom(l, out.frame)
            log(l, "introduction sent (relay, $on)")
        } else {
            val sent = l.channel?.send(DataChannel.Buffer(ByteBuffer.wrap(out.frame.toByteArray(Charsets.UTF_8)), false)) == true
            log(l, "introduction sent (channel, $on) $sent")
        }
    }

    /** What a frame brought, and what follows from it (the core's verdict). */
    private fun taken(l: Link, t: PeerTaken) {
        t.log?.let { log(l, it) }
        when (val got = t.got) {
            is PeerGot.Intro -> {
                log(l, self.introduced(got.intro))
                if (got.intro.caps != null) l.caps = got.intro.caps
            }
            is PeerGot.Frame -> {
                // 6147if: the core names the untagged chat envelope `sig` (`p2p_receive` `opened_packed` /
                // `opened_olm_text`, the web's `innerMsg.t === 'sig'`); on this line that is the plain
                // chat text, which the readers after it know as no app type.
                val appType = got.appType?.takeUnless { it == "sig" }
                log(l, "frame opened: ${appType ?: "chat"} ${got.text.length} chars")
                tell(Note.Frame(l.room, appType, got.text))
            }
            is PeerGot.Held -> log(l, "introduction held (no line key yet)")
            is PeerGot.Dropped -> log(l, "introduction dropped (four held)")
            is PeerGot.Twin -> Unit
            is PeerGot.Unread -> log(l, "frame unread ${got.reason}")
        }
        when (t.again) {
            PeerAgain.LINE -> sendIntro(l)
            PeerAgain.ECDH -> sendIntro(l, viaEcdh = true)
            PeerAgain.NO -> Unit
        }
        // 3207: the name the line still owes, once Olm stands.
        if (t.again != PeerAgain.LINE && introOf(l).nameDue()) sendIntro(l)
        if (t.flush) {
            flushOut(l)
            tell(Note.Flush(l.room))
        }
    }

    // ── sending (6147j) ────────────────────────────────────────────────────

    /** A sealed packet onto the channel; a held or refused one only into the trail. */
    private fun put(l: Link, way: String, sent: PeerSent) {
        when (sent) {
            is PeerSent.Went -> if (!putWire(l, sent.wire)) log(l, "$way: channel refused the frame")
            is PeerSent.Held -> log(l, "$way held (${sent.why})")
            is PeerSent.Dropped -> log(l, "$way not sent (${sent.why})")
        }
    }

    /** A sealed frame onto [l]'s channel; false when it did not take it. */
    private fun putWire(l: Link, wire: PeerWire): Boolean {
        val ch = l.channel
        return when (wire) {
            is PeerWire.Binary -> ch?.send(DataChannel.Buffer(ByteBuffer.wrap(wire.bytes), true))
            is PeerWire.Text -> ch?.send(DataChannel.Buffer(ByteBuffer.wrap(wire.text.toByteArray(Charsets.UTF_8)), false))
        } == true
    }

    /** The line stands (anew): what waited in the box goes now. */
    private fun flushOut(l: Link) {
        val intro = l.intro ?: return
        if (intro.heldOut() == 0u) return
        val out = intro.flush(isOpen(l), blocked(l), now())
        for (f in out) {
            put(l, f.way, f.sent)
            if (f.way in STREAMED && f.sent is PeerSent.Went) f.msgId?.let { tell(Note.Head(l.room, f.way, it)) }
        }
        if (out.isNotEmpty()) log(l, "flushed ${out.size}, still held ${intro.heldOut()}")
        armLate(l)
    }

    /** The timer of the next receipt due (448ag). */
    private fun armLate(l: Link) {
        l.lateTimer?.cancel(false)
        l.lateTimer = null
        val at = l.intro?.nextLate() ?: return
        val delay = (at - now()).toLong().coerceAtLeast(0L)
        l.lateTimer = thread.schedule({
            l.lateTimer = null
            val ids = l.intro?.late(now()).orEmpty()
            if (ids.isNotEmpty()) {
                log(l, "receipt late for ${ids.size}, held again")
                tell(Note.Late(l.room, ids))
            }
            armLate(l)
        }, delay, TimeUnit.MILLISECONDS)
    }

    /** I blocked the peer (card 4 `blocked` `has`). */
    private fun blocked(l: Link): Boolean {
        val peer = peerOf(l) ?: return false
        return runCatching { core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", peer)) == true }.getOrDefault(false)
    }

    private fun peerOf(l: Link): String? {
        val me = self.me() ?: return null
        val parts = l.room.split(':')
        if (parts.size != 2) return null
        return when (me) {
            parts[0] -> parts[1].ifEmpty { null }
            parts[1] -> parts[0].ifEmpty { null }
            else -> null
        }
    }

    private fun now(): Double = System.currentTimeMillis().toDouble()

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
            .put("peersInRoom", rooms.state(l.room)?.peersInRoom ?: JSONObject.NULL).put("roomId", l.room).put("me", self.me() ?: JSONObject.NULL)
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

    private fun initiator(l: Link): Boolean = lineAsk(JSONObject().put("q", "pairInitiator").put("roomId", l.room).put("me", self.me() ?: JSONObject.NULL)) == true

    // ── helpers ────────────────────────────────────────────────────────────

    private fun link(room: String): Link = links.getOrPut(room) { Link(room) }

    /** 6491r: a held `disconnected` link's timer goes. */
    private fun clearHold(l: Link) {
        l.holdTimer?.cancel(false)
        l.holdTimer = null
    }

    private fun teardown(l: Link) {
        clearHold(l)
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

    private fun sendRoom(l: Link, frame: String, what: String? = null) {
        val sent = line.send(l.room, frame)
        // 6147hl: what went to the room, and a frame the line did not take.
        if (what != null) log(l, "$what ${sent.name.lowercase()}") else if (sent != PairSend.SENT) log(l, "room frame ${sent.name.lowercase()}")
    }

    /** The candidate's `typ` (host, srflx, relay, prflx) — never its address. */
    private fun candidateType(sdp: String): String {
        return Regex(" typ ([a-z]+)").find(sdp)?.groupValues?.get(1) ?: "?"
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
        runCatching {
            thread.execute {
                if (l.gen == gen && links[l.room] === l) {
                    // 6147hl: the executor swallows a throw; a callback that fails says so.
                    try { work() } catch (t: Throwable) { log(l, "callback failed ${t::class.simpleName}: ${t.message.orEmpty().take(120)}") }
                }
            }
        }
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

    private fun factory(): PeerConnectionFactory = RtcFactory.get(appContext)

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
        /** The send ways that stream: their head is the packet, their chunks follow ([LineFileOut]). */
        val STREAMED = setOf("sendFile")
    }
}
