package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.ShortCodeRedeem
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom

/**
 * What a child's device holds for its guardians (card 2 2.5.8, card 4 4.38;
 * cover 4477cr, part 1 of 4477cq) — the native side of the web's
 * `parent-inbox-forwarding.ts` `forwardStrangerRequestToGuardians` and of
 * `guardian-relay-outbox.ts` `enqueueSealedGuardianRelay`. Every rule is the
 * core's:
 *
 *  * whether a stranger's request goes (once a day per stranger and kind) and
 *    its two forms — the stub that waits in the clear and the full form that
 *    only travels sealed: card 2 `parentInbox` (op `mark` / `forget`, q
 *    `stranger`);
 *  * whether the full form fits, its key, the guardian devices a report is
 *    sealed for (q `devices`, purpose `reports`: the anchored guardians and
 *    their proven devices, each with a key that certifies itself — a device
 *    without one is named, not skipped), whether a set of envelopes may go
 *    (q `set`), the held packages (op `queue`, `migrate`): card 2
 *    `guardianRelay`;
 *  * the key each device is sealed for: card 2 `sealKeys` `sealing` (the
 *    certified seal key, else the identity key); the padding and the PWCv1
 *    seal: `guardianRelay` q `seal`.
 *
 * Sealed at arrival, so the stranger's name and text never wait in the clear
 * (302). What lies in the queue goes out over the server line
 * ([GuardianRelaySend], 4477cs): after each queueing ([onQueued]) and when the
 * line signs in; the receipts are 4477ct. Not on native yet: the proven second devices of a guardian
 * (the attested lists come from server answers the native app does not hear
 * yet), so only the guardians' anchored devices are sealed for.
 */
class GuardianRelay(
    private val core: AppCore,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
) {
    private val random = SecureRandom()

    /** Called after an entry was queued (the send flushes then, 4477cs). */
    @Volatile
    var onQueued: (() -> Unit)? = null

    /** A stranger's request to this child account (`forwardStrangerRequestToGuardians`). */
    data class Stranger(
        val fromDeviceId: String,
        /** The name the core's `childLock` route gave (a ShareableName as JSON). */
        val fromDisplayName: Any?,
        val fromPublicKeyJwk: JSONObject?,
        /** `message`, `call` or `connect`. */
        val kind: String,
        val preview: String? = null,
        /** The AL-ID the request brought (6958). */
        val fromAlId: String? = null,
    )

    /**
     * Hands a stranger's request to the guardians' queue. True when it lies
     * there; when it never got in, the day's mark is taken back so the next
     * request of the same stranger tries again.
     */
    fun forwardStranger(req: Stranger, now: Long = System.currentTimeMillis(), accountKey: JSONObject? = null): Boolean {
        // 7091: one card a day for the person ([accountKey], proven by the caller), not per device.
        val marks = listOfNotNull(req.fromDeviceId, accountKey?.let { "key:${it.optString("x")}.${it.optString("y")}" })
        for (from in marks) {
            val mark = inbox(true, JSONObject().put("op", "mark").put("from", from).put("kind", req.kind).put("now", now)) as? JSONObject
            if (mark?.optBoolean("go") != true) return false
        }
        val queued = runCatching {
            val forms = inbox(false, JSONObject().put("q", "stranger").put("req", request(req).toString())) as JSONObject
            enqueueSealed(JSONObject(forms.getString("stub")), JSONObject(forms.getString("full")))
        }.getOrDefault(false)
        if (!queued) for (from in marks) inbox(true, JSONObject().put("op", "forget").put("from", from).put("kind", req.kind).put("at", now))
        if (queued) runCatching { onQueued?.invoke() }
        return queued
    }

    /**
     * `enqueueSealedGuardianRelay`: the full form sealed for every guardian
     * device now, the stub held with the envelopes. True only when the entry
     * really lies in the queue.
     */
    internal fun enqueueSealed(stub: JSONObject, full: JSONObject): Boolean {
        val key = relay(JSONObject().put("q", "key").put("payload", stub)) as? String
        if (key.isNullOrEmpty()) return false
        if (relay(JSONObject().put("q", "fits").put("json", full.toString())) != true) return false
        val child = me() ?: return false
        val relayId = newRelayId()
        val recipients = recipients()
        var sealed = JSONArray()
        var unsealedFor = JSONArray()
        if (recipients.length() > 0) {
            val payload = JSONObject(full.toString()).put("child_id", child).put("relay_id", relayId)
            val out = runCatching {
                relay(JSONObject().put("q", "seal").put("json", payload.toString()).put("recipients", sealingKeys(recipients))) as JSONObject
            }.getOrNull()
            sealed = out?.optJSONArray("sealed") ?: JSONArray()
            unsealedFor = out?.optJSONArray("failed") ?: JSONArray()
            val set = relay(JSONObject().put("q", "set").put("sealed", sealed).put("live", recipients.length()).put("entrySealed", false)) as? JSONObject
            if (set?.opt("failed").orNull() != null) sealed = JSONArray()
        }
        migrate()
        val queue = JSONObject().put("op", "queue").put("payload", stub.toString()).put("relayId", relayId).put("shelfMax", SHELF_MAX)
        if (sealed.length() > 0) {
            queue.put("sealed", sealed).put("sealedFor", JSONArray((0 until recipients.length()).map { recipients.getJSONObject(it).getString("deviceId") }))
        }
        if (unsealedFor.length() > 0) queue.put("unsealedFor", unsealedFor)
        val r = relayAct(queue) as? JSONObject ?: return false
        if (r.opt("refused").orNull() != null) return false
        return r.optBoolean("stored")
    }

    /**
     * `askGuardiansForContact` (guardian-bitte-state.ts, 1349e/2158/2758): a
     * person a child under 12 scanned in person, asked of its guardians — the
     * report (card 2 `parentInbox` q `scan`) through the tier's gate (q
     * `gate`), queued as it is ([queue]), and the child's own record of the
     * ask (card 2 `guardianNotes` q `bittePlan`, op `add`) that stands in
     * Menschen. Answers where it lies — `stored`, `nowhere`, `refused` or
     * `silent` (nothing was meant to go); [reasonKey] reads the child's
     * sentence from it.
     */
    fun askForContact(deviceId: String, displayName: String, publicKeyJwk: JSONObject, alId: String?, now: Long = System.currentTimeMillis()): String {
        if (notes(JSONObject().put("q", "bitteFits").put("id", deviceId)) != true) return "refused"
        val req = JSONObject().put("fromDeviceId", deviceId).put("fromDisplayName", displayName).put("fromPublicKeyJwk", publicKeyJwk)
        alId?.let { req.put("fromAlId", it) }
        val payload = JSONObject(inbox(false, JSONObject().put("q", "scan").put("req", req.toString())) as String)
        val sent = if (inbox(false, JSONObject().put("q", "gate").put("payload", payload.toString()).put("tier", tier())) != true) "silent" else queue(payload)
        if (sent == "stored") runCatching { onQueued?.invoke() }
        val waits = inbox(false, JSONObject().put("q", "waits").put("sent", sent)) == true
        val f = JSONObject().put("deviceId", deviceId).put("displayName", displayName).put("alId", alId ?: JSONObject.NULL).put("sent", sent).put("waits", waits)
        val plan = notes(JSONObject().put("q", "bittePlan").put("f", f)) as? JSONObject ?: return sent
        if (!plan.optBoolean("record")) return sent
        val relayId = if (plan.optBoolean("relayless")) "" else {
            migrate()
            ((relay(JSONObject().put("q", "current").put("payload", JSONObject(plan.getString("payload")))).orNull()) as? JSONObject)?.optString("relayId").orEmpty()
        }
        val bitte = JSONObject(plan.getString("bitte")).put("relayId", relayId).put("askedAt", now)
        runCatching { notesAct(JSONObject().put("op", "add").put("bitte", bitte.toString()).put("norm", alIdNorm())) }
        return sent
    }

    /**
     * `requestCalendarInviteApproval` (4175): the guardians asked about one
     * held invitation (card 2 `parentInbox` q `calendarInviteAsk`). Strict:
     * true only when the question lies in the queue.
     */
    fun askCalendarInvite(held: String): Boolean {
        val payload = (inbox(false, JSONObject().put("q", "calendarInviteAsk").put("inv", held)).orNull() as? String)?.let(::JSONObject) ?: return false
        return sendReport(payload)
    }

    /**
     * `sendCalendarInviteWithdrawal`: the guardians' card of an invitation its
     * organizer took back (4175) goes — card 2 `parentInbox` q
     * `calendarInviteWithdrawal`, through the tier's gate into the queue.
     */
    fun withdrawCalendarInvite(eventId: String): Boolean {
        return sendReport(JSONObject(inbox(false, JSONObject().put("q", "calendarInviteWithdrawal").put("id", eventId)) as String))
    }

    /**
     * `requestSpaceJoinApproval`: the guardians asked about a house ([payload]:
     * the core's `space_join_request`), through the tier's gate into the queue.
     * Answers where it lies, as [askForContact].
     */
    fun askHouse(payload: String): String {
        if (inbox(false, JSONObject().put("q", "gate").put("payload", payload).put("tier", tier())) != true) return "silent"
        val sent = queue(JSONObject(payload))
        if (sent == "stored") runCatching { onQueued?.invoke() }
        return sent
    }

    /** `sendGuardianRelay`: a report through the tier's gate into the queue; true when it lies there. */
    private fun sendReport(payload: JSONObject): Boolean {
        if (inbox(false, JSONObject().put("q", "gate").put("payload", payload.toString()).put("tier", tier())) != true) return false
        val stored = queue(payload) == "stored"
        if (stored) runCatching { onQueued?.invoke() }
        return stored
    }

    /** `guardianAskReasonKey`: the text key the child reads where its ask did not go out; null when it waits. */
    fun reasonKey(sent: String): String? =
        inbox(false, JSONObject().put("q", "reason").put("sent", sent).put("failure", JSONObject.NULL)).orNull() as? String

    /** `guardianNotifyTier`: `wake` or `none`, over the local and the server's level (card 4 `family` `tier`). */
    internal fun tier(): String {
        val local = core.ask(CARD_APP, "fsk", JSONObject().put("q", "localLevel")).orNull()
        val server = (core.ask(CARD_APP, "fsk", JSONObject().put("q", "serverAccount")).orNull() as? JSONObject)?.opt("level").orNull()
        return core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "tier").put("local", local ?: JSONObject.NULL).put("server", server ?: JSONObject.NULL)) as? String ?: ""
    }

    /**
     * `queueGuardianRelay`: a report that travels as it is, held in the queue
     * (op `queue`). `stored` when it lies there; native holds no shelf beside
     * the key store, so anything else is `nowhere` or `refused`.
     */
    private fun queue(payload: JSONObject): String {
        val key = relay(JSONObject().put("q", "key").put("payload", payload)) as? String
        if (key.isNullOrEmpty()) return "refused"
        if (relay(JSONObject().put("q", "fits").put("json", payload.toString())) != true) return "refused"
        migrate()
        val r = relayAct(JSONObject().put("op", "queue").put("payload", payload.toString()).put("relayId", newRelayId()).put("shelfMax", SHELF_MAX)) as? JSONObject
            ?: return "nowhere"
        if (r.opt("refused").orNull() != null) return "refused"
        return if (r.optBoolean("stored")) "stored" else "nowhere"
    }

    /** `bittenAlIdNorm`: each raw AL-ID of the asks' store with its normal form (null when it has none). */
    private fun alIdNorm(): JSONObject {
        val out = JSONObject()
        val raw = notes(JSONObject().put("q", "alIds")) as? JSONArray ?: return out
        for (i in 0 until raw.length()) {
            val id = raw.optString(i)
            out.put(id, ShortCodeRedeem.normalizeAlId(id) ?: JSONObject.NULL)
        }
        return out
    }

    private fun notes(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "guardianNotes", q)

    private fun notesAct(op: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("guardianNotes", op).toString())).nextValue()

    /**
     * The guardian devices a report is sealed for, `[{deviceId, jwk|null}]`
     * (q `devices`, purpose `reports`; `state`: only proven devices with their own key, 4478n).
     */
    internal fun recipients(purpose: String = "reports"): JSONArray {
        val out = relay(JSONObject().put("q", "devices").put("guardians", guardianFacts().toString()).put("purpose", purpose))
        return when (out) {
            is String -> JSONArray(out)
            is JSONArray -> out
            else -> JSONArray()
        }
    }

    /**
     * `guardianDeviceFacts`: each anchored guardian with the key it is known
     * by (the contact's, else the learned one) and his shared device list; no
     * attested list on native yet.
     */
    internal fun guardianFacts(): JSONArray {
        val guardians = (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")) as? String)?.let(::JSONArray) ?: JSONArray()
        val contacts = NameFacts(core).contacts()
        val out = JSONArray()
        for (i in 0 until guardians.length()) {
            val id = guardians.opt(i)?.let { if (it == JSONObject.NULL) "" else it.toString() } ?: ""
            val key = if (id.isEmpty()) null else contacts.firstOrNull { it.optString("deviceId") == id }?.optJSONObject("publicKeyJwk") ?: learned(id)
            val devices = if (id.isEmpty()) JSONArray() else rosterDevices(id)
            out.put(JSONObject().put("id", id).put("key", key ?: JSONObject.NULL).put("devices", devices).put("attested", JSONArray()))
        }
        return out
    }

    /** `guardianDevicesFor(purpose)`: the guardian device ids for [purpose] (`pulls`: every device of a guardian now, key or not). */
    internal fun deviceIds(purpose: String): List<String> {
        val out = relay(JSONObject().put("q", "devices").put("guardians", guardianFacts().toString()).put("purpose", purpose))
        val list = when (out) {
            is String -> runCatching { JSONArray(out) }.getOrNull()
            is JSONArray -> out
            else -> null
        } ?: return emptyList()
        return (0 until list.length()).mapNotNull { list.opt(it)?.let { v -> (v as? JSONObject)?.optString("deviceId") ?: v.toString() } }
    }

    /** `guardianRosters`: each guardian with the device ids known of him. */
    internal fun rosters(): JSONArray {
        val guardians = (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")) as? String)?.let(::JSONArray) ?: JSONArray()
        val out = JSONArray()
        for (i in 0 until guardians.length()) {
            val id = guardians.opt(i)?.let { if (it == JSONObject.NULL) "" else it.toString() } ?: ""
            val devices = if (id.isEmpty()) JSONArray() else rosterDevices(id)
            out.put(JSONObject().put("id", id).put("devices", JSONArray((0 until devices.length()).map { devices.getJSONObject(it).opt("deviceId")?.let { d -> if (d == JSONObject.NULL) "" else d.toString() } ?: "" })))
        }
        return out
    }

    /** Whether the account names any guardian at all. */
    internal fun guardiansAny(): Boolean {
        val guardians = (core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")) as? String)?.let(::JSONArray) ?: return false
        return (0 until guardians.length()).any { guardians.opt(it)?.let { v -> v != JSONObject.NULL && v.toString().isNotEmpty() } == true }
    }

    /** `loadItems`: the held entries (relay ids given first). */
    internal fun items(): JSONArray {
        migrate()
        val text = relay(JSONObject().put("q", "items")) as? String ?: return JSONArray()
        return runCatching { JSONArray(text) }.getOrDefault(JSONArray())
    }

    /** The seal of [payload] for [recipients] (q `seal`): `{sealed, failed}`, null when it threw. */
    internal fun seal(payload: JSONObject, recipients: JSONArray): JSONObject? =
        runCatching { relay(JSONObject().put("q", "seal").put("json", payload.toString()).put("recipients", sealingKeys(recipients))) as JSONObject }.getOrNull()

    internal fun ask(q: JSONObject): Any? = relay(q)

    internal fun act(op: JSONObject): Any? = relayAct(op)

    /** Each recipient's key as the seal takes it: the certified seal key, else the identity key (`getSealingKey`). */
    internal fun sealingKeys(recipients: JSONArray): JSONArray {
        val out = JSONArray()
        for (i in 0 until recipients.length()) {
            val r = recipients.getJSONObject(i)
            val device = r.getString("deviceId")
            val jwk = r.optJSONObject("jwk")
            val seal = jwk?.let {
                (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "sealing").put("device", device).put("identity", it.toString())).orNull() as? String)?.let(::JSONObject)
            } ?: jwk
            out.put(JSONObject().put("deviceId", device).put("jwk", seal ?: JSONObject.NULL))
        }
        return out
    }

    private fun request(req: Stranger): JSONObject {
        val o = JSONObject().put("fromDeviceId", req.fromDeviceId).put("fromDisplayName", req.fromDisplayName ?: JSONObject.NULL)
        req.fromPublicKeyJwk?.let { o.put("fromPublicKeyJwk", it) }
        o.put("kind", req.kind)
        req.preview?.let { o.put("preview", it) }
        req.fromAlId?.let { o.put("fromAlId", it) }
        return o
    }

    private fun learned(id: String): JSONObject? =
        (core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", id)).orNull() as? String)?.let(::JSONObject)

    /** `getContactDevices` as the facts wire them: `{deviceId, key}`. */
    private fun rosterDevices(id: String): JSONArray {
        val text = core.ask(CARD_ACCOUNT, "rosters", JSONObject().put("q", "devices").put("contact", id)) as? String ?: return JSONArray()
        val list = JSONArray(text)
        val out = JSONArray()
        for (i in 0 until list.length()) {
            val d = list.optJSONObject(i) ?: continue
            out.put(JSONObject().put("deviceId", d.opt("deviceId") ?: JSONObject.NULL).put("key", d.opt("publicKeyJwk") ?: JSONObject.NULL))
        }
        return out
    }

    /** `loadItems`: an entry without its relay id gets one. */
    private fun migrate() {
        val missing = (relay(JSONObject().put("q", "missing")) as? Number)?.toInt() ?: 0
        if (missing > 0) relayAct(JSONObject().put("op", "migrate").put("ids", JSONArray((0 until missing).map { newRelayId() })))
    }

    /** `newRelayId`: 12 random bytes as hex. */
    private fun newRelayId(): String = ByteArray(12).also(random::nextBytes).joinToString("") { "%02x".format(it) }

    private fun relay(q: JSONObject): Any? = core.ask(CARD_ACCOUNT, "guardianRelay", q)

    private fun relayAct(op: JSONObject): Any? =
        JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("guardianRelay", op).toString())).nextValue()

    /**
     * `askInbox`: card 2 `parentInbox`, answering the core's needs (`dateParse`,
     * `rid`) as the web does.
     */
    private fun inbox(act: Boolean, body: JSONObject): Any? {
        val answers = JSONObject()
        while (true) {
            val call = JSONObject().put("parentInbox", JSONObject(body.toString()).put("answers", answers)).toString()
            val out = JSONTokener(if (act) core.act(CARD_ACCOUNT, call) else core.query(CARD_ACCOUNT, call)).nextValue()
            val need = (out as? JSONObject)?.optJSONArray("need") ?: return out
            for (i in 0 until need.length()) {
                val n = need.getJSONObject(i)
                val args = n.getJSONArray("args")
                answers.put(n.getString("key"), when (n.getString("fn")) {
                    "dateParse" -> parseDate(args.opt(0)?.takeIf { it != JSONObject.NULL }?.let { JSONTokener(it.toString()).nextValue() as? String })
                    "rid" -> "${JSONTokener(args.getString(0)).nextValue()}_${System.currentTimeMillis().toString(36)}_${(random.nextDouble() * 2_176_782_336L).toLong().toString(36).padStart(6, '0').take(6)}"
                    else -> throw IllegalStateException("parent inbox: the core asked ${n.getString("fn")}")
                })
            }
        }
    }

    /** `Date.parse` for the ISO stamps the core asks about; null where it does not parse. */
    internal fun parseDate(s: String?): Any {
        if (s == null) return JSONObject.NULL
        val formats = listOf("yyyy-MM-dd'T'HH:mm:ss.SSSX", "yyyy-MM-dd'T'HH:mm:ssX", "yyyy-MM-dd")
        for (f in formats) {
            val df = java.text.SimpleDateFormat(f, java.util.Locale.ROOT).apply { timeZone = java.util.TimeZone.getTimeZone("UTC"); isLenient = false }
            runCatching { return df.parse(s)!!.time }
        }
        return JSONObject.NULL
    }

    companion object {
        /** `LOCAL_SHELF_MAX_CHARS` (local-store.ts). */
        const val SHELF_MAX = 512 * 1024
    }
}
