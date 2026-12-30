/**
 * 6525ce (card 6.50/6.73, P27; 3004, 2957cx/dd, 5937) — the two partner
 * halves of `house.chat-founder-away`: a chat a member made while the founder
 * was away survives the founder's own change made meanwhile.
 *
 * The founder's half (edge-laptop, Prüf-A), on
 * `[Testlauf] house.chat-founder-away <nonce>` from member B of its standing
 * Testhaus, once its own round is free:
 *   1. gives B the role „Admin" as „Rolle zuweisen" does (the role list,
 *      a founder-signed role grant, the house to B and to every member) —
 *      a Testhaus member is a guest and may not add chats; says `<nonce>g`;
 *   2. on B's `<nonce>a` steps off the server (away.ts) for
 *      {@link CHAT_AWAY_FOUNDER_MS} and, while away, appends „ Prüf-<nonce>"
 *      to the house's description as „Erscheinungsbild" → „Beschreibung"
 *      stores it (a new version of its own); back, shows its state to B and
 *      to C as an open house does when its last change is its own (2957dd)
 *      and says `<nonce>r`;
 *   3. on B's `<nonce>m` (B showed it B's state) looks whether its stored
 *      copy lists B's chat „Prüf-Neu <nonce>" and kept the description —
 *      what it shows after a reload — asking B's state is not needed, B
 *      sent it; says `<nonce>l` „ok" or what is missing;
 *   4. on B's `<nonce>d` deletes that chat as „Löschen" → „Ja, löschen" does
 *      and shows the house to B and C; says `<nonce>x`;
 *   5. on B's `<nonce>e` (or its silence) ends, whatever happened before: the
 *      chat goes if it still stands, the description loses „ Prüf-<nonce>",
 *      B's roles are put back with a new grant, and the house goes to every
 *      member; then the receipt `<nonce>`, or `[Testlauf-Spur] <nonce> <why>`.
 *
 * The watcher's half (member C), on `[Testlauf] house.chat-founder-away-look
 * <nonce>` from B: watches its own copy of the Testhaus (asking the founder
 * every 15 s, as an open house does) and says to B `<nonce>s` when „Prüf-Neu
 * <nonce>" stands, `<nonce>t` when it stands together with the founder's
 * description, `<nonce>u` when it is gone again — or `<nonce>c` with why not.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { partners, receiptText, sendText } from '@/app/lib/testmode/peer';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { trailText } from '@/app/lib/testmode/test-text';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { ownTesthaus, pause, waitHeard, writeHouse } from '@/app/lib/testmode/post-block-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { loadSpaces, memberHasDevice, memberRoleList, setMemberRole, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { noteListDeleted } from '@/app/lib/space-list-deleted';
import { createRoleGrant } from '@/app/lib/space-role-signature';
import { sendRosterChangeToRoster, sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { isSpaceDead } from '@/app/lib/space-death';

export const CHAT_AWAY_SCENARIO = 'house.chat-founder-away';
export const CHAT_AWAY_LOOK_SCENARIO = 'house.chat-founder-away-look';
/** How long the founder waits for its own round to end before it takes the order. */
export const CHAT_AWAY_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for each next word of the member. */
export const CHAT_AWAY_STEP_WAIT_MS = 3 * 60_000;
/** How long the founder stays off the server. */
export const CHAT_AWAY_FOUNDER_MS = 90_000;
/** How long the watcher watches in all. */
export const CHAT_AWAY_LOOK_MS = 12 * 60_000;

/** Trail nonces (b and p are taken elsewhere). */
export const chatAwayNonce = {
  granted: (n: string) => `${n}g`,
  away: (n: string) => `${n}a`,
  returned: (n: string) => `${n}r`,
  mine: (n: string) => `${n}m`,
  lists: (n: string) => `${n}l`,
  del: (n: string) => `${n}d`,
  deleted: (n: string) => `${n}x`,
  end: (n: string) => `${n}e`,
  seen: (n: string) => `${n}s`,
  seenWithText: (n: string) => `${n}t`,
  seenGone: (n: string) => `${n}u`,
  watcher: (n: string) => `${n}c`,
};

/** The member's chat and the founder's addition to the description. */
export function chatAwayName(nonce: string): string {
  return `Prüf-Neu ${nonce}`;
}
export function chatAwayDescTail(nonce: string): string {
  return ` Prüf-${nonce}`;
}

/** The roster as the members' devices get it: the house to `to` first, then to everyone else. */
export function showHouse(sp: Space, me: string, to: readonly string[]): void {
  for (const id of to) void sendSpaceSyncTo(id, sp);
  sendRosterChangeToRoster(sp, me, to);
}

/** „Rolle zuweisen" on the founder's device: the role list, a fresh founder-signed grant, stored on the house. */
export async function assignRoles(spaceId: string, me: string, deviceId: string, roles: readonly string[]): Promise<Space | null> {
  const fresh = loadSpaces().find((s) => s.id === spaceId);
  const row = fresh?.members.find((m) => m.deviceId === deviceId);
  if (!fresh || !row) return null;
  let changed: SpaceMember = { ...row, updatedAt: new Date().toISOString() };
  changed = roles.length === 1 ? setMemberRole(changed, roles[0]) : { ...setMemberRole(changed, roles[0]), roles: [...roles] as SpaceMember['roles'] };
  const grant = await createRoleGrant({ spaceId, targetDeviceId: deviceId, roles: memberRoleList(changed), allowTouch: true });
  if (!grant) return null;
  changed = { ...changed, roleGrant: grant };
  const ok = await writeHouse(spaceId, me, (h) => (h.members.some((m) => m.deviceId === deviceId)
    ? { ...h, members: h.members.map((m) => (m.deviceId === deviceId ? { ...m, role: changed.role, roles: changed.roles, roleGrant: changed.roleGrant, updatedAt: changed.updatedAt } : m)) }
    : null));
  return ok ? loadSpaces().find((s) => s.id === spaceId) ?? null : null;
}

/** `house.chat-founder-away` from member `peer`: the founder's side, as described above. */
export async function chatAwayFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  const row = sp.members.find((m) => memberHasDevice(m, peer));
  if (!row) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!awaySwitchInstalled()) return say(nonce, 'das Gerät des Gründers kann nicht vom Server gehen (kein Test-App-Bündel)');
  const me = (hausIdentity(sp.id) ?? identity).deviceId;

  const giveUp = Date.now() + CHAT_AWAY_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + CHAT_AWAY_FOUNDER_MS + 6 * CHAT_AWAY_STEP_WAIT_MS);

  // A Testhaus member is a guest: an „Admin" left by a run that died is not taken as its old role.
  const rolesBefore = memberRoleList(row).map(String).filter((r) => r !== 'admin');
  const name = chatAwayName(nonce);
  const tail = chatAwayDescTail(nonce);
  const watchers = (sp.members ?? []).map((m) => m.deviceId).filter((id) => id && id !== me && id !== peer);
  let granted = false;
  let described = false;
  const errors: string[] = [];
  const house = () => ownTesthaus(identity.deviceId);
  const chatId = () => (house()?.channels ?? []).find((c) => c.name === name)?.id;
  try {
    const withRole = await assignRoles(sp.id, me, row.deviceId, ['admin']);
    if (!withRole) throw new Error('die Rolle „Admin" ließ sich dem Mitglied nicht geben (kein Rollen-Nachweis)');
    granted = true;
    showHouse(withRole, me, [peer]);
    await say(chatAwayNonce.granted(nonce), 'admin');

    if (await waitHeard(peer, chatAwayNonce.away(nonce), CHAT_AWAY_STEP_WAIT_MS) === null) throw new Error('das Mitglied sagte nicht, wann der Gründer gehen soll');
    try {
      stepAway(CHAT_AWAY_FOUNDER_MS, peer);
      // Offline, as „Erscheinungsbild" → „Beschreibung" stores it: a version of its own.
      described = await writeHouse(sp.id, me, (h) => ({ ...h, description: `${h.description ?? ''}${tail}` }));
      await pause(CHAT_AWAY_FOUNDER_MS);
    } finally {
      comeBack();
    }
    if (!described) throw new Error('die Beschreibung ließ sich offline nicht ändern');
    await pause(5_000);
    const back = house();
    if (back) showHouse(back, me, [peer, ...watchers]);
    await say(chatAwayNonce.returned(nonce), 'zurück');

    if (await waitHeard(peer, chatAwayNonce.mine(nonce), CHAT_AWAY_STEP_WAIT_MS) === null) throw new Error('das Mitglied zeigte seinen Stand nicht');
    const until = Date.now() + 60_000;
    while (Date.now() < until && !(chatId() && (house()?.description ?? '').endsWith(tail))) await pause(1_000);
    const h = house();
    await say(chatAwayNonce.lists(nonce), !h ? 'das Testhaus steht nicht mehr auf dem Gerät des Gründers'
      : !chatId() ? `„${name}" steht 60 s nach dem Stand des Mitglieds nicht beim Gründer (gespeichert)`
        : !(h.description ?? '').endsWith(tail) ? 'die Beschreibung des Gründers ging beim Zusammenführen verloren'
          : 'ok');

    if (await waitHeard(peer, chatAwayNonce.del(nonce), CHAT_AWAY_STEP_WAIT_MS) === null) throw new Error('das Mitglied bat nicht ums Löschen');
    const id = chatId();
    if (id) {
      const gone = await writeHouse(sp.id, me, (x) => ({ ...x, channels: x.channels.filter((c) => c.id !== id), listDeletedIds: noteListDeleted(x.listDeletedIds, [id]) }));
      if (!gone) throw new Error(`„${name}" ließ sich beim Gründer nicht löschen`);
      const after = house();
      if (after) showHouse(after, me, [peer, ...watchers]);
    }
    await say(chatAwayNonce.deleted(nonce), id ? 'gelöscht' : 'stand nicht');

    if (await waitHeard(peer, chatAwayNonce.end(nonce), CHAT_AWAY_STEP_WAIT_MS) === null) errors.push('das Mitglied sagte kein Ende');
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    comeBack();
    // The standing house keeps nothing of the run, whatever happened above.
    const id = chatId();
    if (id) {
      const gone = await writeHouse(sp.id, me, (x) => ({ ...x, channels: x.channels.filter((c) => c.id !== id), listDeletedIds: noteListDeleted(x.listDeletedIds, [id]) }));
      if (!gone) errors.push(`„${name}" ließ sich nicht wieder löschen`);
    }
    if ((house()?.description ?? '').includes(tail)) {
      const put = await writeHouse(sp.id, me, (x) => ({ ...x, description: (x.description ?? '').split(tail).join('') }));
      if (!put) errors.push('die Beschreibung ließ sich nicht zurücksetzen');
    }
    if (granted) {
      const back = await assignRoles(sp.id, me, row.deviceId, rolesBefore.length ? rolesBefore : ['guest']);
      if (!back) errors.push(`die alte Rolle des Mitglieds (${rolesBefore.join(', ')}) ließ sich nicht zurückgeben — es ist noch Admin`);
    }
    const last = house();
    if (last) showHouse(last, me, [peer]);
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}

/** `house.chat-founder-away-look` from member `peer` (B): the watcher's side, as described above. */
export async function chatAwayWatcher(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity } = getTestBridge();
  const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
  const sp = founder ? loadSpaces().filter((s) => s.founderId === founder.deviceId && s.name === 'Testhaus' && !isSpaceDead(s.id))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] : undefined;
  if (!sp || !sp.members.some((m) => memberHasDevice(m, identity.deviceId))) return say(chatAwayNonce.watcher(nonce), 'dieses Gerät ist kein Mitglied im Testhaus');
  const name = chatAwayName(nonce);
  const tail = chatAwayDescTail(nonce);
  const now = () => loadSpaces().find((s) => s.id === sp.id);
  const until = Date.now() + CHAT_AWAY_LOOK_MS;
  let phase: 'wait' | 'seen' | 'text' = 'wait';
  let lastAsk = 0;
  while (Date.now() < until) {
    const h = now();
    const has = (h?.channels ?? []).some((c) => c.name === name);
    const text = (h?.description ?? '').endsWith(tail);
    if (phase === 'wait' && has) { phase = 'seen'; await say(chatAwayNonce.seen(nonce), 'da'); }
    if (phase === 'seen' && has && text) { phase = 'text'; await say(chatAwayNonce.seenWithText(nonce), 'da mit Beschreibung'); }
    if (phase === 'seen' && !has) return say(chatAwayNonce.watcher(nonce), `„${name}" verschwand hier wieder, bevor die Beschreibung des Gründers kam`);
    if (phase === 'text' && !has) {
      // Gone after the founder's deletion — or lost in the merge; B tells which by its own order.
      return say(chatAwayNonce.seenGone(nonce), 'weg');
    }
    if (Date.now() - lastAsk >= 15_000) { lastAsk = Date.now(); void requestSpaceSyncFromFounder(sp.id, sp.founderId); }
    await pause(1_000);
  }
  await say(chatAwayNonce.watcher(nonce), phase === 'wait' ? `„${name}" kam in ${CHAT_AWAY_LOOK_MS / 60_000} min nicht an`
    : phase === 'seen' ? 'die Beschreibung des Gründers kam neben dem Chat nicht an' : `„${name}" ging nicht wieder weg`);
}
