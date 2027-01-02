package eu.aregoland.app.people

import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The answer to a recommendation (card 4 4.29, 343b; cover 7109) — the web's
 * `handleRequestContactShare` and `handleDismissContactShare` (App.tsx):
 *
 *  * „Anfragen": the recommended person's key learned from the recommendation
 *    (the core checks it against the id, 1377f), then my contact request
 *    ([RequestSend]) — that person decides. The recommendation goes, except
 *    when they switched such requests off (6660w) or nothing could go out;
 *  * „Verwerfen": the recommendation goes, nobody is told.
 */
class ShareAnswer(private val core: AppCore, private val requests: RequestSend) {
    private val names = NameFacts(core)

    /** What the dialog shows; [fromName] is the contact who recommended. */
    data class Shown(val share: JSONObject, val deviceId: String, val name: String, val initials: String, val alId: String?, val fromName: String)

    /** What came of „Anfragen"; [WAITS] = an older recommendation without a key, the request cannot go yet. */
    enum class Outcome { SENT, WAITS, REFUSED, FAILED }

    /** The waiting recommendation of person [id], or null when it is gone. */
    fun read(id: String, unknown: String): Shown? {
        val text = core.ask(CARD_PEOPLE, "shares", JSONObject().put("q", "get").put("id", id)).orNull() as? String ?: return null
        val share = JSONObject(text)
        val rec = share.optString("recommendedDeviceId")
        val sentAlId = share.optString("recommendedAlId").ifEmpty { null }
        val name = names.requestName(rec, share.opt("recommendedDisplayName") as? String, unknown, sentAlId)
        val alId = (names.names("contactAlId", JSONObject().put("id", rec), rec) as? String)?.ifEmpty { null } ?: sentAlId
        return Shown(share, rec, name, PeopleRow.initials(name), alId, names.peerLabel(share.optString("fromDeviceId"), unknown, share.opt("fromDisplayName") as? String))
    }

    /** „Anfragen". Blocking: off the main thread. */
    fun request(shown: Shown): Outcome {
        val rec = shown.deviceId
        shown.share.optJSONObject("recommendedPublicKeyJwk")?.let { key ->
            val learn = JSONObject().put("op", "learnPresence").put("device", rec).put("jwk", key.toString())
            core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", learn).toString())
        }
        val hasKey = core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "learned").put("device", rec)).orNull() != null
        val called = (shown.share.opt("recommendedDisplayName") as? String)?.ifEmpty { null } ?: shown.alId
        val sent = requests.send(rec, called)
        if (sent.refused) return Outcome.REFUSED
        if (!sent.ok) return Outcome.FAILED
        remove(rec)
        return if (hasKey) Outcome.SENT else Outcome.WAITS
    }

    /** „Verwerfen". */
    fun dismiss(shown: Shown) = remove(shown.deviceId)

    private fun remove(id: String) {
        JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("shares", JSONObject().put("op", "remove").put("id", id)).toString())).nextValue()
    }
}
