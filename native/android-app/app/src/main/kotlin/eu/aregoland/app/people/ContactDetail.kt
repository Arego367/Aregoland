package eu.aregoland.app.people

import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_ACCOUNT
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.local
import eu.aregoland.app.core.orNull
import eu.aregoland.app.help.ReportKeep
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * One contact's detail as the web's `ContactDetailModal` reads it (card 4
 * 4.23 with the own notes of 4.22, cover 4477t) — every answer the core's:
 *
 *  * the name: card 0 `names` `detailName` (what the contact shares, else the
 *    row's name, else my child's given name, the AL-ID, „Unbekannt" — never a
 *    device id);
 *  * what the contact shares (`aregoland_shared_contact_profiles`: status,
 *    picture), the stored contact's AL-ID (`contacts` `list`);
 *  * whether the account key this contact is bound to has an ambiguous
 *    succession (card 2 `lineage` `ambiguous`, 1843r) — then only the paired
 *    device is reachable, and the detail says so;
 *  * my own notes about them (card 4 `notes` `get`/`save`: nickname, phone,
 *    e-mail, address, birthday, note — they never leave the device), beside
 *    what the contact shares for them in his profile (6053, the „Über …"
 *    card: nickname, phone, e-mail, address, whole birthday; own entry wins);
 *  * whether „Blockieren" stands (4477bh): only for a real device's contact
 *    (card 4 `small` `isDeviceId`) that is not blocked yet (`blocked` `has`),
 *    and the block itself ([ContactBlock], mirrored to the server by [bans]);
 *  * whether „Kontakt entfernen" stands (4477bl): for a real device's contact,
 *    blocked or not (the web's `isDeviceId(contact.id)`), and the removal
 *    itself ([PersonPurge] — the person with all its devices, gone);
 *  * whom „Kontakt teilen" offers (4477bk, card 4 4.29): my other contacts,
 *    not my own locked children (their contacts are mine to insert, 464),
 *    named never by a device id (463: the name, the AL-ID, „Unbekannt"); it
 *    stands only for a stored contact and never for a locked child account
 *    (2943 C6); the recommendation itself is [PairingSend.sendShare] with
 *    the name the person shares (`resolveShareableSenderName` — no local
 *    nickname, 732);
 *  * whether „<Vorname> melden" stands (4477bv): for a real device's contact,
 *    as on the web (under „Blockieren"), when a server session can carry it;
 *    the report itself is [ReportSend] (the core's reasons, check and body),
 *    and a block asked for goes only once the report stands; „Für mich
 *    speichern" / „Meldung speichern" keep a copy on this device through
 *    [ReportKeep] (6097p);
 *  * my own Menschen tabs and which of them the contact is sorted into
 *    (4477bg, 6084: „Reiter" — [ownTabs], [toggleTab]).
 */
class ContactDetail(
    private val core: AppCore,
    private val bans: ContactBans? = null,
    private val pairing: PairingSend? = null,
    private val reports: ReportSend? = null,
    private val keep: ReportKeep? = null,
) {

    private val names = NameFacts(core)

    /** What the detail shows. */
    data class Shown(
        val id: String,
        val name: String,
        val initials: String,
        val avatar: String?,
        val status: String?,
        val alId: String?,
        /** My own Menschen tabs, each with whether this contact is sorted into it (6084). */
        val tabs: List<OwnTab>,
        val keyAmbiguous: Boolean,
        val notes: Map<String, String>,
        /** What the contact shares for the „Über …" card (6053): nickname, phone, email, address, birthday as TT.MM.JJJJ. */
        val theirs: Map<String, String> = emptyMap(),
        /** The „Über …" card's name: the contact's shared first name, else [name] (6053). */
        val aboutName: String = name,
        /** „Blockieren" stands: a real device's contact, not blocked yet. */
        val blockable: Boolean = false,
        /** „Kontakt entfernen" stands: a real device's contact. */
        val removable: Boolean = false,
        /** Whom „Kontakt teilen" offers (device id, name); empty = the button does not stand. */
        val shareTargets: List<Pair<String, String>> = emptyList(),
        /** „<Vorname> melden" stands: a real device's contact, and a session to send with. */
        val reportable: Boolean = false,
    )

    /** The detail of [id]; [row] is its row of the list (name, picture, categories). */
    fun read(id: String, row: JSONObject?, unknown: String): Shown {
        val stored = names.contacts().firstOrNull { it.optString("deviceId") == id }
        // `handleOpenContactDetailFromEntry`: the stored name before the row's.
        val rowName = stored?.optString("displayName")?.takeIf { stored.has("displayName") && !stored.isNull("displayName") }
            ?: row?.optString("name")
        val a = JSONObject().put("id", id).put("name", rowName ?: JSONObject.NULL).put("unknown", unknown)
        val name = names.names("detailName", a, id) as? String ?: unknown
        val shared = sharedProfile(id)
        val device = isDeviceId(id)
        return Shown(
            id = id,
            name = name,
            initials = PeopleRow.initials(name),
            avatar = shared?.optString("avatarBase64")?.ifEmpty { null } ?: row?.optString("avatar")?.ifEmpty { null },
            status = shared?.optString("status")?.trim()?.ifEmpty { null },
            alId = stored?.optString("alId")?.ifEmpty { null },
            tabs = ownTabs(id),
            keyAmbiguous = keyAmbiguous(stored),
            notes = notes(id),
            theirs = sharedAbout(shared),
            aboutName = shared?.optString("firstName")?.trim()?.ifEmpty { null } ?: name,
            blockable = device && !blocks.isBlocked(id),
            removable = device,
            shareTargets = if (stored != null && pairing != null && !OwnFacts(core).childLocked()) shareTargets(id, unknown) else emptyList(),
            reportable = device && reports != null,
        )
    }

    /** `shareTargets` + `targetName`: my other contacts, without my locked children, each with a name that is no device id. */
    internal fun shareTargets(id: String, unknown: String): List<Pair<String, String>> {
        val lockedChildren = rows(core.ask(CARD_PEOPLE, "family", JSONObject().put("q", "children")) as String)
            .filter { ((it.opt("fsk_stufe").orNull() as? Number)?.toInt() ?: 0) < LOCKED_BELOW }
            .map { it.optString("childId") }.toSet()
        return names.contacts()
            .filter { it.optString("deviceId") != id && it.optString("deviceId") !in lockedChildren }
            .map { c -> c.optString("deviceId") to (shownName(c.opt("displayName")) ?: shownName(c.opt("alId")) ?: unknown) }
    }

    /** „Kontakt teilen" to [target] (`handleShareToContact`): the name I share of [id] goes, sealed. True when the server took it. */
    fun share(id: String, target: String, unknown: String): Boolean {
        val send = pairing ?: return false
        return send.sendShare(target, id, names.known(id, withLocalNickname = false) ?: unknown)
    }

    private fun shownName(v: Any?): String? = (v.orNull() as? String)?.takeIf { it.isNotEmpty() && !isDeviceId(it) }

    private fun rows(text: String): List<JSONObject> = JSONArray(text).let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }

    /** „Kontakt entfernen", confirmed (`purgeContactEverywhere`): the person goes from this device. Returns the ids purged. */
    fun remove(id: String): Set<String> = PersonPurge(core).person(id)

    /** The report window's reasons, in the server's order (the core's). */
    fun reportReasons(): List<String> = reports?.reasons() ?: emptyList()

    /** How long the report's note may be (the core's); 0 = no limit known. */
    fun reportNoteMax(): Int = reports?.noteMax() ?: 0

    /**
     * „Meldung senden" for [id] called [name] (the web's ReportSheet `send`):
     * the report goes; only once it stands is [id] blocked when [block] asks
     * for it — a failed send blocks nobody. Returns the send's result and
     * whether it blocked. [requestId] names this report (`x-support-request`,
     * 6095): the same id on a retry gets the ticket that already stands.
     */
    fun report(
        id: String,
        name: String,
        reasons: List<String>,
        note: String,
        block: Boolean,
        locale: String,
        now: Long,
        requestId: String,
        copy: Copy = Copy(),
    ): Reported {
        val send = reports ?: return Reported(ReportSend.Result.Refused("no-session"), false, copy.keptId)
        // „Für mich speichern": kept before the send, once — a retry after a refusal keeps no second copy.
        val kept = if (copy.keep) copy.keptId ?: keepCopy(id, name, reasons, note) else copy.keptId
        val r = send.send(id, name, reasons, note, locale, now, requestId)
        if (r is ReportSend.Result.Sent && kept != null) keep?.sent(kept, r.ticket)
        val blocked = r is ReportSend.Result.Sent && block && blockOnce(id)
        return Reported(r, blocked, kept)
    }

    /** What the copy for me asks of a send: keep one, and the one already kept by an earlier try. */
    data class Copy(val keep: Boolean = false, val keptId: String? = null)

    /** A send's outcome: the result, whether it blocked, the kept copy's id (null without one). */
    data class Reported(val result: ReportSend.Result, val blocked: Boolean, val keptId: String?)

    /**
     * „Meldung speichern" (the web's `saveOnly`): kept on this device, nothing
     * goes to us; [id] blocked when [block] asks for it once the copy stands.
     * Null when it could not be kept, else whether it blocked.
     */
    fun saveReport(id: String, name: String, reasons: List<String>, note: String, block: Boolean, keptId: String?): Pair<String, Boolean>? {
        val kept = keptId ?: keepCopy(id, name, reasons, note) ?: return null
        return kept to (block && blockOnce(id))
    }

    /** Whether the report sheet offers the copy for me (a store to keep it in). */
    fun reportKeepOffered(): Boolean = keep != null

    /** Whether „Für mich speichern" starts on (the setting). */
    fun reportKeepDefault(): Boolean = keep?.keepDefault() ?: false

    /** Whether the kept reports open only with a PIN or a fingerprint. */
    fun reportsLocked(): Boolean = keep?.locked() ?: false

    private fun keepCopy(id: String, name: String, reasons: List<String>, note: String): String? {
        val alId = names.contacts().firstOrNull { it.optString("deviceId") == id }?.optString("alId")?.ifEmpty { null }
        return keep?.keep(id, name, alId, reasons, note)
    }

    private fun blockOnce(id: String): Boolean = !blocks.isBlocked(id) && blocks.block(id)

    /** „Blockieren" from the detail (`blockContact(contact.id)`, no label). Returns whether the block took. */
    fun block(id: String): Boolean = blocks.block(id)

    private val blocks = ContactBlock(core, bans)

    /** `isDeviceId(contact.id)`: the person's actions stand only for a real device's contact. */
    private fun isDeviceId(id: String): Boolean = core.ask(CARD_PEOPLE, "small", JSONObject().put("q", "isDeviceId").put("id", id)) == true

    /** `saveContactNote(id, {field: value})`: card 4 `notes` `save` (an empty value deletes the field). */
    fun saveNote(id: String, field: String, value: String) {
        require(field in NOTE_FIELDS) { "no note field $field" }
        val fields = JSONObject().put(field, value)
        core.act(CARD_PEOPLE, JSONObject().put("notes", JSONObject().put("op", "save").put("id", id).put("fields", fields.toString())).toString())
    }

    /** `getContactNote(id)`: the note's text fields. */
    internal fun notes(id: String): Map<String, String> {
        val text = core.ask(CARD_PEOPLE, "notes", JSONObject().put("q", "get").put("id", id)) as? String ?: return emptyMap()
        val note = JSONTokener(text).nextValue() as? JSONObject ?: return emptyMap()
        return NOTE_FIELDS.mapNotNull { k -> (note.opt(k) as? String)?.let { k to it } }.toMap()
    }

    /**
     * 6053 `sharedAboutValue`: the contact's own values the „Über …" card fills
     * from — trimmed text for nickname, phone, e-mail and address; the birthday
     * only as a whole date („TT.MM.JJJJ"), a date without its year fills nothing.
     */
    internal fun sharedAbout(shared: JSONObject?): Map<String, String> {
        if (shared == null) return emptyMap()
        val out = ABOUT_TEXT_FIELDS.mapNotNull { k -> (shared.opt(k) as? String)?.trim()?.ifEmpty { null }?.let { k to it } }.toMap(LinkedHashMap())
        val b = shared.optJSONObject("birthday")
        val y = (b?.opt("year") as? Number)?.toInt() ?: 0
        val m = (b?.opt("month") as? Number)?.toInt() ?: 0
        val d = (b?.opt("day") as? Number)?.toInt() ?: 0
        if (y > 0 && m > 0 && d > 0) out["birthday"] = "%02d.%02d.%04d".format(java.util.Locale.ROOT, d, m, y)
        return out
    }

    /** The shared profile as stored; a broken store reads as none (the web's JSON.parse in a try). */
    private fun sharedProfile(id: String): JSONObject? =
        core.local(NameFacts.SHARED_PROFILES)
            ?.let { runCatching { JSONTokener(it).nextValue().orNull() }.getOrNull() as? JSONObject }
            ?.optJSONObject(id)

    /** An own Menschen tab and whether the contact is sorted into it. */
    data class OwnTab(val id: String, val label: String, val inside: Boolean)

    /**
     * `loadOwnTabs` with the contact's sorting (6084): every tab of mine but
     * the standard ones and „Aktivität", ticked when [id]'s entry holds its
     * id (card 4 `categories` `map`). A tab id from another device has no tab
     * here and shows nowhere — never as a raw id.
     */
    internal fun ownTabs(id: String): List<OwnTab> {
        val tabs = JSONArray(core.ask(CARD_PEOPLE, "menschen", JSONObject().put("q", "tabs")) as String)
        val map = JSONTokener(core.ask(CARD_PEOPLE, "categories", JSONObject().put("q", "map")) as String).nextValue() as? JSONObject
        val sorted = map?.optJSONArray(id)?.let { a -> (0 until a.length()).map { a.optString(it) }.toSet() } ?: emptySet()
        return (0 until tabs.length()).mapNotNull { tabs.optJSONObject(it) }
            .filter { !it.optBoolean("isDefault") && it.optString("id") != ACTIVITY_TAB }
            .map { OwnTab(it.optString("id"), it.optString("label"), it.optString("id") in sorted) }
    }

    /**
     * „Zu Reiter hinzufügen", one tap (`toggleContactTab`): [id] goes into
     * [tab] or out of it again — the rule is the core's (card 4 `categories`
     * `toggleTab`: no entry yet starts from „friends"); the changed entry is
     * noted for my own devices (card 2 `sync` `upsert`, pot
     * `contact_category`). False when the store refused it.
     */
    fun toggleTab(id: String, tab: String, now: Long): Boolean {
        val action = JSONObject().put("op", "toggleTab").put("id", id).put("tab", tab).put("at", iso(now))
        val text = act(CARD_PEOPLE, "categories", action) as? String ?: return false
        val entry = JSONTokener(text).nextValue() as? JSONObject ?: return false
        val origin = core.ask(CARD_ACCOUNT, "identity", JSONObject().put("q", "deviceName")).orNull() as? String ?: ""
        act(
            CARD_ACCOUNT,
            "sync",
            JSONObject().put("op", "upsert").put("pot", POT_CONTACT_CATEGORY).put("id", id).put("stamp", entry.optString("updatedAt"))
                .put("hidden", false).put("vol", false).put("origin", origin).put("resend", false),
        )
        return true
    }

    private fun act(card: UByte, part: String, action: JSONObject): Any? =
        JSONTokener(core.act(card, JSONObject().put(part, action).toString())).nextValue().orNull()

    /** 1843r: only a contact bound with a certified account key has a succession to ask about. */
    private fun keyAmbiguous(stored: JSONObject?): Boolean {
        if (stored == null || !stored.has("accountKeyCert") || stored.isNull("accountKeyCert")) return false
        val pin = stored.optJSONObject("accountKeyJwk") ?: return false
        return runCatching {
            core.ask(CARD_ACCOUNT, "lineage", JSONObject().put("q", "ambiguous").put("pin", pin.toString())) == true
        }.getOrDefault(false)
    }

    companion object {
        /** The own note's fields, in the detail's order (4.22). */
        /** 6053: the shared profile's plain text fields the „Über …" card fills from. */
        val ABOUT_TEXT_FIELDS = listOf("nickname", "phone", "email", "address")
        val NOTE_FIELDS = listOf("nickname", "phone", "email", "address", "birthday", "note")

        /** A child below this FSK level is locked: its contacts are the guardian's to insert, not to recommend to (437i, 464). */
        private const val LOCKED_BELOW = 12

        /** „Aktivität": a tab of the list, no tab to sort into (`DEFAULT_TAB_ID`). */
        private const val ACTIVITY_TAB = "default-activity"

        private const val POT_CONTACT_CATEGORY = "contact_category"

        /** `new Date().toISOString()`: the stamp the core compares (last write wins). */
        private fun iso(at: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(at))
    }
}
