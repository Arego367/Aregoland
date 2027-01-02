package eu.aregoland.app.people

import android.util.Log
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.Executors

/**
 * An incoming recommendation (card 4 4.29, 343b; cover 7109) — the web's
 * `use-inbox-listener.ts` branch `contact_share`: a contact of mine names me
 * somebody. It waits in People as „Empfehlung" until I ask that person myself
 * or drop it ([ShareAnswer]); nobody is connected by it.
 *
 * Every rule is the core's; the order is the web's:
 *
 *  * expired, from somebody blocked, or on a locked child (4.9) — dropped;
 *  * the sender must stand in my contacts and not be removed (1301e): else
 *    anybody who knows my id could lay a card with a name of their choice here;
 *  * the sealed part (366d) opened with this device's opening key: the
 *    sender's name, the recommended person's id, name, key, AL-ID and seal
 *    certificate. A sealed part that does not open is never read from the
 *    clear fields (an old app's way) and not confirmed: while the addressed
 *    device is away the server hands the frame to a sibling, which cannot open
 *    it; confirmed there, the recommendation would be lost for the account;
 *  * somebody blocked, myself or a person I have already — dropped;
 *  * the key is kept only when it certifies the id (454r), the certificate
 *    only when the core verifies it against that key (6473n);
 *  * stored (card 4 `shares` `add`, the youngest per person) and announced;
 *    the same recommendation still waiting is stored again, not announced twice.
 *
 * The frame is confirmed (`taken`, 7101) once it was dealt with; while this
 * device cannot open it, or when something fails, it comes again. Each
 * exit writes one content-free line (`share <outcome>`) to the log.
 */
class ShareReceive(
    private val core: AppCore,
    private val me: () -> String?,
    /** This device's opening key (the seal key's private JWK), null when there is none. */
    private val openingKey: () -> String?,
    /** This frame was dealt with ([eu.aregoland.app.account.OwnSession.taken]). */
    private val taken: (JSONObject) -> Unit,
    /** `contactShare.incomingToast`: the recommender's and the recommended person's names, null for „unknown". */
    private val notice: (from: String?, name: String?) -> Unit,
) {
    private val runner = Executors.newSingleThreadExecutor { r -> Thread(r, "share-receive").apply { isDaemon = true } }
    private val own = OwnFacts(core)
    private val names = NameFacts(core)

    /** The line's frames: only `contact_share` with its payload. */
    fun onFrame(type: String, frame: JSONObject) {
        if (type != TYPE || frame.opt("payload") !is String) return
        runner.execute {
            try {
                take(frame)
                taken(frame)
            } catch (e: Exception) {
                Log.w(TAG, "share not taken: ${e.javaClass.simpleName} ${(e as? IllegalStateException)?.message.orEmpty()}")
            }
        }
    }

    private fun take(msg: JSONObject, now: Long = System.currentTimeMillis()) {
        val p = RequestReceive.decode(msg.getString("payload")) ?: return note("dropped", "-", "why=payload")
        val from = p.getString("deviceId")
        if (p.getDouble("exp") < now) return note("dropped", from, "why=expired")
        if (blocked(from)) return note("dropped", from, "why=blocked")
        if (own.childLocked()) return note("dropped", from, "why=child-locked")
        if (names.contacts().none { it.optString("deviceId") == from } || status(from) == "removed") return note("dropped", from, "why=no-contact")
        val mine = checkNotNull(me()) { "no identity" }

        var fromName = p.optString("displayName")
        val card: JSONObject
        var alId: String? = null
        var sealCert: Any? = null
        val sealed = msg.opt("sealed") as? String
        if (sealed != null) {
            val key = checkNotNull(openingKey()) { "no opening key" }
            val o = checkNotNull(RequestReceive.open(core, key, mine, sealed)) { "sealed for another device" }
            (o.opt("fromDisplayName") as? String)?.takeIf { it.isNotEmpty() }?.let { fromName = it }
            card = JSONObject().put("deviceId", o.opt("recId")).put("displayName", o.opt("recName")).put("publicKeyJwk", o.opt("recKey"))
            alId = ShortCodeRedeem.normalizeAlId(o.opt("recAlId"))
            sealCert = o.opt("recSealCert")?.orNull()
        } else {
            card = msg.optJSONObject("recommended") ?: return note("dropped", from, "why=no-card")
        }
        val rec = (card.opt("deviceId") as? String).orEmpty()
        val recName = (card.opt("displayName") as? String).orEmpty()
        if (rec.isEmpty() || recName.isEmpty()) return note("dropped", from, "why=no-card")
        if (blocked(rec)) return note("dropped", from, "why=person-blocked")
        if (rec == mine) return note("dropped", from, "why=myself")
        if (status(rec) == "mutual" || RequestKin.held(core, names, rec)) return note("dropped", from, "why=person-held")

        val recKey = card.optJSONObject("publicKeyJwk")?.takeIf { fits(rec, it) }
        if (recKey != null && sealCert != null) learnSeal(rec, recKey, sealCert)
        val share = JSONObject()
            .put("recommendedDeviceId", rec)
            .put("recommendedDisplayName", recName)
            .put("fromDeviceId", from)
            .put("fromDisplayName", fromName)
            .put("receivedAt", now)
        recKey?.let { share.put("recommendedPublicKeyJwk", it) }
        alId?.let { share.put("recommendedAlId", it) }
        val waiting = waitingFrom(rec) == from
        core.act(CARD_PEOPLE, JSONObject().put("shares", JSONObject().put("op", "add").put("share", share.toString())).toString())
        note("stored", from, "key=${if (recKey != null) 1 else 0}${if (waiting) " again" else ""}")
        if (waiting) return
        runCatching {
            notice(names.peerLabel(from, "", fromName).ifEmpty { null }, names.requestKnown(rec, recName, alId))
        }
    }

    /** Who recommended [id] in the recommendation that waits here, or null. */
    private fun waitingFrom(id: String): String? {
        val text = core.ask(CARD_PEOPLE, "shares", JSONObject().put("q", "get").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONObject(text).opt("fromDeviceId") as? String }.getOrNull()
    }

    private fun blocked(id: String): Boolean = core.ask(CARD_PEOPLE, "blocked", JSONObject().put("q", "has").put("id", id)) == true

    private fun fits(id: String, key: JSONObject): Boolean =
        core.ask(CARD_ACCOUNT, "sealKeys", JSONObject().put("q", "keyFits").put("device", id).put("jwk", key.toString())) == true

    /** Not learned: my request is sealed to the identity key, as before. */
    private fun learnSeal(id: String, key: JSONObject, cert: Any) {
        runCatching {
            val learn = JSONObject().put("op", "learnSeal").put("device", id).put("identity", key.toString()).put("cert", cert.toString())
            core.act(CARD_ACCOUNT, JSONObject().put("sealKeys", learn).toString())
        }
    }

    private fun status(id: String): String? {
        val text = core.ask(CARD_PEOPLE, "chats", JSONObject().put("q", "status").put("id", id)).orNull() as? String ?: return null
        return runCatching { JSONTokener(text).nextValue() as? String }.getOrNull()
    }

    /** Content-free: the outcome, the sender's short id and the reason. */
    private fun note(event: String, from: String, detail: String) {
        Log.i(TAG, "share $event from=${from.take(8)} $detail")
    }

    private companion object {
        const val TAG = "ShareReceive"
        const val TYPE = "contact_share"
    }
}
