package eu.aregoland.app.nest

import eu.aregoland.app.core.CARD_CLOUD
import eu.aregoland.app.core.ask
import eu.aregoland.core.AppCore
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * My own Nest card (card 0.134.5, cover 6256, part 6256g) — the web's
 * `getOwnNestCard` / `signOwnNestCard` (`nest-card.ts`): the card that goes
 * out with my device roster names my Nest (its id and key), signed by my
 * account key. The form and the signed text are card 10 `nestCard`'s
 * (`ownRead`, `ownFields`, `ownBuild`); the signature is the core's with the
 * stored account key ([AppCore.accountKeySign]); the card lies at
 * `aregoland_own_nest_card` (cache: every own device signs it itself), the
 * contacts' line parts beside it (`lines`, 5146) never go out with it.
 */
class OwnNestCard(private val core: AppCore) {

    /** `getOwnNestCard()`: my card as it goes out — null when I have no Nest. */
    fun read(): JSONObject? {
        val stored = runCatching { core.ownNestKept(KEY) }.getOrNull()
        val q = JSONObject().put("q", "ownRead")
        if (stored != null) q.put("stored", stored)
        val text = runCatching { core.ask(CARD_CLOUD, "nestCard", q) as? String }.getOrNull() ?: return null
        return runCatching { JSONObject(text).apply { remove("lines") } }.getOrNull()
    }

    /**
     * `signOwnNestCard(nest, at)`: signs and keeps my card — `nestId` null
     * writes the removal. Null when this device holds no account key, or the
     * Nest lacks a coordinate of its key.
     */
    fun sign(nestId: String?, jwk: JSONObject?, at: String = isoNow()): JSONObject? {
        val nest: Any = if (nestId == null) JSONObject.NULL else JSONObject().put("nestId", nestId).put("jwk", jwk ?: JSONObject())
        val fieldsText = runCatching {
            core.ask(CARD_CLOUD, "nestCard", JSONObject().put("q", "ownFields").put("nest", OwnNest.fj(nest)).put("at", at)) as? String
        }.getOrNull() ?: return null
        val signed = JSONObject(fieldsText).optString("signed")
        val sig = core.accountKeySign(signed) ?: return null
        val cardText = runCatching {
            core.ask(CARD_CLOUD, "nestCard", JSONObject().put("q", "ownBuild").put("nest", OwnNest.fj(nest)).put("at", at).put("sig", sig)) as? String
        }.getOrNull() ?: return null
        val card = JSONObject(cardText)
        val kept = JSONObject(cardText)
        keptLines(card.optString("nestId"))?.let { kept.put("lines", it) }
        runCatching { core.ownNestKeep(KEY, kept.toString()) }
        return card
    }

    /** `withKeptLines`: the stored line parts, kept only for the same Nest. */
    private fun keptLines(nestId: String): JSONObject? {
        if (nestId.isEmpty()) return null
        val stored = runCatching { JSONObject(core.ownNestKept(KEY) ?: "null") }.getOrNull() ?: return null
        val lines = stored.optJSONObject("lines") ?: return null
        val linesNest = lines.opt("nestId") as? String ?: return null
        if (lines.optJSONObject("parts") == null) return null
        val same = core.ask(CARD_CLOUD, "nestCarry", JSONObject().put("q", "sameDevice").put("a", OwnNest.fj(linesNest)).put("b", OwnNest.fj(nestId))) == true
        return if (same) lines else null
    }

    companion object {
        const val KEY = "aregoland_own_nest_card"

        /** `new Date().toISOString()` (no java.time: minSdk 24). */
        fun isoNow(): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
    }
}
