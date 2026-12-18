// 3510k — THE NODE HANDS BACK WHAT A MEMBER MISSED.
//
// A channel line asks one question when it opens: `space-chat-digest` — „this
// is what I hold" (a list of fingerprints over post ids, `have`), and every peer
// in the room answers with what is missing from it (`space-chat-backfill`, one
// post per frame, then `space-chat-backfill-end` with whether there is more).
// Until now only members answered, so a member who came back while everyone
// else was away got nothing. The node is always there and gets a copy of every
// frame in the house's channel rooms — so it answers the same question.
//
// What it hands back is exactly what it received: the sealed posts as their
// authors sent them. The node holds no key and opens nothing; the member opens
// them with the sender keys it already holds, through the same door as a
// peer's backfill (`processIncomingMsg` in SpacesScreen.tsx). A post whose key
// the member lacks waits there like any other (it asks the author).
//
// The answer goes as `node_backfill` to the server, which hands it only to the
// asking member's line in that room, if it may still read it (server.js).
//
// 3510df: the posts lie in the house's S3, sealed (house-store.js), not on the
// node's disk.
//
// 6643: a chat the house deleted goes with its history for every member (card
// 6.50) — on the node too. The house state the node holds names the deleted
// chats (`listDeletedIds`, as the founder's side sends it); when a state
// comes, the node drops every kept post of such a chat from the house's S3
// (`dropDeleted`), and from then on keeps no post of it and answers no
// catch-up question for it. Only the deletion list counts, never a chat merely
// missing from the list: a chat a member just created can reach the node
// before the founder's next state names it.
//
// The selection is the app's own (`src/app/lib/gossip.ts`: `haveFingerprint`,
// `parseHaveSketch`, `computeGapAnswer`, `computeBackfill`), written again
// here because the daemon is its own package. `daemon/chat-catchup.smoke.mjs`
// holds both to the same fingerprints and the same picks.

export const BACKFILL_MAX = 50;
export const HAVE_FP_CHARS = 12;
export const DIGEST_HAVE_MAX = 1000;
/** Same cooldown per asker as a peer (`BACKFILL_COOLDOWN_MS`). */
export const ASK_COOLDOWN_MS = 5000;
const ASKERS_REMEMBERED = 1000;
/** A post bigger than this is not kept — the member gets it from a peer. */
export const CHAT_POST_MAX_BYTES = 16 * 1024 * 1024;

const POST_FRAMES = new Set(['space-chat-msg', 'space-chat-gossip', 'space-chat-backfill']);

function fnv1a32(input, basis) {
  let h = basis >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function haveFingerprint(id) {
  const a = fnv1a32(id, 0x811c9dc5);
  const b = fnv1a32(id, 0x9e3779b9);
  return a.toString(16).padStart(8, '0') + (b & 0xffff).toString(16).padStart(4, '0');
}

export function parseHaveSketch(raw) {
  if (typeof raw !== 'string') return null;
  if (raw.length > DIGEST_HAVE_MAX * HAVE_FP_CHARS) return null;
  if (raw.length % HAVE_FP_CHARS !== 0) return null;
  if (!/^[0-9a-f]*$/.test(raw)) return null;
  const out = new Set();
  for (let i = 0; i < raw.length; i += HAVE_FP_CHARS) out.add(raw.slice(i, i + HAVE_FP_CHARS));
  return out;
}

export function parseWantFrom(raw) {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= 40 ? raw : null;
}

/** `computeGapAnswer` of gossip.ts — `mine` oldest first. */
export function computeGapAnswer(mine, have, wantFrom, max) {
  const picked = [];
  for (let i = mine.length - 1; i >= 0 && picked.length < max + 1; i--) {
    const m = mine[i];
    if (wantFrom !== null && m.ts < wantFrom) break;
    if (have.has(haveFingerprint(m.id))) continue;
    picked.push(m);
  }
  picked.reverse();
  const beyond = picked.length > max;
  return { send: beyond ? picked.slice(1) : picked, beyond };
}

/** `computeBackfill` of gossip.ts — for an asker on the old form (no `have`). */
export function computeBackfill(mine, afterTimestamp) {
  if (!afterTimestamp) return mine.slice(-BACKFILL_MAX);
  return mine.filter((m) => m.ts > afterTimestamp).slice(0, BACKFILL_MAX);
}

/** The channel of a room `space-chat:<house>:<channel>`, or null. */
export function channelOfRoom(room) {
  if (typeof room !== 'string' || !room.startsWith('space-chat:')) return null;
  const parts = room.slice('space-chat:'.length).split(':');
  return parts[0] && parts[1] ? parts[1] : null;
}

/**
 * 6643: the chats the house deleted — the ids of its deletion list
 * (`view.listDeletedIds`) that stand nowhere in its chat lists (house chats
 * and the chats of its rooms). The list also names deleted rooms and posts;
 * they match no chat room and cost nothing more.
 */
export function deletedChannelIds(state) {
  const named = state?.view?.listDeletedIds;
  if (!Array.isArray(named)) return new Set();
  const content = state?.content ?? {};
  const standing = new Set();
  for (const c of Array.isArray(content.channels) ? content.channels : []) standing.add(c?.id);
  for (const r of Array.isArray(content.rooms) ? content.rooms : []) {
    for (const c of Array.isArray(r?.channels) ? r.channels : []) standing.add(c?.id);
  }
  const out = new Set();
  for (const id of named) if (typeof id === 'string' && id && id.length <= 200 && !standing.has(id)) out.add(id);
  return out;
}

/** A sealed post worth keeping: its id, time and channel as the room says. */
function postOf(wire, channelId) {
  if (!wire || typeof wire !== 'object' || Array.isArray(wire)) return null;
  const { id, timestamp } = wire;
  if (typeof id !== 'string' || id.length === 0 || id.length > 200) return null;
  if (typeof timestamp !== 'string' || timestamp.length === 0 || timestamp.length > 40) return null;
  // The room is the server's word for where the frame went; a post naming
  // another channel is dropped, as the app's door does (`acceptIncomingWire`).
  if (wire.channelId !== channelId) return null;
  const text = JSON.stringify(wire);
  if (text.length > CHAT_POST_MAX_BYTES) return null;
  return { id, ts: timestamp, text };
}

/**
 * `posts` is where the node keeps them — since 3510df the house's S3
 * (house-store.js `posts`: put / meta / wire); null = the node keeps none
 * (no S3 configured: nothing of the house on its disk) and answers nothing.
 */
export function createChatCatchup({ posts = null, spaceId = null, log = () => {}, now = () => Date.now() }) {
  const lastAsked = new Map();
  // 6643: the chats the house deleted (from the last house state), and those
  // whose posts already left the store in this run.
  let deleted = new Set();
  const dropped = new Set();

  function mayAnswer(asker) {
    const t = now();
    const before = lastAsked.get(asker);
    if (before !== undefined && t - before < ASK_COOLDOWN_MS) return false;
    lastAsked.delete(asker);
    lastAsked.set(asker, t);
    if (lastAsked.size > ASKERS_REMEMBERED) lastAsked.delete(lastAsked.keys().next().value);
    return true;
  }

  return {
    /** Does this frame belong here? (A post frame or a catch-up question.) */
    handles(type) {
      return POST_FRAMES.has(type) || type === 'space-chat-digest';
    },

    /** Keep the sealed posts of a post frame. Returns how many were new. */
    async keep(msg) {
      const channelId = channelOfRoom(msg.room);
      if (!channelId || !posts || deleted.has(channelId)) return 0;
      const wires = msg.type === 'space-chat-backfill'
        ? (Array.isArray(msg.messages) ? msg.messages.slice(0, BACKFILL_MAX) : [])
        : [msg.msg];
      let added = 0;
      for (const wire of wires) {
        const post = postOf(wire, channelId);
        if (post && await posts.put(msg.room, post.id, post.ts, post.text)) added++;
      }
      return added;
    },

    /**
     * 6643: a house state came — the chats it names deleted lose their kept
     * posts at once. Returns how many objects left the store.
     */
    async dropDeleted(state) {
      deleted = deletedChannelIds(state);
      if (!posts || !spaceId) return 0;
      let gone = 0;
      let chats = 0;
      for (const channelId of deleted) {
        if (dropped.has(channelId)) continue;
        try {
          const n = await posts.dropRoom(`space-chat:${spaceId}:${channelId}`);
          dropped.add(channelId);
          if (n > 0) { gone += n; chats++; }
        } catch (err) {
          log(`[catchup] Beiträge eines gelöschten Chats nicht entfernt: ${err.message}`);
        }
      }
      for (const id of dropped) if (!deleted.has(id)) dropped.delete(id);
      if (chats) log(`[catchup] ${chats} gelöschte Chats samt Verlauf aus dem Haus-Speicher entfernt (${gone} Objekte)`);
      return gone;
    },

    /**
     * Answer a member's `space-chat-digest` with what it misses. `send` goes
     * to the server as `node_backfill`. Returns how many posts went out.
     */
    async answer(msg, send) {
      const channelId = channelOfRoom(msg.room);
      const asker = typeof msg.requesterId === 'string' && msg.requesterId.length <= 200 ? msg.requesterId : '';
      if (!channelId || !asker || !send || !posts || deleted.has(channelId)) return 0;
      if (!mayAnswer(asker)) return 0;
      const mine = await posts.meta(msg.room);
      const have = parseHaveSketch(msg.have);
      const picked = have
        ? computeGapAnswer(mine, have, parseWantFrom(msg.wantFrom), BACKFILL_MAX)
        : { send: computeBackfill(mine, parseWantFrom(msg.lastMessageTimestamp)), beyond: null };
      let sent = 0;
      for (const post of picked.send) {
        const text = await posts.wire(msg.room, post.id);
        let wire;
        try { wire = JSON.parse(text); } catch { continue; }
        send({ type: 'node_backfill', room: msg.room, targetId: asker, messages: [wire] });
        sent++;
      }
      // As a peer does: the verdict only on the new form, after the posts. A
      // node skips nothing it picked (it never re-seals), so `more` is `beyond`.
      if (picked.beyond !== null) {
        send({ type: 'node_backfill', room: msg.room, targetId: asker, end: true, more: picked.beyond });
      }
      if (sent > 0) log(`[catchup] ${sent} Beiträge an ${asker} @ ${msg.room}`);
      return sent;
    },
  };
}
