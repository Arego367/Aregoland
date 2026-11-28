package eu.aregoland.plugin.nativebridge

import java.security.MessageDigest

/**
 * The call gate of the sleeping device as pure Kotlin (3509p) — no Android
 * class, so [CallGateLogicCheck] runs it on the build server like
 * `ReminderDueLogic`.
 *
 * Two room sets come from the WebView (`native-call-gate.ts`):
 *  • `rooms` — the contact rooms; any call push resolving to one rings (550q);
 *  • `groupRooms` — the rooms with the members of groups that are really mine
 *    (`groupCountsAsMine`). They admit ONLY a group ring.
 *
 * A group ring's push is blinded under [GROUP_RING_LABEL]
 * (`rt = SHA-256(rn ‖ 0 ‖ "group-ring" ‖ 0 ‖ room)`), a direct call's plain
 * (`SHA-256(rn ‖ 0 ‖ room)`). The push provider sees the same shape for both;
 * here a plain tag is only ever tried against `rooms`, so the same co-member's
 * DIRECT call never passes the wider group set (3509l scope 1).
 *
 * Reference vectors (TS `call-room-token.ts`, server `blindCallRoom`, Swift
 * `VoipCalls`): nonce `Tk9OQ0UtMTIzNA`, room `aaaa1111:bbbb2222` →
 * plain `Y5wB74qehsHvnU5mbJ9UqQ`, group `urI8iustFliQ1iczdcRXDw`.
 */
object CallGateLogic {
    const val GROUP_RING_LABEL = "group-ring"
    private const val TAG_BYTES = 16

    fun tag(nonce: String, room: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$nonce\u0000$room".toByteArray(Charsets.UTF_8))
        return base64Url(digest.copyOf(TAG_BYTES))
    }

    fun groupTag(nonce: String, room: String): String = tag(nonce, "$GROUP_RING_LABEL\u0000$room")

    /**
     * 5444 (ceo 5444c): what the shell keeps of the mirrored payload. The wake
     * rule itself is the core's (card App part `ringgate`, `allowed`); this is
     * its thin adapter, proven against the core's `gate` steps in
     * `native/shared/generated/vectors/ring-gate.json` by [CallGateLogicCheck],
     * the same steps the service worker (`src/sw-call-gate.ts`) replays.
     */
    data class Mirror(val allowStrangers: Boolean, val rooms: Set<String>, val groupRooms: Set<String>)

    /** JavaScript truthiness of a payload value, as the core reads the flag (null = JSON null). */
    fun truthy(v: Any?): Boolean = when (v) {
        null -> false
        is Boolean -> v
        is Number -> v.toDouble().let { it != 0.0 && !it.isNaN() }
        is String -> v.isNotEmpty()
        else -> true
    }

    /** The payload's values (JSON null as `null`, arrays as lists) → the mirror; only text can match a room. */
    fun mirror(allowStrangers: Any?, rooms: List<Any?>?, groupRooms: List<Any?>?): Mirror = Mirror(
        truthy(allowStrangers),
        rooms.orEmpty().filterIsInstance<String>().toHashSet(),
        groupRooms.orEmpty().filterIsInstance<String>().toHashSet(),
    )

    /** May a call wake for [room]: strangers allowed → yes; no room → no; an allowed room → yes; a group ring also in a group room. */
    fun allows(m: Mirror, room: String?, groupRing: Boolean): Boolean {
        if (m.allowStrangers) return true
        if (room.isNullOrEmpty()) return false
        if (m.rooms.contains(room)) return true
        return groupRing && m.groupRooms.contains(room)
    }

    /** What the push resolved to and whether it may ring. `group` = a group ring. */
    data class Decision(val room: String, val allowed: Boolean, val group: Boolean)

    /**
     * @param plainRoom a clear room (a relay from before 905a) — contact rooms only.
     * @param ringPush true for `_t: call`; cancel/accept/reject only need the room.
     */
    fun decide(
        configured: Boolean,
        allowStrangers: Boolean,
        rooms: Set<String>,
        groupRooms: Set<String>,
        nonce: String?,
        expected: String?,
        plainRoom: String?,
        ringPush: Boolean,
    ): Decision {
        val m = Mirror(allowStrangers, rooms, groupRooms)
        // Before the first mirror every call rings (fail-open, the shell's own state);
        // after it the core's rule over the resolved room decides.
        fun ring(room: String, group: Boolean) = Decision(room, !configured || allows(m, room, group), group)
        if (!plainRoom.isNullOrEmpty()) return ring(plainRoom, false)
        if (nonce.isNullOrEmpty() || expected.isNullOrEmpty()) return ring("", false)
        rooms.firstOrNull { it.isNotEmpty() && tag(nonce, it) == expected }
            ?.let { return ring(it, false) }
        // A group ring: from a contact, or from a member of a group that is really mine.
        (rooms + groupRooms).firstOrNull { it.isNotEmpty() && groupTag(nonce, it) == expected }
            ?.let { return ring(it, true) }
        // A cancel/accept/reject for a group ring's room is blinded plain — it
        // finds its room among the group rooms, but rings nothing.
        if (!ringPush) {
            groupRooms.firstOrNull { it.isNotEmpty() && tag(nonce, it) == expected }
                ?.let { return ring(it, false) }
        }
        return ring("", false)
    }

    private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    /** base64url without padding — by hand: java.util.Base64 needs API 26, the plugin runs from 24. */
    fun base64Url(bytes: ByteArray): String {
        val out = StringBuilder()
        var i = 0
        while (i + 2 < bytes.size) {
            val n = ((bytes[i].toInt() and 0xff) shl 16) or ((bytes[i + 1].toInt() and 0xff) shl 8) or (bytes[i + 2].toInt() and 0xff)
            out.append(ALPHABET[n shr 18 and 63]).append(ALPHABET[n shr 12 and 63]).append(ALPHABET[n shr 6 and 63]).append(ALPHABET[n and 63])
            i += 3
        }
        val rest = bytes.size - i
        if (rest == 1) {
            val n = (bytes[i].toInt() and 0xff) shl 16
            out.append(ALPHABET[n shr 18 and 63]).append(ALPHABET[n shr 12 and 63])
        } else if (rest == 2) {
            val n = ((bytes[i].toInt() and 0xff) shl 16) or ((bytes[i + 1].toInt() and 0xff) shl 8)
            out.append(ALPHABET[n shr 18 and 63]).append(ALPHABET[n shr 12 and 63]).append(ALPHABET[n shr 6 and 63])
        }
        return out.toString()
    }
}
