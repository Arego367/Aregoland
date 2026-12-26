/**
 * The partner's half of the house scenario (3511, `house.family`): runs on
 * every test device inside the partner half and answers only a partner that
 * founded the house itself.
 *   * `[Testlauf-Haus] <nonce> <code>` from a partner → the code is looked up
 *     and the join request sent, exactly as the house screen does it
 *     (house-actions.ts); once the house stands here with this device in its
 *     roster (the founder's yes and the house state came), the receipt
 *     `<nonce>`. A refusal is said as `[Testlauf-Spur] <nonce> <why>`.
 *   * `[Testlauf] house.leave <nonce>` from a partner → every test house of
 *     that founder here is left (`startSpaceLeave`) and cleared, then the
 *     receipt `<nonce>` — again when the same text is read a second time after
 *     its leave began (a reload in between, 5930).
 *   * A test house of a partner that its founder closed is cleared here — a
 *     member keeps a dead house until it clears it itself (6.87), and a test
 *     device would otherwise gather one per run.
 *   * `[Testlauf] house.call-join <nonce>` from a partner (3964,
 *     `house.call-questions`) → this device opens that founder's test house
 *     on the house screen and joins its call there, as the call button does,
 *     so a person sees and works the call (P152); then the receipt `<nonce>`.
 *     It holds the call — no scenario of its own, no partner's call, no
 *     reload (`holdForHouseCall`) — until `house.leave`, the house closing or
 *     `CALL_HOLD_MS`. The checks P152 needs are named, never set here: a child
 *     account below 12 whose confirmed guardian is the founder, calls allowed.
 * Only houses named as test houses (`isTestHouseName`) are ever touched, and a
 * closed former „Testhaus" (6816m).
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { sendText } from '@/app/lib/testmode/peer';
import { TESTHAUS_NAME } from '@/app/lib/testmode/roles-api';
import { isTestHouseName, receiptText, trailText } from '@/app/lib/testmode/test-text';
import { lookupHouseInvite, sendHouseJoin, tryOwnerAuth } from '@/app/lib/house-actions';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { isSpaceDead } from '@/app/lib/space-death';
import { startSpaceLeave } from '@/app/lib/space-leave-sync';
import { purgeSpaceData } from '@/app/lib/space-purge';
import { ownShareableNameAs } from '@/app/lib/app-helpers';
import { spaceJoinGate, spaceJoinGateAboveLevel } from '@/app/lib/space-join-guardian';
import { joinGoesStraightToGuardian } from '@/app/lib/space-join-own-guardian';
import { isMyGuardianDevice } from '@/app/lib/share-consent';
import { isChildAccount, isChildSelfDetermined, loadFskLevel } from '@/app/lib/child-lock';
import { getProbeText, isProbeEnabled, setProbeEnabled } from '@/app/lib/diagnostics';
import { hasConfirmedVerwalter } from '@/app/auth/identity';
import { holdForHouseCall, houseCallHeld, isRoundBusy } from '@/app/lib/testmode/partner-half';

/**
 * 3964q: what this half does with a house invitation or a call join — a run
 * went red at the founder („kam nicht an") with no word from the child, and
 * nothing told whether the text never came, or the join hung or threw.
 * 3964t: in a list on the page (`__aregolandHouseNotes`, memory only, the
 * newest 50), not on the console — the production build drops every console
 * call (vite.config.ts `drop`), so the first try printed nothing at all.
 * `server-child.mjs hold` reads the list and prints each new line.
 */
const notes = { count: 0, lines: [] as string[] };
export function houseNote(text: string): void {
  notes.count++;
  notes.lines.push(`${new Date().toISOString().slice(11, 19)} ${text}`);
  if (notes.lines.length > 50) notes.lines.shift();
  (globalThis as { __aregolandHouseNotes?: typeof notes }).__aregolandHouseNotes = notes;
}

/** Joins sent and not yet arrived: nonce → the founder and the house. */
const joins = new Map<string, { peer: string; spaceId: string }>();

function say(peer: string, nonce: string, why: string): Promise<void> {
  houseNote(`${nonce}: ${why}`);
  return sendText(peer, trailText(nonce, why));
}

/** The invitation of `peer`: look the code up and knock, as the house screen does. */
export async function joinOnInvite(peer: string, nonce: string, code: string): Promise<void> {
  const { identity } = getTestBridge();
  houseNote(`${nonce}: Einladung gelesen, Code wird nachgeschlagen`);
  const looked = await lookupHouseInvite(code);
  if (!looked.ok) return say(peer, nonce, `Code nicht eingelöst (${looked.reason})`);
  const inv = looked.invite;
  if (inv.founderId !== peer) return say(peer, nonce, 'der Code gehört nicht zu einem Haus des Absenders');
  // 3964: the gate of the house screen (SpacesScreen): free, or a child's
  // request straight to its own guardian when he founded the house (3329au).
  // A consent of a guardian who is not the founder is not asked from here.
  const gate = inv.needsGuardian ? spaceJoinGateAboveLevel() : spaceJoinGate();
  if (gate === 'blocked') return say(peer, nonce, 'dieses Gerät hat keinen bestätigten Verwalter und kommt in kein Haus');
  if (gate === 'guardian' && !joinGoesStraightToGuardian(gate, peer, inv.inviteCode)) {
    return say(peer, nonce, 'der Code verlangt die Zustimmung eines Verwalters, und der Gründer ist nicht der Verwalter dieses Geräts');
  }
  const auth = tryOwnerAuth(identity);
  if (!auth) return say(peer, nonce, 'dieses Gerät kann nicht unterschreiben');
  const anonymous = inv.joinIdentity === 'none';
  const r = await sendHouseJoin(identity, auth, {
    spaceId: inv.spaceId,
    spaceName: inv.spaceName ?? '',
    founderId: peer,
    user_name: anonymous ? '' : ownShareableNameAs(identity.deviceId),
    name_kind: anonymous ? 'none' : 'displayName',
    inviteCode: inv.inviteCode,
  });
  if (!r.ok) return say(peer, nonce, `Beitrittsanfrage abgelehnt (${r.reason}${r.code ? ` ${r.code}` : ''})`);
  houseNote(`${nonce}: Beitrittsanfrage angenommen (${gate === 'free' ? 'selbst' : 'an den eigenen Verwalter als Gründer'})`);
  joins.set(nonce, { peer, spaceId: inv.spaceId });
  await reportArrivals();
}

/** A joined house that stands here with this device in its roster → its receipt. */
export async function reportArrivals(): Promise<void> {
  if (!joins.size) return;
  const me = getTestBridge().identity.deviceId;
  const spaces = loadSpaces();
  for (const [nonce, j] of [...joins]) {
    const sp = spaces.find((s) => s.id === j.spaceId);
    if (!sp || !sp.members.some((m) => memberHasDevice(m, me))) continue;
    joins.delete(nonce);
    await sendText(j.peer, receiptText(nonce)).catch(() => { joins.set(nonce, j); });
  }
}

/**
 * 5063: the leave's own lines (`space-leave-sync.ts` leaveDiag: sent, not
 * sent, carried, decided, not applied, answer) stand only in the `sync` probe,
 * which no test run read — three reds of `house.family`/leave could not tell
 * „no leave reached the founder" from „it came and was not applied". Both
 * sides hold the probe on around the leave and the red carries their lines.
 */
export const LEAVE_PROBE_HOLD_MS = 10 * 60_000;
let leaveProbeOff: ReturnType<typeof setTimeout> | null = null;

/** Switches the `sync` probe on for `ms` — back off afterwards only when it was off before. */
export function holdLeaveProbe(ms: number = LEAVE_PROBE_HOLD_MS): void {
  if (leaveProbeOff) clearTimeout(leaveProbeOff);
  else if (isProbeEnabled('sync')) return;
  else setProbeEnabled('sync', true);
  leaveProbeOff = setTimeout(() => { leaveProbeOff = null; setProbeEnabled('sync', false); }, ms);
}

/** The `house leave` lines of the `sync` probe since `since`, the newest `max`, one line. */
export function houseLeaveLines(since: number, max = 12): string {
  const lines = getProbeText('sync', 'sync', since).split('\n').map((l) => l.trim()).filter((l) => l.includes('house leave') || l.includes('house sync not opened'));
  return lines.length ? lines.slice(-max).join(' | ') : 'keine „house leave"-Zeile in der sync-Sonde';
}

/** `house.leave-trail` from `peer`: this device's leave lines of the last ten minutes. */
export function leaveTrailReport(now = Date.now()): string {
  return houseLeaveLines(now - LEAVE_PROBE_HOLD_MS).slice(0, 1500);
}

/**
 * 5930: the `house.leave` nonces whose leave began on this page's tab — so a
 * second handling of the same text answers the receipt, not „kein Testhaus".
 * Leaving hangs up the held house call (P152) and with it the hold that kept
 * a waiting reload for new code back; the reload came between the leave and
 * the receipt, the fresh page (its `answered` empty, no receipt in the chat)
 * read the text again, found the house gone and said so — elternteil's
 * `house.call-questions` went red at `leave` 04.12 06:36Z though the child had
 * left. Kept in sessionStorage (survives the reload, not the tab; test only,
 * nothing stored for good), the newest {@link LEFT_KEEP}, at most a day.
 */
const LEFT_KEY = 'aregoland_testhouse_left';
const LEFT_KEEP = 20;
const LEFT_MAX_AGE_MS = 24 * 60 * 60_000;

function leftMarks(now: number): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(LEFT_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>)
      .filter((e): e is [string, number] => typeof e[1] === 'number' && now - e[1] < LEFT_MAX_AGE_MS));
  } catch { return {}; }
}

/** This tab began the leave for `nonce` (within a day). */
export function leaveBegunFor(nonce: string, now = Date.now()): boolean {
  return nonce in leftMarks(now);
}

/** Notes that this tab begins the leave for `nonce`. */
export function markLeaveBegun(nonce: string, now = Date.now()): void {
  const marks = Object.entries({ ...leftMarks(now), [nonce]: now }).sort((a, b) => b[1] - a[1]).slice(0, LEFT_KEEP);
  try { sessionStorage.setItem(LEFT_KEY, JSON.stringify(Object.fromEntries(marks))); } catch { /* no sessionStorage: a second handling says „kein Testhaus" as before */ }
}

/** `house.leave` from `peer`: leave and clear every test house it founded. */
export async function leaveTestHouses(peer: string, nonce: string): Promise<void> {
  const houses = loadSpaces().filter((s) => s.founderId === peer && isTestHouseName(s.name) && !isSpaceDead(s.id));
  if (!houses.length) {
    // 5930: the leave of this very text already ran here (before a reload or a
    // throw after it) — the founder's roster tells whether it arrived.
    if (leaveBegunFor(nonce)) {
      houseNote(`${nonce}: Austritt lief hier schon, Quittung noch einmal`);
      return sendText(peer, receiptText(nonce));
    }
    return say(peer, nonce, 'kein Testhaus dieses Gründers auf dem Gerät');
  }
  markLeaveBegun(nonce);
  holdLeaveProbe();
  for (const sp of houses) {
    if (held?.spaceId === sp.id) await releaseHouseCall();
    // No fingerprint dialog out of a background run: a touch account says so instead.
    const r = await startSpaceLeave(sp.id, { allowTouch: false });
    if (r !== 'parked') return say(peer, nonce, `Haus verlassen ging nicht (${r})`);
    await purgeSpaceData(sp.id);
  }
  await sendText(peer, receiptText(nonce));
}

/**
 * Clears the test houses of partners that their founder closed. 6816m: also a
 * former standing Testhaus — its founder may be asleep, so whose it was is not
 * asked; only a dead one goes, the standing one never.
 */
export async function clearClosedTestHouses(partnerIds: ReadonlySet<string>): Promise<void> {
  for (const sp of loadSpaces()) {
    if (!isSpaceDead(sp.id)) continue;
    if (sp.name !== TESTHAUS_NAME && !(isTestHouseName(sp.name) && partnerIds.has(sp.founderId))) continue;
    if (held?.spaceId === sp.id) await releaseHouseCall();
    await purgeSpaceData(sp.id).catch(() => {});
  }
}

/**
 * 3964: how long this device holds a partner's test house call at most — a
 * little longer than the founder holds it (`house.call-questions`), so a
 * founder that never came back does not keep this device out of its round.
 */
export const CALL_HOLD_MS = 70 * 60_000;
/** How long the join waits for this device's own scenario to end (the longest runs 9 min). */
const ROUND_FREE_WAIT_MS = 10 * 60_000;
/** How long the house screen's call may take to stand. */
const CALL_UP_WAIT_MS = 45_000;
/** A call join older than this was given up by its founder. */
const CALL_JOIN_FRESH_MS = 10 * 60_000;

/** The house call held here for the tester. */
let held: { peer: string; spaceId: string } | null = null;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What keeps this device from P152's part, or null — named, never set here. */
export function childCallBlocker(founderId: string): string | null {
  if (!isChildAccount()) return 'dieses Gerät ist kein Kinderkonto';
  if (isChildSelfDetermined()) return `dieses Kind steht auf Stufe ${loadFskLevel()} — die Verwalter-Schalter wirken erst unter 12; sein Verwalter stellt die Stufe darunter`;
  if (!isMyGuardianDevice(founderId)) return 'der Gründer ist nicht als Verwalter dieses Kindes verknüpft';
  if (!hasConfirmedVerwalter()) return 'der Verwalter dieses Kindes ist nicht bestätigt';
  return null;
}

/** `house.call-join` from `peer`: join its test house's call on the house screen and hold it. */
export async function joinTestHouseCall(peer: string, nonce: string, sentAt?: number): Promise<void> {
  if (sentAt !== undefined && Date.now() - sentAt > CALL_JOIN_FRESH_MS) return;
  houseNote(`${nonce}: Anruf-Beitritt verlangt`);
  const sp = loadSpaces().find((s) => s.founderId === peer && isTestHouseName(s.name) && !isSpaceDead(s.id));
  if (!sp || !sp.members.some((m) => memberHasDevice(m, getTestBridge().identity.deviceId))) {
    return say(peer, nonce, 'kein offenes Testhaus dieses Gründers mit diesem Gerät in der Mitgliederliste');
  }
  const blocker = childCallBlocker(peer);
  if (blocker) return say(peer, nonce, blocker);
  const { calls, houseCall } = getTestBridge();
  if (!houseCall) return say(peer, nonce, 'diese App bietet den Haus-Anruf des Haus-Bildschirms nicht an');
  if (held && held.spaceId !== sp.id) await releaseHouseCall();
  held = { peer, spaceId: sp.id };
  holdForHouseCall(Date.now() + CALL_HOLD_MS);
  const giveUp = Date.now() + ROUND_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall()) {
    if (Date.now() > giveUp) {
      await releaseHouseCall();
      return say(peer, nonce, `das Gerät wurde nicht frei (${Math.round(ROUND_FREE_WAIT_MS / 60_000)} min gewartet: ${calls.inCall() ? 'ein Anruf läuft' : 'ein eigenes Szenario läuft'})`);
    }
    await pause(2_000);
  }
  houseCall.open(sp.id);
  const opened = Date.now();
  const end = opened + CALL_UP_WAIT_MS;
  let now = houseCall.now();
  // An error line counts once the join had its moment — one of before the open may still stand.
  while (!(now?.spaceId === sp.id && now.state === 'active') && !(now?.error && Date.now() - opened > 3_000) && Date.now() < end) {
    await pause(1_000);
    now = houseCall.now();
  }
  if (now?.spaceId !== sp.id || now.state !== 'active') {
    await releaseHouseCall();
    return say(peer, nonce, `der Haus-Anruf kam auf dem Haus-Bildschirm nicht zustande (${now ? `Zustand ${now.state}${now.error ? `: ${now.error}` : ''}` : 'kein Anruf'}, ${Math.round(CALL_UP_WAIT_MS / 1000)} s gewartet)`);
  }
  houseNote(`${nonce}: im Haus-Anruf, gehalten`);
  await sendText(peer, receiptText(nonce));
}

/** Ends the hold: hangs the house screen's call up when it is the held one. */
async function releaseHouseCall(): Promise<void> {
  const h = held;
  held = null;
  holdForHouseCall(null);
  if (!h) return;
  try {
    const { houseCall } = getTestBridge();
    if (houseCall?.now()?.spaceId === h.spaceId) houseCall.leave();
  } catch { /* no bridge: nothing runs */ }
}

/** On the partner half's tick: a hold whose time ran out or whose house is gone ends. */
export function checkHouseCallHold(): void {
  if (!held) return;
  const sp = loadSpaces().find((s) => s.id === held?.spaceId);
  if (!houseCallHeld() || !sp || isSpaceDead(sp.id)) void releaseHouseCall();
}
