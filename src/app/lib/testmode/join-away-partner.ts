/**
 * 6526e/f/g (card 6.73/6.14, P182, P183 second half, P184; 3510do, 3510en,
 * 3510eo) — the partner halves of `house.join-founder-away`: newcomers ask to
 * join the Testhaus while no founder device is on. The scenario runs on J
 * (freund) under fresh probe profiles, one after the other.
 *
 * The founder's half ({@link joinAwayFounder}, edge-laptop), on
 * `[Testlauf] house.join-founder-away <nonce>` from J's main identity:
 *   1. waits until its own round is free and holds it; gives
 *      {@link JOIN_AWAY_ADMIN_ROLE} „Admin" as „Rolle zuweisen" does; lays a
 *      guest code and says it as `<nonce>c <code>`;
 *   2. waits for `<nonce>l` (J's main identity left), says `<nonce>a` and steps
 *      off the server (away.ts) for {@link JOIN_AWAY_FOUNDER_MS};
 *   3. back: reads which profile's request must still be open (`<nonce>o`),
 *      looks it up at the server and says `<nonce>r offen`, or why not; on
 *      `<nonce>d` it declines that request as „Ablehnen" does;
 *   4. on `<nonce>x <profile>,<profile>…` (the last profile is gone; every one
 *      the run made) — or its silence — puts everything back whatever happened
 *      before: the admin's old role, J's main identity in the house, no
 *      stranger and no open request left (testhaus-sweep.ts); then the
 *      receipt, or `<nonce> <why>`. The profiles are removed by the ids J
 *      names: the founder may not have heard yet whom the node took in, and a
 *      removal it did not know about is lost on the node (6526m).
 *
 * The admin's half ({@link joinAwayAdmin}), on `[Testlauf]
 * house.join-founder-away-admin <nonce>` from J: waits until its own copy says
 * Admin, lays a guest code of its own (`<nonce>c <code>`). For each request
 * without a code (`<nonce>j<k> <profile>|<name>`) it waits until the node
 * showed it under that name (`<nonce>q<k>`), and on `<nonce>y<k> approve|reject`
 * answers it as „Annehmen"/„Ablehnen" does and waits until the row leaves its
 * list (`<nonce>z<k>`).
 *
 * The plain member's half ({@link joinAwayMember}), on `[Testlauf]
 * house.join-founder-away-look <nonce>` from J: says `<nonce>s<k>` when the
 * newcomer stands in its member list under the given name, and `<nonce>v<k>`
 * whether the node showed it a request (it must not).
 *
 * Every answer of the two members is „ok" or the reason in words. Both end on
 * `<nonce>e` or after {@link JOIN_AWAY_HELPER_MS}.
 *
 * 6526m: a new build reloads a member's page in the middle of a run, and its
 * half then starts from the top on the same order. What it already said stands
 * in the chat, so each half passes over it — before, the admin's half answered
 * request 5 with the „reject" meant for request 4 (both are of one profile).
 */

import { getSigningKey } from '@/app/auth/identity';
import { issueHouseInvite } from '@/app/lib/house-actions';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { decideJoinViaNode, nodeJoinRequestsFor } from '@/app/lib/node-join';
import { fetchJoinRequests, requestSpaceSyncFromFounder, respondJoinRequest } from '@/app/lib/spaces-api';
import { loadSpaces, memberHasDevice, memberRoleList, type Space } from '@/app/lib/spaces-domain';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { assignRoles, showHouse } from '@/app/lib/testmode/chat-away-partner';
import { heardFrom, reconcileGroup } from '@/app/lib/testmode/member-join-partner';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { historyWith, knownRoles, partners, receiptText, sendText } from '@/app/lib/testmode/peer';
import { ownTesthaus, pause, waitHeard } from '@/app/lib/testmode/post-block-partner';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { readTrailText, trailText } from '@/app/lib/testmode/test-text';

export const JOIN_AWAY_SCENARIO = 'house.join-founder-away';
export const JOIN_AWAY_ADMIN_SCENARIO = 'house.join-founder-away-admin';
export const JOIN_AWAY_LOOK_SCENARIO = 'house.join-founder-away-look';
/** The member who is Admin for the run (Prüf-C). */
export const JOIN_AWAY_ADMIN_ROLE: TestRoleName = 'grosseltern';
/** The plain member (Prüf-B). */
export const JOIN_AWAY_MEMBER_ROLE: TestRoleName = 'kind';
/** How long the founder waits for its own round to end before it takes the order. */
export const JOIN_AWAY_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for J's main identity to leave — the admin's role and code lie before it. */
export const JOIN_AWAY_LEAVE_WAIT_MS = 5 * 60_000;
/** The founder is off the server this long; all four requests fall into it. */
export const JOIN_AWAY_FOUNDER_MS = 8 * 60_000;
/** After coming back: how long the founder waits for each word of J. */
export const JOIN_AWAY_BACK_WAIT_MS = 4 * 60_000;
/** P182–P184: „within a minute". */
export const JOIN_AWAY_MINUTE_MS = 60_000;
/** How long the role „Admin" may take to reach the admin's copy. */
const ROLE_WAIT_MS = 90_000;
/** How often a member asks for the house again, as an open house does. */
const ASK_EVERY_MS = 10_000;
/** The two members' halves end by themselves after this. */
export const JOIN_AWAY_HELPER_MS = JOIN_AWAY_LEAVE_WAIT_MS + JOIN_AWAY_FOUNDER_MS + 2 * JOIN_AWAY_BACK_WAIT_MS;

/** Trail nonces (b and p are taken elsewhere). */
export const joinAwayNonce = {
  code: (n: string) => `${n}c`,
  left: (n: string) => `${n}l`,
  away: (n: string) => `${n}a`,
  open: (n: string) => `${n}o`,
  back: (n: string) => `${n}r`,
  decline: (n: string) => `${n}d`,
  gone: (n: string) => `${n}x`,
  end: (n: string) => `${n}e`,
  joiner: (n: string, k: number) => `${n}j${k}`,
  request: (n: string, k: number) => `${n}q${k}`,
  decide: (n: string, k: number) => `${n}y${k}`,
  decided: (n: string, k: number) => `${n}z${k}`,
  seen: (n: string, k: number) => `${n}s${k}`,
  look: (n: string, k: number) => `${n}h${k}`,
  looked: (n: string, k: number) => `${n}v${k}`,
};

/** The probe profile's name — never one a person has. */
export function joinAwayName(nonce: string, k: number): string {
  return `Prüf-J${k} ${nonce}`;
}

/** A newcomer as J tells it: `<device id>|<name>`. */
export function joinerText(deviceId: string, name: string): string {
  return `${deviceId}|${name}`;
}
function readJoiner(text: string): { deviceId: string; name: string } {
  const at = text.indexOf('|');
  return at < 0 ? { deviceId: text.trim(), name: '' } : { deviceId: text.slice(0, at).trim(), name: text.slice(at + 1).trim() };
}

/** Has this device said something to `peer` under `n` — also before a reload? */
function iSaid(peer: string, n: string): boolean {
  return historyWith(peer).some((m) => m.sender === 'me' && readTrailText(m.text.trim(), n) !== null);
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** `house.join-founder-away` from `peer` (J's main identity): the founder's side, as described above. */
export async function joinAwayFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, text: string) => sendText(peer, trailText(n, text));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  if (!sp.members.some((m) => memberHasDevice(m, peer))) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!awaySwitchInstalled()) return say(nonce, 'dieses Gerät kann nicht vom Server gehen (kein Test-App-Bündel)');
  const adminId = (await partners()).find((p) => p.role === JOIN_AWAY_ADMIN_ROLE)?.deviceId;
  const adminRow = adminId ? sp.members.find((m) => memberHasDevice(m, adminId)) : undefined;
  if (!adminRow) return say(nonce, `${JOIN_AWAY_ADMIN_ROLE} steht nicht als Mitglied im Testhaus`);
  const meId = hausIdentity(sp.id) ?? identity;
  const me = meId.deviceId;

  const giveUp = Date.now() + JOIN_AWAY_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + JOIN_AWAY_LEAVE_WAIT_MS + JOIN_AWAY_FOUNDER_MS + 4 * JOIN_AWAY_BACK_WAIT_MS);
  // A Testhaus member is a guest: an „Admin" left by a run that died is not taken as its old role.
  const rolesBefore = memberRoleList(adminRow).map(String).filter((r) => r !== 'admin');
  const house = () => ownTesthaus(identity.deviceId);
  const errors: string[] = [];
  let granted = false;
  let away = false;
  /** J's main identity left — from here on it must come back, whatever fails. */
  let jLeft = false;
  try {
    if (iSaid(peer, joinAwayNonce.away(nonce))) {
      // Its page started anew in the middle of the run: not off the server once more, only everything back.
      granted = true;
      jLeft = true;
      throw new Error('die Seite des Gründers lud mitten im Lauf neu, seine Abwesenheit endete früher');
    }
    const withRole = await assignRoles(sp.id, me, adminRow.deviceId, ['admin']);
    if (!withRole) throw new Error(`die Rolle „Admin" ließ sich ${JOIN_AWAY_ADMIN_ROLE} nicht geben (kein Rollen-Nachweis)`);
    granted = true;
    showHouse(withRole, me, [adminRow.deviceId]);
    const inv = await issueHouseInvite(meId, withRole, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
    if (!inv.ok) throw new Error(`kein Einladungscode (${inv.error})`);
    if (inv.qrOnly) throw new Error('das Testhaus bekam den Vor-Ort-QR statt des Kurzcodes');
    await say(joinAwayNonce.code(nonce), inv.code);

    const leaveBy = Date.now() + JOIN_AWAY_LEAVE_WAIT_MS;
    while (heardFrom(peer, joinAwayNonce.left(nonce)) === null) {
      if (heardFrom(peer, joinAwayNonce.gone(nonce)) !== null) throw new Error('J brach ab, bevor es das Haus verließ');
      if (Date.now() > leaveBy) throw new Error(`J meldete keinen Austritt (${JOIN_AWAY_LEAVE_WAIT_MS / 1000} s gewartet)`);
      await pause(2_000);
    }
    jLeft = true;
    const until = Date.now() + 90_000;
    while ((house()?.members ?? []).some((m) => memberHasDevice(m, peer))) {
      if (Date.now() > until) throw new Error('der Austritt von J kam beim Gründer nicht an (90 s)');
      await pause(1_000);
    }
    await reconcileGroup(sp.id);

    await say(joinAwayNonce.away(nonce), 'weg');
    // The word has to leave before every socket closes; J waits longer than this before it knocks.
    await pause(8_000);
    away = true;
    stepAway(JOIN_AWAY_FOUNDER_MS, peer);
    await pause(JOIN_AWAY_FOUNDER_MS);
    comeBack();
    away = false;

    // P182: the last request without a code is still open now that the founder is back.
    const backBy = Date.now() + JOIN_AWAY_BACK_WAIT_MS;
    let openId: string | null = null;
    while (openId === null && heardFrom(peer, joinAwayNonce.gone(nonce)) === null) {
      if (Date.now() > backBy) throw new Error('J nannte keine offene Anfrage');
      openId = heardFrom(peer, joinAwayNonce.open(nonce))?.trim() || null;
      if (openId === null) await pause(2_000);
    }
    if (openId !== null) {
      const signingKey = getSigningKey(meId);
      let answer = '';
      const readBy = Date.now() + 60_000;
      while (!answer) {
        const rows = await fetchJoinRequests(me, signingKey, meId.publicKeyJwk);
        const row = rows?.find((r) => r.space_id === sp.id && r.user_id === openId);
        if (row?.status === 'pending') answer = 'offen';
        else if (Date.now() > readBy) {
          answer = !rows ? 'der Gründer konnte seine Anfragen nicht lesen (60 s)'
            : row ? 'die Anfrage ist schon beantwortet, obwohl der Gründer weg war' : 'die Anfrage steht nach der Rückkehr nicht beim Gründer (60 s)';
        } else await pause(3_000);
      }
      await say(joinAwayNonce.back(nonce), answer);
      if (answer === 'offen') {
        await waitHeard(peer, joinAwayNonce.decline(nonce), JOIN_AWAY_MINUTE_MS);
        const ok = await respondJoinRequest(
          { user_id: openId, space_id: sp.id, gruender_id: me, action: 'reject' }, { signingKey, publicKeyJwk: meId.publicKeyJwk });
        if (!ok) errors.push('der Server nahm die Ablehnung der offenen Anfrage nicht an');
      }
    }
  } catch (err) {
    errors.push(why(err));
  } finally {
    if (away) comeBack();
  }

  // The standing house keeps nothing of the run, whatever happened above.
  try {
    const gone = jLeft ? await waitHeard(peer, joinAwayNonce.gone(nonce), JOIN_AWAY_BACK_WAIT_MS) : null;
    if (jLeft && gone === null) errors.push('J meldete nicht, dass das letzte Prüf-Profil fort ist');
    if (granted) {
      const back = await assignRoles(sp.id, me, adminRow.deviceId, rolesBefore.length ? rolesBefore : ['guest']).catch(() => null);
      if (!back) errors.push(`die alte Rolle von ${JOIN_AWAY_ADMIN_ROLE} ließ sich nicht zurückgeben — es ist noch Admin`);
      const now = house();
      if (now) showHouse(now, me, [adminRow.deviceId]);
    }
    // The probe profiles go before J comes back: a late answer to one of their requests must not meet J's own.
    const { removeFromTesthaus, sweepTesthausStrangers, sweepText } = await import('@/app/lib/testmode/testhaus-sweep');
    const roles = new Set((await knownRoles()).map((p) => p.deviceId));
    const probes = (gone ?? '').split(',').map((x) => x.trim()).filter((id) => id && id !== '-' && id !== me && id !== identity.deviceId && !roles.has(id));
    if (probes.length) {
      const problem = await removeFromTesthaus(sp.id, probes);
      if (problem) errors.push(`Aufräumen nach dem Lauf: ${problem.text}`);
    }
    const swept = await sweepTesthausStrangers(sp.id);
    if (swept.problems.length) errors.push(`Aufräumen nach dem Lauf: ${sweepText(swept)}`);
    if (jLeft) {
      await reconcileGroup(sp.id).catch(() => errors.push('der Abgleich der Hausgruppe nach dem Lauf schlug fehl'));
      const { testhausTakeInPeer } = await import('@/app/lib/testmode/scenario-shared');
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 6 * 60_000);
      try {
        await testhausTakeInPeer(peer, ac.signal);
      } catch (err) {
        errors.push(`J kam mit seiner Hauptidentität nicht wieder ins Testhaus (${why(err)}) — house.testhaus holt es nach`);
      } finally {
        clearTimeout(t);
      }
    }
  } finally {
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}

/** The Testhaus on a member's device, with this device in it, or null. */
async function memberTesthaus(): Promise<{ sp: Space; me: string } | null> {
  const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
  const sp = founder ? ownTesthaus(founder.deviceId) : null;
  if (!sp) return null;
  const me = (hausIdentity(sp.id) ?? getTestBridge().identity).deviceId;
  return sp.members.some((m) => memberHasDevice(m, me)) ? { sp, me } : null;
}

/** Repeats `test` until it answers, `ms` are over or J ended the run; asks for the house as an open house does. */
async function watch<T>(sp: Space, peer: string, nonce: string, ms: number, test: () => T | null): Promise<T | null> {
  const until = Date.now() + ms;
  let lastAsk = 0;
  for (;;) {
    const found = test();
    if (found !== null || Date.now() >= until || heardFrom(peer, joinAwayNonce.end(nonce)) !== null) return found;
    if (Date.now() - lastAsk >= ASK_EVERY_MS) {
      lastAsk = Date.now();
      void requestSpaceSyncFromFounder(sp.id, sp.founderId);
    }
    await pause(1_000);
  }
}

/** Waits for a word of J without asking anybody; null when the run ended or the time is over. */
async function wordOf(peer: string, nonce: string, n: string, until: number): Promise<string | null> {
  for (;;) {
    const t = heardFrom(peer, n);
    if (t !== null || Date.now() >= until || heardFrom(peer, joinAwayNonce.end(nonce)) !== null) return t;
    await pause(1_000);
  }
}

/** `house.join-founder-away-admin` from `peer` (J): the admin's side, as described above. */
export async function joinAwayAdmin(peer: string, nonce: string): Promise<void> {
  const say = (n: string, text: string) => sendText(peer, trailText(n, text));
  const here = await memberTesthaus();
  if (!here) return say(nonce, 'dieses Gerät ist kein Mitglied im Testhaus');
  const { sp, me } = here;
  if (heardFrom(peer, joinAwayNonce.end(nonce)) !== null) return;
  const until = Date.now() + JOIN_AWAY_HELPER_MS;
  const now = () => loadSpaces().find((s) => s.id === sp.id) ?? null;
  const admin = await watch(sp, peer, nonce, ROLE_WAIT_MS, () => {
    const h = now();
    const row = h?.members.find((m) => memberHasDevice(m, me));
    return h && row && memberRoleList(row).includes('admin') ? h : null;
  });
  if (!admin) return say(nonce, `die Rolle „Admin" kam hier nicht an (${ROLE_WAIT_MS / 1000} s)`);
  if (!iSaid(peer, joinAwayNonce.code(nonce))) {
    const inv = await issueHouseInvite(hausIdentity(sp.id) ?? getTestBridge().identity, admin, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
    if (!inv.ok) return say(nonce, `der Admin bekam keinen Einladungscode (${inv.error})`);
    if (inv.qrOnly) return say(nonce, 'der Admin bekam den Vor-Ort-QR statt des Kurzcodes');
    await say(joinAwayNonce.code(nonce), inv.code);
  }

  // Requests 3 (let in), 4 (declined) and 5 (left open) come without a code.
  for (const k of [3, 4, 5]) {
    if (iSaid(peer, joinAwayNonce.decided(nonce, k))) continue;
    const told = await wordOf(peer, nonce, joinAwayNonce.joiner(nonce, k), until);
    if (told === null) return;
    const { deviceId, name } = readJoiner(told);
    const rowNow = () => nodeJoinRequestsFor(sp.id).find((r) => r.user_id === deviceId) ?? null;
    if (!iSaid(peer, joinAwayNonce.request(nonce, k))) {
      const row = await watch(sp, peer, nonce, JOIN_AWAY_MINUTE_MS, rowNow);
      await say(joinAwayNonce.request(nonce, k), !row ? 'der Knoten zeigte dem Admin die Anfrage nicht (60 s)'
        : row.user_name !== name ? `die Anfrage steht beim Admin ${row.user_name ? `unter „${row.user_name}"` : 'ohne Namen'} statt „${name}"` : 'ok');
    }
    if (k === 5) return;
    const order = await wordOf(peer, nonce, joinAwayNonce.decide(nonce, k), until);
    if (order === null) return;
    // The list lives in the page: after a reload the node shows it again on the next ask.
    const fresh = await watch(sp, peer, nonce, 30_000, rowNow);
    if (!fresh) {
      await say(joinAwayNonce.decided(nonce, k), 'die Anfrage verschwand beim Admin, bevor er antwortete');
      continue;
    }
    if (!(await decideJoinViaNode(fresh, order.trim() === 'reject' ? 'reject' : 'approve', me))) {
      await say(joinAwayNonce.decided(nonce, k), 'die Antwort des Admins ging nicht an den Knoten');
      continue;
    }
    // 6740: the answered row leaves the admin's list by itself; nothing is asked meanwhile.
    const goneBy = Date.now() + 30_000;
    while (rowNow() && Date.now() < goneBy) await pause(500);
    await say(joinAwayNonce.decided(nonce, k), rowNow() ? 'die beantwortete Anfrage blieb in der Liste des Admins stehen (30 s)' : 'ok');
  }
}

/** `house.join-founder-away-look` from `peer` (J): the plain member's side, as described above. */
export async function joinAwayMember(peer: string, nonce: string): Promise<void> {
  const say = (n: string, text: string) => sendText(peer, trailText(n, text));
  const here = await memberTesthaus();
  if (!here) return say(nonce, 'dieses Gerät ist kein Mitglied im Testhaus');
  const { sp } = here;
  if (heardFrom(peer, joinAwayNonce.end(nonce)) !== null) return;
  const until = Date.now() + JOIN_AWAY_HELPER_MS;
  for (const k of [1, 2, 3]) {
    if (iSaid(peer, joinAwayNonce.seen(nonce, k))) continue;
    if (k === 3 && !iSaid(peer, joinAwayNonce.looked(nonce, k))) {
      // Before the admin answers: this member's device was shown no request.
      if ((await wordOf(peer, nonce, joinAwayNonce.look(nonce, k), until)) === null) return;
      const shown = await watch(sp, peer, nonce, 6_000, () => (nodeJoinRequestsFor(sp.id).length ? true : null));
      await say(joinAwayNonce.looked(nonce, k), shown ? 'der Knoten zeigte auch dem einfachen Mitglied die Anfrage' : 'ok');
    }
    const told = await wordOf(peer, nonce, joinAwayNonce.joiner(nonce, k), until);
    if (told === null) return;
    const { deviceId, name } = readJoiner(told);
    const rowNow = () => loadSpaces().find((s) => s.id === sp.id)?.members.find((m) => memberHasDevice(m, deviceId));
    const named = await watch(sp, peer, nonce, JOIN_AWAY_MINUTE_MS, () => (String(rowNow()?.displayName ?? '') === name ? true : null));
    const row = rowNow();
    await say(joinAwayNonce.seen(nonce, k), named ? 'ok' : !row ? 'der Neue steht nicht in der Mitgliederliste des Mitglieds (60 s)'
      : `der Neue steht beim Mitglied ${row.displayName ? `unter „${String(row.displayName)}"` : 'ohne Namen'} statt „${name}"`);
  }
}
