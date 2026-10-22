// 3510ee — THE NODE HANDS ON A CHANNEL KEY WHEN ITS AUTHOR IS AWAY (card 6.73).
//
// A member's device opens a channel post only with the author device's key
// for that channel. Missing it, the post waits (3 days) while the device asks
// the author (`sender-key-ask`) — an author away for days and the post expires
// unread. The node holds every member's channel key (3510co), so the member
// asks the node too (`sender_key_ask` over the node's Olm line,
// src/app/lib/sender-key-ask.ts), and the node answers:
//
//  * only a device of the house that may read that channel NOW — the channel
//    must stand in the asker's view of the house (house-view.js: the app's
//    channel and room filters), the same rule by which the members' own
//    devices decide who reads;
//  * only with keys of authors who are devices of the house, the newest it
//    holds (node-sender-keys.js);
//  * over its Olm line, kind `sender_key_from_node` — the app takes it only
//    from the house's node with an active grant (node-sender-keys.ts).
//  * at most one answer per asker, channel and author every ANSWER_GAP_MS.
//
// Rotation stays sound: when a reader leaves a channel, every member's device
// turns its key over by the reader sets before and after
// (`rotateSenderKeysForRevokedReaders`), not by who held the key; and the
// node, whose view no longer shows that reader the channel, hands it no new one.

import { memberViewOf } from './house-view.js';
import { houseDevicesOf } from './node-member-line.js';

export const ANSWER_GAP_MS = 10_000;
const MAX_AUTHORS = 16;
const REMEMBERED = 2048;

/** The channel ids the view shows (house channels and the channels of its rooms). */
function channelIdsOf(view) {
  const ids = new Set((view?.channels ?? []).map((c) => c?.id));
  for (const r of view?.rooms ?? []) for (const c of r?.channels ?? []) ids.add(c?.id);
  return ids;
}

export function createNodeKeyAnswer({ senderKeys, houseState, memberLine, now = () => Date.now(), log = () => {} }) {
  const last = new Map();
  return {
    /** Olm kind `sender_key_ask` from `sender`. Returns how many keys went out. */
    async receive({ sender, message }) {
      const channelId = typeof message?.channelId === 'string' ? message.channelId : '';
      const authors = Array.isArray(message?.authorIds) ? message.authorIds.filter((a) => typeof a === 'string' && a).slice(0, MAX_AUTHORS) : [];
      if (!channelId || channelId.length > 200 || !authors.length) return 0;
      const state = await houseState.current();
      if (!state || message.spaceId !== state.spaceId) return 0;
      const devices = houseDevicesOf(state);
      if (!devices.has(sender)) return 0;
      if (!channelIdsOf(memberViewOf(state, sender)).has(channelId)) {
        log(`[keys] Schlüssel-Frage von ${String(sender).slice(0, 8)}… für einen Kanal, den es nicht liest — keine Antwort`);
        return 0;
      }
      let sent = 0;
      for (const author of authors) {
        if (author === sender || !devices.has(author)) continue;
        const k = `${sender}\u0000${channelId}\u0000${author}`;
        const t = now();
        if (t - (last.get(k) ?? -Infinity) < ANSWER_GAP_MS) continue;
        const key = await senderKeys.keyFor(author, channelId);
        if (!key) continue;
        last.delete(k); last.set(k, t);
        if (last.size > REMEMBERED) last.delete(last.keys().next().value);
        const r = await memberLine.sendTo(sender, { kind: 'sender_key_from_node', channelId, authorId: author, keyBase64: key.keyBase64, generatedAt: key.generatedAt });
        if (r.sent) sent++;
      }
      if (sent) log(`[keys] ${sent} Kanal-Schlüssel an ${String(sender).slice(0, 8)}… weitergegeben (Autor nicht da)`);
      return sent;
    },
  };
}
