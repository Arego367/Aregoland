package eu.aregoland.app.people

import android.content.Context
import eu.aregoland.app.R
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.addInvitation
import eu.aregoland.app.day.answerInvitation
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.settings.NoticeGate
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The answer to what waits in the consent queue („Mit dir geteilt", card 4
 * 4.81, 4477pi; the web's `share-consent.ts` with the calendar's handler
 * `calendar-share.ts`). The queue and the decline note are the core's (card 4
 * `consent`); what is taken over is card 5's (`invitations`).
 *
 * Only an appointment invitation is ever parked on native ([ShareGate] is
 * asked by the calendar's packets alone); another kind has no way in here and
 * is refused, so it stays waiting.
 */
class ShareConsent(private val core: AppCore, private val send: CalendarSend) {
    private val names = NameFacts(core)

    /** One waiting share as the dialog shows it; [name] is the sharer's shared label. */
    data class Shown(val id: String, val kind: String, val title: String, val name: String)

    /** `pendingSharesFromPerson(person)[0]`: the oldest share of this person's account, null when none waits. */
    fun next(person: String, unknown: String): Shown? {
        val list = JSONArray(people(JSONObject().put("q", "list")) as String)
        if (list.length() == 0) return null
        val same = core.sameAccountAnswer()
        val bound = JSONArray()
        for (i in 0 until list.length()) {
            val from = list.optJSONObject(i)?.opt("fromDeviceId") as? String ?: ""
            bound.put(from == person || same(JSONObject().put("k", "same").put("t", JSONArray().put(from).put(person))))
        }
        val mine = JSONArray(people(JSONObject().put("q", "fromPerson").put("person", person).put("bound", bound)) as String)
        return mine.optJSONObject(0)?.let { shown(it, names, unknown) }
    }

    /**
     * „Annehmen" (`acceptPendingShare`): the invitation filed, the organizer
     * told while it is still unanswered (an answer given elsewhere stays), the
     * question cleared. True when it is gone already; false when it could not
     * be taken — then it stays.
     */
    fun accept(id: String): Boolean {
        val share = get(id) ?: return true
        val invite = inviteOf(share) ?: return false
        val added = core.addInvitation(invite)
        if (added?.member("myStatus") == "pending") core.answerInvitation(send, invite.optString("eventId"), "accepted")
        act(JSONObject().put("op", "remove").put("id", id))
        return true
    }

    /**
     * „Ablehnen" (`declinePendingShare`): the invitation filed as declined —
     * the calendar hides it — and the organizer told, then the decline note,
     * so the same invitation does not ask again.
     */
    fun decline(id: String) {
        get(id)?.let(::inviteOf)?.let { invite ->
            core.addInvitation(invite)
            core.answerInvitation(send, invite.optString("eventId"), "declined")
        }
        act(JSONObject().put("op", "decline").put("id", id))
    }

    private fun get(id: String): JSONObject? =
        (people(JSONObject().put("q", "get").put("id", id)) as? String)?.let { JSONTokener(it).nextValue() as? JSONObject }

    private fun inviteOf(share: JSONObject): JSONObject? =
        if (share.opt("kind") == "calendar") share.optJSONObject("payload")?.optJSONObject("invite") else null

    private fun people(q: JSONObject): Any? = core.ask(CARD_PEOPLE, "consent", q).orNull()

    private fun act(a: JSONObject) {
        core.act(CARD_PEOPLE, JSONObject().put("consent", a).toString())
    }

    companion object {
        internal fun shown(share: JSONObject, names: NameFacts, unknown: String): Shown = Shown(
            id = share.optString("id"),
            kind = share.optString("kind"),
            title = share.member("title") as? String ?: "",
            // Named when shown: a name learned since counts, the parked one is only the fallback.
            name = names.peerLabel(share.optString("fromDeviceId"), unknown, share.member("fromName") as? String),
        )

        /** `pendingShareText`: the one sentence of the notice and the dialog. */
        fun text(context: Context, s: Shown): String {
            val kind = context.getString(KINDS[s.kind] ?: R.string.shareConsent__kind_calendar)
            return if (s.title.isEmpty()) context.getString(R.string.shareConsent__body, s.name, kind)
            else context.getString(R.string.shareConsent__bodyNamed, s.name, kind, s.title)
        }

        private val KINDS = mapOf(
            "shopping_list" to R.string.shareConsent__kind_shopping_list,
            "bring_list" to R.string.shareConsent__kind_bring_list,
            "food_offer" to R.string.shareConsent__kind_food_offer,
            "poll" to R.string.shareConsent__kind_poll,
            "timetable" to R.string.shareConsent__kind_timetable,
            "pinboard" to R.string.shareConsent__kind_pinboard,
            "cost" to R.string.shareConsent__kind_cost,
            "budget" to R.string.shareConsent__kind_budget,
            "task" to R.string.shareConsent__kind_task,
            "task_list" to R.string.shareConsent__kind_task_list,
            "calendar" to R.string.shareConsent__kind_calendar,
        )
    }
}

/**
 * The two notices of a received appointment invitation (4477pi), each only
 * when [NoticeGate] lets the calendar's notices from this sender through:
 * something of a person starts to wait for „Annehmen" (one per sender while
 * anything of theirs waits, 2943 — the core says which), and an appointment
 * that came in at once („Neuer Termin", 873g).
 */
class ShareNotices(private val context: Context, private val core: AppCore, private val show: (String) -> Unit) {
    private val gate = NoticeGate(core)
    private val names = NameFacts(core)

    fun waiting(share: JSONObject) = quietly {
        if (gate.shows(CALENDAR, share.optString("fromDeviceId"))) {
            show(ShareConsent.text(context, ShareConsent.shown(share, names, context.getString(R.string.menschen__unknownLabel))))
        }
    }

    fun filed(organizer: String) = quietly {
        if (gate.shows(CALENDAR, organizer)) show(context.getString(R.string.settings__notifToastNewCalendar))
    }

    /** The packet is filed already: a notice that fails must not take its receipt with it. */
    private fun quietly(run: () -> Unit) {
        runCatching(run).onFailure { android.util.Log.w("ShareNotices", "notice not shown", it) }
    }

    private companion object {
        /** The notification settings' switch both belong to. */
        const val CALENDAR = "calendar"
    }
}
