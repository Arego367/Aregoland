package eu.aregoland.app.people

import android.util.Base64
import eu.aregoland.app.account.DeviceKeys
import eu.aregoland.app.account.DeviceSealKey
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerAnswer
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.security.SecureRandom

/**
 * My own contact code (card 4 adding a contact, Vision 1B.2A.3W; cover
 * 4477dl) — the web's `useOwnContactCode` (`OwnQrCodeCard.tsx`) with
 * `createSharePayload` and `registerShortCode` (`share.ts`). Every rule and
 * every seal is the core's:
 *
 *  * my share payload: card 4 `pairing` `payload` (my name and AL-ID only
 *    when „personal" is open to a new contact), valid five minutes as the
 *    web's code (Aras 582n);
 *  * the pairing secret of this code: card 4 `offers` `mint` (1859) —
 *    whoever redeems the code proves it in his pairing;
 *  * the sealed content `{displayName, al_id?, pairing_key}` sealed with the
 *    code alone: card 4 `pairing` `codeSeal` (`enc:sc1:`, 4477dh) — the
 *    server never reads my name;
 *  * what the server reads: `pairing` `strip` (no name, no AL-ID), base64;
 *  * the QR's text: card 4 `wire` `stamp` (`contact`, `<code>` or
 *    `<code>.<presence>`).
 *
 * The code itself is drawn here from the server's charset (no I, O, 0, 1),
 * `POST /code` (route `code-create`) takes it; a collision (409) draws a new
 * one, five times at most. The sealed content carries my seal certificate
 * (`seal_cert`, `ownSealCertFor` 3202ab; [DeviceSealKey], 6331) when there is
 * one, so the redeemer seals to my seal key; without it he seals to my
 * identity key as before.
 *
 * [register] blocks on the server: call it off the main thread.
 */
class OwnContactCode(
    private val core: AppCore,
    private val keys: DeviceKeys,
    /** This device's seal key (6331): its certificate goes in the sealed content. */
    private val seal: DeviceSealKey,
    /** One session call: route, body as `[name, value]` pairs → the answer. */
    private val call: (String, String) -> ServerAnswer,
) {
    private val random = SecureRandom()

    /** A registered code: the six characters, the presence proof for the QR (null from an older server), its end. */
    data class Code(val code: String, val presence: String?, val until: Long) {
        /** `contactQrBody`: what the QR carries besides the stamp. */
        val qrBody: String get() = if (presence != null) "$code.$presence" else code
    }

    /** Why it could not be registered (`ShortCodeRegisterError`). */
    class RegisterError(val retryLater: Boolean) : Exception(if (retryLater) "short code not taken right now" else "server not reachable")

    /** `registerShortCode(createSharePayload(identity, 5 min))`: a fresh code for this device. */
    fun register(now: Long = System.currentTimeMillis()): Code {
        val identity = keys.current() ?: throw RegisterError(retryLater = false)
        val text = fullText(identity, now)
        val full = JSONObject(text)
        val content = JSONObject().put("displayName", full.optString("displayName"))
        full.opt("al_id").orNull()?.let { content.put("al_id", it) }
        content.put("pairing_key", mint(now))
        seal.ensureCert(identity)?.let { content.put("seal_cert", JSONObject(it)) }
        val stripped = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "strip").put("payload", text)) as String
        val encoded = Base64.encodeToString(stripped.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        repeat(TRIES) {
            val code = drawCode()
            val sealed = core.ask(CARD_PEOPLE, "pairing", JSONObject().put("q", "codeSeal").put("code", code).put("text", content.toString())) as String
            val body = JSONArray()
                .put(JSONArray().put("code").put(code))
                .put(JSONArray().put("payload").put(encoded))
                .put(JSONArray().put("sealed").put(sealed))
            val answer = post(body.toString())
            val status = answer.status.toInt()
            if (status == 0) throw RegisterError(retryLater = false)
            if (status == 409) return@repeat
            if (status !in 200..299) throw RegisterError(retryLater = true)
            val read = runCatching { JSONTokener(answer.body).nextValue() as? JSONObject }.getOrNull() ?: JSONObject()
            val returned = (read.opt("code").orNull() as? String)?.ifEmpty { null } ?: code
            val presence = (read.opt("presence").orNull() as? String)?.takeIf { PRESENCE.matches(it) }
            return Code(returned, presence, now + TTL_MS)
        }
        throw RegisterError(retryLater = true)
    }

    /**
     * The code's POST; one that got no HTTP answer goes again after the web's
     * pauses (`SHORT_CODE_RESEND_PAUSES_MS`, 6324): the same code, so had the
     * first one arrived after all, the 409 draws a fresh one.
     */
    private fun post(body: String): ServerAnswer {
        for (pause in RESEND_PAUSES_MS) {
            try {
                return call(ROUTE, body)
            } catch (_: CoreFault.Net) {
                Thread.sleep(pause)
            } catch (_: Exception) {
                throw RegisterError(retryLater = false)
            }
        }
        return runCatching { call(ROUTE, body) }.getOrElse { throw RegisterError(retryLater = false) }
    }

    /** `stampAregoCode("contact", contactQrBody(code, presence))`: the QR's text. */
    fun qrText(code: Code): String =
        JSONTokener(core.ask(CARD_PEOPLE, "wire", JSONObject().put("q", "stamp").put("type", "contact").put("body", JSONObject.quote(code.qrBody))) as String).nextValue() as String

    /**
     * `encodePayload(createSharePayload(identity, 5 min))` (4477dt): my full
     * payload for the share link `?qr=` — base64 of its UTF-8 text, valid five
     * minutes from [now]; null without an identity. The link carries the
     * whole payload (no scan, so no size limit); the QR carries only the code.
     */
    fun shareEncoded(now: Long = System.currentTimeMillis()): String? {
        val identity = keys.current() ?: return null
        // 6660bn: the key to seal a request to me with — the hardware identity key opens none.
        val full = JSONObject(fullText(identity, now))
        seal.ensureCert(identity)?.let { full.put("sealCert", JSONObject(it)) }
        return Base64.encodeToString(full.toString().toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    }

    /** My AL-ID as stored (card 2 `identity` `alId`), null while the server has not given one. */
    fun alId(): String? = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "alId")).orNull() as? String

    // ── the payload ────────────────────────────────────────────────────────

    /** `createSharePayload(identity, 5 min)` as the core builds it, the end five minutes ahead. */
    private fun fullText(identity: DeviceKeys.Identity, now: Long): String {
        val name = storedName()
        val alId = alId()
        val personal = core.ask(
            CARD_PEOPLE, "visibility",
            JSONObject().put("q", "visible").put("field", "personal").put("categories", JSONArray(listOf("friends")).toString()).put("vis", "null"),
        ).orNull() == true
        val n = ByteArray(8).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        val text = core.ask(
            CARD_PEOPLE, "pairing",
            JSONObject().put("q", "payload").put("deviceId", identity.deviceId).put("name", name).put("nickname", nickname() ?: JSONObject.NULL).put("publicKeyJwk", identity.publicKeyJwk)
                .put("alId", alId ?: JSONObject.NULL).put("personal", personal).put("now", now).put("n", n),
        ) as String
        // The core's payload lasts a day (a sent request); a code's lasts five minutes — the members keep their order.
        return EXP.replaceFirst(text, "\"exp\":${now + TTL_MS}")
    }

    /** 6958: my profile's nickname — a person who set no other name introduces itself with it. */
    private fun nickname(): String? =
        runCatching { core.local(MyCode.PROFILE_KEY)?.let(::JSONObject)?.opt("nickname") as? String }.getOrNull()

    /** The stored identity's name (`loadIdentity().displayName`). */
    private fun storedName(): String {
        val stored = JSONTokener(core.act(CARD_ACCOUNT, JSONObject().put("identity", JSONObject().put("op", "load")).toString())).nextValue() as? String
        return stored?.let(::JSONObject)?.optString("displayName").orEmpty()
    }

    /** `mintIssuedPairingKey`: a new secret for this code, stored before the code goes out. */
    private fun mint(now: Long): Any? {
        val secret = ByteArray(32).also(random::nextBytes).joinToString("") { "%02x".format(it) }
        return JSONTokener(core.act(CARD_PEOPLE, JSONObject().put("offers", JSONObject().put("op", "mint").put("secret", secret).put("now", now)).toString())).nextValue()
    }

    /** `generateClientCode`: six characters of the server's charset. */
    private fun drawCode(): String {
        val bytes = ByteArray(6).also(random::nextBytes)
        return bytes.joinToString("") { CHARSET[(it.toInt() and 0xff) % CHARSET.length].toString() }
    }

    companion object {
        const val ROUTE = "code-create"
        private val RESEND_PAUSES_MS = longArrayOf(1_500, 4_000)
        /** Five minutes (Aras 582n). */
        const val TTL_MS = 5 * 60 * 1000L
        private const val TRIES = 5
        private const val CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        private val PRESENCE = Regex("^[A-Z2-9]{28}$")
        private val EXP = Regex("\"exp\":[0-9.eE+]+")
    }
}
