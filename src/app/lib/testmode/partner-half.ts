/**
 * The partner's half of the scenarios between test devices (3461g): runs on
 * every test device while it holds a role, and answers what another role's
 * device does — never anyone else's.
 *   * a contact request from a partner device → accepted;
 *   * a test text `[Testlauf] <scenario> <nonce>` from a partner, or a test
 *     picture `testlauf-<scenario>-<nonce>.png` (3461bl) → answered with
 *     `[Testlauf-Quittung] <nonce>`, once per nonce;
 *   * an invitation from a partner whose title is a test text (3461bm) →
 *     accepted; once it is called off → the receipt `<nonce>c`, and once that
 *     answer is past, the invitation is deleted as „Löschen" would (5369). One the
 *     consent gate holds for „Annehmen" (share-consent.ts) is accepted there,
 *     as a person would tap it (3483);
 *   * a call from a partner that announced it with `calls.accept` /
 *     `calls.reject` (3461bn) → accepted (and hung up after 8 s) or rejected;
 *     an unannounced call is left to ring. A device busy with a call of its own
 *     answers the announcement with `<nonce>b` instead (3483, `callBusy`).
 *   * the house scenario's invitation, `house.leave`, and the clearing of a
 *     closed test house (3511) → house-partner.ts.
 *   * `[Testlauf-Kind] <nonce> <code>` (3964i, family.child-setup): ask to be
 *     the partner's child with its code → child-link-partner.ts.
 *   * a Nest invitation from a partner device (5737, connection.nest-invite)
 *     → declined.
 *   * a test PDF `testlauf-<scenario>-<nonce>.pdf` → answered as a picture;
 *     `media.picture-gone` (6251aq) → answered once the partner's test
 *     picture deleted „Für beide löschen" is gone here → media-gone-partner.ts.
 */

import { contactRequestEntryId, loadContactRequests } from '@/app/lib/contact-requests';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { CHATS_CHANGED_EVENT } from '@/app/lib/chats';
import { answerInvitation, deleteRevokedInvitations, loadInvitations } from '@/app/lib/calendar-invitations';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { acceptPendingShare, loadPendingShares, PENDING_SHARES_EVENT } from '@/app/lib/share-consent';
import { getTestBridge, TEST_INCOMING_CALL_EVENT } from '@/app/lib/testmode/app-bridge';
import { contactIds, historyWith, knownRoles, readTestFileName, readTestText, receiptText, sendText } from '@/app/lib/testmode/peer';
import { readHouseInviteText, readTrailText, trailText } from '@/app/lib/testmode/test-text';
import { askTestCore, num } from '@/app/lib/testmode/testmode-core';
import { NODE_CALL_JOIN_SCENARIO, NODE_CALL_LEAVE_SCENARIO, NODE_CALL_MIC_SCENARIO, NODE_CALL_PICTURE_SCENARIO, NODE_CALL_SFU_SCENARIO, NODE_CALL_THIRD_SCENARIO, nodeCallJoin, nodeCallLeave, nodeCallMic, nodeCallPicture } from '@/app/lib/testmode/node-call-partner';
import { MEMBER_AWAY_SCENARIO, memberAwayFounder } from '@/app/lib/testmode/member-away-partner';
import { TAKE_BACK_SCENARIO, takeBackRecipient } from '@/app/lib/testmode/take-back-partner';
import { MEMBER_JOIN_SCENARIO, MEMBER_JOIN_WELCOME_SCENARIO, memberJoinFounder, memberJoinWelcome } from '@/app/lib/testmode/member-join-partner';
import { JOIN_AWAY_ADMIN_SCENARIO, JOIN_AWAY_LOOK_SCENARIO, JOIN_AWAY_SCENARIO, joinAwayAdmin, joinAwayFounder, joinAwayMember } from '@/app/lib/testmode/join-away-partner';
import { NODE_WAKE_SCENARIO, nodeWakeFounder } from '@/app/lib/testmode/node-wake-partner';
import { POST_BLOCK_SCENARIO, postBlockFounder } from '@/app/lib/testmode/post-block-partner';
import { TESTHAUS_ENTER_SCENARIO, testhausEnterFounder } from '@/app/lib/testmode/testhaus-enter-partner';
import { FOLDER_TICKS_SCENARIO, folderTicksFounder } from '@/app/lib/testmode/folder-ticks-partner';
import { CHAT_DELETE_SCENARIO, chatDeleteFounder } from '@/app/lib/testmode/chat-delete-partner';
import { GUARDIAN_JOIN_SCENARIO, guardianJoinFounder } from '@/app/lib/testmode/guardian-join-partner';
import { AUTHOR_AWAY_SCENARIO, authorAwayFounder } from '@/app/lib/testmode/author-away-partner';
import { CHAT_AWAY_LOOK_SCENARIO, CHAT_AWAY_SCENARIO, chatAwayFounder, chatAwayWatcher } from '@/app/lib/testmode/chat-away-partner';
import { answerWhoModerates } from '@/app/lib/testmode/group-moderator-partner';
import { clearClosedTestHouses, houseNote, joinOnInvite, leaveTestHouses, reportArrivals } from '@/app/lib/testmode/house-partner';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';
import { linkOnCode, readChildLinkText } from '@/app/lib/testmode/child-link-partner';
import { GUARDIAN_RELAY_SCENARIO, relayToGuardian } from '@/app/lib/testmode/guardian-relay-partner';
import { CHILD_CODE_SCENARIO, childCodeShown } from '@/app/lib/testmode/child-code-partner';
import { CHILD_REQUEST_SCENARIO, childRequestAsked } from '@/app/lib/testmode/child-request-partner';
import { ABSENCE_ARRIVES_SCENARIO, absenceArrived } from '@/app/lib/testmode/absence-partner';
import { PICTURE_GONE_SCENARIO, pictureGone } from '@/app/lib/testmode/media-gone-partner';
import { callDiagCount, callDiagnosticsTrail, callKeyLinesSince, iceTallySince, isCallDiagnosticsEnabled, LEFT_TAKEN } from '@/app/lib/call-diagnostics';
import { deriveRoomId } from '@/app/auth/share';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { nativeCallSourceHeld } from '@/app/lib/native/bridge';
import type { TestGroupCall } from '@/app/lib/testmode/app-bridge';
import { groupPictureCheck, showDrawnPicture } from '@/app/lib/testmode/group-picture-check';
import { foreignCancelEnds } from '@/app/lib/testmode/foreign-cancel-check';
import { giveCameraLease, takeCameraLease } from '@/app/lib/testmode/camera-lease';
import { acceptNestInvite, answerNestInvite, NEST_INVITES_EVENT, openNestInvites } from '@/app/lib/nest/nest-invite';

const CONTACT_REQUESTS_EVENT = 'aregoland-contact-requests-changed';
const INVITATIONS_EVENT = 'aregoland-calendar-invitations-changed';

let running = false;
/**
 * Calls announced by a partner: peer → the wanted answer, until when.
 * 5021: `group` — a group call (`calls.group-accept`), and the nonce its
 * receipts answer.
 */
const expectedCalls = new Map<string, { answer: 'accept' | 'reject'; until: number; group?: string }>();

/** 5021: the call announcements a partner half answers, and the answer each wants. */
export function announcedCall(scenario: string): { answer: 'accept' | 'reject'; group: boolean } | null {
  if (scenario === 'calls.accept') return { answer: 'accept', group: false };
  if (scenario === 'calls.reject') return { answer: 'reject', group: false };
  if (scenario === 'calls.group-accept' || scenario === 'calls.group-moderator') return { answer: 'accept', group: true };
  return null;
}
/**
 * 3594: partners answered „busy", by when they first asked and when last. The
 * one waiting longest gets the next turn — five roles share one partner, and
 * with each asking again at random times a caller could lose every round.
 */
type Waiting = { since: number; last: number };
const waitingCallers = new Map<string, Waiting>();
/**
 * A waiting partner that did not ask again for this long has given up — the
 * core's rule (`core/src/testmode/rules.rs`); named here for the timers, the
 * core's read model carries the same: change both together.
 */
export const WAITING_TTL_MS = 90_000;

/** The line as the core reads it: `[peer, since, last]` in the Map's order. */
function lineOf(waiting: Iterable<[string, Waiting]>): (string | number)[][] {
  return [...waiting].map(([peer, w]) => [peer, num(w.since), num(w.last)]);
}

/**
 * 3594: `from` was answered busy at `now` — it keeps its place in the line
 * (the core's rule; the Map is rewritten in the core's order).
 */
export function noteWaiting(waiting: Map<string, Waiting>, from: string, now: number): void {
  const line = askTestCore<[string, number, number][]>({ q: 'noteWaiting', line: lineOf(waiting), from, now: num(now) });
  waiting.clear();
  for (const [peer, since, last] of line) waiting.set(peer, { since, last });
}

/**
 * 3489: what the partner half did about calls, for the callee's side of a red
 * call (`calls.trail`): announcements armed or answered busy, incoming calls
 * seen and what became of them. A ring of the last few, ids cut to 6.
 */
const callNotes: { t: number; text: string; peer?: string }[] = [];
const NOTES_MAX = 200;
/** How much of its own call steps the callee's side carries — its notes come first. */
const CALLEE_STEPS_MAX = 500;
/** How many notes the callee's side carries — of the asking caller's call its first, else the newest. */
const CALLEE_NOTES_SHOWN = 8;

export function noteCall(text: string, now = Date.now(), peer?: string): void {
  callNotes.push({ t: now, text, peer });
  if (callNotes.length > NOTES_MAX) callNotes.shift();
  keepNotes(Date.now());
}

/**
 * 7025: the notes outlive a page start. kind took a call, lost it and loaded
 * the new build while its caller still waited; the fresh page answered the
 * caller's question with nothing but „bereit (vor dem Neustart quittiert)", and
 * what had become of the call stood nowhere.
 */
const notesKey = localKey('aregoland_testlauf_anruf_notizen', {
  stays: 'marker',
  why: 'Test mode: what this device did with its partners\' last calls, for the caller\'s question after a page start; device-local, the last three minutes.',
});
const NOTES_KEPT = 30;
/** Leads the notes that belong to no caller, but explain every caller's call: the page began anew. */
const RESTART_NOTE = 'Neustart: ';
/** What a restarted page notes for an announcement its predecessor confirmed. */
const REARMED_MARK = '(vor dem Neustart quittiert)';

function keepNotes(now: number): void {
  try {
    writeLocal(notesKey, JSON.stringify(callNotes.filter((n) => now - n.t < TRAIL_LOOKBACK_MS).slice(-NOTES_KEPT)));
  } catch { /* store full or locked: the notes stay in memory only */ }
}

/** 7025: takes over the notes of the page before this one, once per page. */
function takeOverNotes(now = Date.now()): void {
  let kept: unknown;
  try { kept = JSON.parse(readLocal(notesKey) ?? '[]'); } catch { return; }
  if (!Array.isArray(kept)) return;
  const fresh = (kept as { t?: unknown; text?: unknown; peer?: unknown }[]).flatMap((n) =>
    n && typeof n.t === 'number' && typeof n.text === 'string' && now - n.t < TRAIL_LOOKBACK_MS
      ? [{ t: n.t, text: n.text, ...(typeof n.peer === 'string' ? { peer: n.peer } : {}) }] : []);
  if (!fresh.length) return;
  callNotes.unshift(...fresh);
  noteCall(`${RESTART_NOTE}Seite neu geladen`, Math.round(performance.timeOrigin));
}

/** 7025: the test run loads dev's new build now (test-run.ts) — a page start without this note came another way. */
export function noteReload(why: string): void {
  if (callNotes.some((n) => Date.now() - n.t < TRAIL_LOOKBACK_MS)) noteCall(`${RESTART_NOTE}${why}`);
}

const short = (id: string) => id.slice(0, 6);

/**
 * The callee's side since `since`: its ICE tally of the asking caller's call,
 * its notes about `peer` (the caller asking; other partners' only counted — a
 * busy answer to each of them filled the room before), its state, then its own
 * call steps.
 */
export function calleeReport(since: number, now = Date.now(), peer?: string): string {
  const recent = callNotes.filter((n) => n.t >= since);
  // The asking caller's notes, and every incoming call seen: a call whose chat
  // id is neither the caller nor its line's device is still the one that matters.
  const mine = peer ? recent.filter((n) => n.peer === peer || n.text.startsWith('Anruf von') || n.text.startsWith(RESTART_NOTE)) : recent;
  const others = recent.length - mine.length;
  // 3985: the asking caller's call starts at its last announcement here. Its
  // previous scenario before it and the next caller's call after it crowded
  // this call — and the ICE tally behind it — out of the 500-character error.
  // 7025: re-armed after a page start is the same call — it starts at the
  // announcement the page before confirmed, when that note is still here.
  let callAt = -1;
  if (peer) for (let i = mine.length - 1; i >= 0; i--) {
    if (mine[i].peer !== peer || !mine[i].text.startsWith('Ankündigung von')) continue;
    if (callAt < 0) callAt = i;
    if (mine[i].text.endsWith(REARMED_MARK)) continue;
    if (mine[callAt].text.endsWith(REARMED_MARK) && mine[i].text.endsWith(': bereit')) callAt = i;
    break;
  }
  // 5591: the group call's media verdict here („sendet nichts (0 B) [v1k-]",
  // „kein Ton — …") leads — behind the ICE tally and four notes the reason in
  // its brackets stood cut off at the 500-character end of the caller's red.
  const lead = groupMediaLead(callAt >= 0 ? mine.slice(callAt) : mine, peer);
  const listed = lead ? mine.filter((n) => n !== lead) : mine;
  if (lead && callAt >= 0) callAt = listed.findIndex((n) => n === mine[callAt]);
  let notes: string[];
  let callEnd = Infinity;
  if (callAt >= 0) {
    const ofCall = listed.slice(callAt);
    const older = collapseNotes(listed.slice(0, callAt), now).length;
    const all = collapseNotes(ofCall, now);
    notes = [
      ...(older ? [`… ${older} ältere`] : []),
      ...all.slice(0, CALLEE_NOTES_SHOWN),
      ...(all.length > CALLEE_NOTES_SHOWN ? [`… ${all.length - CALLEE_NOTES_SHOWN} neuere`] : []),
    ];
    // The next incoming call of another caller ends this one's part.
    const next = ofCall.find((n) => n.text.startsWith('Anruf von') && !n.text.includes(short(peer!)));
    if (next) callEnd = next.t;
  } else {
    // The newest few: the error keeps the report's start, and older calls of other
    // partners in front of them cut this caller's own call off (3489dl).
    const all = collapseNotes(listed, now);
    notes = all.length > CALLEE_NOTES_SHOWN ? [`… ${all.length - CALLEE_NOTES_SHOWN} ältere`, ...all.slice(-CALLEE_NOTES_SHOWN)] : all;
  }
  if (!notes.length) notes.push(peer ? `nichts von ${short(peer)} gesehen` : 'keine Notizen');
  if (others) notes.push(`${others} Notizen zu anderen`);
  let open = '?';
  let line = '?';
  try {
    const { calls, manager, identity } = getTestBridge();
    const id = calls.openChat(); open = id ? short(id) : 'keiner';
    if (peer) line = manager.pairJoinState(deriveRoomId(identity.deviceId, peer));
  } catch { /* no bridge yet */ }
  const state = `serving=${serving ? 'ja' : 'nein'}, sichtbar=${pageHidden() ? 'nein' : 'ja'}, Chat offen=${open}, Leitung=${line}`;
  // Only this caller's call: the steps since its first note here, and their end —
  // a call before it (another partner's) crowded the notes out of the error.
  const stepsSince = callAt >= 0 ? mine[callAt].t - 1_000 : mine.length ? mine[0].t - 1_000 : since;
  const raw = callDiagnosticsTrail(stepsSince);
  const steps = raw
    ? (raw.length > CALLEE_STEPS_MAX ? `…${raw.slice(raw.length - CALLEE_STEPS_MAX + 1)}` : raw)
    : (isCallDiagnosticsEnabled() ? 'keine Anruf-Schritte' : 'Anruf-Diagnose aus');
  // 3766/3985: the call's ICE tally first — the error keeps the report's start,
  // and behind five notes it was cut off (the Mac line, 3985: whether the Mac
  // had TURN and the caller's candidates was the half missing).
  const ice = iceTallySince(stepsSince, callEnd), key = callKeyLinesSince(stepsSince);
  // 5663: a group call still watched here says first what its watch sees — the caller still in it, or the watch standing still.
  const watch = groupWatchText(now, peer);
  // 6492: a media fault here leads even before the watch — behind the watch's
  // ~150 characters its send-state mark („[q2 v1 sr]") stood cut off at the
  // caller's 500-character end (edge-laptop heard nothing from freund, 0 B sent).
  return [...(lead ? [lead.text] : []), ...(watch ? [watch] : []), ...(ice ? [`ICE: ${ice}`] : []), ...notes, ...(key ? [`Kern: ${key}`] : []), state, steps].join(' › ');
}

/**
 * 5591: the newest group-call media note of the asking caller's call that names
 * a fault — this side sends nothing, or hears nothing — else null. A plain
 * „Ton kommt an" with rising bytes both ways is no lead.
 */
export function groupMediaLead<N extends { text: string; peer?: string }>(notes: N[], peer?: string): N | null {
  if (!peer) return null;
  for (let i = notes.length - 1; i >= 0; i--) {
    if (notes[i].peer === peer && GROUP_MEDIA_FAULT.test(notes[i].text)) return notes[i];
  }
  return null;
}
/** 5591: a serveGroupCall media note (`hears`/`deaf`) that names a fault; `from` may carry „(Gerät …)". */
const GROUP_MEDIA_FAULT = /^Gruppen-Anruf von [^:]+: (sendet nichts|sendet: kein|kein Ton)/;

/** Notes in order, a run of the same text as one: „text ×3 (vor 90 s)" (newest age). */
export function collapseNotes(notes: { t: number; text: string }[], now: number): string[] {
  const out: { text: string; t: number; n: number }[] = [];
  for (const n of notes) {
    const last = out[out.length - 1];
    if (last && last.text === n.text) { last.n++; last.t = n.t; continue; }
    out.push({ text: n.text, t: n.t, n: 1 });
  }
  return out.map((o) => `${o.text}${o.n > 1 ? ` ×${o.n}` : ''} (vor ${Math.round((now - o.t) / 1000)} s)`);
}

/** 3489: leaves the chat with `peer` when it is the one open here. */
export function leaveChatWith(peer: string, calls: { openChat(): string | null; leave(): void } = getTestBridge().calls): boolean {
  if (calls.openChat() !== peer) return false;
  calls.leave();
  noteCall(`Chat mit ${short(peer)} war offen: verlassen`, Date.now(), peer);
  return true;
}

/**
 * 3489: the device a call came from — the other half of its pair room
 * (`<idA>:<idB>`, sorted). The chat id is the contact's, which with a contact
 * of several devices need not be the device that announced the call.
 */
export function callerDevice(roomId: string | undefined, myId: string): string | null {
  return askTestCore({ q: 'callerDevice', roomId, myId });
}

/**
 * 3522r: the test run is paused — a person (or a step file on the laptop)
 * drives this device now. A partner's chat they opened stays open: the tick
 * left it within 30 s, in the middle of picking a file to send there.
 */
let pausedByPerson = false;
export function setPausedByPerson(paused: boolean): void { pausedByPerson = paused; }

/**
 * 3964: this device holds a partner's test house call for the tester (P152,
 * house-partner.ts) until this time. Meanwhile no scenario of its own starts
 * (test-run.ts), no reload for new code comes, and a partner's call
 * announcement is answered busy: the microphone and the screen belong to the
 * house call. Memory only — a page that starts again holds nothing.
 */
let houseCallHoldUntil = 0;
export function holdForHouseCall(until: number | null): void { houseCallHoldUntil = until ?? 0; }
export function houseCallHeld(now = Date.now()): boolean { return houseCallHoldUntil > now; }

/** 3964: a scenario of this device's own round runs now (test-run.ts) — the hold waits for its end. */
let roundBusy = false;
export function setRoundBusy(busy: boolean): void { roundBusy = busy; }
export function isRoundBusy(): boolean { return roundBusy; }

/**
 * 3489: a partner's chat left open here (a call taken, ended before its line
 * stood, …) makes that partner's next call ring inside the chat, without the
 * banner nothing here takes — red at „Klingeln bestätigt › Ring-Timeout". Left
 * on the tick while this device neither serves a call nor runs its own.
 */
export async function leaveStrayChat(
  calls: { openChat(): string | null; inCall(): boolean; leave(): void } = getTestBridge().calls,
  ids?: Set<string>,
): Promise<boolean> {
  if (pausedByPerson || serving || houseCallHeld() || holdsChat(ownCall) || calls.inCall()) return false;
  const open = calls.openChat();
  if (!open) return false;
  if (!(ids ?? await partnerIds()).has(open)) return false;
  calls.leave();
  noteCall(`Chat mit ${short(open)} stand offen: verlassen`, Date.now(), open);
  return true;
}

/**
 * 5365l: a served call holds this computer's camera lease while it runs, so no
 * sibling role starts a camera scenario into it (camera-lease.ts). The
 * announcement does not say voice or video (`calls.video-accept` announces
 * `calls.accept`), so every accepted call takes it — at most CALL_MAX_MS. Not
 * waited on: the call is answered at once; the returned function ends it.
 */
function leaseForCall(): () => void {
  let took = false;
  let ended = false;
  void takeCameraLease(CALL_MAX_MS).then((r) => {
    if (r.state !== 'granted') return;
    if (ended) giveCameraLease();
    else took = true;
  }).catch(() => {});
  return () => {
    ended = true;
    if (took) { took = false; giveCameraLease(); }
  };
}

export function answerCall(chatId: string, roomId?: string): void {
  const { calls, identity } = getTestBridge();
  const device = callerDevice(roomId, identity.deviceId);
  // The announcement came from the device; the banner names the contact.
  const peer = expectedCalls.has(chatId) ? chatId : device && expectedCalls.has(device) ? device : chatId;
  const from = device && device !== chatId ? `${short(chatId)} (Gerät ${short(device)})` : short(chatId);
  const tag = (text: string) => {
    noteCall(text, Date.now(), peer);
    if (device && device !== peer) noteCall(text, Date.now(), device);
  };
  const want = expectedCalls.get(peer);
  if (!want) { tag(`Anruf von ${from}: nicht angekündigt`); return; }
  // 3642ca: announced before the pause — the person who paused takes it or not.
  if (pausedByPerson) { expectedCalls.delete(peer); tag(`Anruf von ${from}: angehalten, nicht angenommen`); return; }
  if (want.until < Date.now()) { tag(`Anruf von ${from}: Ankündigung abgelaufen`); return; }
  expectedCalls.delete(peer);
  if (want.answer === 'reject') {
    // 6751: another call's cancel must leave this ring. If it does not, nothing
    // is declined: the caller goes red and this note says why.
    void foreignCancelEnds(calls).then((ended) => {
      if (ended) { tag(`Anruf von ${from}: Klingeln weg durch fremden Abbruch (${ended})`); return; }
      tag(`Anruf von ${from}: abgelehnt`);
      calls.reject();
    });
    return;
  }
  tag(`Anruf von ${from}: angenommen`);
  calls.accept();
  serving = true;
  callTurn++;
  const endLease = leaseForCall();
  const { groupCall } = getTestBridge();
  if (want.group !== undefined && groupCall) {
    const nonce = want.group;
    servingGroup = true;
    answerWhoModerates(groupCall, peer, nonce, (text) => tag(`Gruppen-Anruf von ${from}: ${text}`));
    serveGroupCall(groupCall, peer, {
      joined: () => { tag(`Gruppen-Anruf von ${from}: Anrufer im Anruf gesehen`); void sendText(peer, receiptText(groupJoinedNonce(nonce))).catch(() => {}); },
      hears: (text) => { tag(`Gruppen-Anruf von ${from}: ${text}`); void sendText(peer, receiptText(groupMediaNonce(nonce))).catch(() => {}); },
      deaf: (text) => tag(`Gruppen-Anruf von ${from}: kein Ton — ${text}`),
      sees: (ok, text) => { tag(`Gruppen-Anruf von ${from}: ${text}`); if (ok) void sendText(peer, receiptText(groupPictureNonce(nonce))).catch(() => {}); },
      // 5518: the caller's „released" step reads only this report — one failed send was a red with no word from here.
      ended: (text) => { tag(`Gruppen-Anruf von ${from}: ${text}`); void sendReport(peer, trailText(nonce, text), (why) => tag(`Gruppen-Anruf von ${from}: Bericht nicht gesendet (${why})`)); },
      onDone: () => { serving = false; servingGroup = false; endLease(); },
    });
    return;
  }
  hangUpWhenTalked(calls, {
    onDone: (talked) => {
      serving = false;
      endLease();
      if (talked) return;
      lostCallUntil = want.until;
      tag(`Anruf von ${from}: ohne Gespräch zu Ende`);
    },
  });
}

/**
 * 5518: a group call's end report, sent again after a failed send — up to
 * `REPORT_TRIES` times `REPORT_RETRY_MS` apart, inside the caller's 60 s wait.
 * The last failure is noted in the call trail the caller asks for on red.
 */
const REPORT_TRIES = 3;
const REPORT_RETRY_MS = 10_000;
export async function sendReport(
  peer: string,
  text: string,
  failed: (why: string) => void,
  send: (peer: string, text: string) => Promise<void> = sendText,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let i = 1; ; i++) {
    try { await send(peer, text); return true; } catch (e) {
      if (i >= REPORT_TRIES) { failed(`${i}× ${e instanceof Error ? e.message : String(e)}`); return false; }
    }
    await wait(REPORT_RETRY_MS);
  }
}

/** 5021: the receipt „I see the caller in our group call". */
export function groupJoinedNonce(nonce: string): string {
  return `${nonce}j`;
}

/** 5021 (5021d): the receipt „the caller's audio reaches me". */
export function groupMediaNonce(nonce: string): string {
  return `${nonce}m`;
}

/** 7300: the receipt „the caller's picture reaches me whole". */
export function groupPictureNonce(nonce: string): string {
  return `${nonce}b`;
}

/** 5021d: how long apart the two byte counts of one media check are read. */
const MEDIA_SAMPLE_MS = 2_000;

/**
 * 5021d: does audio from `peer` really reach this device in the group call —
 * its mesh line connected, its audio track live, and the received audio bytes
 * rising between two reads? 5019 (Aras, 18.11): all three phones stood in the
 * call and saw each other, and nobody heard anybody. `text` names what is
 * missing (or what was seen).
 */
export async function groupMediaCheck(
  group: Pick<TestGroupCall, 'media'>,
  peer: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<{ ok: boolean; text: string; sending?: string }> {
  const first = await group.media(peer);
  if (!first) return { ok: false, text: 'kein Gruppen-Anruf mehr' };
  await wait(MEDIA_SAMPLE_MS);
  const second = await group.media(peer);
  if (!second) return { ok: false, text: 'kein Gruppen-Anruf mehr' };
  const missing: string[] = [];
  // 5345: freund's line to grosseltern stood „connected" in the trail and was gone 30 s later — say which.
  if (!second.line) missing.push(second.lineState === undefined ? 'Leitung nicht verbunden' : `Leitung nicht verbunden (${second.lineState ?? 'keine Leitung'})`);
  if (!second.track) missing.push('keine Audio-Spur');
  const rising = first.bytes !== null && second.bytes !== null && second.bytes > first.bytes;
  if (!rising) missing.push(`${second.bytes === null ? 'kein Audio-Empfang gemeldet' : `Audio-Bytes stehen (${second.bytes})`}${lineInText(first.lineIn, second.lineIn)}`);
  // 6800: the Linux app fell back to PCMU, telephone quality; every engine here has Opus.
  if (second.codec && !/opus$/i.test(second.codec)) missing.push(`Ton in ${second.codec.replace(/^audio\//i, '')} statt Opus`);
  // 5204: sending that stands goes FIRST, with this side's state toward the
  // peer — the caller's red is cut at its end, and there the callee's
  // „sendet nichts" stood cut off (kind heard nothing from the iPhone).
  const silent = sendStands(first.sent, second.sent);
  const sent = silent ? '' : sentText(first.sent, second.sent);
  const lead = silent ? `${silent}${second.sendState ? ` [${second.sendState}]` : ''}; ` : '';
  const sending = silent ? `${silent}${second.sendState ? ` [${second.sendState}]` : ''}` : sent.replace(/^; /, '');
  return missing.length
    ? { ok: false, text: `${lead}${missing.join(', ')}${sent}`, sending }
    : { ok: true, text: `${lead}Ton kommt an (${first.bytes}→${second.bytes} B)${sent}`, sending };
}

/**
 * 5519: what the line itself received over the two reads, beside no audio:
 * „ (Leitung rein 0→0 B, direkt)" — nothing reaches this end at all — or rising
 * bytes without audio. Empty when the bridge does not read it.
 */
export function lineInText(first: { bytes: number; route: string } | null | undefined, second: { bytes: number; route: string } | null | undefined): string {
  if (second === undefined) return '';
  if (!second) return ' (Leitung rein: nicht gelesen)';
  return ` (Leitung rein ${first ? `${first.bytes}→` : ''}${second.bytes} B, ${second.route})`;
}

/** 5155/5204: a media check's text without its byte counts — what stays the same while nothing changes. */
export function deafKey(text: string): string {
  return text.replace(/\d+/g, '#');
}

/** 5204: „sendet nichts …" when this side's audio to the peer stands, else null (not read: null too). */
export function sendStands(first: number | null | undefined, second: number | null | undefined): string | null {
  if (second === undefined) return null;
  if (second === null || first === null || first === undefined) return 'sendet: kein Audio-Versand gemeldet';
  return second > first ? null : `sendet nichts (${second} B)`;
}

/**
 * 5155: what this device sends to the peer over the same two reads — so a red
 * „hier kein Ton von X" next to X's own report says which side stays silent
 * (safari-mac heard nothing from the iPhone, the iPhone heard it).
 */
export function sentText(first: number | null | undefined, second: number | null | undefined): string {
  if (second === undefined) return '';
  if (second === null || first === null || first === undefined) return '; sendet: kein Audio-Versand gemeldet';
  return second > first ? `; sendet ${first}→${second} B` : `; sendet nichts (${second} B)`;
}

/**
 * 5663: what `serveGroupCall`'s watch saw at its last tick — kept while it runs,
 * gone with its `finish`. Third „kind2 meldete das Ende seines Anrufs nicht"
 * (5304, 5518, 5663): kind2 still served the call 60 s after the caller left,
 * and the reason (the caller still in its call — no leave arrived — or the
 * watch's tick standing still) was cut off behind the notes.
 */
let groupWatch: GroupWatch | null = null;
/** 5663: what the group watch saw last; 6087: `since` — when it began. */
type GroupWatch = { at: number; caller: string; state: string; there: boolean; callerGone: number | null; selfLeft: boolean; since?: number; line?: LineSeen | null };
/**
 * 6329: the callee's own line to the caller, read every LINE_SAMPLE_MS while the
 * caller is still in the call. Sixth „kind2 meldete das Ende nicht" (5304, 5518,
 * 5663, 6093, 6329), all on kind2 (WebKitGTK): no leave arrived AND the mesh
 * line never went disconnected. Whether bytes still came in says whether the
 * caller's side really closed and this end missed it, or the caller still sent.
 */
type LineSeen = { state: string; bytes: number | null; rose: number };
const LINE_SAMPLE_MS = 5_000;
/** 6329: the line part of the watch's text — its state, and how long its incoming bytes stood. */
export function lineSeenText(l: LineSeen | null | undefined, now: number): string {
  if (l === undefined) return '';
  if (l === null) return ', Leitung zum Anrufer: nicht gelesen';
  const stood = Math.round((now - l.rose) / 1000);
  return `, Leitung zum Anrufer: ${l.state}, rein ${l.bytes === null ? 'ungelesen' : `${l.bytes} B${stood >= LINE_SAMPLE_MS / 1000 ? `, steht seit ${stood} s` : ', steigt'}`}`;
}
/** 6087: the call manager's entry when its server line closed under a running call (space-call-manager.ts). */
export const CALL_LINE_CLOSED = 'Haus-Anruf Leitung zu';

/** 5663: the watch's line for the callee report, null when no group call is watched or it is another caller's. */
export function groupWatchText(now = Date.now(), peer?: string, w: GroupWatch | null = groupWatch): string | null {
  if (!w || (peer && short(peer) !== w.caller)) return null;
  const who = w.there
    ? 'Anrufer noch drin'
    : w.callerGone !== null ? `Anrufer weg seit ${Math.round((now - w.callerGone) / 1000)} s${w.selfLeft ? ', selbst aufgelegt' : ''}` : 'Anrufer nie gesehen';
  // 6087: the caller read „Teilnehmer gegangen" while this watch still saw it in
  // the call — whether this side's server line for the call closed meanwhile.
  const drops = w.since === undefined ? 0 : callDiagCount(w.since, CALL_LINE_CLOSED);
  // 6093: with the caller still seen in the call — whether a leave reached this
  // side at all (kind2 saw grosseltern in its call 60 s after it hung up).
  const leaves = !w.there || w.since === undefined ? '' : `, Abgänge ${callDiagCount(w.since, LEFT_TAKEN)} angekommen`;
  return `Wache: ${w.state}, ${who}${leaves}${w.there ? lineSeenText(w.line, now) : ''}${drops ? `, Server-Leitung ${drops}× zu` : ''}, letzter Blick vor ${Math.round((now - w.at) / 1000)} s`;
}

/** 5021: a group call's report starts with this when it ended and let go of the ongoing-call service. */
export const GROUP_CALL_RELEASED = 'frei';
/** 5021: how long the partner half watches a group call it took. */
const GROUP_WATCH_MS = 200_000;
/**
 * 5021: the caller hung up — the call may run on here, alone, for this long;
 * then this side hangs up as a person would, and the report says it did.
 */
export const GROUP_ALONE_MS = 15_000;

/**
 * 5021 (card 4.134): the callee's half of `calls.group-accept`. A group call
 * is not talked and hung up after 8 s here like a 1:1 call: the caller hangs
 * up, and this side says what came after — `joined` once its caller stands in
 * its call, `ended` once the call is over, with whether the shell's
 * ongoing-call service („Anruf läuft") went with it.
 */
export function serveGroupCall(
  group: Pick<TestGroupCall, 'now' | 'leave' | 'media' | 'camera' | 'pictures'>,
  caller: string,
  o: {
    joined(): void;
    /** 5021d: the caller's audio reaches this side (once). */
    hears(text: string): void;
    /** 5021d: a media check found it missing (each time it changes). */
    deaf(text: string): void;
    /** 7300: the caller's picture judged here (each time the verdict changes); this side shows one too as soon as the caller's comes, so a voice call stays one. */
    sees(ok: boolean, text: string): void;
    ended(text: string): void;
    onDone?: () => void;
    held?: () => { shell: boolean; held: boolean };
    tickMs?: number;
    watchMs?: number;
    aloneMs?: number;
  },
): void {
  const held = o.held ?? (() => nativeCallSourceHeld('group'));
  const aloneMs = o.aloneMs ?? GROUP_ALONE_MS;
  const watchMs = o.watchMs ?? GROUP_WATCH_MS;
  const started = Date.now();
  let seen = false, joined = false, selfLeft = false;
  let callerGone: number | null = null;
  const caller6 = short(caller);
  // 5021d: the media check runs beside the tick, one at a time, until it heard the caller.
  let heard = false, checking = false, lastDeaf = '';
  const checkMedia = () => {
    if (heard || checking) return;
    checking = true;
    void groupMediaCheck(group, caller).then((m) => {
      if (m.ok) { heard = true; o.hears(m.text); }
      // 5155: the byte counts move each time — only a change in what is missing is news
      // (5204: the sending part may stand first, so the numbers go, not the tail).
      else if (deafKey(m.text) !== deafKey(lastDeaf)) { lastDeaf = m.text; o.deaf(m.text); }
    }).catch(() => {}).finally(() => { checking = false; });
  };
  // 7300: a drawn picture as this side's camera, and the look at the caller's.
  let hidePicture: (() => void) | null = null;
  let saw = false, looking = false, over = false, showing = false, lastSeen: boolean | null = null;
  const showPicture = () => {
    if (showing) return;
    showing = true;
    void showDrawnPicture(group).then((hide) => { if (over) hide?.(); else hidePicture = hide; }).catch(() => {});
  };
  const checkPicture = () => {
    if (saw || looking) return;
    looking = true;
    void groupPictureCheck(group, caller).then((p) => {
      if (p.coming) showPicture();
      if (p.ok === null || p.ok === lastSeen) return;
      lastSeen = p.ok;
      if (p.ok) saw = true;
      o.sees(p.ok, p.text);
    }).catch(() => {}).finally(() => { looking = false; });
  };
  // 6329: the line to the caller, sampled beside the tick (one read at a time).
  let line: LineSeen | null | undefined;
  let lineAt = 0, lineReading = false;
  const sampleLine = (now: number) => {
    if (lineReading || now - lineAt < LINE_SAMPLE_MS) return;
    lineReading = true; lineAt = now;
    void group.media(caller).then((m) => {
      if (!m) { line = null; return; }
      const bytes = m.lineIn ? m.lineIn.bytes : m.bytes;
      const rose = !line || line.bytes === null || bytes === null || bytes > line.bytes ? Date.now() : line.rose;
      line = { state: m.lineState ?? (m.line ? 'connected' : 'keine Leitung'), bytes, rose };
    }).catch(() => { line = null; }).finally(() => { lineReading = false; });
  };
  const finish = (how: string) => {
    clearInterval(tick);
    groupWatch = null;
    over = true;
    hidePicture?.();
    const h = held();
    const service = !h.shell ? 'ohne Hülle' : h.held ? 'Anruf-läuft-Dienst noch gehalten' : 'Anruf-läuft-Dienst frei';
    const sound = heard ? 'Ton kam an' : `kein Ton${lastDeaf ? ` (${lastDeaf})` : ''}`;
    o.ended(`${joined && !h.held ? GROUP_CALL_RELEASED : 'nicht frei'}; ${how}; ${sound}; ${service}`);
    o.onDone?.();
  };
  const tick = setInterval(() => {
    const now = Date.now();
    const g = group.now();
    if (g) {
      seen = true;
      const there = g.participants.includes(caller);
      if (there && !joined) { joined = true; o.joined(); }
      if (joined && there) { checkMedia(); checkPicture(); sampleLine(now); }
      if (joined && !there) callerGone ??= now;
      if (callerGone !== null && !selfLeft && now - callerGone >= aloneMs) { selfLeft = true; group.leave(); }
      groupWatch = { at: now, caller: caller6, state: g.state, there, callerGone, selfLeft, since: started, line };
    } else if (seen) {
      if (!joined) return finish('nie mit dem Anrufer im Anruf');
      if (callerGone === null) return finish('Anruf endete, der Anrufer war noch drin');
      return finish(selfLeft
        ? `nach dem Auflegen des Anrufers ${Math.round(aloneMs / 1000)} s allein weiter, selbst aufgelegt`
        : `endete ${Math.round((now - callerGone) / 1000)} s nach dem Auflegen des Anrufers`);
    }
    if (!g) groupWatch = { at: now, caller: caller6, state: 'kein Anruf', there: false, callerGone, selfLeft, since: started };
    if (now - started > watchMs) {
      if (g) group.leave();
      finish(seen ? `Wache nach ${Math.round(watchMs / 1000)} s zu Ende, aufgelegt` : 'kein Gruppen-Anruf kam zustande');
    }
  }, o.tickMs ?? 1_000);
}

/**
 * 3489ik: a test call rings at most 30 s (`RING_TIMEOUT_MS`), connects within
 * 30 s (the call manager's own limit) and talks 8 s (`TALK_MS`) — about 70 s at
 * worst, and the caller waits 90 s for it. Shorter (Aras asked about 10–30 s,
 * 3489ip) would cut calls still ringing or connecting and turn them red; one
 * still up after this was left behind — `hangUpWhenTalked` stops watching
 * after `WATCH_MS` without hanging up a call that never counted as talking —
 * and it kept the iPhone's camera and encoder running until the phone was hot
 * and froze, its own scenarios waiting for a free microphone meanwhile.
 */
export const CALL_MAX_MS = 90_000;
/** How often the partner half looks for such a call. */
const CALL_CHECK_MS = 10_000;

/**
 * Hangs up a call on this test device that has run `CALL_MAX_MS`; answers since
 * when the current call runs (null when none runs or it was just ended).
 * 5086: while a person has paused the run, the device's calls are theirs — the
 * guard neither counts nor hangs up, and its clock starts afresh once the run
 * goes on (a person's call cut by „Testlauf legt auf" looked like a screen-share
 * bug, 5060ag).
 */
export function endOverlongCall(
  calls: { inCall(): boolean; hangup(): void; leave(): void },
  since: number | null,
  now = Date.now(),
  paused = pausedByPerson,
): number | null {
  if (paused) return null;
  if (!calls.inCall()) return null;
  if (since === null) return now;
  if (now - since < CALL_MAX_MS) return since;
  noteCall(`Anruf nach ${Math.round((now - since) / 1000)} s noch offen: aufgelegt`, now);
  try { calls.hangup(); } catch { /* the call is gone already */ }
  calls.leave();
  return null;
}

/**
 * 5205: each call this device takes (`answerCall`) or places (its own call
 * scenario, `setOwnCall('calling')`) is a new turn. The guard above saw only
 * „a call runs" at its 10 s ticks: kind's own group call to elternteil ran
 * straight into kind2's call it took, with no tick between them, and 90 s
 * after the first began the guard hung up the second during its talk („kind
 * fiel vor dem Auflegen aus dem Anruf"). Its clock now starts afresh with each
 * turn. A call that has its own end is not counted at all (`held`): the own
 * call scenario leaves its call in its `finally`, and a group call taken here
 * is watched by `serveGroupCall` (`GROUP_WATCH_MS`) — ring, join (60 s), media
 * (30 s) and talk (10 s) may take longer than `CALL_MAX_MS`.
 */
export interface CallClock { since: number | null; turn: number }
export function callGuardTick(
  calls: { inCall(): boolean; hangup(): void; leave(): void },
  clock: CallClock,
  o: { turn: number; held: boolean; now?: number },
): CallClock {
  const since = o.turn === clock.turn ? clock.since : null;
  return { since: endOverlongCall(calls, since, o.now ?? Date.now(), o.held), turn: o.turn };
}
let callTurn = 0;
/** 5205: a group call taken here runs under `serveGroupCall`'s own watch. */
let servingGroup = false;

/**
 * 3489: from the accept until the call is talked, hung up and left. The
 * announcement was used up by the accept, so without this the device took the
 * next partner's call meanwhile — and the hang-up still watching the first one
 * hung up the new one while it rang.
 */
let serving = false;

/** 3483: talk this long once the call runs, then hang up. */
export const TALK_MS = 8_000;
/** How long after the accept the partner half keeps watching the call. */
const WATCH_MS = 120_000;

/**
 * Hangs up a test call 8 s after it TALKS here, and again until it is gone.
 * Until 3483 a timer of 8 s from the accept: on a slow device the chat with the
 * call was not open yet, the hang-up met nobody, and the call stayed — the
 * caller never got its talked call, and this device stayed busy.
 * 3489: and not from the first moment a call room exists either — that is
 * while it is still being set up; an iPhone busy elsewhere took longer than 8 s
 * for its camera and answer, hung up its own accepted call, and the caller
 * waited for a line that never came.
 * Once it is gone the chat the accept opened is left again (3483bt): a call to
 * a peer whose chat is open runs inside that chat without the banner, so the
 * same partner's next test call (reject, video) rang here unanswered.
 */
export function hangUpWhenTalked(
  calls: { inCall(): boolean; talking(): boolean; hangup(): void; leave(): void },
  o: { talkMs?: number; watchMs?: number; tickMs?: number; onDone?: (talked: boolean) => void } = {},
): void {
  const talkMs = o.talkMs ?? TALK_MS;
  const watchMs = o.watchMs ?? WATCH_MS;
  const started = Date.now();
  let seen = false;
  let talkingSince: number | null = null;
  const tick = setInterval(() => {
    const now = Date.now();
    if (calls.inCall()) {
      seen = true;
      if (calls.talking()) talkingSince ??= now;
      if (talkingSince !== null && now - talkingSince >= talkMs) calls.hangup();
    } else if (seen) {
      clearInterval(tick); // it was here and is gone
      calls.leave();
      o.onDone?.(talkingSince !== null);
      return;
    }
    if (now - started > watchMs) { clearInterval(tick); o.onDone?.(talkingSince !== null); }
  }, o.tickMs ?? 1_000);
}
/**
 * 3483: this device's own call scenario — announcing (waiting for the
 * partner's yes) or calling. Two devices whose call scenarios met called each
 * other at the same moment: each side's partner half took the other's call
 * while its own was ringing, and both went red.
 */
export type OwnCall = 'announcing' | 'calling' | 'waiting' | null;
let ownCall: OwnCall = null;
let ownTarget: string | null = null;
/** 3595: since when this device waits for its own turn — its place in its own line. */
let ownSince: number | null = null;
/**
 * `announcing` only while the device waits for its partner's answer — not
 * while it waits to ask again, or devices asking each other in a ring would
 * all stay busy until each gave up.
 * 3595: `waiting` — it waits to ask again because it was busy HERE (another
 * partner's call due or running). Every role calls the same first contact
 * (kind); the line of 3594 only orders its callers, so kind, as a caller
 * itself, was armed by one of them after another and never got its own call
 * through. Its own wish now sits on the same line, by when it first waited:
 * callers waiting longer still go first, newer ones wait behind it. A device
 * that only met a busy partner takes no place, so no ring forms. The place
 * holds through its own tries (`announcing`) and ends with its call or its
 * giving up.
 */
export function setOwnCall(phase: OwnCall, target: string | null = null, now = Date.now()): void {
  if (phase === 'calling' && ownCall !== 'calling') callTurn++;
  ownCall = phase;
  ownTarget = phase ? target : null;
  if (phase === 'waiting') ownSince ??= now;
  else if (phase !== 'announcing') ownSince = null;
}

/** Does this device's own call hold the chat with its target (a `waiting` place does not)? */
function holdsChat(own: OwnCall): boolean {
  return own === 'announcing' || own === 'calling';
}

/** Is another partner's call announced to this device and still due? */
export function armedForIncomingCall(now = Date.now()): boolean {
  for (const a of expectedCalls.values()) if (a.until > now) return true;
  return false;
}

/**
 * 3489: is this page in the background? iOS holds getUserMedia there until
 * the app is in front again — a call started or taken then never comes up
 * (the caller's own start hangs, the callee rings out unanswered).
 */
export function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * 7025: a call taken here that went away before anyone talked — its caller
 * still waits (90 s) and then asks what this side saw. Until its announcement
 * runs out the page does not reload; a call that talked holds nothing.
 */
let lostCallUntil = 0;

/** 7025: may the test run not reload the page now — a partner's call is served, or its caller still waits? */
export function holdsReload(now = Date.now()): boolean {
  return servingPartnerCall() || lostCallUntil > now;
}

/** 7060: a partner's call runs here now — unlike `servingPartnerCall`, not one only due. */
export function partnerCallRuns(): boolean {
  return serving || houseCallHeld();
}

/** 3489: is the partner half serving a partner's call right now (due here, or running)? */
export function servingPartnerCall(): boolean {
  if (serving || armedForIncomingCall() || houseCallHeld()) return true;
  try { return getTestBridge().calls.inCall(); } catch { return false; }
}

/**
 * Must the announcement of `from` be answered „busy“? The core's rule
 * (`core/src/testmode/rules.rs` `call_busy`, with its reasons: 3489, 3594,
 * 3595, 3642ca): yes while the page is in the background, the run is paused,
 * a partner's call taken here still runs, this device calls, another
 * partner's call is due here, a partner answered busy before still waits its
 * turn and came first, this device itself waits its turn and came first, or
 * it waits for the answer to its own announcement — except when that went to
 * `from` itself: both announced at once, then the lower device id calls first
 * and the other takes the call.
 */
export function callBusy(o: {
  own: OwnCall;
  target: string | null;
  myId: string;
  from: string;
  armed: Iterable<[string, { until: number }]>;
  now: number;
  hidden?: boolean;
  /** 3489: a partner's call taken here is still being talked or hung up. */
  serving?: boolean;
  /** 3594: partners answered busy before; one waiting longer than `from` goes first. */
  waiting?: Iterable<[string, Waiting]>;
  /** 3595: since when this device waits for its own turn (`own: 'waiting'`). */
  ownSince?: number | null;
  /**
   * 3642ca: the test run is paused — a person (or a step file) drives the
   * device. A partner's call taken now opens its chat over whatever they
   * have open and, once hung up, leaves it to the start page: Alltag with
   * its task sheet jumped home on the Galaxy (P103, 24.10).
   */
  paused?: boolean;
}): boolean {
  return askTestCore({
    q: 'callBusy',
    own: o.own,
    target: o.target,
    myId: o.myId,
    from: o.from,
    armed: [...o.armed].map(([peer, a]) => [peer, num(a.until)]),
    now: num(o.now),
    hidden: o.hidden,
    serving: o.serving,
    waiting: o.waiting == null ? o.waiting : lineOf(o.waiting),
    ownSince: o.ownSince === undefined || o.ownSince === null ? o.ownSince : num(o.ownSince),
    paused: o.paused,
  });
}

/** The receipt that says „busy, ask again later“. */
export function busyNonce(nonce: string): string {
  return askTestCore({ q: 'busyNonce', nonce });
}

/**
 * 3779: sent before the busy receipt while this device's test run stands
 * paused — the caller's red then names the pause (a device job drove kind's
 * Galaxy for 15 min, and safari-mac read only „kind besetzt 14×“).
 */
export function pausedNonce(nonce: string): string {
  return askTestCore({ q: 'pausedNonce', nonce });
}

const answered = new Set<string>();
/**
 * 3489: an answer whose sending threw is tried again — but not on the very
 * next chat event: sending writes the chat, the event came back at once, and
 * the same announcement was armed and answered five times a second.
 */
const RETRY_MS = 15_000;
function retryLater(key: string): void {
  setTimeout(() => answered.delete(key), RETRY_MS);
}
/** 3489: how far back the callee's side of a red call reaches. */
const TRAIL_LOOKBACK_MS = 180_000;
/** Requests answered, when — a request still waiting 2 min later is answered again (3481). */
const accepted = new Map<string, number>();
const ACCEPT_AGAIN_MS = 120_000;

/**
 * 3775: a call announcement older than this was given up by its caller — it
 * waits 60 s for the receipt, then asks again under a new nonce. A restarted
 * partner half (its `answered` starts empty) answered all of them still in the
 * chat's last 30: a burst of „besetzt" at once, or worse a „bereit" that armed
 * it for a call that never came.
 */
export const ANNOUNCE_FRESH_MS = 90_000;

/**
 * 3775: what to do with a partner's call announcement `nonce`, sent at `at`:
 * answer it; re-arm for it — the receipt „bereit" went out before this page
 * started, and the arming of that page is gone (the call rang out unanswered);
 * or leave it — answered already, or its caller moved on.
 */
export function announceAction(o: { nonce: string; at: number | undefined; mine: Set<string>; now: number }): 'answer' | 'rearm' | 'skip' {
  return askTestCore({ q: 'announceAction', nonce: o.nonce, ...(o.at !== undefined ? { at: num(o.at) } : {}), mine: [...o.mine], now: num(o.now) });
}

/**
 * 4246: when a partner's test text was SENT. The shown `at` is no send time
 * for a late one: a message delivered after newer ones of the chat is put no
 * earlier than the one before it (`core/src/cards/people/time.rs`). So the
 * kind's „calls.reject" announcements, held 15 min while the elternteil iPhone
 * was away, came in with a fresh `at` — the partner half armed itself to
 * reject, and the kind's next call (`calls.video-accept`) was refused. The
 * sender writes its send moment into the id (`testlauf-<sentAt>-…`, peer.ts
 * `sendText`); that wins, never later than the shown time.
 */
export function sentMoment(m: { id?: string; at?: number }): number | undefined {
  const sent = /^testlauf-(\d{12,})-/.exec(m.id ?? '');
  const fromId = sent ? Number(sent[1]) : NaN;
  if (!Number.isFinite(fromId)) return m.at;
  return m.at === undefined ? fromId : Math.min(m.at, fromId);
}

async function partnerIds(deviceId?: string): Promise<Set<string>> {
  try { return new Set((await knownRoles(Date.now(), deviceId)).map((p) => p.deviceId)); } catch { return new Set(); }
}

async function acceptRequests(): Promise<void> {
  let ids = await partnerIds();
  for (const req of loadContactRequests()) {
    const id = contactRequestEntryId(req);
    // 3754: a request from a device the list does not know yet asks the list again.
    if (!ids.has(req.deviceId)) ids = await partnerIds(req.deviceId);
    if (!ids.has(req.deviceId) || Date.now() - (accepted.get(id) ?? 0) < ACCEPT_AGAIN_MS) continue;
    accepted.set(id, Date.now());
    answerContactRequest(id, 'accept');
  }
}

async function answerTexts(): Promise<void> {
  const ids = await partnerIds();
  const contacts = contactIds();
  for (const peer of ids) {
    if (!contacts.has(peer)) continue;
    const history = historyWith(peer);
    const mine = new Set(history.filter((m) => m.sender === 'me').map((m) => m.text.trim()));
    for (const m of history.slice(-30)) {
      if (m.sender !== 'them') continue;
      // 3511: a partner's house invites this device — answered by the receipt
      // once the house stands here, or by a trail line saying why not.
      const inv = readHouseInviteText(m.text);
      if (inv) {
        if (answered.has(inv.nonce) || mine.has(receiptText(inv.nonce)) || [...mine].some((x) => readTrailText(x, inv.nonce) !== null)) continue;
        answered.add(inv.nonce);
        // 3964q: a join that throws says so — before, the throw was swallowed and
        // the founder waited out its 150 s with no word of why.
        await joinOnInvite(peer, inv.nonce, inv.code).catch(async (err: unknown) => {
          const why = `Beitritt brach ab (${err instanceof Error ? err.message : String(err)})`.slice(0, 300);
          houseNote(`${inv.nonce}: ${why}`);
          await sendText(peer, trailText(inv.nonce, why)).catch(() => answered.delete(inv.nonce));
        });
        continue;
      }
      // 3964i: the partner's child code — ask to be its child.
      const link = readChildLinkText(m.text);
      if (link) {
        if (answered.has(link.nonce) || mine.has(receiptText(link.nonce)) || [...mine].some((x) => readTrailText(x, link.nonce) !== null)) continue;
        answered.add(link.nonce);
        await linkOnCode(peer, link.nonce, link.code).catch(() => answered.delete(link.nonce));
        continue;
      }
      const t = readTestText(m.text) ?? (m.type === 'image' || m.type === 'file' ? readTestFileName(m.fileName) : null);
      const call = t ? announcedCall(t.scenario) : null;
      if (t && call && !answered.has(t.nonce)) {
        const action = announceAction({ nonce: t.nonce, at: sentMoment(m), mine, now: Date.now() });
        if (action !== 'answer') {
          answered.add(t.nonce);
          if (action === 'rearm' && !expectedCalls.has(peer)) {
            expectedCalls.set(peer, { answer: call.answer, until: (sentMoment(m) ?? Date.now()) + 120_000, ...(call.group ? { group: t.nonce } : {}) });
            noteCall(`Ankündigung von ${short(peer)}: bereit ${REARMED_MARK}`, Date.now(), peer);
          }
          continue;
        }
      }
      if (!t || answered.has(t.nonce) || mine.has(receiptText(t.nonce))) continue;
      answered.add(t.nonce);
      // 6526m: a „no" under the order's own nonce is its last word, as the receipt
      // is. A page that started anew ran the whole order again after it — the
      // founder's halves went off the server a second time for nobody.
      if ([...mine].some((x) => readTrailText(x, t.nonce) !== null)) continue;
      // 3489: a caller whose test call went red asks what this side saw.
      if (t.scenario === 'calls.trail') {
        await sendText(peer, trailText(t.nonce, calleeReport(Date.now() - TRAIL_LOOKBACK_MS, Date.now(), peer))).catch(() => retryLater(t.nonce));
        continue;
      }
      // 3511: the house scenario asks this device to leave the partner's test house.
      if (t.scenario === 'house.leave') {
        await leaveTestHouses(peer, t.nonce).catch(() => answered.delete(t.nonce));
        continue;
      }
      // 4014az: a guardian device asks this child for one report over the sealed
      // bridge (4.38); answered once a guardian device acknowledged it. Not
      // awaited — the wait for the receipt (up to 2 min) must not hold the
      // other partners' texts.
      if (t.scenario === GUARDIAN_RELAY_SCENARIO) {
        const nonce = t.nonce;
        void relayToGuardian(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 7124: a guardian device redeems this child's code as a made-up adult.
      // Not awaited, as the guardian relay above.
      if (t.scenario === CHILD_CODE_SCENARIO) {
        const nonce = t.nonce;
        void childCodeShown(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 7091: a guardian device sends this child a made-up adult's contact
      // request. Not awaited, as the guardian relay above.
      if (t.scenario === CHILD_REQUEST_SCENARIO) {
        const nonce = t.nonce;
        void childRequestAsked(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6251q: a Testhaus member asks whether its „Krank" report stands on this
      // founder's board. Not awaited, as the guardian relay above.
      if (t.scenario === ABSENCE_ARRIVES_SCENARIO) {
        const nonce = t.nonce;
        void absenceArrived(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6251aq: a partner deleted its test picture „Für beide löschen" and asks
      // whether it is gone here. Not awaited, as the guardian relay above.
      if (t.scenario === PICTURE_GONE_SCENARIO) {
        const nonce = t.nonce;
        void pictureGone(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 5661c: the Testhaus' founder asks this member into its call over the
      // node, and later out again. Not awaited, as the guardian relay above.
      if (t.scenario === NODE_CALL_JOIN_SCENARIO || t.scenario === NODE_CALL_SFU_SCENARIO || t.scenario === NODE_CALL_THIRD_SCENARIO) {
        const nonce = t.nonce;
        void nodeCallJoin(peer, nonce, t.scenario === NODE_CALL_SFU_SCENARIO ? 'sfu' : t.scenario === NODE_CALL_THIRD_SCENARIO ? 'third' : 'signals').catch(() => answered.delete(nonce));
        continue;
      }
      // 6525f: a Testhaus member asks the founder to make a task while it is
      // away and then to step off itself (P185). Not awaited, as above.
      if (t.scenario === MEMBER_AWAY_SCENARIO) {
        const nonce = t.nonce;
        void memberAwayFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 7218: a partner asks this device to be away while it writes two texts and
      // deletes one „für mich", and what arrived after all. Not awaited, as above.
      if (t.scenario === TAKE_BACK_SCENARIO) {
        const nonce = t.nonce;
        void takeBackRecipient(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6525m: J asks the founder for a code and to step off while it joins
      // under a fresh profile (P186); J asks a member for the sealed welcome.
      // Not awaited, as above.
      if (t.scenario === MEMBER_JOIN_SCENARIO) {
        const nonce = t.nonce;
        void memberJoinFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      if (t.scenario === MEMBER_JOIN_WELCOME_SCENARIO) {
        const nonce = t.nonce;
        void memberJoinWelcome(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6526e: J asks the founder for a code and to step off, an admin and a plain
      // member to answer and watch the newcomers (P182–P184). Not awaited.
      const joinAwayHalf = t.scenario === JOIN_AWAY_SCENARIO ? joinAwayFounder
        : t.scenario === JOIN_AWAY_ADMIN_SCENARIO ? joinAwayAdmin
          : t.scenario === JOIN_AWAY_LOOK_SCENARIO ? joinAwayMember : null;
      if (joinAwayHalf) {
        const nonce = t.nonce;
        void joinAwayHalf(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6525bp: the blocked member asks the founder to set, lift and set
      // again a posting block on it and to add a chat meanwhile (P36). Not awaited.
      if (t.scenario === POST_BLOCK_SCENARIO) {
        const nonce = t.nonce;
        void postBlockFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6527n: a role woken for a check asks the founder into the Testhaus. Not awaited.
      if (t.scenario === TESTHAUS_ENTER_SCENARIO) {
        const nonce = t.nonce;
        void testhausEnterFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6525bw: a Testhaus member asks the founder for two probe chats and
      // to delete one while it is online and one while it is away (P10). Not awaited.
      if (t.scenario === CHAT_DELETE_SCENARIO) {
        const nonce = t.nonce;
        void chatDeleteFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 7106: a Testhaus member asks the founder for a room's folder with one
      // tick at a time and for what arrives of its changes. Not awaited.
      if (t.scenario === FOLDER_TICKS_SCENARIO) {
        const nonce = t.nonce;
        void folderTicksFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6525cd: a Testhaus member asks the founder to post into a probe chat
      // and step off the server, so only the node can hand the post (P180). Not awaited.
      if (t.scenario === AUTHOR_AWAY_SCENARIO) {
        const nonce = t.nonce;
        void authorAwayFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6525ce: member B asks the founder for a role, its absence with a
      // description change, and the chat's deletion; member C watches (P27). Not awaited.
      if (t.scenario === CHAT_AWAY_SCENARIO) {
        const nonce = t.nonce;
        void chatAwayFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      if (t.scenario === CHAT_AWAY_LOOK_SCENARIO) {
        const nonce = t.nonce;
        void chatAwayWatcher(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6527: elternteil asks the founder for a code and for its yes to the two
      // scenario accounts, a guardian and its child below 12. Not awaited.
      if (t.scenario === GUARDIAN_JOIN_SCENARIO) {
        const nonce = t.nonce;
        void guardianJoinFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 5526f: a Testhaus member steps away and asks the founder to send it
      // the house state meanwhile, so the node misses it and wakes it. Not awaited.
      if (t.scenario === NODE_WAKE_SCENARIO) {
        const nonce = t.nonce;
        void nodeWakeFounder(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6802: … and to turn its camera on in that call.
      if (t.scenario === NODE_CALL_PICTURE_SCENARIO) {
        const nonce = t.nonce;
        void nodeCallPicture(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      // 6873: … and to switch its microphone on, also after the founder muted it.
      if (t.scenario === NODE_CALL_MIC_SCENARIO) {
        const nonce = t.nonce;
        void nodeCallMic(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      if (t.scenario === NODE_CALL_LEAVE_SCENARIO) {
        const nonce = t.nonce;
        void nodeCallLeave(peer, nonce).catch(() => answered.delete(nonce));
        continue;
      }
      if (call) {
        const myId = getTestBridge().identity.deviceId;
        if (callBusy({ own: ownCall, target: ownTarget, myId, from: peer, armed: expectedCalls, now: Date.now(), hidden: pageHidden(), serving: serving || houseCallHeld(), waiting: waitingCallers, ownSince, paused: pausedByPerson })) {
          noteWaiting(waitingCallers, peer, Date.now());
          noteCall(`Ankündigung von ${short(peer)}: besetzt${pausedByPerson ? ' (angehalten)' : ''}`, Date.now(), peer);
          // Its next try must ring on the banner too — unless our own call to it
          // holds that chat, or a person drives the device (their chat stays).
          if (!pausedByPerson && !(holdsChat(ownCall) && ownTarget === peer)) leaveChatWith(peer);
          if (pausedByPerson) await sendText(peer, receiptText(pausedNonce(t.nonce))).catch(() => {});
          await sendText(peer, receiptText(busyNonce(t.nonce))).catch(() => retryLater(t.nonce));
          continue;
        }
        noteCall(`Ankündigung von ${short(peer)}: bereit`, Date.now(), peer);
        waitingCallers.delete(peer);
        expectedCalls.set(peer, { answer: call.answer, until: Date.now() + 120_000, ...(call.group ? { group: t.nonce } : {}) });
        // 3489: with this partner's chat open, its call rings inside the chat without
        // the banner, and nothing here takes it — the caller heard „rings“ and timed out.
        leaveChatWith(peer);
      }
      await sendText(peer, receiptText(t.nonce)).catch(() => retryLater(t.nonce));
    }
  }
}

/**
 * 4362: how long a revoked test invitation is answered. Its organizer waits
 * 90 s for the receipt (calendar.invite, „cancelSeen"); the answer is checked
 * against the chat history, and that keeps only the newest 500 messages. The
 * revoked invitations themselves stay. So on 04.11 the kind2 PC answered 171
 * old revocations again in its start minute — their receipts had dropped out
 * of the history, every new receipt pushed older ones out — and each was a
 * write of the whole conversation (~84k characters): the page stood still
 * for 4.1 s. A revocation older than this is answered no more.
 */
export const REVOKE_ANSWER_MS = 10 * 60_000;

/** Is this revocation still waited for? A time that is no number is old data. */
export function revokeAnswerDue(revokedAt: unknown, now: number): boolean {
  return typeof revokedAt === 'number' && Number.isFinite(revokedAt) && now - revokedAt <= REVOKE_ANSWER_MS;
}

/**
 * 5369: a revoked test invitation is deleted once its answer is past — as a
 * person's „Löschen" (`deleteRevokedInvitation`, with the tombstone against a
 * late invite). Until then every round of calendar.invite left one on every
 * partner for good, and the sending ledger kept its answer record as long as
 * it stood (`sending-sweep.ts`): on kind2 (26.11) 247,681 characters of
 * invitations and 1,273 answer records helped fill WebKit's 5 MiB store.
 * The batch goes in one write of the store (5373: one by one it stalled
 * freund's page for 5.4 s), and at most this many go per
 * {@link REVOKED_DELETE_EVERY_MS}: the stock of old ones drains over about an
 * hour instead of stalling the page at start (4362's 4.1 s). Only a partner's
 * test invitation (a test text title) — a person's are never touched.
 */
export const REVOKED_DELETE_BATCH = 25;
export const REVOKED_DELETE_EVERY_MS = 60_000;
let lastRevokedDelete = 0;

/** Only for checks: forget when the last batch went. */
export function resetRevokedDelete(): void {
  lastRevokedDelete = 0;
}

async function answerInvitations(): Promise<void> {
  const ids = await partnerIds();
  // 4098: the invitations are card 5's, in the core's cards module.
  if (!cardsReady()) await whenCards();
  for (const share of loadPendingShares()) {
    if (share.kind !== 'calendar' || !ids.has(share.fromDeviceId)) continue;
    const t = readTestText(share.title);
    if (!t || answered.has(`${t.nonce}a`)) continue;
    // „Annehmen": files the invitation and sends the acceptance (calendar-share.ts onAccept).
    if (acceptPendingShare(share.id)) answered.add(`${t.nonce}a`);
  }
  // 3678: what was answered before stands in the store, not only in `answered` —
  // that set starts empty with every page start. Without these two checks every
  // start accepted all test invitations of the last days anew (hundreds on the
  // elternteil iPhone), each a full write of the delivery queue: the page was
  // blocked for 50 s, iOS ended it, and the next start did it again.
  const sentReceipts = new Map<string, Set<string>>();
  const receiptSent = (peer: string, key: string): boolean => {
    let mine = sentReceipts.get(peer);
    if (!mine) {
      try { mine = new Set(historyWith(peer).filter((m) => m.sender === 'me').map((m) => m.text.trim())); } catch { mine = new Set(); }
      sentReceipts.set(peer, mine);
    }
    return mine.has(receiptText(key));
  };
  const now = Date.now();
  const past: string[] = [];
  for (const inv of loadInvitations()) {
    if (!ids.has(inv.organizerDeviceId)) continue;
    const t = readTestText(inv.title);
    if (!t) continue;
    if (inv.revoked) {
      const key = `${t.nonce}c`;
      if (!revokeAnswerDue(inv.revoked.at, now)) {
        past.push(inv.eventId);
        continue;
      }
      if (answered.has(key)) continue;
      answered.add(key);
      if (receiptSent(inv.organizerDeviceId, key)) continue;
      await sendText(inv.organizerDeviceId, receiptText(key)).catch(() => answered.delete(key));
    } else if (inv.myStatus === 'pending' && !answered.has(`${t.nonce}a`)) {
      answered.add(`${t.nonce}a`);
      if (!answerInvitation(inv.eventId, 'accepted')) answered.delete(`${t.nonce}a`);
    }
  }
  if (past.length && now - lastRevokedDelete >= REVOKED_DELETE_EVERY_MS) {
    lastRevokedDelete = now;
    // 5373: one write for the whole batch, never one per invitation.
    deleteRevokedInvitations(past.slice(0, REVOKED_DELETE_BATCH));
  }
}

/**
 * 5739 (ceo 5739d): the owner name a test Nest invitation carries when the
 * partner shall ACCEPT it (connection.nest-invite-accept); any other is declined.
 */
export const NEST_ACCEPT_MARK = 'Testlauf annehmen';

/**
 * 5737: an open Nest invitation from a partner device (connection.nest-invite)
 * → declined, as „Ablehnen" will: the decline goes back to the owner, who
 * withdraws the place. 5739: one marked {@link NEST_ACCEPT_MARK}
 * (connection.nest-invite-accept) → accepted, as „Annehmen" does; the taken
 * place leaves this device's own Nest list again at once — the owner removes
 * it right after, and a next month's test place at the same address could not
 * enter the list beside it. Test devices get Nest invitations only from those
 * scenarios; a person's would never come from a partner role.
 */
const nestAccepting = new Set<string>();
async function answerNestInvites(): Promise<void> {
  if (!cardsReady()) await whenCards();
  const open = openNestInvites();
  if (!open.length) return;
  const ids = await partnerIds();
  for (const inv of open) {
    if (!ids.has(inv.ownerDeviceId)) continue;
    if (String(inv.ownerName) !== NEST_ACCEPT_MARK) { answerNestInvite(inv.id, 'declined'); continue; }
    if (nestAccepting.has(inv.id)) continue;
    nestAccepting.add(inv.id);
    try {
      if (await acceptNestInvite(inv.id) !== 'taken') continue;
      const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
      const t = getNestByteTransport();
      t.setEndpoints(t.getStoredEndpoints().filter((e) => e.deviceId !== inv.deviceId));
    } finally {
      nestAccepting.delete(inv.id);
    }
  }
}

/** The shortest time between two passes over the partners' chats (3796). */
const ANSWER_PASS_MS = 1_000;

export function startPartnerHalf(): () => void {
  if (running) return () => {};
  running = true;
  takeOverNotes();
  const onRequests = () => { void acceptRequests(); };
  // 3796: at most one pass a second — every chat change started a pass of its
  // own, each reading every partner's whole conversation (safari-mac: ~200
  // changes in its start minute). A change inside the second gets one pass at
  // its end; a pass that waits on a send or a house join holds no other back.
  let lastPass = 0;
  let passTimer: ReturnType<typeof setTimeout> | null = null;
  const onChats = () => {
    if (passTimer) return;
    const wait = lastPass + ANSWER_PASS_MS - Date.now();
    const pass = () => { passTimer = null; lastPass = Date.now(); void answerTexts().catch(() => {}); };
    if (wait <= 0) pass(); else passTimer = setTimeout(pass, wait);
  };
  const onInvitations = () => { void answerInvitations(); };
  const onNestInvites = () => { void answerNestInvites().catch(() => {}); };
  // 3511: a joined test house arrived, or a partner's test house was closed.
  const onSpaces = () => { void reportArrivals(); void partnerIds().then(clearClosedTestHouses); };
  const onCall = (e: Event) => {
    const d = (e as CustomEvent<{ chatId?: string; roomId?: string }>).detail;
    if (d?.chatId) { try { answerCall(d.chatId, d.roomId); } catch { noteCall(`Anruf von ${short(d.chatId)}: App nicht bereit`, Date.now(), d.chatId); } }
  };
  window.addEventListener(TEST_INCOMING_CALL_EVENT, onCall);
  window.addEventListener(CONTACT_REQUESTS_EVENT, onRequests);
  window.addEventListener(CHATS_CHANGED_EVENT, onChats);
  window.addEventListener(INVITATIONS_EVENT, onInvitations);
  window.addEventListener(NEST_INVITES_EVENT, onNestInvites);
  window.addEventListener(PENDING_SHARES_EVENT, onInvitations);
  window.addEventListener(SPACES_CHANGED_EVENT, onSpaces);
  const tick = setInterval(() => { onRequests(); onChats(); onInvitations(); onNestInvites(); onSpaces(); void leaveStrayChat().catch(() => {}); }, 30_000);
  let clock: CallClock = { since: null, turn: callTurn };
  const callTick = setInterval(() => {
    const o = { turn: callTurn, held: pausedByPerson || ownCall === 'calling' || servingGroup };
    try { clock = callGuardTick(getTestBridge().calls, clock, o); } catch { clock = { since: null, turn: o.turn }; }
  }, CALL_CHECK_MS);
  onRequests();
  onChats();
  onInvitations();
  onNestInvites();
  return () => {
    running = false;
    clearInterval(tick);
    clearInterval(callTick);
    if (passTimer) clearTimeout(passTimer);
    window.removeEventListener(CONTACT_REQUESTS_EVENT, onRequests);
    window.removeEventListener(CHATS_CHANGED_EVENT, onChats);
    window.removeEventListener(INVITATIONS_EVENT, onInvitations);
  window.removeEventListener(NEST_INVITES_EVENT, onNestInvites);
    window.removeEventListener(PENDING_SHARES_EVENT, onInvitations);
    window.removeEventListener(SPACES_CHANGED_EVENT, onSpaces);
    window.removeEventListener(TEST_INCOMING_CALL_EVENT, onCall);
  };
}
