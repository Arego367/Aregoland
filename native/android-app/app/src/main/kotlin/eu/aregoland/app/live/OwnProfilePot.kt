package eu.aregoland.app.live

import android.util.Log
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.MyCode
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * `own_profile` (card 2 2.7.12; cover 4476, part 4476ea) — the web's
 * `own-profile-sync.ts` as a value pot ([ValuePot]); a value of `null` is
 * „Profildaten löschen". What it carries and what taking it writes are the
 * core's (card 4 `profileShare` `own` / `ownTake`); the name goes into the
 * identity's record as well.
 *
 * Only taking and passing on: the phone has no screen that changes the
 * profile yet (7352). The withdrawal reaches the contacts from the device it
 * was made on; the native app shares no profile with them so far.
 */
internal class OwnProfilePot(private val core: AppCore) : ValuePot(core, NAME, STAMP_KEY) {
    override fun taken(value: String) {
        Log.i(TAG, if (value == NONE) "own profile deleted by an own device" else "own profile taken from an own device")
    }

    /** False when the store refused it. */
    override fun store(value: String): Boolean {
        val done = act(CARD_PEOPLE, "profileShare", JSONObject().put("op", "ownTake").put("value", value)) as? JSONObject ?: return false
        if (!done.optBoolean("stored")) return false
        if (done.optBoolean("clear")) act(CARD_ACCOUNT, "identity", JSONObject().put("op", "clearSyncedName"))
        if (done.optBoolean("takeName")) (done.opt("name") as? String)?.let { act(CARD_ACCOUNT, "identity", JSONObject().put("op", "syncName").put("name", JSONTokener(it).nextValue())) }
        return true
    }

    override fun value(): String {
        val q = JSONObject().put("q", "own").put("name", core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "nameText")).orNull() as? String ?: "")
        core.local(MyCode.PROFILE_KEY)?.let { q.put("stored", it) }
        return core.ask(CARD_PEOPLE, "profileShare", q) as String
    }

    private fun act(card: UByte, part: String, a: JSONObject): Any? = JSONTokener(core.act(card, JSONObject().put(part, a).toString())).nextValue().orNull()

    companion object {
        private const val TAG = "OwnProfilePot"
        const val NAME = "own_profile"
        const val STAMP_KEY = "aregoland_own_profile_sync_at"
    }
}
