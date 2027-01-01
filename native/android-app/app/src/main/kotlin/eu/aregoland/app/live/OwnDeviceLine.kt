package eu.aregoland.app.live

import android.content.Context
import android.util.Log
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.NetProbe
import eu.aregoland.app.day.isoNow
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.MeshLine
import eu.aregoland.core.ServerAnswer
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * The line between the person's own devices (card 2 Konto Module.md, „Native
 * (Android), the own device line"; cover 4476, part 4476bx) — the web's
 * `DeviceSyncManager` (`device-sync.ts`) with its mesh. It carries events
 * between the devices of one account and knows no pot: what an event means is
 * the listener's ([listen], [SyncEngine]).
 *
 * * **Meeting.** A core [MeshLine] on the channel of the account anchor
 *   (prefix `dsrtc:`, the server's live relay allowed, as on the web), driven
 *   by [MeshLinks]; it links to every known own device.
 * * **Who is known.** The server's list of the account's devices, taken only
 *   when it lists this device (1131a), reconciled by the core and kept there.
 * * **The words on the line.** Every event goes sealed with the account
 *   secret's key (card 2 part `sync` `envelope`), is opened there with its
 *   binding checked, and is answered with a sealed receipt.
 * * **Nothing lost.** A change waits in the kept outbox until a sibling
 *   receipts it; at every meeting what is open goes again.
 * * **Waking.** A sleeping sibling gets the contentless wake-up
 *   (`push-sync-wakeup`), at the rhythm of the core.
 *
 * All rules and all stored values are the core's; this class holds the timers,
 * the links and the requests. Its state lives on one thread of its own; the
 * requests to the server run on a second one, so leaving the app never waits
 * for an answer.
 *
 * The web renews a direct channel whose sibling went silent (6385); WebRTC
 * here ends such a connection itself (consent checks), so that part is not
 * needed.
 */
class OwnDeviceLine(
    private val context: Context,
    private val core: AppCore,
    private val keys: DeviceKeys,
    private val server: ServerLine,
    private val line: PairLineHost,
    private val ice: IceServers,
    /** The account secret, made once where there is none (`ensureAccountSecret`). */
    private val secret: () -> String?,
    /** The account's device list (`identity-list`), any status; null when the request could not go. */
    private val accountList: () -> ServerAnswer?,
) {
    /** One event of an own device: the event as it came, and the device that sent it. */
    fun interface Listener {
        fun onEvent(event: JSONObject, from: String)
    }

    /** `buildStateRequest`: what to ask a met sibling for; null = nothing ([SyncEngine] gives it). */
    @Volatile var stateRequest: (peer: String, forceFull: Boolean) -> JSONObject? = { _, _ -> null }

    /** A sibling was met (its channel opened). */
    @Volatile var onMeeting: (peer: String) -> Unit = {}

    /** A frame of the account-secret rotation (`_dsrot`, 685); its handling is 4476cb's. */
    @Volatile var onRotation: (raw: String, peer: String) -> Unit = { _, _ -> }

    /** The server's list as it was taken, only when it names this device: all ids of the account, and those without its Nests (`keepRotationTargets`). */
    @Volatile var onListed: (all: List<String>, devices: List<String>) -> Unit = { _, _ -> }

    /** A freshly joined phone has the account's first full state: what waited for it can go on. */
    @Volatile var onInitial: () -> Unit = {}

    /** A sibling's envelopes no longer open with this account's secret; said once per run. */
    @Volatile var onBroken: () -> Unit = {}

    private val listeners = CopyOnWriteArrayList<Listener>()
    private val random = SecureRandom()
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "own-device-line").apply { isDaemon = true } }
    private val requests = Executors.newSingleThreadExecutor { Thread(it, "own-device-requests").apply { isDaemon = true } }

    // ── the state, only on [thread] ────────────────────────────────────────
    @Volatile private var links: MeshLinks? = null
    private var me: String? = null
    private var known: List<String> = emptyList()
    private var needsInitial = false
    private var initialAsks = 0
    private var startRetries = 0
    private var seededAt = 0L
    private var seeding = false
    private var fetchRetryAt = 0L
    private var brokenSaid = false
    private val askedAt = HashMap<String, Long>()
    private val offerAskedAt = HashMap<String, Long>()
    private val sent = HashMap<String, HashMap<String, Long>>()

    /** The wake schedule outlives a stop: leaving and reopening the app is no new allowance. */
    private var wakeSentAt = JSONArray()
    private var wakeAt = JSONObject()
    private var healText: String? = null

    private var healTick: ScheduledFuture<*>? = null
    private var wakeTimer: ScheduledFuture<*>? = null
    private var startTimer: ScheduledFuture<*>? = null
    private var seenWake: ScheduledFuture<*>? = null
    private var seenWakeAt = 0L
    private var seenTimer: ScheduledFuture<*>? = null
    private var outboxTimer: ScheduledFuture<*>? = null

    init {
        // This run's memory starts from what is stored.
        run { sync("op", "forget") }
    }

    // ── from outside, any thread ───────────────────────────────────────────

    fun listen(listener: Listener): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    /** The app came to the front: the line stands from here on. */
    fun start() = run { startNow() }

    /** The app left the front: links gone, what waits is written. */
    fun stop() = run { stopNow() }

    /** The screen that made this line is gone; it is not started again. */
    fun close() {
        run { stopNow() }
        runCatching { thread.shutdown() }
        runCatching { requests.shutdown() }
    }

    /** A network is back (`online`): the pair line stands anew, the siblings are looked for. */
    fun nudge() = run {
        if (links == null) return@run
        line.wake()
        reseed(tick = true)
        wake(heal = false)
    }

    /** The session signed in: the list is asked anew (`onSessionToken`). */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        if (type == "auth_ok") refresh()
    }

    /** `refreshOwnDevices`: the list now, without the throttle (a device was added or removed). */
    fun refresh() = run { if (links != null) reseed(tick = false) }

    /** `broadcast`: a change for every own device; it stays in the outbox until one receipts it. */
    fun broadcast(event: JSONObject) = run {
        // Before the start as well: what is changed while no line stands waits in the outbox.
        val text = event.toString()
        val id = UUID.randomUUID().toString()
        val kept = sync("op", "outboxEnqueue") { put("event", text).put("id", id).put("at", now()) } as? JSONObject
        afterOutbox(kept)
        val ob = kept?.opt("id").orNull() as? String
        val l = links ?: return@run
        if (ob != null) wake(heal = false)
        val wire = envelope(text, ob) ?: return@run
        for (peer in siblings()) if (l.send(peer, wire) && ob != null) noteSent(peer, ob)
    }

    /** `sendEventTo`: one event to one sibling, not kept. */
    fun sendTo(peer: String, event: JSONObject) = run { send(peer, event) }

    /** My other devices in reach now (`presentOwnDeviceIds`); waits a moment, never on the main thread. */
    fun present(): List<String> = links?.present().orEmpty()

    /** The previous secret's grace has ended (1531): it no longer reads. */
    fun dropPreviousKey() = run { sync("op", "dropPrev") }

    // ── start and stop ─────────────────────────────────────────────────────

    private fun startNow() {
        if (links != null) return
        val identity = keys.current()
        val anchor = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "eudiHash")).orNull() as? String
        val own = if (identity == null || anchor.isNullOrEmpty()) null else secret()
        if (identity == null || anchor.isNullOrEmpty() || own == null) return retryStart()
        startTimer?.cancel(false)
        startTimer = null
        startRetries = 0
        val previous = act("secret", JSONObject().put("op", "prev")) as? String
        val channel = (sync("op", "keys") { put("eudi", anchor).put("secret", own).put("prev", previous) } as? JSONObject)?.optString("channelId").orEmpty()
        if (channel.isEmpty()) return Unit.also { Log.w(TAG, "no channel: the account's material did not give one") }
        me = identity.deviceId
        needsInitial = marked()
        initialAsks = 0
        known = strings(sync("q", "known") { put("dedupe", true) })
        val mesh = MeshLine(channel, identity.deviceId, MeshLinks.OWN_DEVICE_PREFIX, true)
        val l = MeshLinks(
            context, line, ice, mesh,
            onFrame = { peer, raw -> run { taken(peer, raw) } },
            onReachable = { peer -> run { met(peer) } },
        )
        links = l
        l.start(siblings())
        val every = (sync("q", "healTickMs") as? Number)?.toLong() ?: HEAL_TICK_MS
        healTick = thread.scheduleWithFixedDelay({ guarded { heal() } }, every, every, TimeUnit.MILLISECONDS)
        Log.i(TAG, "line to own devices started known=${siblings().size} initial=$needsInitial")
        wake(heal = false)
        reseed(tick = false)
        if (sync("q", "failure") is JSONObject) sayBroken()
    }

    /** 607g: right after joining the anchor may be written a moment later. */
    private fun retryStart() {
        val wait = sync("q", "startRetry") { put("pairing", marked()).put("armed", startTimer != null).put("count", startRetries) } as? Number ?: return
        startRetries++
        startTimer = later(wait.toLong()) {
            startTimer = null
            startNow()
        }
    }

    private fun stopNow() {
        for (t in listOf(healTick, wakeTimer, startTimer, seenWake)) t?.cancel(false)
        healTick = null
        wakeTimer = null
        startTimer = null
        seenWake = null
        links?.stop()
        links = null
        flushSeen()
        flushOutbox()
        sent.clear()
    }

    // ── the known devices ──────────────────────────────────────────────────

    private fun siblings(): List<String> = known.filter { it != me }

    private fun reseed(tick: Boolean) {
        if (tick && !may("reseed", seededAt)) return
        // One request at a time; a tick or a sign-in that comes meanwhile gets its answer.
        if (seeding) return
        seeding = true
        seededAt = now()
        ask {
            val answer = runCatching(accountList).getOrNull()
            run {
                seeding = false
                if (links != null) listed(answer)
            }
        }
    }

    /**
     * `readOwnClusterDevices` + `seedKnownDevices`: only an answer that lists
     * this device moves the known ones (1131a). A separated profile is a
     * cluster of its own (`profileRoot`, 3301).
     */
    private fun listed(answer: ServerAnswer?) {
        val own = me ?: return
        val body = answer?.let { runCatching { JSONObject(it.body) }.getOrNull() }
        val rows = body?.optJSONArray("linked_identities")?.takeIf { answer?.status?.toInt() == 200 }
        val all = rows?.let { r -> (0 until r.length()).mapNotNull { r.optJSONObject(it) } }.orEmpty()
        val self = all.firstOrNull { it.optString("device_id") == own }
        val state = when {
            self != null -> "listed"
            answer?.status?.toInt() == 403 && body?.optString("error") == NOT_LINKED -> "missing"
            all.isEmpty() -> "unanswered"
            else -> "missing"
        }
        act("deviceNotes", JSONObject().put("op", "registry").put("state", state))
        if (self == null) return Unit.also { Log.i(TAG, "device list: $state (${answer?.status ?: "none"})") }
        // `recordElectedMainDevice`: who of my devices is the main one and who follows it.
        act("identity", JSONObject().put("op", "record").put("devices", JSONArray(all.map { row ->
            JSONObject().put("deviceId", row.optString("device_id")).put("createdAt", row.optString("created_at"))
                .put("isSeparated", row.optBoolean("is_separated")).put("isStorageDevice", row.optBoolean("is_storage_device"))
        })))
        val root = self.opt("profile_root").orNull() as? String
        val cluster = when {
            !self.optBoolean("is_separated") -> all.filter { !it.optBoolean("is_separated") }
            !root.isNullOrEmpty() -> all.filter { it.optBoolean("is_separated") && it.optString("profile_root") == root }
            else -> listOf(self)
        }
        fun ids(l: List<JSONObject>) = l.mapNotNull { it.optString("device_id").ifEmpty { null } }
        val done = sync("op", "reconcile") { put("me", own).put("known", JSONArray(known)).put("allowed", JSONArray(ids(cluster))) } as? JSONObject ?: return
        val before = siblings()
        known = strings(done.opt("known"))
        if (siblings() != before) Log.i(TAG, "own devices known=${siblings().size} (before ${before.size})")
        runCatching { onListed(ids(cluster), ids(cluster.filter { !it.optBoolean("is_storage_device") })) }
        links?.start(siblings())
        if (siblings() != before) wake(heal = false)
    }

    // ── a meeting ──────────────────────────────────────────────────────────

    private fun met(peer: String) {
        if (links == null || peer !in siblings()) return
        Log.i(TAG, "${peer.takeLast(8)} met")
        // 574f: a meeting proves a valid contact with the server (the lock after a long silence counts from it).
        runCatching { core.act(CARD_APP, JSONObject().put("appLock", JSONObject().put("op", "contact")).toString()) }
        val kept = sync("q", "healDrop") { put("text", healText()).put("peer", peer).put("now", now()) } as? JSONObject
        if (kept != null) keepHeal(kept.optString("healText"), kept.optBoolean("save"))
        runCatching { onMeeting(peer) }
        drain(peer)
        askState(peer)
        if (questionOpen()) askOffer(peer)
        if (needsInitial) {
            initialAsks = 0
            askInitial()
        }
    }

    /** `drainOutboxTo`: what no sibling has receipted yet goes again. */
    private fun drain(peer: String) {
        val l = links ?: return
        val due = outbox().filter { item -> sent[peer]?.get(item.optString("id"))?.let(::sentRecently) != true }
        if (due.isEmpty()) return
        Log.i(TAG, "${peer.takeLast(8)} outbox: ${due.size} open")
        for (item in due) {
            val id = item.optString("id")
            val wire = envelope((item.optJSONObject("event") ?: continue).toString(), id) ?: continue
            if (l.send(peer, wire)) noteSent(peer, id)
        }
    }

    private fun askState(peer: String) {
        if (askedAt[peer]?.let { may("snapshot", it) } == false) return
        val request = runCatching { stateRequest(peer, false) }.getOrNull() ?: return
        askedAt[peer] = now()
        send(peer, request)
    }

    /** 607g: the first full state, asked until it came, at most 40 times per meeting. */
    private fun askInitial() {
        val l = links ?: return
        if (!needsInitial || sync("q", "initialMayAsk") { put("asks", initialAsks) } != true) return
        val there = siblings().filter(l::isReachable)
        if (there.isEmpty()) return
        // The question is open: nothing is fetched, the offers are collected instead.
        val request = runCatching { stateRequest(there.first(), true) }.getOrNull() ?: return there.forEach(::askOffer)
        initialAsks++
        val wire = envelope(request.toString(), null) ?: return
        for (peer in there) l.send(peer, wire)
    }

    /** The first full state is in ([SyncEngine] says so, once it was applied). */
    fun initialReceived() = run {
        if (!needsInitial) return@run
        needsInitial = false
        sync("op", "initialDone")
        Log.i(TAG, "first full state received")
        runCatching { onInitial() }
    }

    /** `resumeAfterRestoreChoice`: the person chose what comes back; asked at once instead of at the next tick. */
    fun resumeAfterChoice() = run {
        askedAt.clear()
        offerAskedAt.clear()
        initialAsks = 0
        fetchRetryAt = now()
        val l = links ?: return@run
        if (needsInitial) askInitial() else siblings().filter(l::isReachable).forEach(::askState)
    }

    /** 869: while the question what to bring back is open, a sibling is asked for the amounts only. */
    private fun askOffer(peer: String) {
        if (offerAskedAt[peer]?.let { may("offer", it) } == false) return
        offerAskedAt[peer] = now()
        send(peer, JSONObject().put("type", "restore_offer_request").put("ts", isoNow()))
    }

    private fun questionOpen(): Boolean = core.ask(CARD_ACCOUNT, "restore", JSONObject().put("q", "open")) == true

    /** `periodicHeal`: while something is open, the line and the siblings are looked after. */
    private fun heal() {
        val l = links ?: return
        reseed(tick = true)
        line.wake()
        val fetching = core.ask(CARD_ACCOUNT, "restore", JSONObject().put("q", "fetchPending")) == true
        if (needsInitial || fetching || outbox().isNotEmpty()) wake(heal = true)
        if (needsInitial) askInitial()
        else if (fetching && may("fetch", fetchRetryAt)) {
            fetchRetryAt = now()
            siblings().filter(l::isReachable).forEach(::askState)
        }
    }

    // ── what comes in ──────────────────────────────────────────────────────

    private fun taken(peer: String, raw: String) {
        val own = me ?: return
        if (links == null) return
        val admit = sync("q", "frameAdmit") { put("raw", raw).put("from", peer).put("own", own).put("hasKey", true).put("inflight", JSONArray()) } as? JSONObject ?: return
        when (admit.optString("take")) {
            "rotation" -> runCatching { onRotation(raw, peer) }
            "sealedAck" -> {
                val ob = sync("op", "openAck") { put("own", own).put("from", peer).put("raw", raw) } as? String ?: return
                sync("op", "noteSealed") { put("id", peer) }
                receipted(peer, ob)
            }
            "clearAck" -> receipted(peer, admit.optString("ob"))
            "repeat" -> admit.optJSONObject("ack")?.let { receipt(peer, it.optString("ob"), it.optBoolean("sealed")) }
            "open" -> open(peer, raw, admit.optString("id"))
        }
    }

    private fun receipted(peer: String, ob: String) {
        Log.i(TAG, "${peer.takeLast(8)} receipt")
        afterOutbox(sync("op", "outboxRemove") { put("id", ob) } as? JSONObject)
    }

    private fun open(peer: String, raw: String, id: String) {
        val opened = sync("op", "open") { put("own", me).put("from", peer).put("raw", raw) } as? JSONObject ?: return
        val result = opened.optString("result")
        if (result == "noKey" || result == "refused") return
        if (result == "failed") {
            val f = sync("op", "fail") { put("sender", peer) } as? JSONObject
            Log.w(TAG, "${peer.takeLast(8)} an envelope does not open #${f?.optInt("count")}")
            if (f?.optString("stored") == "new") sayBroken()
            return
        }
        if (sync("op", "heal") { put("sender", peer) } == true) Log.i(TAG, "${peer.takeLast(8)} envelopes open again")
        if (result != "ok") return Unit.also { Log.w(TAG, "${peer.takeLast(8)} envelope bound to another frame: dropped") }
        val plain = opened.opt("plain").orNull() as? String ?: return
        val event = runCatching { JSONObject(plain) }.getOrNull() ?: return
        val sealed = opened.optBoolean("bound")
        if (sealed) {
            event.remove("_bind")
            sync("op", "noteSealed") { put("id", peer) }
        }
        clamp(event)
        Log.i(TAG, "${peer.takeLast(8)} received ${event.optString("type")}")
        val ob = runCatching { JSONObject(raw).opt("ob").orNull() as? String }.getOrNull()
        sync("op", "remember") { put("id", id).put("ob", ob).put("sealed", sealed) }
        if (seenTimer == null) seenTimer = later(SEEN_SAVE_MS) { flushSeen() }
        if (!ob.isNullOrEmpty()) receipt(peer, ob, sealed)
        for (l in listeners) runCatching { l.onEvent(event, peer) }.onFailure { Log.w(TAG, "listener failed: ${it::class.simpleName}") }
    }

    /** 710e: a stamp further ahead than the clocks may differ becomes now. */
    private fun clamp(event: JSONObject) {
        val c = sync("q", "clampPaths") { put("value", event.toString()) } as? JSONObject ?: return
        val paths = c.optJSONArray("paths") ?: return
        for (i in 0 until paths.length()) {
            val path = paths.optJSONArray(i) ?: continue
            var at: Any? = event
            for (k in 0 until path.length() - 1) at = step(at, path.opt(k))
            val last = path.opt(path.length() - 1)
            val holder = at
            if (holder is JSONObject) holder.put(last.toString(), c.optString("now"))
            else if (holder is JSONArray) last.toString().toIntOrNull()?.let { n -> holder.put(n, c.optString("now")) }
        }
    }

    private fun step(at: Any?, key: Any?): Any? = when (at) {
        is JSONObject -> at.opt(key.toString())
        is JSONArray -> key.toString().toIntOrNull()?.let(at::opt)
        else -> null
    }

    /** `sendAck`: sealed for this pair, clear only to a sibling that did not bind its envelope. */
    private fun receipt(peer: String, ob: String, sealed: Boolean) {
        val l = links ?: return
        val plan = sync("q", "receiptPlan") { put("own", me).put("line", true).put("ob", ob).put("sealed", sealed).put("hasKey", true) } as? JSONObject ?: return
        val wire = when (plan.optString("how")) {
            "clear" -> plan.optString("wire")
            "seal" -> sync("q", "ack") { put("own", me).put("to", peer).put("ob", ob).put("iv", iv()) } as? String
            else -> return
        }
        if (wire.isNullOrEmpty() || !l.send(peer, wire)) Log.i(TAG, "${peer.takeLast(8)} receipt not sent")
    }

    private fun sayBroken() {
        if (brokenSaid) return
        brokenSaid = true
        runCatching { onBroken() }
    }

    // ── what goes out ──────────────────────────────────────────────────────

    private fun send(peer: String, event: JSONObject) {
        val l = links ?: return
        envelope(event.toString(), null)?.let { l.send(peer, it) }
    }

    /** `encodeEnvelope`: sealed for the account's devices; null without a key. */
    private fun envelope(event: String, ob: String?): String? {
        val own = me ?: return null
        return sync("q", "envelope") { put("sender", own).put("event", event).put("id", ob ?: UUID.randomUUID().toString()).put("ob", ob).put("iv", iv()) } as? String
    }

    private fun noteSent(peer: String, ob: String) {
        val m = sent.getOrPut(peer) { HashMap() }
        m.entries.removeAll { !sentRecently(it.value) }
        m[ob] = now()
    }

    private fun outbox(): List<JSONObject> {
        val answer = sync("op", "outboxLoad") as? JSONObject ?: return emptyList()
        afterOutbox(answer)
        val items = runCatching { JSONArray(answer.optString("items", "[]")) }.getOrNull() ?: return emptyList()
        return (0 until items.length()).mapNotNull { items.optJSONObject(it) }
    }

    /** 3718: the core says when the list waits to be written. */
    private fun afterOutbox(answer: JSONObject?) {
        if (answer?.optBoolean("dropped") == true) {
            outboxTimer?.cancel(false)
            outboxTimer = null
        }
        if (answer?.optBoolean("wait") != true) return
        // With no line standing the app may be frozen any moment: written at once.
        if (links == null) flushOutbox()
        else if (outboxTimer == null) outboxTimer = later(OUTBOX_SAVE_MS) { flushOutbox() }
    }

    private fun flushOutbox() {
        outboxTimer?.cancel(false)
        outboxTimer = null
        sync("op", "outboxFlush")
    }

    private fun flushSeen() {
        seenTimer?.cancel(false)
        seenTimer = null
        sync("op", "flushSeen")
    }

    // ── waking a sleeping sibling ──────────────────────────────────────────

    /** `wakeOwnDevices`: whom, and when the rest, is the core's (`wakePlan`). */
    private fun wake(heal: Boolean) {
        val own = me ?: return
        if (links == null) return
        val plan = sync("q", "wakePlan") {
            put("known", JSONArray(known)).put("own", own).put("now", now()).put("sentAt", wakeSentAt).put("wakeAt", wakeAt)
                .put("heal", heal).put("healText", if (heal) healText() else healText).put("key", true).put("timer", wakeTimer != null)
        } as? JSONObject ?: return
        wakeSentAt = plan.optJSONArray("sentAt") ?: JSONArray()
        wakeAt = plan.optJSONObject("wakeAt") ?: JSONObject()
        (plan.opt("healText").orNull() as? String)?.let { keepHeal(it, plan.optBoolean("save")) }
        for (target in strings(plan.opt("send"))) ask { knock(target) }
        (plan.opt("timerMs").orNull() as? Number)?.let { ms ->
            wakeTimer = later(ms.toLong()) {
                wakeTimer = null
                wake(heal)
            }
        }
    }

    /**
     * `scheduleSeenWake` (3495j): nothing is unread here any more, so a sleeping
     * sibling takes its message notices away. One per pause of the core's
     * (card 4 `read` `seenWait`); what came in meanwhile keeps its notice.
     */
    fun wakeSeen() = run {
        if (links == null || seenWake != null) return@run
        val read = { q: JSONObject -> core.ask(CARD_PEOPLE, "read", q) }
        val wait = (read(JSONObject().put("q", "seenWait").put("last", seenWakeAt).put("now", now())) as? Number)?.toLong() ?: return@run
        seenWake = later(wait) {
            seenWake = null
            if (links != null && read(JSONObject().put("q", "noneUnread")) == true) {
                seenWakeAt = now()
                for (target in known) if (target != me) ask { knock(target, seen = true) }
            }
        }
    }

    private fun healText(): String = healText ?: core.local(HEAL_WAKES).orEmpty().also { healText = it }

    private fun keepHeal(text: String, save: Boolean) {
        healText = text
        if (save) sync("op", "healKeep") { put("text", text) }
    }

    /**
     * `sendSyncWakeup`: no content, only „look for your siblings", signed with
     * this device's key. One per target in 15 s and one open at a time is the
     * core's rule (`wsSync`).
     */
    private fun knock(target: String, seen: Boolean = false) {
        val slot = { op: String -> JSONObject().put("op", op).put("target", target).put("seen", seen).put("hidden", false) }
        if (delivery(slot("wsSync").put("now", now())) != true) return
        var status: Int? = null
        try {
            val identity = keys.current() ?: return
            val body = JSONArray().put(JSONArray().put("target_device_id").put(target))
            if (seen) body.put(JSONArray().put("seen").put(true))
            status = NetProbe.timed("push-sync-wakeup", body) { b ->
                server.call("push-sync-wakeup", identity.deviceId, emptyList(), "[]", b, identity.publicKeyJwk, null, keys.signer(identity))
            }.status.toInt()
        } catch (_: CoreFault) {
            // The key would not sign or no answer came: best effort, the heal tick knocks again.
        } finally {
            delivery(slot("wsSyncDone").put("answered", status != null).put("timedOut", false))
        }
        Log.i(TAG, "${target.takeLast(8)} woken${if (seen) " (read)" else ""}: ${status ?: "none"}")
    }

    // ── the core ───────────────────────────────────────────────────────────

    /** One question (`"q"`) or action (`"op"`) of card 2's part `sync`; null when the core refused it. */
    private fun sync(kind: String, name: String, fields: JSONObject.() -> Unit = {}): Any? {
        val o = JSONObject().put(kind, name).apply(fields)
        return runCatching { if (kind == "q") core.ask(CARD_ACCOUNT, "sync", o).orNull() else act("sync", o) }
            .onFailure { Log.w(TAG, "core refused $name: ${it::class.simpleName}") }.getOrNull()
    }

    private fun act(part: String, action: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put(part, action).toString())).nextValue().orNull()

    /** Card 0's part `delivery` answers JSON text. */
    private fun delivery(action: JSONObject): Any? = runCatching {
        val out = JSONTokener(core.act(CARD_APP, JSONObject().put("delivery", action).toString())).nextValue()
        if (out is String) JSONTokener(out).nextValue() else out
    }.getOrNull()

    /** A gate of the core's pacing: may it again, last done at [last]? */
    private fun may(gate: String, last: Long): Boolean = sync("q", "pace") { put("gate", gate).put("last", last).put("now", now()) } == true

    /** Sent live a few seconds ago (the gate `sent` is open that long): its receipt is still under way. */
    private fun sentRecently(at: Long): Boolean = may("sent", at)

    /** 607g: this device joined and has not received its first full state yet. */
    private fun marked(): Boolean = sync("q", "initialMarked") { put("text", core.local(NEEDS_INITIAL)) } == true

    // ── small things ───────────────────────────────────────────────────────

    private fun strings(a: Any?): List<String> = (a as? JSONArray)?.let { l -> (0 until l.length()).mapNotNull { l.opt(it) as? String } }.orEmpty()

    private fun iv(): String = ByteArray(12).also(random::nextBytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun now(): Long = System.currentTimeMillis()

    /** On the state's thread; after [close] nothing runs any more. */
    private fun run(work: () -> Unit) {
        runCatching { thread.execute { guarded(work) } }
    }

    private fun ask(work: () -> Unit) {
        runCatching { requests.execute { guarded(work) } }
    }

    private fun later(ms: Long, work: () -> Unit): ScheduledFuture<*> = thread.schedule({ guarded(work) }, ms, TimeUnit.MILLISECONDS)

    private fun guarded(work: () -> Unit) {
        runCatching(work).onFailure { Log.w(TAG, "own device line", it) }
    }

    private companion object {
        const val TAG = "OwnDeviceLine"
        const val HEAL_WAKES = "aregoland_device_sync_heal_wakes"
        const val NEEDS_INITIAL = "aregoland_device_sync_needs_initial"

        /** The server answered through this device: it does not stand under the anchor (2941e). */
        const val NOT_LINKED = "caller_not_linked_under_eudi"

        /** `SEEN_PERSIST_DELAY_MS`, `OUTBOX_SAVE_DELAY_MS`. */
        const val SEEN_SAVE_MS = 1_500L
        const val OUTBOX_SAVE_MS = 2_000L

        /** Only if the core did not answer `healTickMs`. */
        const val HEAL_TICK_MS = 30_000L
    }
}
