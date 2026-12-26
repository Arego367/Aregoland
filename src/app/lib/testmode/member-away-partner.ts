/**
 * 6525f (card 6.73, P185) — the founder's half of `house.member-away`: runs
 * inside the partner half (partner-half.ts) on the Testhaus' founder device.
 *
 *   `[Testlauf] house.member-away <nonce>` from a member of this device's
 *   standing Testhaus → this side waits until its own round is free and holds
 *   it, says `[Testlauf-Spur] <nonce>f frei` (the member steps away on it),
 *   then — with the member away — makes the task „Prüf-Fenster putzen <nonce>"
 *   for another member with the comment „Prüf-Kommentar <nonce>", the way
 *   the house screen makes them (`addRoomTask` + `fanOutRoomTaskUpsert`,
 *   `addRoomTaskComment` + the comment send), and hands both to the house's
 *   node; then it steps off the server itself (away.ts) for
 *   {@link MEMBER_AWAY_FOUNDER_MS}. Back, it removes the probe task again (for
 *   the members and the node, as „Löschen" does) and answers with the
 *   receipt `<nonce>`; anything that went wrong is said as
 *   `[Testlauf-Spur] <nonce> <why>`.
 *
 * Timing (from the moment this side says „frei"): the member is away from 0
 * to {@link MEMBER_AWAY_MEMBER_MS}; the task is made after
 * {@link MEMBER_AWAY_GONE_MS}; this device is away from
 * {@link MEMBER_AWAY_FOUNDER_AT_MS} for {@link MEMBER_AWAY_FOUNDER_MS} — the
 * member, back, asks for the house while no founder device is there, so the
 * server hands the ask to the house's node.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { isSpaceDead } from '@/app/lib/space-death';
import { loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { addRoomTask, addRoomTaskComment, fanOutRoomTaskUpsert, loadRoomMemberIds, removeRoomTask } from '@/app/lib/room-tasks';
import { handRoomTaskToNodes } from '@/app/lib/node-room-tasks';

export const MEMBER_AWAY_SCENARIO = 'house.member-away';
/** How long the founder waits for its own round to end before it takes the order. */
export const MEMBER_AWAY_FREE_WAIT_MS = 4 * 60_000;
/** After „frei": the member is away this long. */
export const MEMBER_AWAY_MEMBER_MS = 40_000;
/** After „frei": the founder makes the task once the member is gone. */
export const MEMBER_AWAY_GONE_MS = 8_000;
/** After „frei": the founder steps away at this moment … */
export const MEMBER_AWAY_FOUNDER_AT_MS = 25_000;
/** … for this long. */
export const MEMBER_AWAY_FOUNDER_MS = 70_000;

/** The nonce of the founder's „frei" (its own trail, so the final answer stays apart). */
export function memberAwayReadyNonce(nonce: string): string {
  return `${nonce}f`;
}

/** The probe task's title — never one a person writes. */
export function memberAwayTitle(nonce: string): string {
  return `Prüf-Fenster putzen ${nonce}`;
}

/** The probe comment's text. */
export function memberAwayComment(nonce: string): string {
  return `Prüf-Kommentar ${nonce}`;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

/** This device's standing Testhaus (as catalog.ts `standingTesthaus`). */
function ownTesthaus(founderId: string): Space | null {
  const all = loadSpaces().filter((s) => s.founderId === founderId && s.name === 'Testhaus' && !isSpaceDead(s.id));
  return all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0] ?? null;
}

/** As the house screen's „Löschen": the task goes here, for the members and for the node. */
function removeProbeTask(spaceId: string, taskId: string): void {
  removeRoomTask(spaceId, taskId);
  const msg = { _t: 'room_task_remove', spaceId, taskId, removedAt: new Date().toISOString() };
  window.dispatchEvent(new CustomEvent('aregoland-send-room-task-remove', { detail: { msg, recipientDeviceIds: loadRoomMemberIds(spaceId) } }));
}

/** `house.member-away` from `peer`: the founder's side, as described above. */
export async function memberAwayFounder(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say('dieses Gerät gründet kein Testhaus');
  if (!sp.members.some((m) => memberHasDevice(m, peer))) return say('der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  if (!awaySwitchInstalled()) return say('dieses Gerät kann nicht vom Server gehen (kein Test-App-Bündel)');
  const me = hausIdentity(sp.id)?.deviceId ?? identity.deviceId;
  const peerRow = sp.members.find((m) => memberHasDevice(m, peer));
  const assignee = sp.members.map((m) => m.deviceId)
    .find((id) => id && id !== me && id !== sp.founderId && id !== peerRow?.deviceId) ?? peerRow?.deviceId ?? peer;

  const giveUp = Date.now() + MEMBER_AWAY_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(`das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  // Nothing of this device's own round runs while it is away.
  holdForHouseCall(Date.now() + MEMBER_AWAY_FOUNDER_AT_MS + MEMBER_AWAY_FOUNDER_MS + 60_000);
  let taskId: string | null = null;
  const errors: string[] = [];
  try {
    await sendText(peer, trailText(memberAwayReadyNonce(nonce), 'frei'));
    const readyAt = Date.now();
    await pause(readyAt + MEMBER_AWAY_GONE_MS - Date.now());
    const task = addRoomTask(sp.id, {
      title: memberAwayTitle(nonce), assignedTo: [assignee], proofRequired: false, proofVisibility: 'requester_and_assignee',
      tags: [], createdBy: me, public: true, visibleToAll: true,
    });
    taskId = task.id;
    fanOutRoomTaskUpsert(sp.id, task);
    // The node's own answer is not awaited by the house screen; here it is, so a task the node never got is named.
    if (!(await handRoomTaskToNodes(sp.id, { op: 'upsert', task }))) errors.push('die Aufgabe ging an keinen Knoten des Hauses');
    const comment = addRoomTaskComment(sp.id, { roomTaskId: task.id, authorId: me, text: memberAwayComment(nonce) });
    window.dispatchEvent(new CustomEvent('aregoland-send-room-task-comment', {
      detail: { msg: { _t: 'room_task_comment', spaceId: sp.id, comment }, recipientDeviceIds: loadRoomMemberIds(sp.id) },
    }));
    if (!(await handRoomTaskToNodes(sp.id, { op: 'comment', comment }))) errors.push('der Kommentar ging an keinen Knoten des Hauses');
    if (Date.now() > readyAt + MEMBER_AWAY_FOUNDER_AT_MS) errors.push(`Aufgabe und Kommentar brauchten länger als ${MEMBER_AWAY_FOUNDER_AT_MS / 1000} s`);
    await pause(readyAt + MEMBER_AWAY_FOUNDER_AT_MS - Date.now());
    stepAway(MEMBER_AWAY_FOUNDER_MS, peer);
    await pause(MEMBER_AWAY_FOUNDER_MS);
    comeBack();
  } catch (err) {
    comeBack();
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    if (taskId) {
      try { removeProbeTask(sp.id, taskId); } catch { errors.push('die Prüf-Aufgabe ließ sich nicht wieder löschen'); }
    }
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (errors.length ? say(errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
