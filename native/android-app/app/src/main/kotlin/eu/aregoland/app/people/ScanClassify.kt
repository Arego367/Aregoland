package eu.aregoland.app.people

import android.net.Uri
import android.util.Base64
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.core.AppCore
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The one reader for scanned codes (card 4 adding a contact, 4.140; cover
 * 4477eu) — the web's `scan-classify.ts` (1349g) on native: whatever the
 * camera read is named, never dropped in silence (P14). Recognising is not
 * acting: the scanner decides what to do with the kind.
 *
 * Each question is the core's where it has one — the `AG1<t>:` stamp (card 4
 * `wire` `parse`), the child code (card 2 `childLink` `read`), the GiroCode
 * (card 9 `epc` `parse`), the design code (card 0 `settings` `decode`) — and
 * the short code's redeem is [ShortCodeRedeem.fetch] with the QR's presence
 * proof. The order is the web's:
 *
 *  1. a device code (`AG1d`), taken only when its key is the id's own (card 2
 *     `pairing` `deviceCode`); a broken one is unknown;
 *  2. a contact QR: the short code and its presence proof (`<code>.<proof>`,
 *     stamped `AG1c` or as an older app shows it) — only what is shaped like a
 *     short code goes to the server (2941i); a refusal is a contact-failed
 *     with its own reason, never „unknown";
 *  3. vault device (`AG1v`), house invitation (`AG1s`), the child code;
 *  4. the base64+JSON family: an old backup (recovery — its private key is
 *     never shown), a house invitation, a fully written contact payload
 *     (no presence proof, so `inPerson` false);
 *  5. a GiroCode, a design code (only when the text starts with `AT1` or
 *     carries it as `theme`), a 2FA code (`otpauth://`), a web address;
 *  6. everything else: unknown with its text.
 *
 * Never throws: a fault becomes unknown. Blocks on the server for a contact
 * code — call it off the main thread.
 */
class ScanClassify(private val core: AppCore, private val redeem: ShortCodeRedeem) {

    /** What a scanned text is. [kindKey] is the `scan.kind…` text that names it on any scanner. */
    sealed class Scan(val kindKey: String) {
        data class Contact(val payload: JSONObject, val inPerson: Boolean) : Scan("scan.kindContact")
        /** A contact code the server refused; [text] is the reason's text key. */
        data class ContactFailed(val text: String) : Scan("scan.kindContact")
        /** A new device's code, checked by the core: `{deviceId, publicKeyJwk, sealPublicKeyJwk?}`. */
        data class Device(val target: JSONObject) : Scan("scan.kindDevice")
        data class VaultDevice(val raw: String) : Scan("scan.kindVaultDevice")
        data class ChildLink(val parentId: String, val ticket: String) : Scan("scan.kindChildLink")
        data object Recovery : Scan("scan.kindRecovery")
        data class SpaceInvite(val raw: String, val spaceName: String) : Scan("scan.kindSpaceInvite")
        data class Theme(val raw: String) : Scan("scan.kindTheme")
        data class Payment(val transfer: JSONObject) : Scan("scan.kindPayment")
        /** The secret stays inside: only the vault reads it, everywhere else the kind is named. */
        data class Otp(val raw: String) : Scan("scan.kindOtp")
        data class Link(val url: String) : Scan("scan.kindLink")
        data class Unknown(val raw: String) : Scan("scan.kindUnknown")
    }

    /** `classifyScanAsync`. */
    fun classify(raw: String, now: Long = System.currentTimeMillis()): Scan =
        try {
            classifyInner(raw, now)
        } catch (_: Exception) {
            Scan.Unknown(raw.trim())
        }

    private fun classifyInner(raw: String, now: Long): Scan {
        val trimmed = raw.trim()
        val arego = parseStamp(trimmed)
        if (arego?.first == "device") return deviceCode(arego.second)?.let(Scan::Device) ?: Scan.Unknown(trimmed)
        // The contact QR: `<code>.<presence>` under `AG1c`, or as an older app shows it.
        val body = (if (arego?.first == "contact") arego.second else trimmed).trim()
        val (code, presence) = splitContactBody(body)
        val codeShaped = presence != null || (body.length == 6 && (arego?.first == "contact" || body == body.uppercase()))
        if (codeShaped && SHORT_CODE.matches(code)) {
            return when (val f = redeem.fetch(code, now, presence)) {
                is ShortCodeRedeem.Fetched.Payload -> Scan.Contact(f.payload, f.inPerson)
                is ShortCodeRedeem.Fetched.Refused -> Scan.ContactFailed(f.text)
            }
        }
        return classifyPlain(trimmed)
    }

    /** `classifyScan`: everything decided without the server. */
    private fun classifyPlain(raw: String): Scan {
        var trimmed = raw
        val arego = parseStamp(trimmed)
        if (arego?.first == "vault") return Scan.VaultDevice(trimmed)
        if (arego?.first == "space") {
            val body = arego.second.trim()
            val obj = base64Json(body)
            val name = if (obj?.optString("type") == "space-invite") obj.optString("spaceName") else ""
            return Scan.SpaceInvite(body, name)
        }
        if (arego?.first == "contact") trimmed = arego.second.trim()

        childLink(trimmed)?.let { return it }

        val obj = base64Json(trimmed)
        if (obj != null) {
            // An old backup QR: recognised on purpose, so its private key is never shown as text (2942k).
            if (obj.optJSONObject("privateKeyJwk") != null) return Scan.Recovery
            if (obj.optString("type") == "space-invite") return Scan.SpaceInvite(trimmed, obj.optString("spaceName"))
            val contact = redeem.decodeShared(trimmed)
            if (contact != null && contact.optString("deviceId").isNotEmpty()) return Scan.Contact(contact, inPerson = false)
        }

        payment(trimmed)?.let { return it }
        if (themeCarrier(trimmed) && themeDecodes(trimmed)) return Scan.Theme(trimmed)
        if (OTP.containsMatchIn(trimmed)) return Scan.Otp(trimmed)
        if (LINK.containsMatchIn(trimmed)) return Scan.Link(trimmed)
        return Scan.Unknown(trimmed)
    }

    /** `parseAregoCode`: the stamp's type and body, or null (card 4 `wire` `parse`). */
    private fun parseStamp(raw: String): Pair<String, String>? {
        val r = core.ask(CARD_PEOPLE, "wire", JSONObject().put("q", "parse").put("raw", JSONObject.quote(raw))).orNull() as? JSONObject ?: return null
        val type = r.optString("type").ifEmpty { return null }
        val body = (r.opt("body") as? String)?.let { JSONTokener(it).nextValue() as? String } ?: return null
        return type to body
    }

    /** The bare code of a house invitation: a stamped one (`AG1s:…`, 599i) without its stamp. */
    fun houseCode(raw: String): String = parseStamp(raw.trim())?.takeIf { it.first == "space" }?.second?.trim() ?: raw.trim()

    /** `parseDeviceAddQrPayload` (card 2 `pairing` `deviceCode`): null when the key is not the id's own. */
    private fun deviceCode(body: String): JSONObject? =
        (core.ask(CARD_ACCOUNT, "pairing", JSONObject().put("q", "deviceCode").put("body", body)).orNull() as? String)?.let(::JSONObject)

    /** `decodeChildLinkPayload` (card 2 `childLink` `read`): a stamped child code with its one-time part. */
    private fun childLink(raw: String): Scan? {
        val r = core.ask(CARD_ACCOUNT, "childLink", JSONObject().put("q", "read").put("scanned", JSONObject.quote(raw))).orNull() as? JSONObject ?: return null
        val parent = r.optString("parentId").ifEmpty { return null }
        return Scan.ChildLink(parent, r.optString("ticket"))
    }

    /** `parseEpcPayload` (card 9 `epc` `parse`); a card that cannot answer leaves the text to the next rules. */
    private fun payment(raw: String): Scan? = runCatching { paymentOf(raw) }.getOrNull()

    private fun paymentOf(raw: String): Scan? {
        val text = core.ask(CARD_MONEY, "epc", JSONObject().put("q", "parse").put("raw", JSONObject.quote(raw))).orNull() as? String ?: return null
        val transfer = JSONTokener(text).nextValue() as? JSONObject ?: return null
        return Scan.Payment(transfer)
    }

    /** `decodeThemeShare` (card 0 `settings` `decode`) reads a design code out of the text. */
    private fun themeDecodes(raw: String): Boolean =
        runCatching { core.ask(CARD_APP, "settings", JSONObject().put("q", "decode").put("input", raw)).orNull() is String }.getOrDefault(false)

    /** `looksLikeThemeCarrier`: the text starts with the code or carries it as `theme` — any other address stays an address. */
    private fun themeCarrier(raw: String): Boolean {
        if (raw.uppercase().startsWith(THEME_PREFIX)) return true
        return runCatching { Uri.parse(raw).takeIf { it.isHierarchical }?.getQueryParameter("theme").orEmpty().uppercase().startsWith(THEME_PREFIX) }
            .getOrDefault(false)
    }

    companion object {
        /** Card 9 (Geld), whose `epc` part reads a GiroCode. */
        private val CARD_MONEY: UByte = 9u
        private const val THEME_PREFIX = "AT1"
        private val SHORT_CODE = Regex("^[A-Z2-9]{6}$")
        private val OTP = Regex("^otpauth(-migration)?://", RegexOption.IGNORE_CASE)
        private val LINK = Regex("^https?://", RegexOption.IGNORE_CASE)

        /** `splitContactQrBody`: the code before the first dot, the proof after it when it has the proof's form. */
        fun splitContactBody(body: String): Pair<String, String?> {
            val t = body.trim().uppercase()
            val dot = t.indexOf('.')
            if (dot < 0) return t to null
            val proof = t.substring(dot + 1)
            return t.substring(0, dot) to proof.takeIf { ShortCodeRedeem.PRESENCE.matches(it) }
        }

        /** `tryDecodeBase64Json`: a base64 text holding a JSON object, else null. */
        private fun base64Json(raw: String): JSONObject? = runCatching {
            JSONTokener(String(Base64.decode(raw, Base64.DEFAULT), Charsets.UTF_8)).nextValue() as? JSONObject
        }.getOrNull()
    }
}
