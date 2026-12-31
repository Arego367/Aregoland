package eu.aregoland.app.house

import android.content.Context
import android.util.Log
import eu.aregoland.app.R
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_APP
import eu.aregoland.app.core.ask
import eu.aregoland.app.day.DayTasks
import eu.aregoland.app.live.LineSelf
import eu.aregoland.app.live.LineWake
import eu.aregoland.app.people.NameFacts
import eu.aregoland.app.people.RequestPolicy
import eu.aregoland.app.people.ScanClassify
import eu.aregoland.app.ui.legal.LegalPages
import eu.aregoland.core.AppCore
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Joining a house by invitation (card 6 6.7 and 6.14 „Native", cover 4478dt).
 * What a code opens, what goes out and what an answer means are the core's
 * ([AppCore.houseInvite], [AppCore.houseJoin], [AppCore.houseJoinAnswers]);
 * here they are carried and get their words. The answers are fetched at every
 * sign-in and when a `join_response` says that one waits — never read from
 * that frame (1297).
 */
class HouseJoin(
    private val core: AppCore,
    private val self: LineSelf,
    private val session: OwnSession,
    private val line: HouseLine,
    private val nodes: HouseNodes,
    private val wake: LineWake,
    private val scan: ScanClassify,
    private val requests: RequestPolicy,
    /** The app's own resources, in its language. */
    private val context: Context,
    /** A passing notice over whatever page stands. */
    private val notice: (String) -> Unit,
) {
    private val own = OwnFacts(core)
    private val runner = Executors.newSingleThreadScheduledExecutor { r -> Thread(r, "house-join").apply { isDaemon = true } }
    private var pulling = false
    private var again = false

    /** What an invitation asks before the request goes: the web's confirm sheet. */
    data class Ask(
        /** The core's `invite`, handed back as it is. */
        val invite: String,
        val house: String,
        val name: String,
        /** `none`, `displayName` or `fullName`. */
        val wants: String,
        val ownName: String,
        /** Contact requests out of this house (6660w): null = no choice at this age, else how all houses stand. */
        val requests: Boolean?,
        /** From „Häuser entdecken": the house's row says there that I asked, so the sheet closes at once (5386). */
        val found: Boolean = false,
    )

    sealed interface Opened {
        data class Asks(val ask: Ask) : Opened
        /** I am in it already. */
        data class Here(val house: String) : Opened
        data class Refused(val text: String) : Opened
    }

    sealed interface Sent {
        data object Asked : Sent
        /** The house asks for something else by now; [ask] shows it, nothing went out (5925). */
        data class Changed(val ask: Ask, val text: String) : Sent
        data class Refused(val text: String) : Sent
    }

    /** „Häuser entdecken" (4478at). */
    val search = HouseSearch(core, self, session, line)

    /** What joining a found house asks (`openJoinDialog` of the search's row); null without an account here. */
    fun asked(row: HouseSearch.Row): Ask? {
        self.me() ?: return null
        return asks(JSONObject().put("spaceId", row.id).put("spaceName", row.name).put("founderId", row.founder).put("joinIdentity", row.asks)).copy(found = true)
    }

    /** `isSpaceSearchHidden`: no „Häuser entdecken" here (1129b). */
    fun searchHidden(): Boolean =
        core.houseSearchHidden(own.gate("spaceSearch") == true, line.side)

    /** May this account found a house (1130a)? */
    fun mayFound(): Boolean = level("space:create")

    /** `joinFromCode`: a typed or scanned invitation. Blocking. */
    fun open(typed: String): Opened {
        val invalid = Opened.Refused(context.getString(R.string.spaces__inviteCodeInvalid))
        val line = session.ensure() ?: return invalid
        val out = try {
            JSONObject(core.houseInvite(scan.houseCode(typed), line, this.line.side))
        } catch (e: Exception) {
            Log.w(TAG, "code not looked up: ${e.javaClass.simpleName}")
            return invalid
        }
        out.optString("here").takeIf { it.isNotEmpty() }?.let { return Opened.Here(it) }
        out.optJSONObject("invite")?.let { return Opened.Asks(asks(it)) }
        return Opened.Refused(
            when (out.optString("reason")) {
                "walled" -> context.getString(R.string.verifyWall__socialBlocked)
                "blocked" -> said(out.optString("text"))
                "banned" -> banned(out.optJSONObject("notice"))
                "dead" -> context.getString(R.string.spaces__deadTitle)
                "noFounder" -> context.getString(R.string.spaces__inviteNoFounder)
                else -> return invalid
            },
        )
    }

    private fun asks(invite: JSONObject): Ask {
        val me = self.me().orEmpty()
        return Ask(
            invite = invite.toString(),
            house = invite.getString("spaceId"),
            name = invite.optString("spaceName").ifEmpty { context.getString(R.string.spaces__title) },
            wants = invite.optString("joinIdentity"),
            ownName = NameFacts(core).names("ownShareable", JSONObject(), me) as? String ?: "",
            requests = if (level("contact:accept-unknown")) requests.load(RequestPolicy.Which.HOUSE) == RequestPolicy.ALLOW else null,
        )
    }

    /** `submitPendingJoin`: the request of [ask]; [allow] = contact requests out of this house. Blocking. */
    fun send(ask: Ask, fullName: String, allow: Boolean): Sent {
        val me = self.me()
        val line = session.ensure()
        if (me == null || line == null) return Sent.Refused(context.getString(R.string.spaces__joinFailedIdentity))
        val out = try {
            val request = JSONObject(ask.invite).put("spaceName", ask.name)
            if (ask.wants == "fullName") request.put("fullName", fullName)
            JSONObject(core.houseJoin(request.toString(), me, line, this.line.side))
        } catch (e: Exception) {
            Log.w(TAG, "not asked: ${e.javaClass.simpleName}")
            return Sent.Refused(context.getString(R.string.spaces__joinFailedIdentity))
        }
        Log.i(TAG, "${ask.house.takeLast(8)} asked to join: ${if (out.optBoolean("ok")) "sent" else out.optString("reason")}")
        if (out.optBoolean("ok")) {
            runCatching { wakeFounder(JSONObject(ask.invite), me) }
            if (ask.requests != null) runCatching { requests.noteHouse(ask.house, allow) }
            return Sent.Asked
        }
        return when (out.optString("reason")) {
            "changed" -> Sent.Changed(
                ask.copy(invite = JSONObject(ask.invite).put("joinIdentity", out.getString("joinIdentity")).toString(), wants = out.getString("joinIdentity")),
                context.getString(R.string.spaces__joinRequirementChanged),
            )
            "banned" -> Sent.Refused(banned(out.optJSONObject("notice")))
            "blocked", "no_guardian" -> Sent.Refused(said(out.optString("text")))
            "space_closed" -> Sent.Refused(context.getString(R.string.spaces__joinFailedClosed))
            "needs_guardian" -> Sent.Refused(context.getString(R.string.spaces__joinFailedNeedsGuardian))
            "declined" -> Sent.Refused(context.getString(R.string.spaces__joinFailedDeclined))
            "identity" -> Sent.Refused(context.getString(R.string.spaces__joinFailedIdentity))
            "offline" -> Sent.Refused(context.getString(R.string.spaces__joinFailedOffline))
            else -> Sent.Refused(context.getString(R.string.spaces__joinFailedServer, out.opt("code")?.takeIf { it != JSONObject.NULL }?.toString().orEmpty()))
        }
    }

    /** 873i: the founder hears of it with the app closed, too. */
    private fun wakeFounder(invite: JSONObject, me: String) {
        val targets = JSONObject().put("important", JSONArray().put(invite.getString("founderId")))
        val picked = core.runHouse(
            "line", "wakeSpaceMembers",
            JSONObject().put("space", JSONObject().put("id", invite.getString("spaceId")).toString()).put("selfDeviceId", houseText(me)).put("targets", targets.toString()),
            act = true,
        ) as? String ?: return
        val list = JSONTokener(picked).nextValue().let { if (it is String) JSONArray(it) else it as? JSONArray } ?: return
        for (i in 0 until list.length()) wake.wake(list.getString(i), "space", null)
    }

    /** The line's roomless frames. */
    fun onFrame(type: String, @Suppress("UNUSED_PARAMETER") frame: JSONObject) {
        if (type == "auth_ok" || type == "join_response") pull()
    }

    fun stop() {
        runner.shutdownNow()
    }

    /** `pullJoinResponses`: one fetch at a time, and at most one every [PULL_GAP_MS] however many frames come. */
    @Synchronized
    private fun pull() {
        if (pulling) {
            again = true
            return
        }
        pulling = true
        later(0) {
            try {
                fetch()
            } finally {
                later(PULL_GAP_MS) { pulled() }
            }
        }
    }

    @Synchronized
    private fun pulled() {
        pulling = false
        if (again) {
            again = false
            pull()
        }
    }

    private fun fetch() {
        val me = self.me() ?: return
        val line = session.ensure() ?: return
        line.waitToken(TOKEN_WAIT_MS.toULong())
        val came = JSONTokener(core.houseJoinAnswers(me, line, self.olm, this.line.side)).nextValue() as? JSONArray ?: return
        for (i in 0 until came.length()) {
            val one = came.getJSONObject(i)
            val house = one.getString("spaceId")
            val yes = one.getBoolean("in")
            Log.i(TAG, "${house.takeLast(8)} answered: $yes")
            notice(context.getString(if (yes) R.string.spaceInbox__joinApproved else R.string.spaceInbox__joinRejected, one.optString("name")))
            if (yes) {
                nodes.look()
                this.line.joined(house)
                // 6660w: the choice made while joining counts from now on.
                requests.push()
            }
        }
    }

    private fun later(ms: Long, job: () -> Unit) {
        runCatching {
            runner.schedule({
                try {
                    job()
                } catch (e: Exception) {
                    Log.w(TAG, "answers not fetched: ${e.javaClass.simpleName}")
                }
            }, ms, TimeUnit.MILLISECONDS)
        }
    }

    /** `hasFskFor(feature)`. */
    private fun level(feature: String): Boolean = core.ask(CARD_APP, "fsk", JSONObject().put("q", "has").put("feature", feature)) == true

    /** The words of a key the core names. */
    private fun said(key: String): String {
        val id = LegalPages.resId(context, key)
        return context.getString(if (id != 0) id else R.string.common__error)
    }

    /** `spaceBanNoticeText` (3299): the fact, its end, where objections go. */
    internal fun banned(notice: JSONObject?): String {
        fun of(k: String) = (notice?.opt(k) as? String)?.takeIf { it.isNotEmpty() }
        val fact = of("bannedUntil")?.let { context.getString(R.string.spaces__banNoticeUntil, day(it)) } ?: context.getString(R.string.spaces__banNotice)
        val to = of("objectionContact")?.let { context.getString(R.string.spaces__banNoticeContact, it) } ?: context.getString(R.string.spaces__banNoticeNoContact)
        return "$fact $to"
    }

    private fun day(iso: String): String {
        val locale = context.resources.configuration.locales[0] ?: Locale.getDefault()
        val at = DayTasks.stampMs(iso) ?: return iso
        return SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "ddMMyyyy"), locale).format(Date(at))
    }

    private companion object {
        const val TAG = "HouseJoin"
        const val PULL_GAP_MS = 2_000L
        const val TOKEN_WAIT_MS = 10_000L
    }
}
