package eu.aregoland.app.live

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.people.NameFacts
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject

/** With whom device lists are exchanged, both ways (the web's `isRosterPeer`, `isFamilyRosterPeer`, 3977). */
internal class RosterPeers(private val core: AppCore) {
    private val names = NameFacts(core)

    /** A contact, a child of mine or a guardian of mine. */
    fun any(peer: String): Boolean = peer.isNotEmpty() && (names.contacts().any { it.optString("deviceId") == peer } || family(peer))

    /** The family line: only it gets and shows the names of the devices. */
    fun family(peer: String): Boolean = peer.isNotEmpty() && (child(peer) || peer in guardians())

    fun child(peer: String): Boolean {
        val all = JSONArray(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")).orNull() as? String ?: return false)
        return (0 until all.length()).any { all.optJSONObject(it)?.optString("childId") == peer }
    }

    fun guardians(): Set<String> {
        val all = JSONArray(core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "guardians")).orNull() as? String ?: return emptySet())
        return (0 until all.length()).mapNotNull { all.opt(it) as? String }.toSet()
    }
}
