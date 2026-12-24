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
import { removeContactOutbox } from '@/app/lib/contact-outbox';
import { encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { LEARNED_IDENTITY_KEYS_KEY } from '@/app/lib/learned-identity-keys';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import type { P2PManager } from '@/app/lib/p2p-manager';
import { wireName } from '@/app/lib/shareable-name';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { brakeWaiter, freshAccount, goOnline, postJson, signAs, type VirtualAccount, type VirtualLine, type VirtualServer } from '@/app/lib/testmode/virtual-accounts';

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
  const lines: VirtualLine[] = [];
  let closeDialog: (() => void) | null = null;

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
    const line = await goOnline(server, acc);
    lines.push(line);
    line.ws.addEventListener('message', (ev) => {
      try {
        const f = JSON.parse(String(ev.data)) as { type?: string; payload?: string };
        if (f.type === 'contact_request' && atob(String(f.payload)).includes(me.deviceId)) asked = true;
      } catch { /* no frame of ours */ }
    });
    return () => asked;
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
      if (!await until(ownerAsked, RESEND_WAIT_MS)) throw new Error('die Anfrage kam bei der Person nicht an');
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
      removeContactOutbox('contact-request', owner.id);
      removeContactOutbox('sym-pairing', owner.id);
      await mustAsk(away);
      await until(() => false, AWAY_MS);
      if (signal.aborted) throw new Error('aborted');
      const asked = await listen(away);
      if (!await until(asked, BACK_WAIT_MS)) throw new Error(`die Anfrage an eine Person, die ${AWAY_MS / 1000} s offline war, kam nicht binnen ${BACK_WAIT_MS / 1000} s nach ihrer Rückkehr an`);
      if (contact(away)) throw new Error('die Person steht ohne ihr Ja in den Kontakten');
      await sayYes(away);
    },
    end() {
      closeDialog?.();
      for (const l of lines) l.ws.close();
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
