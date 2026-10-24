/**
 * The scenarios between test devices (3461g): who the partners are, sending
 * the test texts, waiting for the partner's answer. Every test text has one
 * form, `[Testlauf] <scenario> <nonce>`, answered by the partner's device
 * with `[Testlauf-Quittung] <nonce>` (partner-half.ts) — no content of a
 * person, only the proof that it arrived.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { fetchPartners, type Partner } from '@/app/lib/testmode/roles-api';
import { heldRole } from '@/app/lib/testmode/test-mode-state';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { loadContacts } from '@/app/auth/contacts';
import { getSigningKey } from '@/app/auth/identity';
import { deriveRoomId } from '@/app/auth/share';
import { CHATS_CHANGED_EVENT, loadHistory } from '@/app/lib/chats';
import { fanOutFile, fanOutText } from '@/app/lib/message-fanout';

export { TEST_PREFIX, RECEIPT_PREFIX, newNonce, testText, readTestText, receiptText, testFileName, readTestFileName } from '@/app/lib/testmode/test-text';
import { newNonce, receiptText, TEST_PNG_B64 } from '@/app/lib/testmode/test-text';

let partnerCache: { at: number; list: Partner[] } | null = null;

/** The other roles' accounts, at most 5 minutes old. */
export async function partners(now = Date.now()): Promise<Partner[]> {
  if (partnerCache && now - partnerCache.at < 5 * 60_000) return partnerCache.list;
  const list = await fetchPartners();
  if (!list) throw new Error('die Partner-Liste des Testservers ist nicht zu holen');
  partnerCache = { at: now, list };
  return list;
}

/**
 * 3481: is `deviceId` another role's account? Only while this device holds a
 * role. A partner is no stranger: its contact request passes the own „Anfragen
 * erlauben" switch, which is off from 12 by default (2952jn) and would drop it.
 */
export async function isPartnerDevice(deviceId: string): Promise<boolean> {
  if (!heldRole()) return false;
  try { return (await partners()).some((p) => p.deviceId === deviceId); } catch { return false; }
}

export function isContact(deviceId: string): boolean {
  return loadContacts().some((c) => c.deviceId === deviceId);
}

/** The first partner that is already a contact — the one a scenario talks to. */
export async function partnerContact(): Promise<Partner> {
  // 3522bs: never a script role — its browser is off between device checks.
  const p = (await partners()).find((x) => isContact(x.deviceId) && !isScriptRole(x.role));
  if (!p) throw new Error('kein Partner-Gerät ist Kontakt (erst „Kontakte“ unter Verbindung)');
  return p;
}

export function historyWith(peerId: string): ReturnType<typeof loadHistory> {
  const { identity } = getTestBridge();
  return loadHistory(deriveRoomId(identity.deviceId, peerId));
}

export async function sendText(peerId: string, text: string): Promise<void> {
  const { manager, identity } = getTestBridge();
  const msgId = `testlauf-${Date.now()}-${newNonce()}`;
  await fanOutText(manager, identity.deviceId, peerId, text, msgId, {
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signingKey: getSigningKey(identity),
  });
}

/**
 * Sends the 1×1 test picture under `fileName` (3461bl) — as base64, the way
 * the camera sends a small picture. 3716: a Blob without `mediaId` cannot be
 * parked, so a picture sent before the line stood (right after a page start)
 * was dropped instead of resent, and the scenario waited for a receipt that
 * could never come.
 */
export async function sendTestPicture(peerId: string, fileName: string): Promise<void> {
  const { manager, identity } = getTestBridge();
  const msgId = `testlauf-${Date.now()}-${newNonce()}`;
  await fanOutFile(manager, identity.deviceId, peerId, TEST_PNG_B64, fileName, 'image/png', msgId, {
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signingKey: getSigningKey(identity),
  });
}

/** Waits until `test()` holds — checked at once, on each of `events` and every 2 s. */
export function waitFor(test: () => boolean, events: string[], timeoutMs: number, signal: AbortSignal, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (test()) return resolve();
    const check = () => { if (test()) done(null); };
    const tick = setInterval(check, 2000);
    const timer = setTimeout(() => done(new Error(`${what} (${Math.round(timeoutMs / 1000)} s gewartet)`)), timeoutMs);
    const onAbort = () => done(new Error('abgebrochen'));
    function done(err: Error | null) {
      clearInterval(tick);
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, check);
      signal.removeEventListener('abort', onAbort);
      if (err) reject(err); else resolve();
    }
    for (const e of events) window.addEventListener(e, check);
    signal.addEventListener('abort', onAbort);
  });
}

/** Has the partner answered `nonce`? */
export function hasReceipt(peerId: string, nonce: string): boolean {
  const want = receiptText(nonce);
  return historyWith(peerId).some((m) => m.sender === 'them' && m.text.trim() === want);
}

export const CHAT_EVENTS = [CHATS_CHANGED_EVENT];
