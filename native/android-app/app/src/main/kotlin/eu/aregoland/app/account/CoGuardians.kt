package eu.aregoland.app.account

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.provenOn
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The other guardians of my children (6838, cards 4.12, 11.14) — the web's
 * `co-guardian.ts`. A child names its guardians in its own round (card 2
 * `familyRound`). Two guardians need not be contacts of each other, yet their
 * child's family packets travel between them: the pair rooms stand for them
 * too ([eu.aregoland.app.live.PairRooms]) and the sender gate takes them as
 * co-members, not strangers ([eu.aregoland.app.live.LineInbox]).
 *
 * Blocking (core store): off the main thread.
 */
internal class CoGuardians(private val core: AppCore) {
    /** Every guardian the rounds of my linked children name (me among them). */
    fun ids(): List<String> {
        val children = (core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")).orNull() as? String)?.let(::JSONArray) ?: return emptyList()
        return (0 until children.length()).mapNotNull { children.optJSONObject(it)?.optString("childId") }
            .flatMap { core.roundGuardians(it).orEmpty() }.filter { it.isNotEmpty() }.distinct()
    }

    /** `isCoGuardian`: [device] is a named guardian, or a PROVEN further device of one. */
    fun has(device: String): Boolean {
        if (device.isEmpty()) return false
        val named = ids()
        return device in named || (named.isNotEmpty() && named.any(core.provenOn(device)))
    }
}

/** `getFamilyRound(child)?.guardianIds`; null without a round. */
internal fun AppCore.roundGuardians(child: String): List<String>? {
    if (child.isEmpty()) return null
    val text = ask(CARD_ACCOUNT, "familyRound", JSONObject().put("q", "round").put("child", child)).orNull() as? String ?: return null
    val ids = (JSONTokener(text).nextValue() as? JSONObject ?: return null).optJSONArray("guardianIds")
    return (0 until (ids?.length() ?: 0)).mapNotNull { ids?.opt(it) as? String }
}
