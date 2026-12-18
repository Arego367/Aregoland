/**
 * 6525bp (card 6.65/6.73, P36) — the founder's half of `house.post-block`:
 * runs inside the partner half (partner-half.ts) on the Testhaus' founder
 * device (chrome-laptop, Prüf-A). The member that asks is the blocked one
 * (Prüf-C); the founder is the moderator — the Testhaus keeps no role of its
 * own, and the founder may set blocks (`memberCanModerateBlocks`).
 *
 *   `[Testlauf] house.post-block <nonce>` from a member of this device's
 *   standing Testhaus → once its own round is free this side
 *    1. adds the chat „Prüf-Kanal <nonce>" the member's role may read, as
 *       „Chat erstellen" stores it (the house state, a new version, the node's
 *       copy), and sets a real posting block on the member's row for 1 day,
 *       as „Soft-Block setzen" → „Posten in diesem Haus" does (`setSoftBlock`
 *       with this device's own proof), kept under a probe report id in the
 *       moderator's map the report row reads after a reload; says
 *       `<nonce>k` „gesetzt", or why not;
 *    2. reads that map back as the report row does on a reload (the block
 *       there, running): says `<nonce>w` „ok" or why not;
 *    3. on the member's `<nonce>a` lifts the block (`revokeSoftBlock`, out of
 *       the map, as „Soft-Block widerrufen") and says `<nonce>l`;
 *    4. on the member's `<nonce>n` sets it again while the member sits in
 *       the house and says `<nonce>g`;
 *    5. on the member's `<nonce>e` (or when the member went silent) ends:
 *       every block this side set is lifted, the chat is taken out again (as
 *       „Löschen" of a chat), the probe id leaves the map — whatever happened
 *       before; then the receipt `<nonce>`, or `[Testlauf-Spur] <nonce> <why>`.
 *
 * The standing Testhaus keeps nothing: the block lives at most for the run,
 * the chat goes again (its id in the house's deletion list, as a deleted
 * chat's always is).
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { heardFrom } from '@/app/lib/testmode/member-join-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces, memberHasDevice, saveSpaces, type Space, type SpaceChannel } from '@/app/lib/spaces-domain';
import { createSpaceItemId } from '@/app/lib/space-id';
import { noteListDeleted } from '@/app/lib/space-list-deleted';
import { SpaceVersionStore } from '@/app/lib/gossip';
import { tryOwnerAuth } from '@/app/lib/house-actions';
import { findActiveBlock, loadBlocksSetFromReports, revokeSoftBlock, saveBlocksSetFromReports, setSoftBlock, type SoftBlock } from '@/app/lib/soft-blocks';

export const POST_BLOCK_SCENARIO = 'house.post-block';
/** How long the founder waits for its own round to end before it takes the order. */
export const POST_BLOCK_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for each next word of the member. */
export const POST_BLOCK_STEP_WAIT_MS = 3 * 60_000;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const blockNonce = {
  set: (n: string) => `${n}k`,
  row: (n: string) => `${n}w`,
  lift: (n: string) => `${n}a`,
  lifted: (n: string) => `${n}l`,
  again: (n: string) => `${n}n`,
  setAgain: (n: string) => `${n}g`,
  end: (n: string) => `${n}e`,
};

/** The probe chat's name — never one a person writes. */
export function postBlockChannelName(nonce: string): string {
  return `Prüf-Kanal ${nonce}`;
}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export async function waitHeard(peer: string, nonce: string, ms: number): Promise<string | null> {
  const until = Date.now() + ms;
  for (;;) {
    const t = heardFrom(peer, nonce);
    if (t !== null || Date.now() >= until) return t;
    await pause(2_000);
  }
}

/** This device's standing Testhaus (as catalog.ts `standingTesthaus`). */
export function ownTesthaus(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === 'Testhaus' && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/** Stores `apply` on the fresh house as the house screen's write does: a new version, the node's copy. */
export async function writeHouse(spaceId: string, me: string, apply: (fresh: Space) => Space | null): Promise<boolean> {
  const fresh = loadSpaces().find((s) => s.id === spaceId);
  const next = fresh ? apply(fresh) : null;
  if (!next) return false;
  if (!saveSpaces(loadSpaces().map((s) => (s.id === spaceId ? next : s)))) return false;
  SpaceVersionStore.increment(spaceId, me, 'founder');
  try {
    const m = await import('@/app/lib/node-house-state');
    m.scheduleHouseStateToNodes(spaceId);
  } catch { /* the node gets the house with its next change */ }
  return true;
}

/** `house.post-block` from `peer`: the founder's side, as described above. */
export async function postBlockFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  const meId = hausIdentity(sp.id) ?? identity;
  const owner = tryOwnerAuth(meId);
  if (!owner) return say(nonce, 'das Gerät des Gründers kann nicht unterschreiben');
  const auth = { callerId: meId.deviceId, ...owner };

  const giveUp = Date.now() + POST_BLOCK_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + 5 * POST_BLOCK_STEP_WAIT_MS);

  const reportId = `report-pruef-${nonce}`;
  const channelId = createSpaceItemId('ch');
  const setHere: SoftBlock[] = [];
  let channelAdded = false;
  const errors: string[] = [];
  const block = async (): Promise<SoftBlock> => {
    const b = await setSoftBlock({
      device_id: row.deviceId, scope: 'space-post', scope_target: sp.id,
      reason: '', duration_days: 1, set_by: meId.deviceId,
    }, auth);
    if (!b) throw new Error('der Server nahm den Soft-Block nicht an');
    setHere.push(b);
    saveBlocksSetFromReports({ ...loadBlocksSetFromReports(), [reportId]: b });
    return b;
  };
  const lift = async (b: SoftBlock): Promise<void> => {
    if (!(await revokeSoftBlock(b.id, meId.deviceId, auth))) throw new Error('der Server nahm den Widerruf nicht an');
    setHere.splice(setHere.indexOf(b), 1);
    const kept = { ...loadBlocksSetFromReports() };
    delete kept[reportId];
    saveBlocksSetFromReports(kept);
  };
  try {
    const channel: SpaceChannel = {
      id: channelId, spaceId: sp.id, name: postBlockChannelName(nonce), isGlobal: false,
      readRoles: [row.role], writeRoles: [], public: false,
      createdAt: new Date().toISOString(), unreadCount: 0,
    };
    channelAdded = await writeHouse(sp.id, meId.deviceId, (fresh) => ({ ...fresh, channels: [...(fresh.channels ?? []), channel] }));
    if (!channelAdded) throw new Error('der Prüf-Kanal ließ sich im Testhaus nicht anlegen');
    const first = await block();
    await say(blockNonce.set(nonce), 'gesetzt');

    // The report row after a reload reads the moderator's kept map.
    const kept = loadBlocksSetFromReports()[reportId];
    await say(blockNonce.row(nonce),
      !kept ? 'der Block steht nach dem Neuladen nicht mehr an der Meldung'
        : kept.id !== first.id ? 'an der Meldung steht ein anderer Block'
          : !findActiveBlock([kept], 'space-post', sp.id) ? 'der Block an der Meldung läuft nicht'
            : 'ok');

    if (await waitHeard(peer, blockNonce.lift(nonce), POST_BLOCK_STEP_WAIT_MS) === null) throw new Error('das Mitglied bat nicht ums Aufheben');
    await lift(first);
    await say(blockNonce.lifted(nonce), 'aufgehoben');

    if (await waitHeard(peer, blockNonce.again(nonce), POST_BLOCK_STEP_WAIT_MS) === null) throw new Error('das Mitglied bat nicht ums neue Setzen');
    await block();
    await say(blockNonce.setAgain(nonce), 'gesetzt');

    if (await waitHeard(peer, blockNonce.end(nonce), POST_BLOCK_STEP_WAIT_MS) === null) errors.push('das Mitglied sagte kein Ende');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    // The standing house keeps nothing of the run, whatever happened above.
    for (const b of [...setHere]) {
      try { await lift(b); } catch { errors.push(`der Soft-Block ${b.id} ließ sich nicht aufheben`); }
    }
    const kept = { ...loadBlocksSetFromReports() };
    if (reportId in kept) { delete kept[reportId]; saveBlocksSetFromReports(kept); }
    if (channelAdded) {
      const gone = await writeHouse(sp.id, meId.deviceId, (fresh) => (fresh.channels.some((c) => c.id === channelId)
        ? { ...fresh, channels: fresh.channels.filter((c) => c.id !== channelId), listDeletedIds: noteListDeleted(fresh.listDeletedIds, [channelId]) }
        : null));
      if (!gone) errors.push('der Prüf-Kanal ließ sich nicht wieder löschen');
    }
    holdForHouseCall(null);
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
