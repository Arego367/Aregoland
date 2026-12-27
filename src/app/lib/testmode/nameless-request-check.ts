/**
 * 6958 (cards 4.28, 4.9, 4.17) — a contact request without a name, run by
 * `connection.nameless-request`. The senders are made up for the run and their
 * requests are laid into this device's own store; everything is taken away
 * again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { loadIdentity } from '@/app/auth/identity';
import { loadContacts, removeContact } from '@/app/auth/contacts';
import { deriveRoomId, ownAskedName } from '@/app/auth/share';
import { resolveKnownContactRequestName } from '@/app/lib/app-helpers';
import type { AppToastInfo } from '@/app/lib/app-toast';
import { removePersistedChat } from '@/app/lib/chats';
import { claimContactAddedNotice, showContactAddedNotice } from '@/app/lib/contact-added-notice';
import { removeContactOutbox } from '@/app/lib/contact-outbox';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { addContactRequest, getContactRequest, removeContactRequest } from '@/app/lib/contact-requests';
import { askInbox } from '@/app/lib/core/parent-inbox-core';
import { clearTombstone } from '@/app/lib/device-sync-tombstones';
import { buildMenschenEntries } from '@/app/lib/menschen';
import { decideNotif } from '@/app/lib/notif-gate';
import { NO_NAME } from '@/app/lib/shareable-name';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { forgetAsked } from '@/app/lib/testmode/group-contact-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

const AL = ['AL-TESTLAUF-1', 'AL-TESTLAUF-2'] as const;
const WAIT_MS = 25_000;

export interface NamelessRequestRun {
  /** A sent name goes first, then the AL-ID; what is no AL-ID never becomes a name. */
  order(): void;
  /** Two requests without a name read differently in Menschen; one without both reads „Unbekannt". */
  row(): void;
  /** The dialog's title and sentence say the AL-ID, and it stands there once as a line of its own. */
  dialog(): Promise<void>;
  /** „… ist jetzt dein Kontakt" begins with the AL-ID. */
  notice(): void;
  /** Why `notice` cannot be read here, or null. */
  noNotice(): string | null;
  /** What a locked child's device sends carries the AL-ID, and the guardian's card reads it. */
  guardian(): void;
  /** Only a nickname set: that is what goes along; a first name goes before it. */
  nickname(): void;
  /** After „Annehmen" the contact's row says the AL-ID. */
  accept(): Promise<void>;
  end(): void;
}

export async function namelessRequestRun(signal: AbortSignal): Promise<NamelessRequestRun> {
  const senders = await Promise.all([freshAccount(), freshAccount(), freshAccount()]);
  const [first, second, bare] = senders;
  const same = (is: string | null | undefined, want: string | null, what: string) => {
    if (is !== want) throw new Error(`${what}: „${is ?? ''}" statt „${want ?? ''}"`);
  };
  const rowName = (id: string) => buildMenschenEntries().find((e) => e.id === id)?.name;

  senders.forEach((s, i) => addContactRequest({
    deviceId: s.id, displayName: NO_NAME, publicKeyJwk: s.jwk, receivedAt: Date.now(), ...(AL[i] ? { alId: AL[i] } : {}),
  }));

  return {
    order() {
      const name = (displayName: string, alId?: string) => resolveKnownContactRequestName({ deviceId: first.id, displayName, alId });
      same(name('Mara', AL[0]), 'Mara', 'mit Namen');
      same(name('', AL[0]), AL[0], 'ohne Namen');
      same(name(first.id, AL[0]), AL[0], 'mit der Geräte-Kennung als Namen');
      same(name('', 'kein <b>Name</b>'), null, 'mit etwas, das keine AL-ID ist');
      same(name('', first.id), null, 'mit der Geräte-Kennung als AL-ID');
      same(name(''), null, 'ohne beides');
    },
    row() {
      same(rowName(first.id), AL[0], 'erste Anfrage');
      same(rowName(second.id), AL[1], 'zweite Anfrage');
      same(rowName(bare.id), i18n.t('menschen.unknownLabel'), 'Anfrage ohne Namen und ohne AL-ID');
    },
    async dialog() {
      const { default: ContactRequestDialog } = await import('@/app/components/ContactRequestDialog');
      const { root, done } = probeRoot(signal);
      const none = () => {};
      try {
        flushSync(() => root.render(createElement(ContactRequestDialog, { request: getContactRequest(first.id) ?? null, onClose: none, onAccept: none, onReject: none, onBlock: none })));
        const sentence = i18n.t('contactRequest.body', { name: AL[0] });
        const box = () => [...document.querySelectorAll<HTMLElement>('[role="alertdialog"], [role="dialog"]')].find((d) => d.textContent?.includes(sentence));
        for (const stop = Date.now() + 5_000; !box() && Date.now() < stop && !signal.aborted;) await new Promise((r) => setTimeout(r, 50));
        const shown = box();
        if (!shown) throw new Error(`das Fenster sagt nicht „${sentence}"`);
        const lines = [...shown.querySelectorAll('*')].filter((el) => !el.children.length && el.textContent?.trim() === AL[0]).length;
        if (lines !== 1) throw new Error(`die AL-ID steht ${lines}-mal als eigene Zeile im Fenster statt einmal`);
      } finally {
        done();
      }
    },
    noNotice() {
      return decideNotif('contact', { senderDeviceId: second.id }).show ? null : 'notices about contacts are off or quiet now';
    },
    notice() {
      let said: AppToastInfo | null = null;
      if (!claimContactAddedNotice(second.id)) throw new Error('ein neuer Kontakt bekommt keine Meldung');
      showContactAddedNotice(second.id, '', (toast) => { said = toast; }, { systemNotification: false, alId: AL[1] });
      same((said as AppToastInfo | null)?.text as string | undefined, i18n.t('contactRequest.nowContactToast', { name: AL[1] }), 'Meldung');
    },
    guardian() {
      const forms = askInbox<{ stub: string; full: string }>(false, {
        q: 'stranger', req: JSON.stringify({ fromDeviceId: first.id, fromDisplayName: NO_NAME, fromAlId: AL[0], kind: 'connect' }),
      });
      if (forms.stub.includes(AL[0])) throw new Error('der offene Teil der Meldung trägt die AL-ID');
      const full = JSON.parse(forms.full) as { from_display_name?: string; from_al_id?: string };
      same(resolveKnownContactRequestName({ deviceId: first.id, displayName: full.from_display_name, alId: full.from_al_id }), AL[0], 'Karte beim Verwalter');
    },
    nickname() {
      const only = JSON.stringify({ nickname: 'Testlauf Spitz' });
      same(ownAskedName('', only), 'Testlauf Spitz', 'nur ein Spitzname');
      same(ownAskedName(first.id, only), 'Testlauf Spitz', 'Geräte-Kennung statt Name');
      same(ownAskedName('Mara', only), 'Mara', 'Vorname und Spitzname');
      same(ownAskedName('', null), '', 'gar kein Name');
    },
    async accept() {
      answerContactRequest(first.id, 'accept');
      const contact = () => loadContacts().find((c) => c.deviceId === first.id);
      for (const stop = Date.now() + WAIT_MS; !(contact() && !getContactRequest(first.id)) && Date.now() < stop && !signal.aborted;) await new Promise((r) => setTimeout(r, 200));
      if (!contact()) throw new Error('nach „Annehmen" steht die Person nicht in den Kontakten');
      same(rowName(first.id), AL[0], 'Zeile nach „Annehmen"');
    },
    end() {
      const me = loadIdentity();
      for (const { id } of senders) {
        removeContactRequest(id);
        if (loadContacts().some((c) => c.deviceId === id)) removeContact(id);
        clearTombstone('contact', id);
        removeContactOutbox('sym-pairing', id);
        removePersistedChat(id);
        if (me) { try { getTestBridge().manager.disconnect(deriveRoomId(me.deviceId, id)); } catch { /* no page behind the check */ } }
      }
      forgetAsked(senders.map((s) => s.id));
    },
  };
}
