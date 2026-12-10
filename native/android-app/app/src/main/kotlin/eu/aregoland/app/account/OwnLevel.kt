package eu.aregoland.app.account

import eu.aregoland.app.help.NetProbe
import eu.aregoland.core.AppCore
import eu.aregoland.core.CoreFault
import eu.aregoland.core.ServerLine
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * The own level chosen at the first run (card 2 2.4.13a, cover 4476aq) — the
 * web's `setOwnFskLevel` (fsk-actions.ts) over the core:
 *
 *  1. the core says whether the level is one of the own choice (card 2 part
 *     `fskActions`, `selfSet`; 12, 14, 16, 18 or 21);
 *  2. `POST /fsk/self-set` through the core's [ServerLine] (route
 *     `fsk-self-set`: the level stands inside the signed string), signed by
 *     the device key; the public key rides along, since at the entrance the
 *     socket sign-in is only starting;
 *  3. on a 2xx the core notes the server's state (`serverAccount`) and keeps
 *     the level (`self`), as the web does.
 *
 * A failure is a reason code, the web's: `offline` (no answer), `sign` (the
 * key did not sign, or there is no identity), the server's `error` field or
 * `http_<status>` (the core's `httpError`), `fsk_level_invalid`. Blocking:
 * call it off the main thread.
 */
class OwnLevel(private val core: AppCore, private val keys: DeviceKeys, private val line: ServerLine) {

    sealed interface Result {
        object Set : Result
        data class Refused(val code: String) : Result
    }

    /** The level stored now (0 when none). */
    fun current(): Int {
        val q = JSONObject().put("fsk", JSONObject().put("q", "load"))
        val record = JSONTokener(core.query(DeviceKeys.CARD_APP, q.toString())).nextValue() as? JSONObject
        return record?.optInt("level", 0) ?: 0
    }

    fun set(level: Int): Result {
        val identity = keys.current() ?: return Result.Refused("sign")
        val plan = JSONObject(
            core.query(
                DeviceKeys.CARD_ACCOUNT,
                JSONObject().put(
                    "fskActions",
                    JSONObject().put("q", "selfSet").put("device", identity.deviceId).put("level", level).put("timestamp", isoNow()),
                ).toString(),
            ),
        )
        if (plan.optBoolean("invalid")) return Result.Refused("fsk_level_invalid")
        val body = JSONArray().put(JSONArray().put("fsk_level").put(level))
        val answer = try {
            NetProbe.timed("fsk-self-set", body.toString()) { line.call("fsk-self-set", identity.deviceId, emptyList(), "[]", body.toString(), identity.publicKeyJwk, null, keys.signer(identity)) }
        } catch (e: CoreFault.Refused) {
            return Result.Refused(if (e.rule == "sign") "sign" else "fsk_level_invalid")
        } catch (_: CoreFault) {
            return Result.Refused("offline")
        }
        val status = answer.status.toInt()
        if (status !in 200..299) {
            val q = JSONObject().put("q", "httpError").put("status", status)
            // Only an object can carry the server's `error`; anything else (org.json reads a bare
            // word as a string, the web's `resp.json()` throws on it) falls back to `http_<status>`.
            (runCatching { JSONTokener(answer.body).nextValue() }.getOrNull() as? JSONObject)?.let { q.put("body", it.toString()) }
            val code = JSONTokener(core.query(DeviceKeys.CARD_ACCOUNT, JSONObject().put("fskActions", q).toString())).nextValue()
            return Result.Refused(code?.toString() ?: "http_$status")
        }
        core.act(DeviceKeys.CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "serverAccount").put("level", level)).toString())
        core.act(DeviceKeys.CARD_APP, JSONObject().put("fsk", JSONObject().put("op", "self").put("level", level)).toString())
        return Result.Set
    }

    companion object {
        /** `new Date().toISOString()` — java.time needs API 26, the app starts at 24. */
        fun isoNow(): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())

        /** `FSK_LEVELS` (auth/fsk.ts): the levels a person chooses for themself. */
        val CHOICES = listOf(12, 14, 16, 18, 21)

        /** `reasonKey` (FskLevelChoice.tsx): the sentence for a reason code. */
        fun reasonKey(code: String): String = when (code) {
            "guardian_sets_fsk" -> "settings.fskChoiceErrGuardian"
            "self_set_disabled" -> "settings.fskChoiceErrPhase"
            "offline" -> "settings.fskChoiceErrOffline"
            "sign" -> "settings.fskChoiceErrSign"
            "timestamp_expired", "timestamp_skew" -> "settings.fskChoiceErrClock"
            else -> "settings.fskChoiceErrOther"
        }
    }
}
