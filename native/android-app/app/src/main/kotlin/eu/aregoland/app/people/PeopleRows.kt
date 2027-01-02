package eu.aregoland.app.people

import eu.aregoland.app.house.HouseSurface
import org.json.JSONObject

/*
 * One row of the native Menschen list as the web's MenschenScreen draws it
 * (card 4 4.2, cover 4477s): which marker the row carries, its counters and
 * its activity line, read off the core's entry (`MenschenEntry`). The order
 * of the markers is the screen's (343a request, 343b recommendation, 864
 * share, 1201 unseen, 1146b unknown); plain rules, so the JVM tests check
 * them without a screen.
 */

/** The row's tone: its 4 dp stripe, its ground and the word at the name. */
enum class RowMark { REQUEST, SHARE, PENDING_SHARE, UNSEEN, UNKNOWN, NONE }

/** The line under the name. */
sealed interface Activity {
    val at: Long

    data class Message(override val at: Long, val preview: String) : Activity

    data class Call(override val at: Long, val video: Boolean, val missed: Boolean, val seconds: Long?) : Activity
}

/** What a house row shows beyond its entry: its own colour (null = the violet ground, 0.1.42) and whether it is muted (4.6). */
data class HouseLook(val surface: HouseSurface?, val muted: Boolean)

data class PeopleRow(
    val id: String,
    val room: Boolean,
    val name: String,
    val initials: String,
    /** The stored picture (a data address), or null for the initials circle. */
    val avatar: String?,
    val mark: RowMark,
    val unread: Int,
    val missedCalls: Int,
    val activity: Activity?,
    /** A guardian's request for their child (2049) — its own dialog, not the contact detail. */
    val bitte: Boolean = false,
    /** 7091: the request this row opens — a folded row may carry another device's id. */
    val requestId: String = id,
    /** The recommended person this row opens — a folded row may carry another device's id. */
    val recommendId: String = id,
    /** A house row's look; null for a person. */
    val house: HouseLook? = null,
    /** The house a house row stands for (`roomId ?? id`). */
    val houseId: String = id,
) {
    /**
     * The avatar opens the contact detail (4.23, the web's avatar click): a
     * person row that is not a request, a share or a guardian request — those
     * open their own dialogs.
     */
    val opensDetail: Boolean
        get() = !room && !bitte && (mark == RowMark.NONE || mark == RowMark.UNSEEN || mark == RowMark.UNKNOWN)

    /** An incoming contact request: avatar and row open its answer dialog (4.28, 343a). */
    val opensRequest: Boolean
        get() = !room && !bitte && mark == RowMark.REQUEST

    /** Something this person shared waits for my yes: avatar and row open „Mit dir geteilt" (4.81, 4477pi). */
    val opensShare: Boolean
        get() = !room && !bitte && mark == RowMark.PENDING_SHARE

    /** Somebody a contact recommended to me: avatar and row open „Empfehlung" (4.29, 7109). */
    val opensRecommend: Boolean
        get() = !room && !bitte && mark == RowMark.SHARE

    /** A house row (4478co): the avatar opens the house's page, the row the house at its newest message. */
    val opensHouse: Boolean
        get() = room

    /** The row's middle opens the person's 1:1 chat or the house (4.41, the web's `handleMenschenOpenChat`, 4477ce). */
    val opensChat: Boolean
        get() = opensDetail || opensHouse

    /** Whether a tap on this row's avatar opens anything yet. */
    val opens: Boolean
        get() = opensDetail || opensRequest || opensShare || opensRecommend || opensHouse

    companion object {
        /** A row from the core's entry; [contacts] are my contacts' device ids (the unknown marker), [house] a house row's look. */
        fun of(e: JSONObject, contacts: Set<String>, house: HouseLook? = null): PeopleRow {
            val id = e.optString("id")
            val room = e.optString("kind") == "room"
            val name = e.optString("name")
            val request = e.optBoolean("contactRequest")
            val share = !request && e.optBoolean("contactShare")
            val pending = !request && !share && e.optBoolean("pendingShare")
            val bitte = e.optBoolean("guardianBitte")
            val unread = e.optInt("unreadCount")
            val missed = e.optInt("missedCallCount")
            val unknown = !request && !share && !pending && !bitte && !room && id !in contacts
            val mark = when {
                request -> RowMark.REQUEST
                share -> RowMark.SHARE
                pending -> RowMark.PENDING_SHARE
                unread > 0 || missed > 0 -> RowMark.UNSEEN
                unknown -> RowMark.UNKNOWN
                else -> RowMark.NONE
            }
            return PeopleRow(
                id = id,
                room = room,
                name = name,
                initials = initials(name),
                avatar = e.optString("avatar").ifEmpty { null },
                mark = mark,
                unread = unread,
                missedCalls = missed,
                activity = e.optJSONObject("lastActivity")?.let(::activityOf),
                bitte = bitte,
                requestId = e.optString("requestId").ifEmpty { id },
                recommendId = e.optString("shareId").ifEmpty { id },
                house = house,
                houseId = e.optString("roomId").ifEmpty { id },
            )
        }

        private fun activityOf(a: JSONObject): Activity {
            val at = a.optLong("timestamp")
            return if (a.optString("type") == "call") {
                Activity.Call(at, a.optString("callKind") == "video", a.optBoolean("missed"), a.optLong("callDuration").takeIf { a.has("callDuration") && !a.isNull("callDuration") })
            } else {
                Activity.Message(at, a.optString("preview"))
            }
        }

        /** `getInitials` (MenschenScreen): the first letters of the first two words, else the first two letters. */
        fun initials(name: String): String {
            val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            val first = parts.getOrNull(0)?.firstCodePointText() ?: ""
            val second = parts.getOrNull(1)?.firstCodePointText()
                ?: parts.getOrNull(0)?.drop(first.length)?.firstCodePointText() ?: ""
            return (first + second).uppercase()
        }

        private fun String.firstCodePointText(): String? = if (isEmpty()) null else String(Character.toChars(codePointAt(0)))
    }
}
