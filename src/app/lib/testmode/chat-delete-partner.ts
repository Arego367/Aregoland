/**
 * 6525bw (card 6.50/6.73, P10) — the founder's half of `house.chat-delete`:
 * runs inside the partner half (partner-half.ts) on the Testhaus' founder
 * device (chrome-laptop, Prüf-A). The member that asks is Prüf-B/Prüf-C.
 *
 *   `[Testlauf] house.chat-delete <nonce>` from a member of this device's
 *   standing Testhaus → once its own round is free this side
 *    1. adds two chats the member's role may read, „Prüf-Kanal <nonce>" and
 *       „Prüf-Kanal <nonce> weg", as „Chat erstellen" stores them (the house
 *       state, a new version, the node's copy); says `<nonce>k` „angelegt";
 *    2. on the member's `<nonce>d` deletes the first as „Löschen" →
 *       „Ja, löschen" at a chat does (`handleDeleteChannel`: out of the list,
 *       its id into the house's deletion list) and says `<nonce>l`;
 *    3. on the member's `<nonce>a` (it steps off the server right after)
 *       waits {@link CHAT_DELETE_AWAY_GRACE_MS}, deletes the second the same
 *       way while the member is away and says `<nonce>w` — the member reads
 *       it when it is back;
 *    4. on the member's `<nonce>e` (or when the member went silent) ends:
 *       whichever probe chat still stands is deleted the same way, whatever
 *       happened before; then the receipt `<nonce>`, or
 *       `[Testlauf-Spur] <nonce> <why>`.
 *
 * The standing Testhaus keeps nothing: both chats go, their ids stay in the
 * deletion list as a deleted chat's always do.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { ownTesthaus, pause, waitHeard, writeHouse } from '@/app/lib/testmode/post-block-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { memberHasDevice, type SpaceChannel } from '@/app/lib/spaces-domain';
import { createSpaceItemId } from '@/app/lib/space-id';
import { noteListDeleted } from '@/app/lib/space-list-deleted';

export const CHAT_DELETE_SCENARIO = 'house.chat-delete';
/** How long the founder waits for its own round to end before it takes the order. */
export const CHAT_DELETE_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for each next word of the member. */
export const CHAT_DELETE_STEP_WAIT_MS = 3 * 60_000;
/** After the member's „weg": the founder deletes only once the member is surely off. */
export const CHAT_DELETE_AWAY_GRACE_MS = 10_000;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const chatDeleteNonce = {
  made: (n: string) => `${n}k`,
  del: (n: string) => `${n}d`,
  deleted: (n: string) => `${n}l`,
  away: (n: string) => `${n}a`,
  deletedAway: (n: string) => `${n}w`,
  end: (n: string) => `${n}e`,
};

/** The probe chats' names — never ones a person writes. */
export function chatDeleteNames(nonce: string): { online: string; away: string } {
  return { online: `Prüf-Kanal ${nonce}`, away: `Prüf-Kanal ${nonce} weg` };
}

/** `house.chat-delete` from `peer`: the founder's side, as described above. */
export async function chatDeleteFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  const me = (hausIdentity(sp.id) ?? identity).deviceId;

  const giveUp = Date.now() + CHAT_DELETE_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + 5 * CHAT_DELETE_STEP_WAIT_MS);

  const names = chatDeleteNames(nonce);
  const ids = { online: createSpaceItemId('ch'), away: createSpaceItemId('ch') };
  const standing = new Set<string>();
  const errors: string[] = [];
  // As the house screen's „Löschen" → „Ja, löschen" (`handleDeleteChannel`).
  const remove = async (id: string): Promise<boolean> => {
    if (!(ownTesthaus(identity.deviceId)?.channels ?? []).some((c) => c.id === id)) { standing.delete(id); return true; }
    const ok = await writeHouse(sp.id, me, (fresh) => (fresh.channels.some((c) => c.id === id)
      ? { ...fresh, channels: fresh.channels.filter((c) => c.id !== id), listDeletedIds: noteListDeleted(fresh.listDeletedIds, [id]) }
      : null));
    if (ok) standing.delete(id);
    return ok;
  };
  try {
    const made = (id: string, name: string): SpaceChannel => ({
      id, spaceId: sp.id, name, isGlobal: false,
      readRoles: [row.role], writeRoles: [], public: false,
      createdAt: new Date().toISOString(), unreadCount: 0,
    });
    const added = await writeHouse(sp.id, me, (fresh) => ({
      ...fresh, channels: [...(fresh.channels ?? []), made(ids.online, names.online), made(ids.away, names.away)],
    }));
    if (!added) throw new Error('die Prüf-Kanäle ließen sich im Testhaus nicht anlegen');
    standing.add(ids.online);
    standing.add(ids.away);
    await say(chatDeleteNonce.made(nonce), 'angelegt');

    if (await waitHeard(peer, chatDeleteNonce.del(nonce), CHAT_DELETE_STEP_WAIT_MS) === null) throw new Error('das Mitglied bat nicht ums Löschen');
    if (!(await remove(ids.online))) throw new Error(`„${names.online}" ließ sich nicht löschen`);
    await say(chatDeleteNonce.deleted(nonce), 'gelöscht');

    if (await waitHeard(peer, chatDeleteNonce.away(nonce), CHAT_DELETE_STEP_WAIT_MS) === null) throw new Error('das Mitglied sagte nicht, dass es geht');
    await pause(CHAT_DELETE_AWAY_GRACE_MS);
    if (!(await remove(ids.away))) throw new Error(`„${names.away}" ließ sich nicht löschen`);
    await say(chatDeleteNonce.deletedAway(nonce), 'gelöscht');

    if (await waitHeard(peer, chatDeleteNonce.end(nonce), CHAT_DELETE_STEP_WAIT_MS) === null) errors.push('das Mitglied sagte kein Ende');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    // The standing house keeps nothing of the run, whatever happened above.
    for (const id of [...standing]) {
      if (!(await remove(id))) errors.push('ein Prüf-Kanal ließ sich nicht wieder löschen');
    }
    holdForHouseCall(null);
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
