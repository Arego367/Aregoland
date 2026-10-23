package eu.aregoland.plugin.nativebridge

/**
 * Is a message wake-up only about muted chats? (3495cd) — pure Kotlin, no
 * Android class, so [MutedWakeLogicCheck] runs it on the build server.
 *
 * The sender adds a fresh nonce `cn` and, per chat the wake-up stands for, the
 * tag `SHA-256(cn ‖ 0 ‖ "chat" ‖ 0 ‖ key)` cut to 16 bytes (`ct`, tags joined
 * by '.'). The key is the pair room of a 1:1 chat or the id of a group
 * (`wake-chat-tag.ts`). The page mirrors the keys of the muted chats here
 * (`muted-wake-mirror.ts` → `set_muted_chats` → [MutedChatsStore]).
 *
 * Silent only when there is at least one tag and EVERY tag is a muted chat's.
 * No tag (an older sender, a wake-up standing for too many chats) = not known,
 * and the notice shows as before. The wake-up itself always goes on to the
 * WebView — the message still arrives, it arrives silently (Aras 3495cd: „wenn
 * es stumm ist heißt nicht das es keine nachricht bekommen soll").
 *
 * Reference vectors (TS, server-free): nonce `Tk9OQ0UtMTIzNA`, key
 * `aaaa1111:bbbb2222` → `qe_BWPB6cTFZ9HriNnxw2w`, key `group-abc` →
 * `bn8BCLY1k83gBFz0RTRSxQ`.
 */
object MutedWakeLogic {
    const val CHAT_LABEL = "chat"
    /** As `MAX_WAKE_CHATS` in wake-chat-tag.ts — more tags than this are not honoured. */
    const val MAX_TAGS = 4

    fun tag(nonce: String, key: String): String = CallGateLogic.tag(nonce, "$CHAT_LABEL\u0000$key")

    /** The tags of the `ct` field, or empty when there are none or too many. */
    fun parseTags(raw: String?): List<String> {
        val tags = raw.orEmpty().split('.').filter { it.isNotEmpty() }
        return if (tags.size > MAX_TAGS) emptyList() else tags
    }

    /** Only muted chats in this wake-up → post nothing. */
    fun onlyMuted(nonce: String?, tagsRaw: String?, mutedKeys: Set<String>): Boolean {
        if (nonce.isNullOrEmpty() || mutedKeys.isEmpty()) return false
        val tags = parseTags(tagsRaw)
        if (tags.isEmpty()) return false
        val muted = mutedKeys.filter { it.isNotEmpty() }.mapTo(HashSet()) { tag(nonce, it) }
        return tags.all { it in muted }
    }
}
