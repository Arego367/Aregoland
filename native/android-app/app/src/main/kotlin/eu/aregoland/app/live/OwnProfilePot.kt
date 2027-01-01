package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.isoMs
import eu.aregoland.app.people.MyCode
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * `own_profile` (card 2 2.7.12; cover 4476, part 4476ea) — the web's
 * `own-profile-sync.ts` as a value pot (`potSpecForValue`): one entry with a
 * fixed id, the later change wins by its own stamp, a value of `null` is
 * „Profildaten löschen". What it carries, what taking it writes and which
 * value wins are the core's (card 4 `profileShare` `own` / `ownTake`, card 2
 * `sync` `valueRow` / `valueTake` / `valueTaken`); the name goes into the
 * identity's record as well.
 *
 * Only taking and passing on: the phone has no screen that changes the
 * profile yet (7352). The withdrawal reaches the contacts from the device it
 * was made on; the native app shares no profile with them so far.
 */
internal class OwnProfilePot(private val core: AppCore) : SyncPot(NAME) {
    override fun idOf(item: JSONObject) = ID

    override fun stampOf(item: JSONObject) = item.opt("updatedAt") as? String ?: ""

    override fun wire() {
        sync(JSONObject().put("op", "valueWire").put("pot", NAME).put("key", STAMP_KEY).put("ser", value()))
    }

    override fun read(): List<JSONObject> {
        val value = value()
        val at = core.ask(CARD_ACCOUNT, "sync", JSONObject().put("q", "valueRow").put("key", STAMP_KEY).put("empty", value == "null")).orNull() as? String
            ?: return emptyList()
        return listOf(JSONObject().put("id", ID).put("value", JSONTokener(value).nextValue()).put("updatedAt", at))
    }

    override fun take(item: JSONObject): Boolean {
        val has = item.has("value")
        val value = if (has) item.get("value").toString() else ""
        val at = stampOf(item)
        val plan = sync(
            JSONObject().put("op", "valueTake").put("pot", NAME).put("key", STAMP_KEY).put("has", has).put("oldest", false)
                .put("cur", has && value() != "null").put("curAt", 0).put("incAt", 0).put("stampMs", if (has) stamp() else 0L)
                .put("incTs", if (has) isoMs(at) else 0L).put("refused", false).put("ser", value),
        )
        if (!plan.optBoolean("take")) {
            if (plan.optBoolean("deferred")) throw NotYet()
            return false
        }
        val stored = store(value)
        val done = sync(
            JSONObject().put("op", "valueTaken").put("pot", NAME).put("key", STAMP_KEY).put("ok", stored)
                .put("stampMs", if (stored) stamp() else 0L).put("updatedAt", at).put("incTs", isoMs(at)),
        )
        if (done.optBoolean("deferred")) throw NotYet()
        Log.i(TAG, if (value == "null") "own profile deleted by an own device" else "own profile taken from an own device")
        return true
    }

    /** A value is overwritten, never taken out. */
    override fun drop(id: String) = false

    /** False when the store refused it. */
    private fun store(value: String): Boolean {
        val done = act(CARD_PEOPLE, "profileShare", JSONObject().put("op", "ownTake").put("value", value)) as? JSONObject ?: return false
        if (!done.optBoolean("stored")) return false
        if (done.optBoolean("clear")) act(CARD_ACCOUNT, "identity", JSONObject().put("op", "clearSyncedName"))
        if (done.optBoolean("takeName")) (done.opt("name") as? String)?.let { act(CARD_ACCOUNT, "identity", JSONObject().put("op", "syncName").put("name", JSONTokener(it).nextValue())) }
        return true
    }

    /** What the own devices get, as JSON text; `null` for no profile. */
    private fun value(): String {
        val q = JSONObject().put("q", "own").put("name", core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "nameText")).orNull() as? String ?: "")
        core.local(MyCode.PROFILE_KEY)?.let { q.put("stored", it) }
        return core.ask(CARD_PEOPLE, "profileShare", q) as String
    }

    private fun stamp(): Long = isoMs(core.local(STAMP_KEY).orEmpty())

    private fun sync(a: JSONObject): JSONObject = act(CARD_ACCOUNT, "sync", a) as? JSONObject ?: JSONObject()

    private fun act(card: UByte, part: String, a: JSONObject): Any? = JSONTokener(core.act(card, JSONObject().put(part, a).toString())).nextValue().orNull()

    companion object {
        private const val TAG = "OwnProfilePot"
        const val NAME = "own_profile"
        const val STAMP_KEY = "aregoland_own_profile_sync_at"

        /** `VALUE_ID` of the web's engine. */
        private const val ID = "v"
    }
}
