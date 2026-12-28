/**
 * 6660 — the order under „Kontakte freigeben" (card 2 2.5.8), run by
 * `family.release-order`: the real page „Familie & Kinder" of a linked child.
 * Releases travel to the person's other devices, so none is made: the page
 * reads made-up ones within one synchronous turn each, in which the person's
 * own come back before anything else runs. Not released are the device's own
 * contacts.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import FamilyTab from '@/app/components/settings/FamilyTab';
import { GRANTS_KEY, loadCallGrants, type CallGrant } from '@/app/lib/contact-grants';
import { loadContacts } from '@/app/auth/contacts';
import { resolveSenderDisplayName } from '@/app/lib/app-helpers';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const REFUSED = 'Testlauf abgelehnt';
const ACCEPTED = 'Testlauf angenommen';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, signal: AbortSignal, get: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + 15_000; Date.now() < end; await wait(100)) {
    signal.throwIfAborted();
    const got = get();
    if (got) return got;
  }
  const last = get();
  if (last) return last;
  throw new Error(`${what} kommt nicht`);
}

export interface ReleaseOrderRun {
  /** Opened: refused, accepted, then everybody not released. */
  sorted(): Promise<void>;
  /** The list open: a contact becomes released, no row moves. */
  stays(): Promise<void>;
  /** Closed and opened: that contact, not answered yet, stands above the accepted one. */
  again(): Promise<void>;
  done(): void;
}

export function releaseOrderRun(childId: string, signal: AbortSignal): ReleaseOrderRun {
  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto');
  const no = () => {};
  const draw = () => flushSync(() => probe.root.render(createElement(FamilyTab, {
    onBack: () => {}, t: i18n.t.bind(i18n) as never, onOpenProfile: no, onOpenQRCode: no, onOpenSettings: no, initialChildId: childId,
  })));
  const header = () => [...probe.host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((b) => (b.textContent ?? '').includes(t('settings.childReleaseTitle')));
  const isOpen = () => header()?.getAttribute('aria-expanded') === 'true';
  // The names in a row's label, whoever the child is.
  const patterns = ['settings.childReleaseRevokeAria', 'settings.childReleaseGrantAria'].map((k) => t(k, { contact: '\u0001', name: '\u0002' }));
  const nameIn = (label: string) => {
    for (const p of patterns) {
      const [before, rest] = p.split('\u0001');
      const [between, after] = rest.split('\u0002');
      if (label.startsWith(before) && label.endsWith(after) && label.includes(between, before.length)) return label.slice(before.length, label.lastIndexOf(between, label.length - after.length - 1));
    }
    return null;
  };
  const rows = () => [...probe.host.querySelectorAll('button[aria-label]')].map((b) => nameIn(b.getAttribute('aria-label') ?? '')).filter((n): n is string => n !== null);

  const grant = (contactId: string, contactDisplayName: string, answer: CallGrant['answer']): CallGrant =>
    ({ childId, contactId, contactDisplayName, issuedAt: Date.now(), answer, ...(answer === 'waiting' ? { askedAt: Date.now() } : {}) });
  // The accepted one is stored first: today's order alone would put it on top.
  const made = [grant('fffffffffffffffffffffff1', ACCEPTED, 'accepted'), grant('fffffffffffffffffffffff2', REFUSED, 'off')];
  let later: { id: string; name: string } | null = null;

  /** One synchronous turn with the made-up releases; what the page shows in it. */
  const withGrants = (grants: CallGrant[], act: () => void): string[] => {
    const own = readLocal(GRANTS_KEY);
    let seen: string[] = [];
    try {
      if (!writeLocal(GRANTS_KEY, JSON.stringify(grants))) throw new Error('der Speicher dieses Geräts ist voll — nicht geprüft');
      act();
      seen = rows();
    } finally {
      if (own === null) dropLocal(GRANTS_KEY);
      else writeLocal(GRANTS_KEY, own);
    }
    if (readLocal(GRANTS_KEY) !== own) throw new Error('die eigenen Freigaben dieses Geräts stehen nicht wieder wie vorher');
    return seen;
  };
  const tapHeader = () => {
    const head = header();
    if (!head) throw new Error('die Karte „Kontakte freigeben" ist weg');
    flushSync(() => head.click());
  };
  const list = (names: string[]) => names.map((n) => `„${n}"`).join(', ');

  return {
    done: () => probe.done(),
    async sorted() {
      const released = new Set(loadCallGrants().map((g) => g.contactId));
      const own = loadContacts().filter((c) => !!c.publicKeyJwk && c.deviceId !== childId && !released.has(c.deviceId));
      if (!own.length) throw new Error('dieses Gerät hat keinen Kontakt, der noch nicht freigegeben ist — nicht geprüft');
      // The last one: moving it to the top would show most.
      const last = own[own.length - 1];
      later = { id: last.deviceId, name: resolveSenderDisplayName(last.deviceId) };
      draw();
      (await until('der Reiter „Einstellungen" des Kindes', signal, () =>
        [...probe.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => (el.textContent ?? '').trim() === t('common.settings')))).click();
      await until('die Karte „Kontakte freigeben"', signal, header);
      if (isOpen()) throw new Error('die Karte „Kontakte freigeben" steht schon offen');
      const seen = withGrants(made, tapHeader);
      if (seen[0] !== REFUSED || seen[1] !== ACCEPTED || seen.length < 3) throw new Error(`nach dem Öffnen stehen oben ${list(seen.slice(0, 3))}; erwartet zuerst „${REFUSED}", dann „${ACCEPTED}", dann die nicht freigegebenen`);
    },
    async stays() {
      const before = withGrants(made, draw);
      const after = withGrants([...made, grant(later!.id, later!.name, 'waiting')], draw);
      if (before.join('\n') !== after.join('\n')) throw new Error(`nach dem Freigeben von „${later!.name}" stehen die Zeilen anders: ${list(after)} statt ${list(before)}`);
    },
    async again() {
      tapHeader();
      await until('die geschlossene Karte', signal, () => !isOpen() && rows().length === 0);
      const seen = withGrants([...made, grant(later!.id, later!.name, 'waiting')], tapHeader);
      const top = seen.slice(0, 2);
      if (!top.includes(REFUSED) || !top.includes(later!.name) || seen[2] !== ACCEPTED) throw new Error(`nach dem erneuten Öffnen stehen oben ${list(seen.slice(0, 3))}; erwartet „${REFUSED}" und „${later!.name}", danach „${ACCEPTED}"`);
    },
  };
}
