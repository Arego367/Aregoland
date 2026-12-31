package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.isoNow
import eu.aregoland.app.live.syncChanged
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * „Blockieren" of a person — the web's `blockContact` (`auth/contacts.ts`):
 * card 4 `blocked` `block` with an optional label (who it was, for the
 * blocked list), against the unblock's tombstone (card 2 `sync`
 * `tombstonedAt`, pot `blocked`; a fresh block overtakes it and clears it,
 * 370); a block that took is mirrored to the server in the background
 * ([ContactBans], 418b). The request dialog (4477aw) and the contact detail
 * (4477bh) block through this one place.
 */
class ContactBlock(private val core: AppCore, private val bans: ContactBans? = null) {

    /** `isBlocked(id)`: card 4 `blocked` `has`. */
    fun isBlocked(id: String): Boolean = core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", id)) == true

    /** Blocks [id]; [label] (`displayName`, `alId`) is what the blocked list keeps. Returns whether the block took (an unblock may be younger). */
    fun block(id: String, label: JSONObject? = null): Boolean {
        val tomb = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", POT_BLOCKED).put("id", id)) as? Number
        val a = JSONObject().put("op", "block").put("id", id).put("tomb", tomb?.toDouble() ?: 0.0)
        label?.let { a.put("label", it.toString()) }
        val r = people(a) as JSONObject
        if (r.optBoolean("clearTomb")) clearTomb(id)
        val blocked = r.optBoolean("blocked")
        if (blocked) {
            val at = isoNow()
            // The store keeps no block time; the own devices need it against an older unblock.
            val item = (r.opt("label").orNull() as? String)?.let(::JSONObject) ?: JSONObject()
            core.syncChanged(POT_BLOCKED, id, at, item.put("deviceId", id).put("blockedAt", at))
            bans?.registerLater(id)
        }
        return blocked
    }

    /** A block an own device sent ([item]: `deviceId`, `blockedAt`, the label); the server knows it from there. */
    fun take(item: JSONObject): Boolean {
        val id = item.optString("deviceId")
        val tomb = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "tombstonedAt").put("pot", POT_BLOCKED).put("id", id)) as? Number
        val r = people(JSONObject().put("op", "apply").put("item", item.toString()).put("tomb", tomb?.toDouble() ?: 0.0)) as JSONObject
        if (r.optBoolean("clearTomb")) clearTomb(id)
        return r.optBoolean("blocked")
    }

    /** An own device lifted the block of [id] (`internalUnblockContact`); false when none stood here. */
    fun lift(id: String): Boolean = people(JSONObject().put("op", "unblock").put("id", id)) == true

    private fun people(action: JSONObject): Any? = JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("blocked", action).toString())).nextValue()

    private fun clearTomb(id: String) {
        core.act(CARD_ACCOUNT, JSONObject().put("sync", JSONObject().put("op", "clear").put("pot", POT_BLOCKED).put("id", id)).toString())
    }

    companion object {
        /** The device-sync pot of the block list (the web's `definePot("blocked")`). */
        const val POT_BLOCKED = "blocked"
    }
}
