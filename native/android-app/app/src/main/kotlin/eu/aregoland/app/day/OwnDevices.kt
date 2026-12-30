package eu.aregoland.app.day

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/*
 * What changed here, noted in the account's history (card 2 `sync`) for the
 * person's own devices: the web's `syncUpsert`, `syncRemove` and
 * `syncValueChanged` (`sync-engine.ts`). Whoever changed a record notes it
 * AFTER the store took it; what another person sent is noted the same way,
 * because only one of my devices may have received it.
 */

/** The one entry of a value pot (`sync-engine.ts`). */
private const val VALUE_ID = "v"

/** `POT_EVENT` (`calendar-sync.ts`): my own appointments. */
internal const val POT_EVENT = "cal_event"

/** `syncUpsert`: the entry [id] of [pot] is new or changed, with its own [stamp] (`updatedAt`). */
internal fun AppCore.noteChanged(pot: String, id: String, stamp: String) {
    syncNote(
        JSONObject().put("op", "upsert").put("pot", pot).put("id", id)
            .put("stamp", stamp).put("hidden", false).put("vol", false).put("origin", deviceName()).put("resend", false),
    )
}

/** `syncRemove`: the entry [id] of [pot] is gone; the deletion note keeps every device from bringing it back. */
internal fun AppCore.noteRemoved(pot: String, id: String) {
    syncNote(
        JSONObject().put("op", "remove").put("pot", pot).put("ids", JSONArray().put(id)).put("many", false)
            .put("origin", deviceName()).put("at", System.currentTimeMillis()).put("hidden", JSONArray().put(false)),
    )
}

/** `syncValueChanged`: a setting that is one value of the account — its stamp under [key] when [text] is new, then the note. */
internal fun AppCore.noteValue(pot: String, text: String, key: String = "aregoland_sync_at_$pot") {
    val plan = JSONTokener(
        syncNote(JSONObject().put("op", "valueSend").put("pot", pot).put("key", key).put("ser", text)),
    ).nextValue().orNull() as? JSONObject
    if (plan?.optBoolean("send") == true) noteChanged(pot, VALUE_ID, plan.optString("updatedAt"))
}

/** `broadcastEventUpsert`: an own appointment as it was stored. */
internal fun AppCore.noteEvent(ev: JSONObject) = noteChanged(POT_EVENT, ev.optString("id"), ev.member("updatedAt") as? String ?: "")

/** `broadcastInvitationAdd`: a received invitation as it was stored. */
internal fun AppCore.noteInvitation(inv: JSONObject) = noteChanged(POT_INVITATION, inv.optString("eventId"), inv.member("updatedAt") as? String ?: "")

/** One action of card 2's `sync`; its answer as text. */
internal fun AppCore.syncNote(note: JSONObject): String = act(CARD_ACCOUNT, JSONObject().put("sync", note).toString())

private fun AppCore.deviceName(): String = ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""

/**
 * An own calendar written as the core planned it (`events` `upsertPlan`,
 * `deletePlan`, `skipDayPlan`), then every appointment the plan names noted:
 * `changed` and `updated` as they are now, `removed` as gone. A time block
 * paused for an appointment follows it (3485): deleted or moved off the day,
 * the block stands there again (`blocks` `followEvents`; the web's commit).
 */
internal fun AppCore.storePlan(plan: JSONObject) {
    val before = askDay("events", "load")
    actDay("events", "save", JSONObject().put("events", plan.opt("next")))
    val changed = plan.optJSONArray("changed")
    for (i in 0 until (changed?.length() ?: 0)) changed?.optJSONObject(i)?.optJSONObject("event")?.let { noteEvent(it) }
    (plan.member("updated") as? JSONObject)?.let { noteEvent(it) }
    (plan.member("removed") as? JSONObject)?.let { noteRemoved(POT_EVENT, it.optString("id")) }
    val stamp = isoNow()
    val followed = actDay("blocks", "followEvents", JSONObject().put("prev", before ?: JSONArray()).put("next", plan.opt("next")).put("stamp", stamp)) as? JSONObject
    val blocks = followed?.optJSONArray("changed")
    for (i in 0 until (blocks?.length() ?: 0)) (blocks?.opt(i) as? String)?.let { noteChanged(DayBlocks.POT, it, stamp) }
}
