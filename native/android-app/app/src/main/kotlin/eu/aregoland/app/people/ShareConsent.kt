package eu.aregoland.app.people

import android.content.Context
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.core.CARD_PEOPLE
import eu.aregoland.app.core.ask
import eu.aregoland.app.core.orNull
import eu.aregoland.app.day.CalendarSend
import eu.aregoland.app.day.HouseholdList
import eu.aregoland.app.day.HouseholdSend
import eu.aregoland.app.day.ReceivedTasks
import eu.aregoland.app.day.addInvitation
import eu.aregoland.app.day.answerInvitation
import eu.aregoland.app.day.askDay
import eu.aregoland.app.day.member
import eu.aregoland.app.day.sameAccountAnswer
import eu.aregoland.app.settings.NoticeGate
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The answer to what waits in the consent queue („Mit dir geteilt", card 4
 * 4.81, 4477pi; the web's `share-consent.ts` with the calendar's handler
 * `calendar-share.ts`). The queue and the decline note are the core's (card 4
 * `consent`); what is taken over is card 5's (`invitations`).
 *
 * An appointment invitation, a task, a list (4477up: both taken by
 * [ReceivedTasks]) and a household's shopping list (4477zy: [HouseholdList])
 * are parked on native; another kind has no way in here and is refused, so it
 * stays waiting.
 */
class ShareConsent(private val core: AppCore, private val send: CalendarSend, household: HouseholdSend) {
    private val names = NameFacts(core)
    private val tasks = ReceivedTasks(core)
    /** Sends only on the tap ([HouseholdList.joined]): a received list is never sent on. */
    private val shopping = HouseholdList(core, household)

    /** One waiting share as the dialog shows it; [name] is the sharer's shared label. */
    data class Shown(val id: String, val kind: String, val title: String, val name: String)

    /** `pendingSharesFromPerson(person)[0]`: the oldest share of this person's account, null when none waits. */
    fun next(person: String, unknown: String): Shown? = oldest(core, person)?.let { shown(it, names, unknown) }

    /**
     * „Annehmen" (`acceptPendingShare`): what was shared is taken in and the
     * question cleared; an appointment's organizer is told while it is still
     * unanswered (an answer given elsewhere stays). With a list its entries
     * that waited on their own are known ([reconcile]); a shopping list hidden
     * before stands under „Listen" again, and the entries I had before go to
     * the household (7077). True when it is gone
     * already; false when it could not be taken — then it stays.
     */
    fun accept(id: String): Boolean {
        val share = get(id) ?: return true
        if (!take(share)) return false
        inviteOf(share)?.optString("eventId")?.let { eventId ->
            val stored = core.askDay("invitations", "get", JSONObject().put("eventId", eventId)) as? JSONObject
            if (stored?.member("myStatus") == "pending") core.answerInvitation(send, eventId, "accepted")
        }
        // It is taken in already: a setting that cannot be written does not keep the question.
        if (share.opt("kind") == HouseholdList.KIND) {
            runCatching { shopping.standAccepted() }.onFailure { android.util.Log.w("ShareConsent", "the shopping list was not put back under the lists", it) }
            runCatching { share.optJSONObject("payload")?.optJSONObject("payload")?.let(shopping::joined) }
                .onFailure { android.util.Log.w("ShareConsent", "the joined shopping list was not sent", it) }
        }
        remove(id)
        HeldShares.accepted(id)
        if (share.opt("kind") == ReceivedTasks.LIST) reconcile()
        return true
    }

    /**
     * `reconcilePendingShares`: a question whose object is known by now — it
     * came from another device of mine that said yes, or its list was taken —
     * goes, and what it carried is taken once more. Asked when the app comes
     * to the front. Each goes on its own: a packet may park another meanwhile.
     */
    fun reconcile() {
        val list = JSONArray(people(JSONObject().put("q", "list")) as String)
        if (list.length() == 0) return
        val locked = OwnFacts(core).childLocked()
        for (i in 0 until list.length()) {
            val share = list.optJSONObject(i) ?: continue
            // One that cannot be read keeps its question and holds up no other.
            runCatching {
                if (isKnown(share, locked) && take(share)) share.optString("id").let { remove(it); HeldShares.accepted(it) }
            }.onFailure { android.util.Log.w("ShareConsent", "a waiting share could not be checked", it) }
        }
    }

    private fun isKnown(share: JSONObject, locked: Boolean): Boolean {
        val kind = share.optString("kind")
        val payload = share.optJSONObject("payload") ?: return false
        val known = when (kind) {
            CALENDAR -> inviteOf(share)?.let { core.askDay("invitations", "get", JSONObject().put("eventId", it.optString("eventId"))) } != null
            in TASKS -> tasks.known(kind, payload)
            HouseholdList.KIND -> shopping.memberHere(payload.member("senderDeviceId") as? String ?: "")
            else -> return false
        }
        val q = JSONObject().put("q", "reconcileOne").put("share", share.toString()).put("handled", true).put("locked", locked)
            .put("answers", JSONObject().put("known", known).toString())
        return (people(q) as? JSONObject)?.optBoolean("apply") == true
    }

    /** `apply` of the kind's handler; false when it has none here or nothing could be taken. */
    private fun take(share: JSONObject): Boolean {
        val payload = share.optJSONObject("payload") ?: return false
        return when (val kind = share.optString("kind")) {
            // A deletion note may hold the invitation off; the question is answered all the same.
            CALENDAR -> inviteOf(share)?.let { core.addInvitation(it); true } ?: false
            in TASKS -> tasks.apply(kind, payload)
            // The same version may lie here by now; the question is answered all the same.
            HouseholdList.KIND -> payload.optJSONObject("payload")?.let { shopping.take(it); true } ?: false
            else -> false
        }
    }

    private fun remove(id: String) = act(JSONObject().put("op", "remove").put("id", id))

    /**
     * „Ablehnen" (`declinePendingShare`): the invitation filed as declined —
     * the calendar hides it — and the organizer told, then the decline note,
     * so the same share does not ask again. A task or list leaves only the note;
     * its photos, here before the yes, go (7128).
     */
    fun decline(id: String) {
        get(id)?.let(::inviteOf)?.let { invite ->
            core.addInvitation(invite)
            core.answerInvitation(send, invite.optString("eventId"), "declined")
        }
        HeldShares.ending(core, id) { act(JSONObject().put("op", "decline").put("id", id)) }
    }

    private fun get(id: String): JSONObject? =
        (people(JSONObject().put("q", "get").put("id", id)) as? String)?.let { JSONTokener(it).nextValue() as? JSONObject }

    private fun inviteOf(share: JSONObject): JSONObject? =
        if (share.opt("kind") == CALENDAR) share.optJSONObject("payload")?.optJSONObject("invite") else null

    private fun people(q: JSONObject): Any? = core.ask(CARD_PEOPLE, "consent", q).orNull()

    private fun act(a: JSONObject) {
        core.act(CARD_PEOPLE, JSONObject().put("consent", a).toString())
    }

    companion object {
        private const val CALENDAR = "calendar"
        private val TASKS = setOf(ReceivedTasks.TASK, ReceivedTasks.LIST)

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
            "points" to R.string.shareConsent__kind_points,
            "task" to R.string.shareConsent__kind_task,
            "task_list" to R.string.shareConsent__kind_task_list,
            "calendar" to R.string.shareConsent__kind_calendar,
        )
    }
}

/** `pendingSharesFromPerson(person)[0]` as it is stored. */
private fun oldest(core: AppCore, person: String): JSONObject? {
    val list = JSONArray(core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "list")) as String)
    if (list.length() == 0) return null
    val same = core.sameAccountAnswer()
    val bound = JSONArray()
    for (i in 0 until list.length()) {
        val from = list.optJSONObject(i)?.opt("fromDeviceId") as? String ?: ""
        bound.put(from == person || same(JSONObject().put("k", "same").put("t", JSONArray().put(from).put(person))))
    }
    val mine = JSONArray(core.ask(CARD_PEOPLE, "consent", JSONObject().put("q", "fromPerson").put("person", person).put("bound", bound)) as String)
    return mine.optJSONObject(0)
}

/**
 * The two notices of something received from a person (4477pi, 4477up), each
 * only when [NoticeGate] lets this sort from this sender through: something of
 * a person starts to wait for „Annehmen" (one per sender while anything of
 * theirs waits, 2943 — the core says which), and an appointment, a task, a
 * list or a list's entry that came in at once (873g, 873n).
 */
class ShareNotices(private val context: Context, private val core: AppCore, private val show: (String) -> Unit) {
    private val gate = NoticeGate(core)
    private val names = NameFacts(core)
    /** Senders whose notice is on its way. */
    private val settling = ConcurrentHashMap.newKeySet<String>()

    /**
     * 4477aeb: what was shared and deleted while this phone was away comes in
     * with its withdrawal right behind it. So the notice waits
     * [SETTLE_SECONDS] and names what of this sender still waits then.
     */
    fun waiting(share: JSONObject) {
        val from = share.optString("fromDeviceId")
        if (!settling.add(from)) return
        clock.schedule({
            settling.remove(from)
            quietly { oldest(core, from)?.let(::announce) }
        }, SETTLE_SECONDS, TimeUnit.SECONDS)
    }

    private fun announce(share: JSONObject) {
        val category = when (share.optString("kind")) {
            ReceivedTasks.TASK -> TASK
            ReceivedTasks.LIST, HouseholdList.KIND -> LIST
            else -> CALENDAR
        }
        if (gate.shows(category.first, share.optString("fromDeviceId"))) {
            show(ShareConsent.text(context, ShareConsent.shown(share, names, context.getString(R.string.menschen__unknownLabel))))
        }
    }

    /** Something new of the sort [what] from [sender] lies here now. */
    fun filed(what: Pair<String, Int>, sender: String) = quietly {
        if (gate.shows(what.first, sender)) show(context.getString(what.second))
    }

    /** The packet is filed already: a notice that fails must not take its receipt with it. */
    private fun quietly(run: () -> Unit) {
        runCatching(run).onFailure { android.util.Log.w("ShareNotices", "notice not shown", it) }
    }

    /** Each sort with its switch in the notification settings and its words. */
    companion object {
        val CALENDAR = "calendar" to R.string.settings__notifToastNewCalendar
        val TASK = "task" to R.string.settings__notifToastNewTask
        val LIST = "list" to R.string.settings__notifToastNewList
        /** An entry of a list belongs to the lists' switch. */
        val LIST_ENTRY = "list" to R.string.settings__notifToastNewListItem
        /** The web's `ANNOUNCE_AFTER_MS` (share-consent.ts): change both together. */
        private const val SETTLE_SECONDS = 3L
        private val clock = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "aregoland-share-notice").apply { isDaemon = true } }
    }
}
