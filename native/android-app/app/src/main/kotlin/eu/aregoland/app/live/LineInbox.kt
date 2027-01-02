package eu.aregoland.app.live

import android.util.Base64
import android.util.Log
import eu.aregoland.app.account.CoGuardians
import eu.aregoland.app.account.GuardianRelay
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_HOUSE
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.house.houseText
import eu.aregoland.app.people.ContactBlock
import eu.aregoland.app.people.CHAT_HISTORY
import eu.aregoland.app.people.ChatRemovals
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.heldIds
import eu.aregoland.app.people.saveChatHistory
import eu.aregoland.app.people.personInputs
import eu.aregoland.core.AppCore
import eu.aregoland.core.PeerPacket
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What comes in on the native line (card 0 App Module.md 0.135, „Receiving
 * over the line"; cover 6147, part 6147k) — the web's `handleFrame` for the
 * 1:1 text and the receipts, with `onMessage` and `onDeliveryAck` of
 * `use-p2p-handlers.ts`. Every decision is the core's: the sender gate (card 0
 * part `rxgate`, with card 4's blocked list and its unknown-sender gate), what
 * an untagged frame is (`chatrx` `fallback`), the inbound receipt (`rxin`
 * `msgAck`), the outbound one (`rxack` `plan`, `route`, `ackBody`, and
 * `strangerIds` for a dropped stranger), the child lock's route (card 0 part
 * `names` `childLock`), the place and time of a message (card 4 part `time`
 * `place`), the history (`history` `save`, mirrored on) and the chat row
 * (`chats` `save`, `update`, `unread`).
 *
 * A text is acknowledged only once it STANDS in the history (1844/2013); a
 * twin is acknowledged from the history. A stranger's message to a child
 * account goes nowhere on this device and is acknowledged all the same (P9);
 * it waits sealed in the guardians' queue ([GuardianRelay], 4477cr; the send
 * is 4477cs). The typed frames go by the core's
 * readers (6147bk): the packet table (no handler on native yet: receipt
 * withheld), the 1:1 edit, delete and clear signals, the rest frames
 * (6147bz: delivery state; moments not on native), the have ask (6147ca),
 * the device roster ([LineRoster], 6147ci), the shared profile
 * ([LineProfile], 6147cb); an inline file goes into the media store
 * ([LineMedia], 6147dn), and so does a buffered chunked one (6147es)
 * and a streamed one ([LineStreamRx], 6147et); a shared task's photos go
 * where the tasks look for them ([PhotoInbox], 4477vh); house welcomes (4478) and groups
 * (6147bm) wait for their parts and are only named in the trail.
 */
class LineInbox(
    private val core: AppCore,
    private val self: LineSelf,
    private val links: PeerLinks,
    /** The queue a receipt clears (6147bg). */
    private val outbox: LineOutbox? = null,
    /** The guardians' queue a stranger's request to a child account goes to (4477cr); the app shares it with the send (4477dx). */
    private val relay: GuardianRelay = GuardianRelay(core) { self.me() },
    /** 4477nw: the packet table's handlers on native (the calendar's, the shared tasks'). */
    private val takers: List<PacketTaker> = emptyList(),
    /**
     * 4477go: the list row's word for a medium (the web's `previewFor`):
     * `image` → „Bild“, `audio` → „Sprachnachricht“, `file` → the fallback
     * file name; read from the language files at the moment of filing.
     */
    private val mediaWord: (String) -> String? = { null },
) {
    private val own = OwnFacts(core)
    private val names = NameFacts(core)
    private val block = ContactBlock(core)
    private val coGuardians = CoGuardians(core)
    private val roster = LineRoster(core)
    private val removals = ChatRemovals(core, mediaWord)
    private val profile = LineProfile(core, removals)
    private val files = LineMedia(core)
    private val stream = LineStreamRx(core, links,
        file = { room, m, id -> self.me()?.let { me -> file(room, me, m, id, JSONObject(), media = m) } },
        has = { room, id -> has(room, id) },
        log = { room, text -> log(room, text) })
    /** 4477vh: the photos of shared tasks. */
    private val photos = PhotoInbox(core,
        log = { room, text -> log(room, text) },
        receipt = { room, ob, filed -> receipt(room, listOf(ob), filed, null, "door-ack") })
    private var stopHearing: (() -> Unit)? = null

    /** Starts hearing the links' frames (on the links' thread). */
    fun start() {
        if (stopHearing != null) return
        stopHearing = links.listen { note ->
            when (note) {
                is PeerLinks.Note.Frame -> runCatching { take(note.room, note.appType, note.text) }
                    .onFailure { log(note.room, "frame not taken: ${it::class.simpleName}") }
                is PeerLinks.Note.Late -> runCatching { status(note.room, note.ids, "pending") }
                else -> Unit
            }
        }
    }

    fun stop() {
        stopHearing?.invoke()
        stopHearing = null
    }

    // ── a mail taken from my Nest (6147fr) ─────────────────────────────────

    /** The receipt verdicts of the frames [fromNest] runs on this thread (`plan` `nest`). */
    private val nestVerdicts = ThreadLocal<MutableList<Boolean>?>()

    /**
     * One mail taken from my own Nest (`OwnNestMail`): the frames the core
     * reads from its tag and payload (card 0 part `nestin` `mail`) run through
     * the same readers as a line frame, in their order. Filed when every frame
     * gave a receipt verdict that lets the Nest drop it (`nestin` `filed`);
     * a room that is no pair room of mine files nothing. Who may write there is
     * the sender gate's, as on the line: a fellow member of a house (4478au)
     * has no chat row and still hands its tasks. Call off the main thread.
     */
    fun fromNest(room: String, tag: String, payload: String): Boolean {
        if (self.me()?.let { peerOf(room, it) } == null) return nestNo("no-contact", tag)
        val taken = appText("nestin", "mail", JSONObject().put("tag", tag).put("payload", payload)) as? JSONObject
        if (taken?.optBoolean("take") != true) return nestNo("kind", tag)
        val frames = JSONArray(taken.getString("frames"))
        val verdicts = mutableListOf<Boolean>()
        nestVerdicts.set(verdicts)
        try {
            for (i in 0 until frames.length()) {
                val f = frames.getJSONObject(i)
                take(room, wireTagOf(f.getString("tag")), f.getString("payload"))
            }
        } finally {
            nestVerdicts.set(null)
        }
        val filed = appText("nestin", "filed", JSONObject().put("verdicts", JSONArray(verdicts))) == true
        return filed || nestNo(if (verdicts.isEmpty()) "no-answer" else "handler", tag)
    }

    /**
     * 6147ft: a mail with a body taken from my own Nest (`ingestFromNestBody`):
     * `form` = `{first, chunks:{tag, base, cut, unit}, body}`; card 0 `nestin`
     * `body` checks it and names the cut count. The first frame, then one chunk
     * frame per cut (`{...base, idx, data}`, `data` base64 or text), each read
     * from the body by [read] (offset, length) — never the whole body in memory
     * — run through the same readers as a line frame. Filed as [fromNest].
     * Call off the main thread.
     */
    fun fromNestBody(room: String, form: JSONObject, size: Long, read: (Long, Int) -> ByteArray?): Boolean {
        if (self.me()?.let { peerOf(room, it) } == null) return nestNo("no-contact", "nest:body")
        val plan = appText("nestin", "body", JSONObject().put("form", form).put("size", size)) as? JSONObject
        if (plan?.optBoolean("take") != true) return nestNo("kind", "nest:body")
        val first = form.getJSONObject("first")
        val chunks = form.getJSONObject("chunks")
        val total = plan.getLong("total")
        val unit = plan.getLong("unit")
        val b64 = plan.optString("cut") == "b64"
        val chunkTag = wireTagOf(chunks.getString("tag"))
        val verdicts = mutableListOf<Boolean>()
        nestVerdicts.set(verdicts)
        try {
            take(room, wireTagOf(first.getString("tag")), first.getString("payload"))
            for (i in 0 until total) {
                val from = i * unit
                val bytes = read(from, minOf(unit, size - from).toInt()) ?: return nestNo("body-read", "nest:body")
                val data = if (b64) Base64.encodeToString(bytes, Base64.NO_WRAP) else String(bytes, Charsets.UTF_8)
                val payload = JSONObject(chunks.getJSONObject("base").toString()).put("idx", i).put("data", data)
                take(room, chunkTag, payload.toString())
            }
        } finally {
            nestVerdicts.set(null)
        }
        val filed = appText("nestin", "filed", JSONObject().put("verdicts", JSONArray(verdicts))) == true
        return filed || nestNo(if (verdicts.isEmpty()) "no-answer" else "handler", "nest:body")
    }

    private fun nestNo(why: String, tag: String): Boolean {
        Log.i(TAG, "nest ingest not filed: $why tag=${tag.take(40)}")
        return false
    }

    // ── one frame ──────────────────────────────────────────────────────────

    private fun take(room: String, appType: String?, text: String) {
        // 6147ib: each exit of a frame that is not filed says so in logcat (tag LineInbox).
        val me = self.me() ?: run { log(room, "frame ${appType ?: "chat"} not taken: no own identity"); return }
        val verdict = sender(room, me)
        if (verdict == "blocked") run { log(room, "frame ${appType ?: "chat"} not taken: sender blocked"); return }
        when (val g = gate("frame", JSONObject().put("verdict", verdict).put("t", appType ?: JSONObject.NULL).put("text", text))) {
            "drop" -> run { log(room, "frame ${appType ?: "chat"} dropped by the gate (sender $verdict)"); return }
            "ack", "ackRing" -> {
                log(room, "frame ${appType ?: "chat"} from a stranger: $g only")
                ackStranger(room, text)
                return
            }
        }
        // 7097: a second copy (relay mailbox, Nest) of a packet turned away for good stays out, whatever the switch says now.
        if (verdict == "pass" && turnedAwayBefore(room, text)) {
            log(room, "frame ${appType ?: "chat"} was turned away before: acknowledged, dropped")
            ackStranger(room, text)
            return
        }
        when (appType) {
            null -> untagged(room, me, text)
            "msg_ack" -> {
                val r = rxin("msgAck", text) as? JSONObject ?: return
                val ids = strings(JSONArray(r.getString("ids")))
                links.acked(room, ids)
                outbox?.acked(room, ids)
                status(room, ids, "delivered")
            }
            else -> typed(room, appType, text)
        }
    }

    // ── the typed frames (6147bk) ──────────────────────────────────────────

    /**
     * `handleFrame`'s readers in the core's order (`rxBranch`): the packet
     * table (`packetrx`), the rest frames (`restrx`), the chat and house
     * signals (`signalrx`), then the envelope type itself.
     */
    private fun typed(room: String, t: String, text: String) {
        val a = JSONObject().put("t", t).put("text", text).put("room", room)
        // A reader that cannot read it says nothing about it (`other`).
        val read = { part: String, q: String -> runCatching { app(part, JSONObject().put("q", q).put("a", a.toString())) as? JSONObject }.getOrNull() ?: JSONObject().put("v", "other") }
        val packet = read("packetrx", "packet")
        val rest = read("restrx", "frame")
        val signal = read("signalrx", "signal")
        val other = { o: JSONObject -> o.optString("v") == "other" }
        val branch = app("idframe", JSONObject().put("q", "rxBranch").put("a", JSONObject()
            .put("packet", !other(packet)).put("rest", !other(rest)).put("signal", !other(signal)).toString()))
        when (branch) {
            "packet" -> if (packet.optString("v") == "take") takePacket(room, text, packet)
            "signal" -> takeSignal(room, text, signal)
            "rest" -> takeRest(room, t, rest)
            else -> when (t) {
                // 802: the packet receipt (`_ob` → `pkt_ack`) — the queues clear what it names (4477oi: the calendar's).
                "pkt_ack" -> (rxin("pktAck", text) as? String)?.let { t ->
                    val ids = strings(JSONArray(t))
                    links.acked(room, ids)
                    outbox?.acked(room, ids)
                }
                "delivery_have_request" -> haveRequest(room, text)
                "delivery_have" -> haveAnswer(room, text)
                "file" -> fileFrame(room, text)
                "attachment_start" -> photos.start(room, self.me()?.let { peerOf(room, it) }, text)
                "attachment_chunk" -> photos.piece(room, self.me()?.let { peerOf(room, it) }, text)
                else -> log(room, "frame `$t` waits for its part (6147bm)")
            }
        }
    }

    /**
     * `takeRest` (6147bz): the delivery state (802) goes to the outbox — the
     * peer asks what I sent since its cursor, or names how far it got. No
     * moments live on native: a moment head is not filed (its receipt
     * withheld as „no handler", the sender keeps it), a hold or a media
     * request names no send of mine; the retired family group is dropped.
     */
    private fun takeRest(room: String, t: String, r: JSONObject) {
        when (r.optString("v")) {
            "stateRequest" -> outbox?.stateRequested(room, (r.opt("since") as? Number)?.toDouble())
            "state" -> (r.opt("maxSeq") as? Number)?.let { outbox?.stateAnswered(room, it.toDouble()) }
            "post", "held" -> {
                log(room, "moment: no handler on native yet, receipt withheld")
                (r.opt("ob") as? String)?.let { ob -> idOf(ob)?.let { receipt(room, listOf(it), "not-yet", null, "door-ack") } }
            }
            "drop", "ignore", "hold" -> Unit
            else -> if (r.has("need")) log(room, "moment `$t`: no moment of mine on native") else log(room, "rest `${r.optString("v")}` not taken on native")
        }
    }

    /**
     * `takePacket`: a packet of the table goes to the handler the core named
     * ([PacketTaker]: the calendar's 4477nw, the shared tasks' 4477up, the household's shopping list 4477zy, a child's family round 4478ak), the receipt id split off where
     * the core says so; its receipt once that handler filed it (1844). A
     * handler not on native yet (house, moments) withholds it as „no
     * handler" and the sender keeps it — another device of mine that has the
     * handler files it.
     */
    private fun takePacket(room: String, text: String, p: JSONObject) {
        val handler = p.optString("handler")
        val packet = runCatching { JSONObject(text) }.getOrNull()?.also { if (p.optBoolean("split")) it.remove("_ob") }
        val peer = self.me()?.let { peerOf(room, it) }
        val filed = packet?.let { pk -> takers.firstNotNullOfOrNull { runCatching { it.take(handler, room, peer, pk) }.getOrNull() } }
            ?: "not-yet".also { log(room, "packet for `$handler`: no handler on native yet, receipt withheld") }
        (p.opt("ob") as? String)?.let { ob -> idOf(ob)?.let { receipt(room, listOf(it), filed, null, "door-ack") } }
    }

    /**
     * `takeSignal`: a 1:1 correction, „delete for both" of a message or of the
     * whole chat, and a packet of a feature that is gone, with the receipt of each
     * (`chat-signals-receive.ts`); the device roster (6147ci) and the shared
     * profile (6147cb) go to their parts; a house welcome waits for 4478.
     */
    private fun takeSignal(room: String, text: String, s: JSONObject) {
        val ob = (s.opt("ob") as? String)?.let { idOf(it) }
        val ack = { filed: String -> if (ob != null) receipt(room, listOf(ob), filed, null, "door-ack") }
        when (s.optString("v")) {
            "edit", "delete" -> {
                if (!s.optBoolean("valid")) return ack("never")
                // 7377: no groups on the native line yet — no receipt, so it reaches the person's device that has the group.
                if (s.optBoolean("group")) {
                    log(room, "group ${s.optString("v")} waits for the groups' native part (7377)")
                    return
                }
                val p = JSONObject(text)
                val id = p.getString("msgId")
                // 7137: the core's plan, carried out here and told to my own devices.
                ack(removals.signal(room, id, if (s.optString("v") == "edit") p.getString("text") else null))
            }
            "clear" -> {
                val done = removals.clearedByContact(room, text) { ids -> outbox?.forgetMessages(room, ids) }
                log(room, if (done) "chat cleared by the peer" else "chat not cleared: the history could not be written")
                ack(if (done) "yes" else "not-yet")
            }
            "gone" -> ack("never")
            // 6147ci: the peer is the line's, never the packet field; the STATE is acknowledged (1817w).
            "roster" -> {
                val me = self.me() ?: return
                val peer = peerOf(room, me) ?: return
                roster.take(room, peer, text)?.let { issue(room, listOf(it), "door-ack") }
            }
            // 6147cb: a contact's shared profile, the sender checked against the line's peer.
            "profile" -> profile.take(room, self.me()?.let { peerOf(room, it) }, text)
            // 380a: a house welcome needs the houses' native part (4478); without a receipt the sender keeps it.
            "welcome" -> log(room, "house welcome: no houses on native yet (4478), not filed")
            else -> log(room, "signal `${s.optString("v")}` not taken on native")
        }
    }

    /**
     * 1816 (card 0.69): „this I have for you — do you have it already?". The
     * answer names only asked ids this device already ACKNOWLEDGED in this
     * room — from the receipt memory (`cAnswerHave`), never from the history
     * (P9) — and at most one answer per room in a short span.
     */
    private fun haveRequest(room: String, text: String) {
        val ask = rxin("haveRequest", text, room) as? JSONObject ?: return
        val raw = (ask.opt("items") as? String)?.let { parse(it) } ?: JSONObject.NULL
        val items = deliveryAct(JSONObject().put("op", "cParse").put("raw", raw)) as? JSONArray ?: return
        if (items.length() == 0) return
        if (deliveryAct(JSONObject().put("op", "cAnswerHaveOk").put("room", room).put("now", System.currentTimeMillis())) != true) return
        val have = deliveryAct(JSONObject().put("op", "cAnswerHave").put("room", room).put("items", items).put("now", System.currentTimeMillis())) as? JSONArray ?: JSONArray()
        val pid = parse(ask.getString("pid")) as? String ?: return
        val body = JSONObject().put("_t", "delivery_have").put("pid", pid).put("have", have).toString()
        links.sendPacket(room, PeerPacket("sendDeliveryHave", null, body, have.length().toUInt()))
    }

    /** The answer to my own ask: cleared like a receipt, and only what was asked (the outbox's open ask). */
    private fun haveAnswer(room: String, text: String) {
        val answer = rxin("have", text) as? JSONObject ?: return
        val pid = (answer.opt("pid") as? String)?.let { parse(it) as? String }
        val have = (answer.opt("have") as? String)?.let { parse(it) }
        outbox?.haveAnswered(room, pid, have) { ids ->
            links.acked(room, ids)
            status(room, ids, "delivered")
        }
    }

    /** A card 0 `delivery` action; the part answers JSON text. */
    private fun deliveryAct(a: JSONObject): Any? = parse(core.act(CARD_APP, JSONObject().put("delivery", a).toString())).let { if (it is String) parse(it) else it }

    /** A receipt id as the core hands it (JSON text). */
    private fun idOf(ob: String): String? = parse(ob) as? String

    /** `handleFrame`'s last branch: what the core says an untagged frame is. */
    private fun untagged(room: String, me: String, text: String) {
        val kind = JSONObject(app("chatrx", JSONObject().put("q", "fallback").put("a", JSONObject().put("text", text).toString())).toString())
        when (kind.optString("v")) {
            "drop" -> run { log(room, "chat frame dropped by the core (chatrx fallback)"); return }
            "plain" -> file(room, me, JSONObject().put("text", text), null, kind)
            "msg" -> {
                val p = JSONObject(text)
                file(room, me, p, p.optString("id").ifEmpty { null }, kind)
            }
            // An inline file (6147dn): no id travels with it, so it gets no receipt (as on the web).
            "file" -> {
                val p = JSONObject(text)
                val name = parse(kind.optString("text")) as? String ?: return
                val m = JSONObject().put("text", name).put("type", kind.opt("type") ?: "file")
                    .put("fileData", p.opt("fileData") ?: JSONObject.NULL)
                    .put("fileName", p.opt("fileName") ?: JSONObject.NULL).put("fileMime", p.opt("fileMime") ?: JSONObject.NULL)
                file(room, me, m, null, kind, media = m)
            }
            else -> log(room, "chat frame `${kind.optString("v")}` waits for its part (6147bm)")
        }
    }

    // ── chunked files (6147es) ─────────────────────────────────────────────

    /** One buffered 1:1 file on its way in (the web's `fileBuffers` entry). */
    private class FileBuf(val name: Any?, val mime: Any?, val chunks: Array<String?>, val at: Any?) {
        var received = 0
    }

    /** Per line and send (`filerx` key); only read on the links' thread. */
    private val fileBuffers = HashMap<String, FileBuf>()

    /**
     * A `file` envelope (`handleFrame`'s `msg.t === 'file'`): what it is, its
     * count bound and slot, and the message a whole file becomes are the
     * core's (`filerx` `frame`, `slot`, `chunkAdd`, `filed`). The legacy
     * buffered way (a head without `size`) is taken here; a streamed file
     * (879) goes to [LineStreamRx] (6147et), a group file waits for 6147dp, a
     * `file_resume` answers a send of mine (6147do).
     */
    private fun fileFrame(room: String, text: String) {
        val me = self.me() ?: return
        val a = JSONObject().put("text", text).put("room", room)
        var frame = app("filerx", JSONObject().put("q", "frame").put("a", a.toString())) as? JSONObject ?: return
        if (frame.has("need")) {
            val k = (frame.opt("key") as? String)?.let { parse(it) as? String } ?: ""
            frame = app("filerx", JSONObject().put("q", "frame").put("a", a.put("f", JSONObject().put("streaming", stream.streaming(k))).toString())) as? JSONObject ?: return
        }
        val p = JSONObject(text)
        val key = (frame.opt("key") as? String)?.let { parse(it) as? String } ?: "$room|${p.opt("chunkId")}"
        when (frame.optString("v")) {
            "start" -> {
                if (frame.optBoolean("group")) {
                    log(room, "group file waits for its part (6147dp)")
                    return
                }
                val total = frame.getInt("totalChunks")
                fileBuffers[key] = FileBuf(p.opt("fileName"), p.opt("fileMime"), arrayOfNulls(total), p.opt("at"))
            }
            "chunk" -> {
                if (frame.optBoolean("group")) return
                val buf = fileBuffers[key] ?: return
                val slot = (app("filerx", JSONObject().put("q", "slot").put("a", JSONObject().put("idx", p.opt("idx") ?: JSONObject.NULL).put("length", buf.chunks.size).toString())) as? JSONObject)
                    ?.opt("slot")?.let { (it as? Number)?.toInt() }
                val add = app("filerx", JSONObject().put("q", "chunkAdd").put("a", JSONObject()
                    .put("empty", slot != null && buf.chunks[slot] == null).put("received", buf.received).put("totalChunks", buf.chunks.size).toString())) as? JSONObject ?: return
                if (!add.optBoolean("add") || slot == null) return
                buf.chunks[slot] = p.optString("data")
                buf.received = add.getInt("received")
                if (!add.optBoolean("complete")) return
                fileBuffers.remove(key)
                val shape = app("filerx", JSONObject().put("q", "filed").put("a", JSONObject()
                    .put("fileName", buf.name ?: JSONObject.NULL).put("fileMime", buf.mime ?: JSONObject.NULL).put("room", room).put("stream", false).toString())) as? JSONObject ?: return
                if (shape.optBoolean("throws")) return
                val name = parse(shape.optString("text")) as? String ?: return
                val prefix = parse(shape.optString("dataPrefix")) as? String ?: return
                val m = JSONObject().put("text", name).put("type", shape.optString("type", "file"))
                    .put("fileData", prefix + buf.chunks.joinToString(""))
                    .put("fileName", buf.name ?: JSONObject.NULL).put("fileMime", buf.mime ?: JSONObject.NULL)
                    .put("at", buf.at ?: JSONObject.NULL)
                // 802: a 1:1 file is acknowledged once it stands, by its chunkId (= msgId).
                val id = if (shape.optBoolean("ack")) p.optString("chunkId").ifEmpty { null } else null
                file(room, me, m, id, JSONObject(), media = m)
            }
            "stream" -> {
                if (p.opt("groupId") != null) {
                    log(room, "group file waits for its part (6147dp)")
                    return
                }
                stream.begin(room, key, p)
            }
            "streamChunk" -> stream.chunk(key, p)
            // 879 / 2943 (I MED 4): the receiver's answer to my head — where it resumes, or refused for good.
            "resume" -> (frame.opt("fromIdx") as? Number)?.let { outbox?.files?.resumed(key, it.toInt()) }
            "refused" -> (frame.opt("chunkId") as? String)?.let { parse(it) as? String }?.let { id ->
                outbox?.files?.refused(room, id, frame.opt("reason")?.toString())
            }
        }
    }

    // ── filing (onMessage) ─────────────────────────────────────────────────

    /** The message into the history and the row; its receipt once it stands. */
    private fun file(room: String, me: String, p: JSONObject, id: String?, kind: JSONObject, media: JSONObject? = null) {
        val peer = peerOf(room, me) ?: run { log(room, "message not filed: room names no peer"); return }
        val body = p.opt("text") as? String ?: run { log(room, "message not filed: no text"); return }
        var chat = row(room)
        if (chat == null) {
            // 4.9: a stranger's message to a child account never reaches this device's history.
            val route = names.names("childLock", JSONObject().put("id", peer).put("senderName", JSONObject.NULL).put("unknown", ""), peer)
            if (route != null && route != false) {
                // `routeStrangerForChildLock`: `true` drops it (strangers off), a name hands it to the guardians.
                val name = (route as? JSONObject)?.opt("name")?.orNull()
                val queued = name != null && runCatching {
                    relay.forwardStranger(GuardianRelay.Stranger(
                        fromDeviceId = peer,
                        fromDisplayName = name,
                        fromPublicKeyJwk = learnedKey(peer),
                        kind = "message",
                        preview = if (body.length > 60) body.take(60) + "..." else body,
                    ))
                }.getOrDefault(false)
                log(room, "stranger to a child account: not filed" + if (name == null) "" else if (queued) ", held for the guardians" else ", guardians' queue refused it")
                if (id != null) receipt(room, listOf(id), "never", null, turnedAway = true)
                return
            }
            if (unknownPolicy() == "allow" && !rowFor(peer)) {
                newRow(peer, room)
                chat = row(room)
            }
        }
        val msgId = id ?: "p2p-${System.currentTimeMillis()}-${(Math.random() * 1_679_616).toLong().toString(36)}"
        if (has(room, msgId)) {
            log(room, "message ${msgId.takeLast(6)} already filed: receipt again")
            receipt(room, listOf(msgId), "yes", msgId)
            return
        }
        // 7137: deleted here or on another own device — it was filed once and is gone on purpose; the sender stops.
        if (id != null && removals.wasDeleted(room, id)) {
            log(room, "message ${id.takeLast(6)} was deleted: receipt, not filed again")
            receipt(room, listOf(id), "yes", id)
            return
        }
        val now = System.currentTimeMillis()
        val (outcome, held, history, place, stored) = synchronized(CHAT_HISTORY) { lay(room, chat, p, msgId, body, kind, media, now) }
        if (msgId !in held) {
            log(room, "message not stored ($outcome)")
            if (id != null) receipt(room, listOf(id), "not-yet", null)
            return
        }
        if (id != null) receipt(room, listOf(id), "yes", id)
        log(room, "message filed ${msgId.takeLast(6)}${if (chat == null) " (no chat row)" else ""}")
        val chatId = chat?.optString("id")?.ifEmpty { null } ?: return
        val rowText = if (media == null) preview(body, p, kind) else mediaPreview(stored, body)
        val at = place.getDouble("at")
        // 7097: only the newest message is the row's preview; an older one that comes late counts, but does not replace it.
        if (place.getInt("index") >= history.length()) act("chats", JSONObject().put("op", "update").put("id", chatId).put("text", JSONObject.quote(rowText)).put("at", at).put("me", me).put("now", now), label = true)
        act("chats", JSONObject().put("op", "unread").put("id", chatId))
    }

    /** What [lay] did: the write's outcome, the ids that stand, the history before it, where it went, and the stored message. */
    private data class Filed(val outcome: String, val held: Set<String>, val before: JSONArray, val place: JSONObject, val stored: JSONObject)

    /** The message into the history at its own time, its bytes into the media store before it; the caller holds the history. */
    private fun lay(room: String, chat: JSONObject?, p: JSONObject, msgId: String, body: String, kind: JSONObject, media: JSONObject?, now: Long): Filed {
        val history = history(room)
        val sentAt = people("time", JSONObject().put("q", "read").put("raw", p.opt("at")?.let { JSONObject.wrap(it)?.let { w -> JSONArray().put(w).toString().removeSurrounding("[", "]") } } ?: JSONObject.NULL))
        val place = JSONObject(people("time", JSONObject().put("q", "place").put("history", history.toString())
            .put("sentAt", sentAt ?: JSONObject.NULL).put("now", now).put("from", JSONObject().put("sender", "them").toString())).toString())
        val at = place.getDouble("at")
        val stored = JSONObject()
            .put("id", msgId).put("text", body).put("sender", "them")
            .put("timestamp", self.clock(at.toLong())).put("status", "delivered").put("at", at)
        stored.put("type", if (kind.optBoolean("task")) "task_discussion_marker" else "text")
        if (kind.optBoolean("task")) {
            stored.put("relatedTaskId", p.opt("relatedTaskId")).put("relatedTaskTitle", p.opt("relatedTaskTitle"))
        }
        if (kind.optBoolean("callback")) stored.put("callbackRequest", true)
        if (media != null) {
            // The bytes go into the media store BEFORE the message into the history (`externalizeMedia`).
            stored.put("type", media.optString("type", "file"))
            for (k in listOf("fileName", "fileMime")) media.opt(k)?.takeIf { it != JSONObject.NULL }?.let { stored.put(k, it) }
            val placed = files.externalize(media)?.fields
            placed?.keys()?.forEach { k -> stored.put(k, placed.get(k)) }
        }
        quote(p.opt("re"), history, chat)?.let { stored.put("replyTo", it) }
        val list = strings0(history)
        // An own device may have brought it between the look above and now.
        if (list.none { (it as? JSONObject)?.optString("id") == msgId }) list.add(place.getInt("index").coerceIn(0, list.size), stored)
        // New to this history, so my other devices get it too (1649).
        val saved = core.saveChatHistory(room, list)
        return Filed(saved.optString("outcome"), saved.heldIds(), history, place, stored)
    }

    /** The web's `previewFor` for a medium: picture and voice by their word, a file by its name. */
    private fun mediaPreview(stored: JSONObject, body: String): String = when (val type = stored.optString("type")) {
        "image", "audio" -> mediaWord(type) ?: body
        else -> (stored.opt("fileName") as? String)?.ifEmpty { null } ?: mediaWord("file") ?: body
    }

    /** What the row shows of it (`updateChatLastMessage`'s text). */
    private fun preview(body: String, p: JSONObject, kind: JSONObject): String {
        val title = p.opt("relatedTaskTitle") as? String
        return if (kind.optBoolean("task") && title != null) "📋 $title: $body" else body
    }

    /** `replyFromWire`: the quote as card 0 part `wire` reads and labels it. */
    private fun quote(raw: Any?, history: JSONArray, chat: JSONObject?): JSONObject? {
        if (raw == null || raw == JSONObject.NULL) return null
        val re = wire("read", JSONObject().put("raw", raw)) as? JSONObject ?: return null
        var own: JSONObject? = null
        for (i in 0 until history.length()) {
            val m = history.optJSONObject(i) ?: continue
            if (m.optString("id") == re.optString("id")) {
                own = JSONObject().put("id", m.opt("id")).put("text", m.opt("text")).put("sender", m.opt("sender"))
                    .put("senderLabel", m.opt("senderLabel")).put("senderDeviceId", m.opt("senderDeviceId"))
                break
            }
        }
        val name = chat?.optString("name").orEmpty()
        val a = wire("fromWire", JSONObject().put("re", re).put("own", own ?: JSONObject.NULL).put("senderName", name)) as? JSONObject ?: return null
        val reply = a.getJSONObject("reply")
        // A 1:1 quote that is not the sender's own is mine.
        if (a.has("isMe")) reply.put("sender", "Du") else if (a.has("nameOf")) reply.put("sender", name)
        return reply
    }

    // ── receipts (ackWhenFiled, issueReceipt, acknowledgeDroppedStranger) ──

    /**
     * The receipt for [ids] after the verdict [filed] (`yes` with the id the
     * history holds as [vouched], `never`, `not-yet`): card 0 part `delivery`
     * `rvDue` says whether one is due, `rxack` `plan` what goes.
     */
    private fun receipt(room: String, ids: List<String>, filed: String, vouched: String?, via: String = "message-ack", turnedAway: Boolean = false) {
        // The delivery part answers JSON text.
        val due = app("delivery", JSONObject().put("q", "rvDue").put("filed", filed)).let { if (it is String) parse(it) else it } == true
        val plan = rxack("plan", JSONObject().put("ids", JSONArray(ids)).put("vouched", vouched ?: JSONObject.NULL)
            .put("due", due).put("filed", filed)) as? JSONObject
        // 6147fr: a frame taken from my Nest counts as filed when the plan lets the Nest drop it.
        nestVerdicts.get()?.add(plan?.optBoolean("nest") == true)
        if (plan == null) return
        val issue = plan.opt("issue") as? String ?: return
        issue(room, strings(JSONArray(issue)), via, turnedAway)
    }

    private fun issue(room: String, ids: List<String>, via: String, turnedAway: Boolean = false) {
        if (ids.isEmpty()) return
        // 1816: the receipt memory a later have ask is answered from (`recordIssuedAcks`).
        runCatching { deliveryAct(JSONObject().put("op", "cIssued").put("room", room).put("ids", JSONArray(ids)).put("dropped", turnedAway).put("now", System.currentTimeMillis())) }
        val packet = if (rxack("route", JSONObject().put("via", via)) == "msg_ack") {
            val body = rxack("ackBody", JSONObject().put("ids", JSONArray(ids)).put("spread", JSONObject.NULL)) as String
            PeerPacket("sendDeliveryAck", null, body, ids.size.toUInt())
        } else {
            PeerPacket("sendPacketAck", null, JSONArray(ids).toString(), ids.size.toUInt())
        }
        links.sendPacket(room, packet)
    }

    /** The stranger's key as this device learned it (card 2 `sealKeys` `learned`), for the guardians' answer. */
    private fun learnedKey(peer: String): JSONObject? =
        (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", peer)).orNull() as? String)?.let(::JSONObject)

    /** 3404g: a dropped stranger's ids are acknowledged, never filed. */
    private fun ackStranger(room: String, text: String) {
        val s = rxack("strangerIds", JSONObject().put("room", room).put("text", text)) as? String ?: return
        val o = JSONObject(s)
        issue(room, strings(o.getJSONArray("messageIds")), "message-ack", turnedAway = true)
        (o.opt("ob") as? String)?.let { issue(room, listOf(it), "door-ack", turnedAway = true) }
        // 7097: turned away for good is an answer — a copy from the relay mailbox or my Nest goes off it, as on the web.
        nestVerdicts.get()?.add(true)
    }

    /** 7097: does this frame carry the receipt id of a packet this device turned away for good (card 0 `delivery` `cDropped`)? */
    private fun turnedAwayBefore(room: String, text: String): Boolean {
        val now = System.currentTimeMillis()
        if (deliveryAct(JSONObject().put("op", "cAnyDropped").put("room", room).put("now", now)) != true) return false
        val o = JSONObject(rxack("strangerIds", JSONObject().put("room", room).put("text", text)) as? String ?: return false)
        val ids = strings(o.getJSONArray("messageIds")) + listOfNotNull(o.opt("ob") as? String)
        return ids.isNotEmpty() && deliveryAct(JSONObject().put("op", "cDropped").put("room", room).put("ids", JSONArray(ids)).put("now", now)) == true
    }

    // ── the sender gate (rxgate sender) ────────────────────────────────────

    private fun sender(room: String, me: String): String {
        val f = JSONObject()
        repeat(GATE_ROUNDS) {
            val r = gate("sender", JSONObject().put("room", room).put("me", me).put("f", f))
            if (r is JSONObject && r.has("need")) {
                val peer = r.optString("peer")
                val need = r.getJSONArray("need")
                for (i in 0 until need.length()) {
                    when (val n = need.getString(i)) {
                        "blocked" -> f.put(n, block.isBlocked(peer))
                        "unknownDrop" -> f.put(n, unknownDrop(peer, me))
                        // 6838: the other guardian of a child of mine. No group rosters on the
                        // native line yet (6147bm): nobody else is vouched.
                        "vouched" -> f.put(n, coGuardians.has(peer))
                        // 4713e, `isHouseCoMember`: a member of a house I am in; only the houses' own packets pass.
                        "house" -> f.put(n, core.ask(CARD_HOUSE, "store", JSONObject().put("q", "coMember").put("peer", houseText(peer)).put("me", houseText(me))) == true)
                        else -> f.put(n, false)
                    }
                }
            } else {
                return (r as? JSONObject)?.optString("v") ?: "pass"
            }
        }
        return "pass"
    }

    /** `shouldDropFromUnknown`: card 4 `menschen` `gate` `dropUnknown`, answering what it asks for. */
    private fun unknownDrop(peer: String, me: String): Boolean {
        val q = JSONObject().put("q", "gate").put("kind", "dropUnknown").put("id", peer).put("me", me)
            .put("self", own.selfDetermined()).put("further", JSONObject.NULL)
        repeat(GATE_ROUNDS) {
            val r = people("menschen", q)
            if (r is Boolean) return r
            when ((r as? JSONObject)?.optString("need")) {
                "persons" -> core.personInputs().let { p ->
                    q.put("rosters", p.getJSONArray("rosters").toString()).put("verbund", p.getJSONArray("verbund").toString()).put("pairs", p.getJSONArray("pairs").toString())
                }
                else -> q.put("canSelf", false)
            }
        }
        return false
    }

    private fun unknownPolicy(): String? = people("menschen", JSONObject().put("q", "unknown").put("self", own.selfDetermined())) as? String

    // ── card 4 ─────────────────────────────────────────────────────────────

    private fun chats(): List<JSONObject> {
        val list = JSONArray(people("chats", JSONObject().put("q", "list")) as String)
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }
    }

    private fun row(room: String): JSONObject? = chats().firstOrNull { it.optString("roomId") == room }

    private fun rowFor(peer: String): Boolean = chats().any { it.optString("id") == peer }

    /** 2943bx: the „Unbekannt" row with the first real message; a known name, else none. */
    private fun newRow(peer: String, room: String) {
        val now = System.currentTimeMillis()
        val chat = JSONObject()
            .put("id", peer).put("name", names.known(peer) ?: "").put("avatarUrl", "").put("isGroup", false).put("lastMessage", "")
            .put("roomId", room).put("time", self.clock(now)).put("sortKey", now).put("unreadCount", 0)
        act("chats", JSONObject().put("op", "save").put("chat", chat.toString()).put("keys", JSONArray(chat.keys().asSequence().toList()))
            .put("moved", false).put("removed", false).put("tag", JSONObject.NULL))
    }

    private fun history(room: String): JSONArray = JSONArray(people("history", JSONObject().put("q", "load").put("room", room)) as? String ?: "[]")

    private fun has(room: String, id: String): Boolean = people("history", JSONObject().put("q", "has").put("room", room).put("id", JSONObject.quote(id))) == true

    /** `updateMessagesStatus`: the sign of my own messages on [room]. */
    private fun status(room: String, ids: List<String>, status: String) {
        if (ids.isEmpty()) return
        synchronized(CHAT_HISTORY) { act("history", JSONObject().put("op", "status").put("room", room).put("ids", JSONArray(ids).toString()).put("status", status)) }
    }

    // ── helpers ────────────────────────────────────────────────────────────

    private fun peerOf(room: String, me: String): String? {
        val parts = room.split(':')
        if (parts.size != 2) return null
        return when (me) {
            parts[0] -> parts[1].ifEmpty { null }
            parts[1] -> parts[0].ifEmpty { null }
            else -> null
        }
    }

    private fun people(part: String, q: JSONObject): Any? = core.ask(CARD_PEOPLE, part, q).orNull()

    /** A card 4 action; [label] answers its ask for the clock label once (`withLabel`). */
    private fun act(part: String, a: JSONObject, label: Boolean = false): Any? {
        var r = parse(core.act(CARD_PEOPLE, JSONObject().put(part, a).toString()))
        if (label && r is JSONObject && r.has("needText")) {
            val at = r.optString("needText").toDoubleOrNull() ?: return r
            r = parse(core.act(CARD_PEOPLE, JSONObject().put(part, a.put("labelAt", at).put("label", self.clock(at.toLong()))).toString()))
        }
        return r
    }

    private fun app(part: String, q: JSONObject): Any? = core.ask(CARD_APP, part, q)

    /** A card 0 question whose answer is JSON text, read once more. */
    private fun appText(part: String, q: String, a: JSONObject): Any? {
        val r = app(part, JSONObject().put("q", q).put("a", a.toString()))
        return if (r is String) parse(r) else r.orNull()
    }

    private fun gate(q: String, a: JSONObject): Any? = app("rxgate", JSONObject().put("q", q).put("a", a.toString())).orNull()

    private fun rxin(q: String, text: String, room: String? = null): Any? =
        app("rxin", JSONObject().put("q", q).put("a", JSONObject().put("text", text).apply { if (room != null) put("room", room) }.toString())).orNull()

    private fun rxack(q: String, a: JSONObject): Any? = app("rxack", JSONObject().put("q", q).put("a", a.toString())).orNull()

    private fun wire(q: String, a: JSONObject): Any? = appText("wire", q, a)

    private fun parse(text: String): Any? = runCatching { JSONTokener(text).nextValue().orNull() }.getOrNull()

    private fun strings(a: JSONArray): List<String> = (0 until a.length()).mapNotNull { a.opt(it) as? String }

    private fun strings0(a: JSONArray): MutableList<Any> = (0 until a.length()).mapTo(ArrayList()) { a.get(it) }

    private fun log(room: String, text: String) = Log.i(TAG, "${room.takeLast(8)} $text")

    private companion object {
        const val TAG = "LineInbox"

        /** The app type a send key writes on the wire (TS `wireAppType`): untagged aliases none, a file alias `file`. */
        fun wireTagOf(key: String): String? = when (key) {
            "untagged:message", "untagged:group-message" -> null
            "file:group", "file:resume" -> "file"
            else -> key
        }
        const val GATE_ROUNDS = 5
    }
}
