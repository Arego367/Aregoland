package eu.aregoland.app.account

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.house.askHouse
import eu.aregoland.core.AppCore
import eu.aregoland.core.PairSend
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Sends what waits in the guardians' queue (card 2 2.5.8, card 4 4.38;
 * cover 4477cs, part 2 of 4477cq) — the native side of the web's
 * `guardian-relay-outbox.ts` `runFlush`. Every rule is the core's (card 2
 * `guardianRelay`): whether a run sends at all (q `flushes`), which devices
 * count, are missing and can be served now (q `plan`), whether a set of
 * envelopes may go and its frame (q `set`), the wait for a receipt
 * (op `sent`, q `ackWait`, op `ackExpired`) and whether an entry is done or
 * held (op `settle`).
 *
 * Runs one after the other on one thread, so two occasions never read the
 * same delivery history before one writes it (the web's `flushChain`).
 * Best-effort and quiet: no line or no key, and the entry stays for the next
 * occasion. The frame goes over the signed-in server line
 * ([OwnSession.sendFrame]); the server passes it on only to guardian devices
 * that are connected and buffers nothing.
 *
 * What comes back on the line ([onFrame], cover 4477ct): the full presence
 * of `auth_ok` (a new line: what was in flight over the old one is cleared,
 * `reconnected`) and of `presence_update` (op `presence`, then a run); a
 * guardian device's sign-on asking for this child (`guardian_pull_child_state`
 * → op `returned`: a run at once or one trailing run after the core's gap,
 * op `backFire`); the guardian's signed receipt (`guardian_relay_ack` → op
 * `ack` — every check is the core's: this child, an anchored guardian device
 * with the key the message was sealed for, the signature, the account size —
 * then op `ackDone` and `settle`).
 *
 * Guardians who are away are woken without content (873s, cover 4477ef,
 * the web's `wakeGuardianDevices`): per run the devices the core names per
 * entry (op `itemWake`, collected once per device), and the devices whose
 * receipt did not come in time (op `ackExpired`) — only when the account's
 * tier wakes (q `wakes` over card 4 `family` `tier`), per device only for the
 * entries not woken for yet (q `unwoken`), a `family` wake-up through [wake];
 * its answer judged by q `wakeOutcome` (op `markWoken`, or once again after
 * the wake throttle).
 *
 * Not here: the pull at connect
 * (`pullFrames`), answering the guardian's pull itself
 * (`handleGuardianPullChildState`) and the child's own record that a guardian
 * has it (`noteGuardianBitteReached`).
 */
class GuardianRelaySend(
    private val core: AppCore,
    private val relay: GuardianRelay,
    private val session: OwnSession,
    /** This device's id (the child's), null before an identity stands. */
    private val me: () -> String?,
    /** `signData` by the device key for a signed notice; null when it would not sign. */
    private val sign: (String) -> String?,
    /** The device's public identity key, null before sign-in. */
    private val publicJwk: () -> JSONObject?,
) {
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "guardian-relay").apply { isDaemon = true } }

    /** A content-free `family` wake-up to a device; the callback hears the web's result word (`LineWake.wake`). */
    @Volatile
    var wake: ((target: String, answered: (String) -> Unit) -> Unit)? = null

    /**
     * One run after the ones before it. [anyBack]: a guardian device has just
     * signed on, so every device still missing counts as reachable.
     */
    fun flush(anyBack: Boolean = false) {
        runner.execute {
            try {
                run(anyBack)
            } catch (e: Exception) {
                Log.w(TAG, "flush failed: ${e.javaClass.simpleName}")
            }
        }
    }

    /** The line's roomless frames ([ServerFrames]): presence, a guardian's return, a receipt. */
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "auth_ok" -> presence(online(frame), reconnected = true)
            "presence_update" -> if (frame.optJSONObject("statuses") != null) presence(online(frame), reconnected = false)
            "guardian_pull_child_state" -> if (frame.opt("child_id") is String) later { returned(frame) }
            "guardian_relay_ack" -> if (frame.opt("child_id") is String) later { ack(frame) }
        }
    }

    /** `noteGuardianPresence`: the full presence, then a run. */
    private fun presence(online: List<String>, reconnected: Boolean) = later {
        relay.act(JSONObject().put("op", "presence").put("online", JSONArray(online)).put("reconnected", reconnected))
        run(false)
    }

    /** Who is online by this frame: every id that came with its key, and every status `true`. */
    private fun online(frame: JSONObject): List<String> {
        val ids = LinkedHashSet<String>()
        frame.optJSONObject("keys")?.keys()?.forEach { ids.add(it) }
        frame.optJSONObject("statuses")?.let { st -> st.keys().forEach { if (st.opt(it) == true) ids.add(it) } }
        return ids.filter { it.isNotEmpty() }
    }

    /** `noteGuardianReturned` + `runGuardianBack`: a run now, or one trailing run after the core's gap. */
    private fun returned(frame: JSONObject) {
        val child = me().orEmpty()
        val message = JSONObject().put("child_id", frame.opt("child_id") ?: JSONObject.NULL).put("pull_id", frame.opt("pull_id") ?: JSONObject.NULL)
        val plan = relay.act(JSONObject().put("op", "returned").put("message", message).put("child", child)) as? JSONObject ?: return
        if (plan.optBoolean("run")) {
            run(true)
            return
        }
        val timer = (plan.opt("timer") as? Number)?.toLong() ?: return
        if (backPending) return
        backPending = true
        runner.schedule({
            backPending = false
            try {
                relay.act(JSONObject().put("op", "backFire"))
                run(true)
            } catch (e: Exception) {
                Log.w(TAG, "back run failed: ${e.javaClass.simpleName}")
            }
        }, timer, TimeUnit.MILLISECONDS)
    }

    @Volatile
    private var backPending = false

    /** `handleGuardianRelayAck`: the core checks and books the receipt; a booked one is done for that device and settled. */
    private fun ack(frame: JSONObject) {
        val child = me().orEmpty()
        fun ask() = relay.act(
            JSONObject().put("op", "ack").put("message", frame).put("child", child)
                .put("recipients", relay.recipients()).put("guardians", relay.rosters()),
        ) as? JSONObject
        var out = ask() ?: return
        if (out.optString("verdict") == "ids") {
            relay.items()
            out = ask() ?: return
        }
        when (val verdict = out.optString("verdict")) {
            "noSize" -> Log.i(TAG, "ack_without_size")
            "marked" -> {
                if (!out.isNull("acked")) Log.i(TAG, "acked ${out.optInt("acked")}")
                if (out.has("stored") && !out.optBoolean("stored") && out.isNull("text")) return
                val relayId = frame.opt("relay_id") as? String ?: ""
                relay.act(JSONObject().put("op", "ackDone").put("relayId", relayId).put("device", frame.opt("device_id") as? String ?: ""))
                val recipients = relay.recipients()
                settle(relayId, JSONArray((0 until recipients.length()).map { recipients.getJSONObject(it).getString("deviceId") }))
            }
            else -> Log.i(TAG, "ack $verdict")
        }
    }

    /** One job on the relay's thread, after the ones before it. */
    private fun later(job: () -> Unit) {
        runner.execute {
            try {
                job()
            } catch (e: Exception) {
                Log.w(TAG, "relay job failed: ${e.javaClass.simpleName}")
            }
        }
    }

    private fun run(anyBack: Boolean) {
        if (relay.items().length() == 0) return
        // 1874 G: the end at the object first, before any exit below.
        pruneGone()
        val child = me() ?: return
        // 2912x: sealed entries whose devices all stopped being guardian devices.
        val ended = relay.act(JSONObject().put("op", "pruneEnded").put("current", JSONArray(relay.deviceIds("pulls"))).put("guardiansAny", relay.guardiansAny())) as? JSONObject
        ended?.optJSONArray("gone")?.let { if (it.length() > 0) Log.i(TAG, "dropped_recipients_gone ${it.length()}") }

        val recipients = relay.recipients()
        val live = JSONArray((0 until recipients.length()).map { recipients.getJSONObject(it).getString("deviceId") })
        relay.items()
        if (relay.ask(JSONObject().put("q", "flushes").put("live", recipients.length())) != true) return

        val items = relay.items()
        // 2912x: who is woken, collected over ALL entries — once per device and run.
        val toWake = LinkedHashSet<String>()
        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            val relayId = item.optString("relayId")
            val plan = relay.ask(
                JSONObject().put("q", "plan").put("item", item.toString()).put("anyBack", anyBack)
                    .put("live", live).put("current", JSONArray(relay.deviceIds("pulls"))).put("guardians", relay.rosters()),
            ) as? JSONObject ?: continue
            val reachable = plan.optJSONArray("reachable") ?: JSONArray()
            if (reachable.length() > 0) send(item, relayId, child, recipients, reachable)
            // After the send: whoever just got an envelope is not woken here (awaitAck does, if no receipt comes).
            val missing = plan.optJSONArray("missing") ?: JSONArray()
            (relay.act(JSONObject().put("op", "itemWake").put("relayId", relayId).put("missing", missing)) as? JSONArray)?.let { w ->
                for (n in 0 until w.length()) toWake.add(w.getString(n))
            }
            settle(relayId, live)
        }
        wakeDevices(toWake.toList(), catchUp = true)
    }

    /** `wakeGuardianDevices`: each device woken once for its unwoken entries, when the tier wakes. */
    private fun wakeDevices(ids: List<String>, catchUp: Boolean) {
        val wake = wake ?: return
        if (ids.isEmpty() || me() == null) return
        if (relay.ask(JSONObject().put("q", "wakes").put("tier", tier())) != true) return
        for (id in ids) {
            relay.items()
            val unwoken = relay.ask(JSONObject().put("q", "unwoken").put("device", id)) as? JSONArray ?: continue
            if (unwoken.length() == 0) continue
            runCatching {
                wake(id) { result ->
                    later {
                        val verdict = relay.ask(JSONObject().put("q", "wakeOutcome").put("result", result).put("catchUp", catchUp))
                        when (verdict) {
                            "woken" -> {
                                relay.items()
                                relay.act(JSONObject().put("op", "markWoken").put("relayIds", unwoken).put("device", id))
                            }
                            "again" -> runner.schedule({ later { wakeDevices(listOf(id), catchUp = false) } }, WAKE_THROTTLE_MS, TimeUnit.MILLISECONDS)
                        }
                    }
                }
            }
        }
    }

    /** `guardianNotifyTier`: card 4 `family` `tier` over the local and the server's level. */
    private fun tier(): String = relay.tier()

    /** One entry to the reachable devices: its own envelopes, or sealed now for every guardian device. */
    private fun send(item: JSONObject, relayId: String, child: String, recipients: JSONArray, reachable: JSONArray) {
        val entrySealed = item.optJSONArray("sealed")
        val sealed = if (entrySealed != null) {
            entrySealed
        } else {
            // Sealed for ALL guardian devices, not only the missing ones: the
            // envelope count stays that of a fresh report (no readable counter).
            val payload = (item.optJSONObject("payload") ?: JSONObject())
            val full = JSONObject(payload.toString()).put("child_id", child).put("relay_id", relayId)
            val out = relay.seal(signed(full), recipients)
            relay.act(JSONObject().put("op", "unsealed").put("relayId", relayId).put("failed", out?.optJSONArray("failed") ?: JSONArray()))
            out?.optJSONArray("sealed") ?: JSONArray()
        }
        val set = relay.ask(
            JSONObject().put("q", "set").put("sealed", sealed).put("live", recipients.length())
                .put("entrySealed", entrySealed != null).put("failed", 0),
        ) as? JSONObject ?: return
        if (!set.isNull("failed")) Log.i(TAG, "seal_failed ${set.optString("failed")}")
        val frame = set.optString("frame").takeIf { !set.isNull("frame") && it.isNotEmpty() } ?: return
        // Sent is not delivered: the devices now wait for their receipt.
        if (session.sendFrame(frame) == PairSend.SENT) {
            Log.i(TAG, "sent ${reachable.length()}")
            awaitAck(relayId, reachable)
        }
    }

    /** `awaitAck`: the core notes the send; after its wait, the devices without a receipt are woken. */
    private fun awaitAck(relayId: String, devices: JSONArray) {
        val sentAt = relay.act(JSONObject().put("op", "sent").put("relayId", relayId).put("devices", devices)) ?: return
        val wait = (relay.ask(JSONObject().put("q", "ackWait")) as? Number)?.toLong() ?: return
        runner.schedule({
            try {
                relay.items()
                val expired = relay.act(JSONObject().put("op", "ackExpired").put("relayId", relayId).put("devices", devices).put("sentAt", sentAt)) as? JSONArray
                val ids = (0 until (expired?.length() ?: 0)).map { expired!!.getString(it) }
                wakeDevices(ids, catchUp = true)
            } catch (e: Exception) {
                Log.w(TAG, "ack wait failed: ${e.javaClass.simpleName}")
            }
        }, wait, TimeUnit.MILLISECONDS)
    }

    /** `settleEntry`: done, held or still waiting — the core says. */
    private fun settle(relayId: String, live: JSONArray) {
        val out = relay.act(
            JSONObject().put("op", "settle").put("relayId", relayId).put("live", live)
                .put("current", JSONArray(relay.deviceIds("pulls"))).put("guardians", relay.rosters()),
        ) as? JSONObject ?: return
        when {
            out.has("done") -> Log.i(TAG, "done ${out.optInt("done")}")
            out.has("held") -> Log.i(TAG, "${out.optString("held")} ${out.optInt("known")}")
        }
    }

    /**
     * `pruneGoneRelays`: entries whose object is gone (q `gone`). Where the
     * core asks for a fact this phone does not hold ([gone]), the entry is
     * kept — keeping costs an envelope, dropping could mean a guardian never
     * learns of it (P16).
     */
    private fun pruneGone() {
        val items = relay.items()
        val at = JSONArray()
        for (n in 0 until items.length()) {
            val payload = items.optJSONObject(n)?.optJSONObject("payload") ?: continue
            val out = relay.ask(JSONObject().put("q", "gone").put("payload", payload).put("facts", gone(payload))) as? JSONObject ?: continue
            if (!out.has("ask") && out.optBoolean("gone")) at.put(n)
        }
        if (at.length() == 0) return
        Log.i(TAG, "dropped_object_gone ${at.length()}")
        relay.act(JSONObject().put("op", "pruneGone").put("at", at).put("count", items.length()))
    }

    /** What this phone knows of the object: a house the child asked about (4478du); the others stay asked. */
    private fun gone(payload: JSONObject): JSONObject {
        val facts = JSONObject()
        if (payload.optString("t") != "space_join_request") return facts
        val told = core.askHouse("roles", "loadSpaceJoinWishes")
        val wishes = (if (told is String) JSONArray(told) else told as? JSONArray) ?: return facts
        val wish = (0 until wishes.length()).mapNotNull(wishes::optJSONObject).firstOrNull { it.opt("spaceId") == payload.opt("space_id") }
        return facts.put("wish", wish ?: JSONObject.NULL)
    }

    /**
     * `signChildNotice`: a pure notice carries this device's signature over
     * the payload (card 2 `childAccount` q `noticeKind` / `noticeData` /
     * `noticeSigned`); other kinds, or no signature, go unchanged — unsigned
     * rather than not at all (P16).
     */
    private fun signed(payload: JSONObject): JSONObject {
        return runCatching { withSignature(payload) }.getOrNull() ?: payload
    }

    private fun withSignature(payload: JSONObject): JSONObject {
        if (account("noticeKind", JSONObject().put("t", payload.optString("t"))) != true) return payload
        val jwk = publicJwk() ?: return payload
        val data = account("noticeData", JSONObject().put("payload", payload.toString())) as? String ?: return payload
        val sig = sign(data) ?: return payload
        val out = account("noticeSigned", JSONObject().put("payload", payload.toString()).put("sig", sig).put("jwk", jwk.toString())) as? JSONObject ?: return payload
        return if (out.optBoolean("fits")) JSONObject(out.getString("payload")) else payload
    }

    private fun account(q: String, args: JSONObject): Any? = core.ask(CARD_ACCOUNT, "childAccount", args.put("q", q))

    private companion object {
        const val TAG = "GuardianRelaySend"

        /** `MESSAGE_WAKEUP_THROTTLE_MS`: the catch-up of a throttled wake. */
        const val WAKE_THROTTLE_MS = 20_000L
    }
}
