/**
 * 6525cd (card 6.73 „A chat message opens although its author is away",
 * P180, 3510ee) — the founder's half of `house.author-away`: runs inside the
 * partner half (partner-half.ts) on the Testhaus' founder device
 * (edge-laptop, Prüf-A), who is the author here. The member that asks
 * (Prüf-B) is the reader.
 *
 *   `[Testlauf] house.author-away <nonce>` from a member of this device's
 *   standing Testhaus → once its own round is free this side
 *    1. adds the chat „Prüf-Kanal <nonce>" only the founder and the member's
 *       role may read and only the founder may write, as „Chat erstellen"
 *       stores it (the house state, a new version, the node's copy, the
 *       reader list);
 *    2. joins that chat's room on the Testhaus' node line and posts
 *       „Prüf-<nonce> Ich bin dann weg" there as the house screen's send does
 *       (signed, sealed for the house's MLS group, `space-chat-msg`) — the node
 *       keeps a copy of every post of the house's rooms; leaves the room;
 *    3. says `<nonce>k` with the chat's and the post's id and steps off the server
 *       (away.ts) for {@link AUTHOR_AWAY_MS}: no device of the author is on
 *       while the member asks;
 *    4. back, waits for the member's `<nonce>e` (or its silence) and ends:
 *       the chat is deleted as „Löschen" → „Ja, löschen" at a chat does
 *       (its id into the deletion list, its local history purged), whatever
 *       happened before; then the receipt `<nonce>`, or
 *       `[Testlauf-Spur] <nonce> <why>`.
 *
 * The standing Testhaus keeps nothing of it but what every deleted chat
 * leaves: the post's sealed copy on the node, which keeps posts 7 days and
 * does not drop those of a deleted chat.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { ownTesthaus, pause, waitHeard, writeHouse } from '@/app/lib/testmode/post-block-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { getSigningKey } from '@/app/auth/identity';
import { memberHasDevice, type SpaceChannel } from '@/app/lib/spaces-domain';
import { createSpaceItemId } from '@/app/lib/space-id';
import { noteListDeleted } from '@/app/lib/space-list-deleted';
import { houseRoomsHeld, sendToHouseRoom } from '@/app/lib/house-rooms';
import { onHouseLineFrame, sendOnHouseLine } from '@/app/lib/house-line';
import { ownNameToHaus } from '@/app/lib/own-name-gate';
import { ownShareableNameAs } from '@/app/lib/app-helpers';
import { publishFounderAcls } from '@/app/lib/space-acl';
import { purgeChannelData } from '@/app/lib/space-purge';
import type { SpaceChatMessage } from '@/app/lib/space-chats';

export const AUTHOR_AWAY_SCENARIO = 'house.author-away';
/** How long the founder waits for its own round to end before it takes the order. */
export const AUTHOR_AWAY_FREE_WAIT_MS = 4 * 60_000;
/** How long the author stays off the server after its post. */
export const AUTHOR_AWAY_MS = 150_000;
/** How long the founder waits for the member's last word after it is back. */
export const AUTHOR_AWAY_END_WAIT_MS = 3 * 60_000;
/** How long a room join on the node line is tried (the node learns a new chat with the house state). */
export const AUTHOR_AWAY_JOIN_MS = 45_000;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const authorAwayNonce = {
  written: (n: string) => `${n}k`,
  end: (n: string) => `${n}e`,
};

/** The probe chat's name and the post's text — never ones a person writes. */
export function authorAwayChannelName(nonce: string): string {
  return `Prüf-Kanal ${nonce}`;
}
export function authorAwayText(nonce: string): string {
  return `Prüf-${nonce} Ich bin dann weg`;
}

/**
 * Joins `room` on the house's node line: `room_join` every 5 s until the node
 * answers `joined` (true), or `join_rejected` stands at the end of `ms`
 * (its reason), or nothing came (null). A room this device already sits in counts as joined.
 */
export async function joinRoomOnNodeLine(spaceId: string, room: string, ms: number): Promise<true | string | null> {
  if (houseRoomsHeld().includes(room)) return true;
  let joined = false;
  let refused: string | null = null;
  const off = onHouseLineFrame((sp, f) => {
    if (sp !== spaceId || f.room !== room) return;
    if (f.type === 'joined') joined = true;
    else if (f.type === 'join_rejected') refused = String(f.reason ?? '?');
  });
  try {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      sendOnHouseLine(spaceId, { type: 'room_join', room });
      for (let i = 0; i < 10 && !joined; i++) await pause(500);
      if (joined) return true;
    }
    return refused;
  } finally {
    off();
  }
}

/** `house.author-away` from `peer`: the founder's side, as described above. */
export async function authorAwayFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!awaySwitchInstalled()) return say(nonce, 'das Gerät des Gründers kann nicht vom Server gehen (kein Test-App-Bündel)');
  const { getActiveEncryptionMode } = await import('@/app/lib/mls/mode');
  if (getActiveEncryptionMode(sp) !== 'mls') return say(nonce, 'das Testhaus läuft nicht auf MLS — dieser Weg schreibt nur MLS-Beiträge');
  const me = hausIdentity(sp.id) ?? identity;

  const giveUp = Date.now() + AUTHOR_AWAY_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + AUTHOR_AWAY_MS + 2 * AUTHOR_AWAY_END_WAIT_MS + 2 * AUTHOR_AWAY_JOIN_MS);

  const channelId = createSpaceItemId('ch');
  const room = `space-chat:${sp.id}:${channelId}`;
  let added = false;
  let joinedHere = false;
  const errors: string[] = [];
  try {
    const channel: SpaceChannel = {
      id: channelId, spaceId: sp.id, name: authorAwayChannelName(nonce), isGlobal: false,
      readRoles: ['founder', row.role], writeRoles: ['founder'], public: false,
      createdAt: new Date().toISOString(), unreadCount: 0,
    };
    added = await writeHouse(sp.id, me.deviceId, (fresh) => ({ ...fresh, channels: [...(fresh.channels ?? []), channel] }));
    if (!added) throw new Error('der Prüf-Kanal ließ sich im Testhaus nicht anlegen');
    const fresh = ownTesthaus(identity.deviceId);
    if (fresh) await publishFounderAcls(fresh, me).catch(() => false);

    const join = await joinRoomOnNodeLine(sp.id, room, AUTHOR_AWAY_JOIN_MS);
    if (join !== true) throw new Error(join ? `der Knoten ließ den Gründer nicht in den Prüf-Kanal (${join})` : `der Knoten antwortete ${AUTHOR_AWAY_JOIN_MS / 1000} s nicht auf den Eintritt in den Prüf-Kanal`);
    joinedHere = !houseRoomsHeld().includes(room);

    // As the house screen's send (`sendSpaceChatMsg`): signed, sealed for the MLS group, then out.
    const msg: SpaceChatMessage = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      channelId,
      authorId: me.deviceId,
      authorName: ownNameToHaus(ownShareableNameAs(me.deviceId), fresh?.members ?? sp.members, me.deviceId),
      text: authorAwayText(nonce),
      timestamp: new Date().toISOString(),
      type: 'text',
    };
    if (!me.publicKeyJwk) throw new Error('die Haus-Identität des Gründers hat keinen Schlüssel zum Signieren');
    const { encryptSpaceChatMessageMls, saveSpaceChatMessage, signSpaceChatMessage } = await import('@/app/lib/space-chats');
    const { getMlsRegistrationId } = await import('@/app/lib/mls');
    const signed = await signSpaceChatMessage(msg, getSigningKey(me), me.publicKeyJwk);
    const wire = await encryptSpaceChatMessageMls({ msg: signed, spaceId: sp.id, registrationId: await getMlsRegistrationId(sp.id) });
    if (!sendToHouseRoom(sp.id, room, JSON.stringify({ type: 'space-chat-msg', msg: wire }))) throw new Error('die Leitung des Knotens nahm den Beitrag nicht an');
    await saveSpaceChatMessage(channelId, signed);
    await pause(3_000);
    if (joinedHere) { sendOnHouseLine(sp.id, { type: 'room_leave', room }); joinedHere = false; }

    await say(authorAwayNonce.written(nonce), `${channelId} ${msg.id}`);
    try {
      stepAway(AUTHOR_AWAY_MS, peer);
      await pause(AUTHOR_AWAY_MS);
    } finally {
      comeBack();
    }
    if (await waitHeard(peer, authorAwayNonce.end(nonce), AUTHOR_AWAY_END_WAIT_MS) === null) errors.push('das Mitglied sagte kein Ende');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    comeBack();
    if (joinedHere) sendOnHouseLine(sp.id, { type: 'room_leave', room });
    // The standing house keeps nothing of the run, whatever happened above.
    if (added) {
      const gone = await writeHouse(sp.id, me.deviceId, (h) => (h.channels.some((c) => c.id === channelId)
        ? { ...h, channels: h.channels.filter((c) => c.id !== channelId), listDeletedIds: noteListDeleted(h.listDeletedIds, [channelId]) }
        : null));
      if (!gone && (ownTesthaus(identity.deviceId)?.channels ?? []).some((c) => c.id === channelId)) errors.push('der Prüf-Kanal ließ sich nicht wieder löschen');
      await purgeChannelData(channelId).catch(() => {});
    }
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
