/**
 * 6525m (card 6.73, P186, Aras Q1777/Q1816) — the partner halves of
 * `house.member-join-away`: a new member J joins the MLS Testhaus while no
 * founder device is on, the house's node takes J into the house group, and J
 * reads what a member writes. J is freund under a fresh separated profile
 * made for the run (a house allows one identity per device, so its main
 * identity leaves first and comes back at the end); the scenario itself runs
 * on J (catalog.ts `houseMemberJoinAway`).
 *
 * The founder's half ({@link memberJoinFounder}, on edge-laptop), on
 * `[Testlauf] house.member-join-away <nonce>` from J's main identity:
 *   - waits until its own round is free and holds it;
 *   - lays a guest invite code as „Einladen" does and says it as
 *     `[Testlauf-Spur] <nonce>c code <code>`;
 *   - waits for J's `<nonce>l` (its main identity left), until the leave stands
 *     in the roster here, and removes its leaf from the house group;
 *   - says `<nonce>a weg` and steps off the server (away.ts) for
 *     {@link MEMBER_JOIN_FOUNDER_MS} — J joins in that window, the node admits
 *     it and adds it to the group;
 *   - back: reads J's profile id (`<nonce>j <id>`), waits until its own group
 *     holds that leaf (the node's commit reached the founder too) and says
 *     `<nonce>r zurück`;
 *   - waits for J's `<nonce>x` (the profile left), removes that leaf, and takes
 *     J's main identity back in as `house.testhaus` takes a member in;
 *   - answers with the receipt `<nonce>`, or what went wrong as `<nonce> <why>`.
 *
 * The member's half ({@link memberJoinWelcome}, on {@link MEMBER_JOIN_WRITER_ROLE}),
 * on `[Testlauf] house.member-join-welcome <nonce>` from J: waits until its own
 * house group holds J's profile leaf (`<nonce>j <id>`, the node's commit), seals
 * „Prüf-Willkommen <nonce>" with that group as a house post is sealed and sends
 * the sealed bytes to J as `<nonce>w <base64>`; then the receipt. J opens them
 * with the group the node gave it — no channel post lies in the Testhaus after.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { historyWith, partners, receiptText, sendText } from '@/app/lib/testmode/peer';
import { readTrailText, trailText } from '@/app/lib/testmode/test-text';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { hausIdentity, hausSignalScope } from '@/app/lib/identities/haus-identity';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { issueHouseInvite } from '@/app/lib/house-actions';

export const MEMBER_JOIN_SCENARIO = 'house.member-join-away';
export const MEMBER_JOIN_WELCOME_SCENARIO = 'house.member-join-welcome';
/** The member who writes the welcome (Prüf-B). */
export const MEMBER_JOIN_WRITER_ROLE: TestRoleName = 'grosseltern';
/** How long the founder waits for its own round to end before it takes the order. */
export const MEMBER_JOIN_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for J's main identity to leave. */
export const MEMBER_JOIN_LEAVE_WAIT_MS = 3 * 60_000;
/** The founder is off the server this long — the node's reconcile runs every 3 min. */
export const MEMBER_JOIN_FOUNDER_MS = 8 * 60_000;
/** After coming back: how long the founder waits for J's profile in its group, and for its leave. */
export const MEMBER_JOIN_BACK_WAIT_MS = 4 * 60_000;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const joinNonce = {
  code: (n: string) => `${n}c`,
  left: (n: string) => `${n}l`,
  away: (n: string) => `${n}a`,
  profile: (n: string) => `${n}j`,
  back: (n: string) => `${n}r`,
  profileLeft: (n: string) => `${n}x`,
  welcome: (n: string) => `${n}w`,
};

/** The welcome's text — never one a person writes. */
export function memberJoinWelcomeText(nonce: string): string {
  return `Prüf-Willkommen ${nonce}`;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** What `peer` said under `nonce` (its trail), or null. */
export function heardFrom(peer: string, nonce: string): string | null {
  for (const m of historyWith(peer)) {
    if (m.sender !== 'them') continue;
    const t = readTrailText(m.text.trim(), nonce);
    if (t !== null) return t;
  }
  return null;
}

async function waitHeard(peer: string, nonce: string, ms: number): Promise<string | null> {
  const until = Date.now() + ms;
  for (;;) {
    const t = heardFrom(peer, nonce);
    if (t !== null || Date.now() >= until) return t;
    await pause(2_000);
  }
}

async function waitUntil(test: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (await test()) return true;
    if (Date.now() >= until) return false;
    await pause(2_000);
  }
}

/** The standing Testhaus as this device holds it (founder `founderId`). */
function testhausHere(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.name === 'Testhaus' && !isSpaceDead(s.id) && s.founderId === founderId);
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/** This device's MLS view of the house: its registration id and the leaves of its group. */
async function groupLeaves(spaceId: string): Promise<{ registrationId: number; leaves: string[]; epoch: number | null } | null> {
  const signal = await import('@/app/lib/signal');
  const { registrationId } = await signal.initializeSignal(hausSignalScope(spaceId));
  const gm = await import('@/app/lib/mls/group-manager');
  if (!(await gm.hasGroupForSpace(spaceId, registrationId))) return null;
  return {
    registrationId,
    leaves: await gm.listGroupMemberIdentities(spaceId, registrationId),
    epoch: await gm.getLocalEpoch(spaceId, registrationId),
  };
}

/** The founder's own reconcile of the house group against its roster (leaves out, members in). */
export async function reconcileGroup(spaceId: string): Promise<void> {
  const sp = loadSpaces().find((s) => s.id === spaceId);
  if (!sp) return;
  const { identity } = getTestBridge();
  const { reconcileMlsMembershipForSpace } = await import('@/app/lib/mls/auto-switch');
  await reconcileMlsMembershipForSpace({ space: sp, identity: hausIdentity(sp.id) ?? identity });
}

/** `house.member-join-away` from `peer` (J's main identity): the founder's side, as described above. */
export async function memberJoinFounder(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { identity, calls } = getTestBridge();
  const sp = testhausHere(identity.deviceId);
  if (!sp) return say('dieses Gerät gründet kein Testhaus');
  if (sp.encryptionProtocol !== 'mls') return say('das Testhaus läuft hier noch nicht auf MLS (house.testhaus Schritt mls)');
  if (!sp.members.some((m) => memberHasDevice(m, peer))) return say('der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!awaySwitchInstalled()) return say('dieses Gerät kann nicht vom Server gehen (kein Test-App-Bündel)');

  const giveUp = Date.now() + MEMBER_JOIN_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(`das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + MEMBER_JOIN_LEAVE_WAIT_MS + MEMBER_JOIN_FOUNDER_MS + 3 * MEMBER_JOIN_BACK_WAIT_MS);
  const errors: string[] = [];
  let away = false;
  /** J's main identity left — from here on it must come back, whatever fails. */
  let jLeft = false;
  let profileId: string | null = null;
  try {
    const inv = await issueHouseInvite(hausIdentity(sp.id) ?? identity, sp, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
    if (!inv.ok) throw new Error(`kein Einladungscode (${inv.error})`);
    if (inv.qrOnly) throw new Error('das Testhaus bekam den Vor-Ort-QR statt des Kurzcodes');
    await sendText(peer, trailText(joinNonce.code(nonce), `code ${inv.code}`));

    // J's main identity leaves; its leaf goes before the founder steps away.
    if ((await waitHeard(peer, joinNonce.left(nonce), MEMBER_JOIN_LEAVE_WAIT_MS)) === null) {
      throw new Error(`J meldete keinen Austritt (${MEMBER_JOIN_LEAVE_WAIT_MS / 1000} s gewartet)`);
    }
    jLeft = true;
    const gone = await waitUntil(() => !(testhausHere(identity.deviceId)?.members ?? []).some((m) => memberHasDevice(m, peer)), 90_000);
    if (!gone) throw new Error('der Austritt von J kam beim Gründer nicht an (90 s)');
    await reconcileGroup(sp.id);

    await sendText(peer, trailText(joinNonce.away(nonce), 'weg'));
    // The word has to leave before every socket closes. J knocks on that word,
    // so its request usually still finds this device online; the server hands
    // it to the node about 10 s after this device left (6832). Nobody answers
    // it before: the founder's app takes nobody in without a tap.
    await pause(8_000);
    away = true;
    stepAway(MEMBER_JOIN_FOUNDER_MS, peer);
    await pause(MEMBER_JOIN_FOUNDER_MS);
    // 6832: the node's commit went out while this device was away — it has to
    // ask for it on return (`use-mls-commit-receiver.ts`), nobody commits again.
    const epochBefore = (await groupLeaves(sp.id))?.epoch ?? null;
    comeBack();
    away = false;

    // Back: J's profile must stand in this device's group too (the node's commit).
    profileId = (await waitHeard(peer, joinNonce.profile(nonce), MEMBER_JOIN_BACK_WAIT_MS))?.trim() || null;
    if (!profileId) throw new Error('J nannte kein neues Profil (es trat nicht bei)');
    const pid = profileId;
    const inGroup = await waitUntil(async () => (await groupLeaves(sp.id))?.leaves.includes(pid) ?? false, MEMBER_JOIN_BACK_WAIT_MS);
    if (!inGroup) {
      const epochNow = (await groupLeaves(sp.id))?.epoch ?? null;
      errors.push(`J's neues Profil steht nach der Rückkehr nicht in der Hausgruppe des Gründers (${MEMBER_JOIN_BACK_WAIT_MS / 1000} s gewartet; Epoche des Gründers bei der Rückkehr ${epochBefore ?? '–'}, jetzt ${epochNow ?? '–'})`);
    }
    await sendText(peer, trailText(joinNonce.back(nonce), 'zurück'));
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    if (away) comeBack();
  }
  try {
    if (jLeft) {
      // The profile leaves again (J says so also after its own red); its leaf
      // goes, and J's main identity comes back in.
      if ((await waitHeard(peer, joinNonce.profileLeft(nonce), MEMBER_JOIN_BACK_WAIT_MS)) === null) {
        errors.push('J meldete nicht, dass das Prüf-Profil das Haus verließ');
      }
      const pid = profileId;
      if (pid && !(await waitUntil(() => !(testhausHere(identity.deviceId)?.members ?? []).some((m) => memberHasDevice(m, pid)), 90_000))) {
        errors.push('der Austritt des Prüf-Profils kam beim Gründer nicht an (90 s)');
      }
      await reconcileGroup(sp.id).catch(() => errors.push('der Abgleich der Hausgruppe nach dem Austritt schlug fehl'));
      const { testhausTakeInPeer } = await import('@/app/lib/testmode/scenario-shared');
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 6 * 60_000);
      try {
        await testhausTakeInPeer(peer, ac.signal);
      } catch (err) {
        errors.push(`J kam mit seiner Hauptidentität nicht wieder ins Testhaus (${err instanceof Error ? err.message : String(err)}) — house.testhaus holt es nach`);
      } finally {
        clearTimeout(t);
      }
    }
    // 6525cn: whatever happened, a request of the probe profile still open on
    // the server is declined (and a profile the node took in is removed) —
    // else the node carries it out at its next login with no founder on.
    const { sweepTesthausStrangers, sweepText } = await import('@/app/lib/testmode/testhaus-sweep');
    const swept = await sweepTesthausStrangers(sp.id);
    if (swept.problems.length) errors.push(`Aufräumen nach dem Lauf: ${sweepText(swept)}`);
  } finally {
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (errors.length ? say(errors.join('; ')) : sendText(peer, receiptText(nonce)));
}

/** `house.member-join-welcome` from `peer` (J): the member's side, as described above. */
export async function memberJoinWelcome(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
  if (!founder) return say(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
  const sp = testhausHere(founder.deviceId);
  if (!sp) return say('dieses Gerät steht in keinem Testhaus');
  const profileId = (await waitHeard(peer, joinNonce.profile(nonce), 60_000))?.trim() ?? null;
  if (!profileId) return say('J nannte sein neues Profil nicht');
  let view: Awaited<ReturnType<typeof groupLeaves>> = null;
  const inGroup = await waitUntil(async () => {
    view = await groupLeaves(sp.id);
    return view?.leaves.includes(profileId) ?? false;
  }, 3 * 60_000);
  if (!view) return say('dieses Gerät hält keine Hausgruppe des Testhauses');
  if (!inGroup) return say('J steht nicht in der Hausgruppe dieses Mitglieds (der Commit des Knotens kam hier nicht an, 180 s)');
  try {
    const { encryptApplicationMessage } = await import('@/app/lib/mls/group-manager');
    const { messageBytes } = await encryptApplicationMessage({
      spaceId: sp.id, registrationId: (view as { registrationId: number }).registrationId, plaintext: memberJoinWelcomeText(nonce),
    });
    let bin = '';
    for (const b of messageBytes) bin += String.fromCharCode(b);
    await sendText(peer, trailText(joinNonce.welcome(nonce), btoa(bin)));
  } catch (err) {
    return say(`Willkommen nicht versiegelt (${err instanceof Error ? err.message : String(err)})`);
  }
  await sendText(peer, receiptText(nonce));
}
