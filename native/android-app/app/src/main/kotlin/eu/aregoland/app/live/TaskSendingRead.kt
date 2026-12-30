package eu.aregoland.app.live

import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.Shared
import eu.aregoland.app.day.TaskSending
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What the creator of a shared task or list reads about its sendings (4477vi,
 * card 0 0.1.68) — the web's `readTaskSendingState`, `readWithdrawalState`
 * and `resendTaskSendings` over [SendingFacts], and the Nachklang
 * (`withdrawal-echo.ts`; the core's part `echo`), which stays on this device.
 */
internal class TaskSendingRead(private val core: AppCore, private val outbox: LineOutbox) {
    private val facts = SendingFacts(core, outbox)

    /** How far each of [things] is; one nothing was sent for is missing. */
    fun states(things: List<Shared>, me: String): List<TaskSending> = outbox.read {
        val waiting = facts.orders(FAMILY)
        things.mapNotNull { state(it, me, waiting) }
    } ?: emptyList()

    private fun state(t: Shared, me: String, waiting: JSONArray): TaskSending? {
        val orders = facts.naming(waiting, t.id)
        val invite = facts.record("taskInvite", t.kind, t.id)
        val first = facts.record("taskInviteFirst", t.kind, t.id)
        val removal = facts.record("withdraw", t.kind, t.id)
        // The states it sends on: one record for a task, one per entry for a list.
        val prefix = if (t.list) facts.id("listItemPrefix", t.id).orEmpty() else ""
        val status = statuses(t, prefix)
        val q = JSONObject().put("q", "srState").put("kind", "task").put("object", t.kind).put("id", t.id)
            .put("members", JSONArray(t.members)).put("me", me).put("task", JSONArray(orders))
            .put("invite", invite ?: JSONObject.NULL).put("first", first ?: JSONObject.NULL).put("removal", removal ?: JSONObject.NULL)
            .put("status", JSONArray(status)).put("prefix", prefix)
            .put("same", facts.samePairs(t.members + facts.targets(orders) + facts.devicesOf(status + listOf(invite, first, removal))))
            .put("now", now())
        val r = outbox.deliveryAsk(q) as? JSONObject ?: return null
        val state = r.opt("state").orNull() as? String ?: return null
        return TaskSending(t, state, r.optString("word") == "change", r.optBoolean("hasEnded"), (r.opt("nextChangeAt").orNull() as? Number)?.toLong())
    }

    private fun statuses(t: Shared, prefix: String): List<String> = if (t.list) {
        if (prefix.isEmpty()) emptyList() else facts.records(prefix)
    } else {
        listOfNotNull(facts.record("taskStatus", t.id))
    }

    /**
     * „Erneut senden": every order of [t] whose trying ended gets a new
     * deadline and goes out as it was parked, to those still in it. Returned
     * is who gets it as it stands now instead: their order already left the
     * queue (`resendLeftTaskInvitation`, 3644).
     */
    fun resend(t: Shared): List<String> = outbox.read {
        val waiting = facts.orders(FAMILY)
        val orders = (0 until waiting.length()).mapNotNull { waiting.optJSONObject(it) }
        val rows = orders.map { o ->
            val item = o.optJSONObject("order")
            val row = JSONObject().put("target", o.optString("target"))
            for (k in listOf("kind", "taskId", "listId")) row.put(k, item?.opt(k) as? String ?: JSONObject.NULL)
            row
        }
        val picked = outbox.deliveryAsk(
            JSONObject().put("q", "sa").put("part", "task").put("object", t.kind).put("id", t.id).put("members", JSONArray(t.members))
                .put("same", facts.samePairs(t.members + facts.targets(orders))).put("orders", JSONArray(rows)),
        ) as? JSONArray
        val again = LinkedHashSet<String>()
        for (i in 0 until (picked?.length() ?: 0)) {
            val o = orders.getOrNull(picked!!.optInt(i, -1)) ?: continue
            val target = o.optString("target")
            if (outbox.queueAct(JSONObject().put("op", "qResend").put("now", now()).put("target", target).put("receipt", o.optString("receipt"))) == true) again.add(target)
        }
        again.forEach { outbox.sendAgain(it, FAMILY) }
        val records = listOf(facts.record("taskInvite", t.kind, t.id)) +
            if (t.list) statuses(t, facts.id("listItemPrefix", t.id).orEmpty()) else listOf(facts.record("taskStatus", t.id))
        facts.strings(
            outbox.deliveryAsk(
                JSONObject().put("q", "sa").put("part", "taskLeft").put("records", JSONArray(records.map { it ?: JSONObject.NULL }))
                    .put("members", JSONArray(t.members)).put("same", facts.samePairs(t.members + facts.devicesOf(records, reached = false))),
            ) as? JSONArray,
        )
    } ?: emptyList()

    /** `noteWithdrawalEcho`: the snapshot of what is deleted here, before its withdrawal goes. */
    fun note(snapshot: JSONObject) {
        outbox.read { echo(JSONObject().put("op", "note").put("echo", snapshot.toString())) }
    }

    /**
     * `readShownEchoes`: the snapshots to show, each with its `state` and
     * `endedTargets`, and `nextChangeAt`; one whose withdrawal is over there
     * goes from the device in the same pass, one 30 days old too (6929).
     */
    fun echoes(): JSONObject? = outbox.read(::shownEchoes)

    /** At start, in the background: a snapshot that is over goes although nobody opens Alltag (6929). */
    fun tidy() = outbox.onThread("") { shownEchoes() }

    private fun shownEchoes(): JSONObject? {
        val all = (core.ask(CARD_APP, "echo", JSONObject().put("q", "load")) as? String)?.let(::JSONArray) ?: JSONArray()
        if (all.length() == 0) return null
        val states = JSONArray()
        for (i in 0 until all.length()) states.put(all.optJSONObject(i)?.let { withdrawal(it.optString("object"), it.optString("id")) } ?: JSONObject())
        val shown = echo(JSONObject().put("op", "shown").put("states", states.toString()).put("now", now()))?.opt("shown") as? String
        return shown?.let(::JSONObject)
    }

    /** `readWithdrawalState`. */
    private fun withdrawal(kind: String, id: String): JSONObject? {
        val record = facts.record("withdraw", kind, id)
        val orders = facts.ordersNaming(if (kind == "event") "calendar" else FAMILY, id)
        return outbox.deliveryAsk(
            JSONObject().put("q", "srState").put("kind", "withdrawal").put("object", kind).put("id", id).put("record", record ?: JSONObject.NULL)
                .put("orders", JSONArray(orders)).put("same", facts.samePairs(facts.targets(orders) + facts.devicesOf(record))).put("now", now()),
        ) as? JSONObject
    }

    private fun echo(action: JSONObject): JSONObject? =
        JSONTokener(core.act(CARD_APP, JSONObject().put("echo", action).toString())).nextValue() as? JSONObject

    private fun now(): Long = System.currentTimeMillis()

    private companion object {
        /** The queue's family of the tasks, their wake-up's kind too. */
        const val FAMILY = "task"
    }
}
