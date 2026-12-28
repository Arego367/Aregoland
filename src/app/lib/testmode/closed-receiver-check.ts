/**
 * 7101 (card 4 4.36) — a request or recommendation sent while the receiver's
 * app is closed is there after opening, run by `connection.closed-receiver`.
 *
 * This device sends as a person does; the two receivers are accounts made for
 * the run, whose apps are closed at that moment. Then they open line by line, as
 * a member's app does: first a house room's line, which takes the pair room and
 * hears nothing of the inbox, then an inbox line nobody answers on (a frozen
 * phone), then the running app. The job may end at the last one only.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { removeContact, saveContact } from '@/app/auth/contacts';
import { deriveRoomId, encodePayload } from '@/app/auth/share';
import { removePersistedChat } from '@/app/lib/chats';
import { getContactOutboxForTarget, removeContactOutbox, type ContactOutboxItem } from '@/app/lib/contact-outbox';
import { observePairingPosts, sendContactRequest, sendContactShare } from '@/app/lib/contact-pairing';
import { removeContactRequest } from '@/app/lib/contact-requests';
import { encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName } from '@/app/lib/shareable-name';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { brakeWaiter, freshAccount, goOnline, keepOnline, postJson, signAs, type VirtualAccount, type KeptLine, type VirtualLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Geschlossene App');
const WAIT_MS = 45_000;
/** The server waits 5 s for the app's answer; the job must outlast that. */
const UNANSWERED_MS = 7_000;
/** Time for a job to be ended wrongly: it went within a second. */
const QUIET_MS = 3_000;
const BRAKE_WAIT_MS = 120_000;

export interface ClosedReceiverRun {
  /** The app is closed, then only its house line stands: both jobs stay. */
  closed(): Promise<void>;
  /** The inbox line stands and nobody answers on it: both jobs stay. */
  frozen(): Promise<void>;
  /** The app runs: both arrive, and then both jobs end. */
  opened(): Promise<void>;
  /** This app itself confirms a request that arrives here. */
  answers(): Promise<void>;
  end(): void;
}

interface Receiver {
  acc: VirtualAccount;
  kind: ContactOutboxItem['kind'];
  frame: 'contact_request' | 'contact_share';
  name: string;
  lines: (VirtualLine | KeptLine)[];
  /** How often the frame came on the line open now. */
  got: number;
}

export async function closedReceiverRun(me: UserIdentity, manager: P2PManager, server: VirtualServer, signal: AbortSignal): Promise<ClosedReceiverRun> {
  const [asked, friend, third] = await Promise.all([freshAccount(), freshAccount(), freshAccount()]);
  const receivers: Receiver[] = [
    { acc: asked, kind: 'contact-request', frame: 'contact_request', name: 'die Anfrage', lines: [], got: 0 },
    { acc: friend, kind: 'contact-share', frame: 'contact_share', name: 'die Empfehlung', lines: [], got: 0 },
  ];
  const statuses = new Map<string, number>();
  const unobserve = observePairingPosts(({ targetDeviceId, status }) => { statuses.set(targetDeviceId, status); });
  const roomOf = (acc: VirtualAccount) => deriveRoomId(me.deviceId, acc.id);

  const close = (r: Receiver) => { for (const l of r.lines.splice(0)) { if ('close' in l) l.close(); else l.ws.close(); } r.got = 0; };
  const end = () => {
    unobserve();
    for (const r of receivers) {
      close(r);
      removeContactRequest(r.acc.id);
      removeContact(r.acc.id);
      clearTombstone('contact', r.acc.id);
      for (const kind of ['contact-request', 'contact-share', 'sym-pairing'] as const) removeContactOutbox(kind, r.acc.id);
      removePersistedChat(r.acc.id);
      manager.disconnect(roomOf(r.acc));
    }
    forgetAsked(receivers.map((r) => r.acc.id));
  };
  const until = async (ok: () => boolean, ms: number) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };
  const waiting = (r: Receiver) => getContactOutboxForTarget(r.acc.id).some((i) => i.kind === r.kind);
  const mustWait = (when: string) => {
    const lost = receivers.filter((r) => !waiting(r)).map((r) => r.name);
    if (lost.length) throw new Error(`${when} ${lost.length > 1 ? 'werden' : 'wird'} ${lost.join(' und ')} nicht mehr gesendet, obwohl nichts ankam`);
  };
  /** Opens a line of the receiver's app; it also takes the pair room, which this device answers by sending again. */
  const open = async (r: Receiver, ear: 'inbox' | 'frozen' | 'side') => {
    if (ear === 'inbox') {
      r.lines.push(await keepOnline(server, r.acc, (f) => { if (f.type === r.frame) r.got++; }, { rooms: [roomOf(r.acc)] }));
      return;
    }
    const line = await goOnline(server, r.acc, undefined, ear);
    r.lines.push(line);
    line.ws.addEventListener('message', (ev) => {
      try { if (ear !== 'side' && (JSON.parse(String(ev.data)) as { type?: string }).type === r.frame) r.got++; } catch { /* no frame of ours */ }
    });
    line.ws.send(JSON.stringify({ type: 'join', roomId: roomOf(r.acc) }));
  };
  const arrived = async (when: string) => {
    const all = () => receivers.every((r) => r.got > 0);
    if (await until(all, WAIT_MS)) return;
    const braked = () => receivers.some((r) => !r.got && statuses.get(r.acc.id) === 429);
    if (braked() && await until(all, BRAKE_WAIT_MS)) return;
    // 7157: a running app's line died meanwhile and was opened anew; the timed resend is due to arrive there.
    if (receivers.some((r) => !r.got && r.lines.some((l) => 'lost' in l && l.lost > 0)) && await until(all, BRAKE_WAIT_MS)) return;
    if (signal.aborted) throw new Error('aborted');
    if (braked()) throw new Error('der Server bremst Kontakt-Anfragen von dieser Adresse (429, alle Geräte dahinter zusammen, 60 pro Minute) — nicht geprüft');
    const missing = receivers.filter((r) => !r.got).map((r) => r.name);
    throw new Error(`${when} ${missing.length > 1 ? 'kamen' : 'kam'} ${missing.join(' und ')} nicht an`);
  };

  return {
    end,
    async closed() {
      saveContact({ deviceId: friend.id, displayName: NAME, publicKeyJwk: friend.jwk, addedAt: new Date().toISOString() });
      // A housemate's 1:1 data opens this room as well, contact or not.
      for (const r of receivers) manager.connect(roomOf(r.acc));
      await sendContactRequest(me, asked.id, { recipientPublicKeyJwk: asked.jwk });
      await sendContactShare(me, friend.id, { deviceId: third.id, displayName: NAME, publicKeyJwk: third.jwk });
      mustWait('bei geschlossener App');
      await Promise.all(receivers.map((r) => open(r, 'side')));
      await new Promise((r) => setTimeout(r, QUIET_MS));
      mustWait('sobald die App des Empfängers startet, aber noch nicht zuhört,');
    },
    async frozen() {
      receivers.forEach(close);
      await Promise.all(receivers.map((r) => open(r, 'frozen')));
      await arrived('auf der offenen Leitung');
      await new Promise((r) => setTimeout(r, UNANSWERED_MS));
      mustWait('wenn die App des Empfängers eingefroren ist,');
    },
    async opened() {
      receivers.forEach(close);
      await Promise.all(receivers.map((r) => open(r, 'inbox')));
      await arrived('nach dem Öffnen der App');
      if (!await until(() => receivers.every((r) => !waiting(r)), 10_000)) throw new Error('nach der Ankunft gilt die Sendung hier weiter als offen');
    },
    async answers() {
      const r = await brakeWaiter(signal, 60_000)(() => postJson(server, `/contact-request/${encodeURIComponent(me.deviceId)}`, async () => {
        const timestamp = Date.now();
        return {
          payload: encodePayload({ v: 1, deviceId: friend.id, displayName: '', publicKeyJwk: friend.jwk, exp: timestamp + 600_000, n: crypto.randomUUID() }),
          sealed: await encryptStringForRecipient(me.deviceId, me.publicKeyJwk, JSON.stringify({ displayName: NAME })),
          signature: await signAs(friend, `contact-request|${friend.id}|${me.deviceId}|${timestamp}`),
          timestamp,
        };
      }), (a) => a.status === 429);
      // The person's own switch for requests is off: nothing reaches the app, nothing to confirm.
      if (r.status === 403 && r.json?.error === 'requests_disabled') return;
      if (r.status !== 202) throw new Error(`/contact-request antwortete ${r.status} (${String(r.json?.error ?? '')})`);
      if (r.json?.delivered !== true) throw new Error(`diese App bekam eine Anfrage und bestätigte sie nicht (der Server sagt ${String(r.json?.delivered)})`);
    },
  };
}
