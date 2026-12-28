/**
 * 6660 — a contact link asks before it connects (cards 4.33, 4.17), run by
 * `connection.contact-link`: the links belong to accounts made for this run,
 * this device opens them with the app's own dialog. The owner's answer is what
 * the app sends for „Annehmen": a signed pairing over the real server.
 * Everything made here is taken away again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { UserIdentity } from '@/app/auth/identity';
import { loadContacts, removeContact } from '@/app/auth/contacts';
import { deriveRoomId, encodePayload, type ContactSharePayload } from '@/app/auth/share';
import { removePersistedChat } from '@/app/lib/chats';
import { getContactOutboxForTarget, removeContactOutbox } from '@/app/lib/contact-outbox';
import { observePairingPosts } from '@/app/lib/contact-pairing';
import { encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { LEARNED_IDENTITY_KEYS_KEY } from '@/app/lib/learned-identity-keys';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName } from '@/app/lib/shareable-name';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { brakeWaiter, freshAccount, keepOnline, postJson, signAs, type VirtualAccount, type KeptLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

const NAME = wireName('Testlauf Link');
const WAIT_MS = 20_000;
/** A request that found nobody goes again every 30 s in the first 5 min (`contact-request-resend.ts`). */
const RESEND_WAIT_MS = 110_000;
/**
 * 6682ai: somebody whose app was ended opens it from the notice a while after
 * the tap; the request must stand there within a minute, however long the
 * others were tried before. The two numbers tell the schedules apart: one that
 * thins out at once (30 s, 1 min, 2 min, each ± 20 %) sends by 108 s and then
 * not before 168 s — nothing in between, where this step waits.
 */
const AWAY_MS = 112_000;
const BACK_WAIT_MS = 50_000;
/**
 * 7022: how much longer a request is waited for while the server's last answer
 * to it was the brake (429, one pot for all test devices behind one address):
 * the window above holds one or two posts, and the app's next comes 24-36 s later.
 */
const BRAKE_WAIT_MS = 100_000;

export interface ContactLinkRun {
  sent(): Promise<void>;
  accept(): Promise<void>;
  known(): Promise<void>;
  offline(): Promise<void>;
  end(): void;
}

export async function contactLinkRun(me: UserIdentity, manager: P2PManager, server: VirtualServer, signal: AbortSignal): Promise<ContactLinkRun> {
  const { ContactLinkDialog } = await import('@/app/components/ContactLinkDialog');
  const [owner, away] = await Promise.all([freshAccount(), freshAccount()]);
  const pastBrake = brakeWaiter(signal, 60_000);
  const lines: KeptLine[] = [];
  let closeDialog: (() => void) | null = null;
  /** What the server answered to this device's own requests to the two. */
  const answers: { to: string; at: number; status: number }[] = [];
  const unobserve = observePairingPosts(({ kind, targetDeviceId, status }) => {
    if (kind === 'contact-request') answers.push({ to: targetDeviceId, at: Date.now(), status });
  });

  const until = async (ok: () => boolean, ms = WAIT_MS) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return ok();
  };
  const contact = (acc: VirtualAccount) => loadContacts().find((c) => c.deviceId === acc.id);

  /** The owner's app comes online; true once this device's request stands there. */
  const listen = async (acc: VirtualAccount) => {
    let asked = false;
    lines.push(await keepOnline(server, acc, (f) => {
      if (f.type === 'contact_request' && atob(String(f.payload)).includes(me.deviceId)) asked = true;
    }));
    return () => asked;
  };

  /**
   * This device's request reached `acc` within `ms`. Only a brake seen on a post
   * made in that time gives more; a red names every post since the tap.
   */
  const reached = async (acc: VirtualAccount, asked: () => boolean, ms: number, missing: string) => {
    const from = Date.now();
    const line = lines.at(-1);
    const lostBefore = line?.lost ?? 0;
    const braked = () => answers.filter((a) => a.to === acc.id && a.at >= from).at(-1)?.status === 429;
    if (await until(asked, ms)) return;
    for (const stop = Date.now() + BRAKE_WAIT_MS; braked() && Date.now() < stop && !signal.aborted;) {
      // A resend the server took is given its moment on the person's line.
      if (await until(() => asked() || !braked(), stop - Date.now()) && await until(asked, 5_000)) return;
    }
    // 7157: the person's line died meanwhile and was opened anew; the app's timed resend is due to arrive there.
    if ((line?.lost ?? 0) > lostBefore && await until(asked, BRAKE_WAIT_MS)) return;
    if (signal.aborted) throw new Error('aborted');
    if (braked()) throw new Error('der Server bremst Kontakt-Anfragen von dieser Adresse (429, alle Geräte dahinter zusammen, 60 pro Minute) — nicht geprüft');
    const said = answers.filter((a) => a.to === acc.id).map((a) => `${Math.round((a.at - from) / 1000)} s: ${a.status || 'ohne Antwort'}`).join(', ') || 'nichts gesendet';
    const open = line?.ws.readyState === WebSocket.OPEN;
    throw new Error(`${missing} (Anfragen, gezählt ab dem Warten: ${said}; Leitung der Person ${open ? 'offen' : 'zu'}, ${(line?.lost ?? 0) - lostBefore}× tot)`);
  };

  /** Opens a fresh link of `acc`, taps „Kontakt hinzufügen", gives back the title the dialog then shows. */
  const open = async (acc: VirtualAccount): Promise<string> => {
    const payload: ContactSharePayload = {
      v: 1, deviceId: acc.id, displayName: NAME, publicKeyJwk: acc.jwk, exp: Date.now() + 600_000, n: crypto.randomUUID(),
    };
    const { root, done } = probeRoot(signal);
    closeDialog = () => { closeDialog = null; done(); };
    try {
      flushSync(() => root.render(createElement(ContactLinkDialog, { payload, onClose: () => {}, onAdded: () => {} })));
      const dialog = () => document.querySelector('[role="alertdialog"]');
      const find = (key: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === i18n.t(key));
      if (!await until(() => !!find('people.addContact'), 5_000)) throw new Error('der Dialog zum Kontakt-Link zeigt kein „Kontakt hinzufügen"');
      find('people.addContact')!.click();
      if (!await until(() => !!find('common.done'))) throw new Error(`nach dem Tippen kommt keine Bestätigung, der Dialog zeigt „${dialog()?.textContent ?? ''}"`);
      return dialog()?.querySelector('h1,h2,h3')?.textContent?.trim() ?? '';
    } finally {
      closeDialog?.();
    }
  };
  const mustAsk = async (acc: VirtualAccount) => {
    const title = await open(acc);
    if (title !== i18n.t('contactRequest.sentToast')) throw new Error(`der Dialog sagt „${title}" statt „${i18n.t('contactRequest.sentToast')}"`);
    if (contact(acc)) throw new Error('die Person steht schon vor ihrem Ja in den Kontakten');
  };

  /** What „Annehmen" sends: a pairing back. */
  const sayYes = async (acc: VirtualAccount) => {
    const r = await pastBrake(() => postJson(server, `/sym-pairing/${encodeURIComponent(me.deviceId)}`, async () => {
      const timestamp = Date.now();
      return {
        payload: encodePayload({ v: 1, deviceId: acc.id, displayName: '', publicKeyJwk: acc.jwk, exp: timestamp + 600_000, n: crypto.randomUUID() }),
        sealed: await encryptStringForRecipient(me.deviceId, me.publicKeyJwk, JSON.stringify({ displayName: NAME })),
        signature: await signAs(acc, `sym-pairing|${acc.id}|${me.deviceId}|${timestamp}`),
        timestamp,
      };
    }), (a) => a.status === 429);
    if (r.status !== 202) throw new Error(`/sym-pairing antwortete ${r.status} (${String(r.json?.error ?? '')})`);
    if (!await until(() => !!contact(acc))) throw new Error('nach dem Ja steht die Person nicht in den Kontakten');
  };

  let ownerAsked: () => boolean = () => false;
  return {
    async sent() {
      ownerAsked = await listen(owner);
      await mustAsk(owner);
      await reached(owner, ownerAsked, RESEND_WAIT_MS, 'die Anfrage kam bei der Person nicht an');
      if (contact(owner)) throw new Error('die Person steht ohne ihr Ja in den Kontakten');
    },
    accept: () => sayYes(owner),
    async known() {
      const title = await open(owner);
      if (title !== i18n.t('addContact.contactAdded')) throw new Error(`bei einem Kontakt sagt der Dialog „${title}"`);
      if (!contact(owner)) throw new Error('der Kontakt ist nach seinem zweiten Link aus der Liste verschwunden');
    },
    async offline() {
      // The owner is a contact by now: the request `known` sent once more would share the
      // minute's four posts with this one and move its times.
      // 7022: its answer may come after this and queue it anew, so it is dropped all along.
      const dropOwners = () => {
        for (const { kind } of getContactOutboxForTarget(owner.id)) removeContactOutbox(kind, owner.id);
        return false;
      };
      dropOwners();
      await mustAsk(away);
      await until(dropOwners, AWAY_MS);
      if (signal.aborted) throw new Error('aborted');
      const asked = await listen(away);
      await reached(away, asked, BACK_WAIT_MS, `die Anfrage an eine Person, die ${AWAY_MS / 1000} s offline war, kam nicht binnen ${BACK_WAIT_MS / 1000} s nach ihrer Rückkehr an`);
      if (contact(away)) throw new Error('die Person steht ohne ihr Ja in den Kontakten');
      await sayYes(away);
    },
    end() {
      unobserve();
      closeDialog?.();
      for (const l of lines) l.close();
      const ids = [owner.id, away.id];
      for (const id of ids) {
        if (loadContacts().some((c) => c.deviceId === id)) removeContact(id);
        clearTombstone('contact', id);
        removeContactOutbox('contact-request', id);
        removeContactOutbox('sym-pairing', id);
        removePersistedChat(id);
        manager.disconnect(deriveRoomId(me.deviceId, id));
      }
      forgetAsked(ids);
      const learned = readLocal(LEARNED_IDENTITY_KEYS_KEY);
      if (learned) {
        const kept = Object.entries(JSON.parse(learned) as Record<string, unknown>).filter(([id]) => !ids.includes(id));
        writeLocal(LEARNED_IDENTITY_KEYS_KEY, JSON.stringify(Object.fromEntries(kept)));
      }
    },
  };
}
