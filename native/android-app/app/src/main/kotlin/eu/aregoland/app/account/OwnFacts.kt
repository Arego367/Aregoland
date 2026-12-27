package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject

/**
 * What the account says about itself, each the web's own question (cover
 * 4477d/4477ad): the age level, whether it is a child account (child-lock.ts
 * `isChildAccount`), whether a child decides for itself.
 */
class OwnFacts(private val core: AppCore) {

    fun fsk(q: String): Any? = core.ask(CARD_APP, "fsk", JSONObject().put("q", q))

    fun identity(q: String): Any? = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", q))

    /** `loadFskLevel`. */
    fun level(): Int = (fsk("level") as? Number)?.toInt() ?: 0

    /** `isChildSelfDetermined`. */
    fun selfDetermined(): Boolean = fsk("selfDetermined") == true

    /** `isAdultLevel` (6937): level 18. */
    fun adultLevel(): Boolean = level() >= 18

    /** `isChildAccount`: the core's rule over the stored flag and the server's word. */
    fun childAccount(): Boolean {
        val server = (fsk("serverAccount") as? JSONObject)?.opt("isChild")
        val q = JSONObject().put("q", "childAccount").put("unsaved", false).put("local", identity("childFlag") == true)
        if (server != null) q.put("server", server)
        return core.ask(CARD_ACCOUNT, "guardianLock", q) == true
    }

    /** `isChildLocked()`: card 2 `guardianLock` `limit` `locked` over [childAccount] and [level]. */
    fun childLocked(): Boolean = core.ask(
        CARD_ACCOUNT, "guardianLock",
        JSONObject().put("q", "limit").put("what", "locked").put("f", JSONObject().put("child", childAccount()).put("level", level())),
    ) == true

    /** One of child-lock.ts's gates (`gate(name)`). */
    fun gate(name: String): Any? =
        core.ask(CARD_ACCOUNT, "guardianLock", JSONObject().put("q", "gate").put("gate", name).put("child", childAccount()).put("self", selfDetermined()))
}
