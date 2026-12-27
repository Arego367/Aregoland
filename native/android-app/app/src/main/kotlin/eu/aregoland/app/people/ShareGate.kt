package eu.aregoland.app.people

import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.member
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The consent gate for what others share with me (864; the web's
 * `share-consent.ts` `gateIncomingShare`). The order and the caps are the
 * core's (card 4 `consent` `gate`); this side answers its questions about the
 * sender and me. The names here are ids of the line's person: `proven`
 * says whether an id is the one on the other end.
 */
class ShareGate(
    private val core: AppCore,
    private val me: () -> String?,
    /** The first share of a sender that starts to wait, as it is stored (the gate's `added`, 2943). */
    private val onWaiting: (JSONObject) -> Unit = {},
) {
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)
    private val names = NameFacts(core)

    /** Who sent what waits under this id for my yes (`getPendingShare`), null when nothing waits. */
    fun sender(kind: String, objectId: String): String? {
        val text = core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "get").put("id", "$kind:$objectId")).orNull() as? String ?: return null
        return (JSONTokener(text).nextValue() as? JSONObject)?.opt("fromDeviceId") as? String
    }

    /**
     * `apply` (in at once), `held` (waits for „Annehmen"), `dropped` or `full`
     * (7128: too much waits already, its sender keeps it). [share]
     * is what it is, from whom and its title, [payload] what would be stored, [known]
     * whether it is stored already.
     */
    fun gate(share: JSONObject, payload: JSONObject, known: Boolean, proven: (String) -> Boolean): String {
        val input = JSONObject()
        for (k in share.keys()) share.member(k)?.let { input.put(k, it) }
        input.put("payload", payload)
        val from = input.optString("fromDeviceId")
        val answers = JSONObject()
        val now = System.currentTimeMillis()
        repeat(10) {
            val r = act(JSONObject().put("op", "gate").put("input", input.toString()).put("answers", answers.toString()).put("now", now)) as JSONObject
            (r.opt("result").orNull() as? String)?.let { result ->
                (r.opt("added").orNull() as? String)?.let { onWaiting(JSONObject(it)) }
                return result
            }
            when (val need = r.optString("need")) {
                "proven" -> answers.put(need, proven(from))
                "known" -> answers.put(need, known)
                "own" -> answers.put(need, me()?.let(proven) ?: false)
                "guardian" -> answers.put(need, guardians.guardianOnLine(proven))
                "withdrew" -> r.optString("from").let { by -> answers.put(need, (answers.optJSONObject(need) ?: JSONObject()).put(by, proven(by))) }
                "locked" -> answers.put(need, own.childLocked())
                // Native has no groups yet, and nothing of mine adds to a waiting share.
                "members" -> answers.put(need, JSONObject().put("gid", r.opt("gid")).put("list", JSONArray()))
                "merge" -> answers.put(need, JSONObject.NULL)
                "name" -> answers.put(need, names.known(from, withLocalNickname = false) ?: "")
                else -> throw IllegalStateException("share consent: unknown question $need")
            }
        }
        throw IllegalStateException("share consent: the core kept asking")
    }

    /** `childInviteGoesToGuardian`: what a child under 12 is not asked about goes to its guardian, when one is linked. */
    fun toGuardian(kind: String, objectId: String): Boolean =
        act(JSONObject().put("op", "toGuardian").put("kind", kind).put("objectId", objectId)
            .put("locked", own.childLocked()).put("guardians", guardians.guardians().size)) == true

    /**
     * `withdrawHeldShare`: what still waits for „Annehmen" goes when the
     * sharer's account on this line takes it back, without a decline note;
     * true = filed. Nothing waits here (made and deleted while this phone was
     * away, 4477adi) is filed too, and what was deleted is dropped should it
     * still come; [origin] `removed` leaves no such note.
     */
    fun withdraw(kind: String, objectId: String, peer: String?, origin: String?, proven: (String) -> Boolean): Boolean =
        HeldShares.ending(core, "$kind:$objectId") { takeBack(kind, objectId, peer, origin, proven) }

    private fun takeBack(kind: String, objectId: String, peer: String?, origin: String?, proven: (String) -> Boolean): Boolean {
        val answers = JSONObject()
        repeat(3) {
            val r = act(JSONObject().put("op", "withdraw").put("kind", kind).put("objectId", objectId)
                .put("peer", peer ?: JSONObject.NULL).put("answers", answers.toString()).also { a -> origin?.let { a.put("origin", it) } }) as? JSONObject ?: return false
            if (!r.has("need")) return r.optBoolean("done")
            answers.put("proven", proven(r.opt("from") as? String ?: ""))
        }
        return false
    }

    private fun act(a: JSONObject): Any? = JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("consent", a).toString())).nextValue().orNull()
}
