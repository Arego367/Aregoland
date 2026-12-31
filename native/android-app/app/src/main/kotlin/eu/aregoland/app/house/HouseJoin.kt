package eu.aregoland.app.house

import android.content.Context
import android.util.Log
import eu.aregoland.app.R
import eu.aregoland.app.account.GuardianFacts
import eu.aregoland.app.account.GuardianReceipts
import eu.aregoland.app.account.GuardianRelay
import eu.aregoland.app.account.OwnFacts
import eu.aregoland.app.account.OwnSession
import eu.aregoland.app.core.CARD_ACCOUNT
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
import eu.aregoland.core.HouseSide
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
 *
 * Where a guardian stands before the house (under 12, or above the own level;
 * 6.91 „Native", cover 4478du) the same press asks the guardians: the core
 * hands the ask to [GuardianRelay], and their signed yes
 * `child_space_join_approved` comes into the own inbox room ([agreed]).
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
    private val relay: GuardianRelay,
    private val receipts: GuardianReceipts,
    /** „Melden" on a found house. */
    val report: HouseReport,
    /** The app's own resources, in its language. */
    private val context: Context,
    /** A passing notice over whatever page stands. */
    private val notice: (String) -> Unit,
) {
    private val own = OwnFacts(core)
    private val guardians = GuardianFacts(core)

    /** [HouseLine.side], and what only a join asks: my guardians. */
    private val side = object : HouseSide {
        override fun answer(rule: String, args: String): String? = when (rule) {
            "myGuardian" -> runCatching { guardians.myGuardian(told(args) as? String ?: "").toString() }.getOrDefault("false")
            "askGuardians" -> runCatching { houseText(relay.askHouse(JSONArray(args).getString(0))) }.getOrNull()
            else -> line.side.answer(rule, args)
        }

        private fun told(args: String): Any? = (JSONArray(args).opt(0) as? String)?.let { JSONTokener(it).nextValue() }
    }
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
        /** [guardian]: my guardians were asked, not the house yet. */
        data class Asked(val guardian: Boolean) : Sent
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
            JSONObject(core.houseJoin(request.toString(), me, line, side))
        } catch (e: Exception) {
            Log.w(TAG, "not asked: ${e.javaClass.simpleName}")
            return Sent.Refused(context.getString(R.string.spaces__joinFailedIdentity))
        }
        Log.i(TAG, "${ask.house.takeLast(8)} asked to join: ${if (out.optBoolean("ok")) "sent" else out.optString("reason")}")
        if (out.optBoolean("ok")) {
            val guardian = out.optBoolean("guardian")
            if (!guardian) runCatching { wakeFounder(JSONObject(ask.invite), me) }
            if (ask.requests != null) runCatching { requests.noteHouse(ask.house, allow) }
            return Sent.Asked(guardian)
        }
        return when (out.optString("reason")) {
            "changed" -> Sent.Changed(
                ask.copy(invite = JSONObject(ask.invite).put("joinIdentity", out.getString("joinIdentity")).toString(), wants = out.getString("joinIdentity")),
                context.getString(R.string.spaces__joinRequirementChanged),
            )
            "banned" -> Sent.Refused(banned(out.optJSONObject("notice")))
            "blocked", "no_guardian", "not_asked" -> Sent.Refused(said(out.optString("text")))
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
    fun onFrame(type: String, frame: JSONObject) {
        when (type) {
            "auth_ok", "join_response" -> pull()
            "child_space_join_approved" -> later(0) { agreed(frame) }
        }
    }

    /** `handleChildSpaceJoinApproved`: a guardian's yes; the server holds my request already. */
    private fun agreed(frame: JSONObject) {
        val me = self.me() ?: return
        val session = session.ensure() ?: return
        val guardian = frame.opt("parent_id") as? String ?: ""
        val mine = guardians.myGuardian(guardian)
        val confirmed = guardians.confirmed()
        val know = JSONObject().put("selfDetermined", own.selfDetermined()).put("myGuardian", mine).put("claimed", guardians.claimed(guardian)).put("confirmed", confirmed)
        if (mine && confirmed) guardians.resolveKey(guardian, frame.optJSONObject("parent_public_key_jwk"))?.let { know.put("key", it) }
        val out = JSONObject(core.houseJoinAgreed(frame.toString(), know.toString(), me, session, side))
        val why = out.optString("why")
        Log.i(TAG, "a guardian's yes: $why")
        val key = core.ask(CARD_ACCOUNT, "guardianOutbox", JSONObject().put("q", "key").put("kind", "spaceJoin").put("id", frame.optString("space_id"))) as? String ?: ""
        if (out.optBoolean("applied")) receipts.recordVerified(guardian, "space_join_approval", "approve_space_join", frame.getString("timestamp"))
        when (out.optString("act")) {
            "ack" -> receipts.ack(me, guardian, key, frame.opt("delivery_at"), frame.opt("via"), why)
            "refuse" -> receipts.refuse(me, guardian, key, frame.opt("delivery_at"), why, out.optJSONObject("proof"))
        }
        if (out.optBoolean("applied")) {
            val who = NameFacts(core).peerLabel(guardian, context.getString(R.string.guardianNotice__someone))
            notice(context.getString(R.string.guardianNotice__joinRequestApproved, who))
        }
        if (out.optBoolean("fetch")) pull()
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
