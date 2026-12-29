/**
 * 6660 — search, own lists and „Alle aus … freigeben" under „Kontakte freigeben"
 * (card 2 2.5.8), run by `family.release-list` and `family.release-all`: the real
 * page „Familie & Kinder" of a linked child. Contacts and their sorting travel to
 * the person's other devices, so none is made: the page reads made-up ones within
 * one synchronous turn each, in which the person's own come back before anything
 * else runs. What a run does in between is looked at in the next turn.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import FamilyTab from '@/app/components/settings/FamilyTab';
import { PEOPLE_SEARCH_FROM } from '@/app/components/PeoplePart';
import { CONTACTS_KEY, loadContacts, type StoredContact } from '@/app/auth/contacts';
import { CATEGORIES_AT_KEY, CATEGORIES_KEY } from '@/app/lib/contact-categories';
import { loadCallGrants, loadHeldContactRevokes, notifyContactRevoked, removeCallGrant } from '@/app/lib/contact-grants';
import { DEFAULT_TAB_ID, TABS_KEY, emptyFilter } from '@/app/lib/menschen-tabs';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRY_AFTER_SEC = 700;
const MINUTES = 12;
const LIST = { id: 'user-testlauf-6660', label: 'Testlauf Liste' };
const KEYS = [CONTACTS_KEY, CATEGORIES_KEY, CATEGORIES_AT_KEY, TABS_KEY] as const;
const quoted = (names: string[]) => names.map((n) => `„${n}"`).join(', ') || 'niemand';

interface Made { id: string; name: string; jwk: JsonWebKey }

export interface ReleaseListRun {
  /** From nine rows on: a name narrows, no hit says so, clearing brings all back in their order. */
  search(): Promise<void>;
  /** The pill shows only its people and the button; a search on top narrows and takes the button away. */
  list(): Promise<void>;
  /** One release fails and the run goes on; the next meets the brake and ends it; the rest is untouched. */
  braked(): Promise<void>;
  /** Really released at the child: the first two; the third meets a made-up brake. */
  released(): Promise<void>;
  /** The brake over: the button releases the rest and is gone, no row has moved. */
  rest(): Promise<void>;
  /** Every release taken back, and the child said so. */
  gone(): Promise<void>;
  end(): Promise<void>;
}

/** `real`: people with accounts of their own, for releases that really go to the child. */
export async function releaseListRun(childId: string, real: boolean, signal: AbortSignal): Promise<ReleaseListRun> {
  const people: Made[] = await Promise.all(Array.from({ length: PEOPLE_SEARCH_FROM + 1 }, async (_, i) => {
    const acc = await freshAccount();
    return { id: acc.id, jwk: acc.jwk, name: `Testlauf ${String.fromCharCode(65 + i)}${i}` };
  }));
  // Not the first ones: the list has to pick, not merely cut off.
  const inList = [people[2], people[5], people[7]];
  const stand: Record<(typeof KEYS)[number], string> = {
    [CONTACTS_KEY]: JSON.stringify(people.map((p): StoredContact => ({ deviceId: p.id, displayName: p.name, publicKeyJwk: p.jwk, addedAt: new Date().toISOString() }))),
    [CATEGORIES_KEY]: JSON.stringify(Object.fromEntries(inList.map((p) => [p.id, ['friends', LIST.id]]))),
    [CATEGORIES_AT_KEY]: '{}',
    [TABS_KEY]: JSON.stringify([
      { id: DEFAULT_TAB_ID, label: '', isDefault: true, filter: emptyFilter(), sortMode: 'activity' },
      { ...LIST, isDefault: false, filter: emptyFilter(), sortMode: 'az' },
      // Nobody is in it: no pill.
      { id: `${LIST.id}-leer`, label: 'Testlauf leer', isDefault: false, filter: emptyFilter(), sortMode: 'az' },
    ]),
  };

  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto');
  const no = () => {};
  const draw = () => flushSync(() => probe.root.render(createElement(FamilyTab, {
    onBack: () => {}, t: i18n.t.bind(i18n) as never, onOpenProfile: no, onOpenQRCode: no, onOpenSettings: no, initialChildId: childId,
  })));

  /** One synchronous turn with the made-up people. */
  const turn = <T,>(act: () => T): T => {
    const own = KEYS.map((k) => readLocal(k));
    try {
      if (!KEYS.every((k) => writeLocal(k, stand[k]))) throw new Error('der Speicher dieses Geräts ist voll — nicht geprüft');
      draw();
      return act();
    } finally {
      KEYS.forEach((k, i) => { const v = own[i]; if (v === null) dropLocal(k); else writeLocal(k, v); });
    }
  };
  const until = async (what: string, ok: () => boolean, ms = 30_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
      signal.throwIfAborted();
      if (ok()) return;
    }
    if (!ok()) throw new Error(`${what} kommt nicht`);
  };

  const buttons = () => [...probe.host.querySelectorAll<HTMLButtonElement>('button')];
  const header = () => buttons().find((b) => b.hasAttribute('aria-expanded') && (b.textContent ?? '').includes(t('settings.childReleaseTitle')));
  const row = (p: Made) => buttons().find((b) => (b.getAttribute('aria-label') ?? '').includes(p.name) && !!b.querySelector('p'));
  const shown = () => buttons().flatMap((b) => { const p = people.find((x) => row(x) === b); return p ? [p.name] : []; });
  const isReleased = (p: Made) => (row(p)?.textContent ?? '').includes(t('settings.childReleasedHint'));
  const errorAt = (p: Made) => { const id = row(p)?.getAttribute('aria-describedby'); return id ? (document.getElementById(id)?.textContent ?? '').trim() : ''; };
  const pills = () => [...probe.host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => b.closest('[role="radiogroup"]')?.getAttribute('aria-label') === t('settings.menschenPage.tabsRow'));
  const allButton = () => buttons().find((b) => (b.textContent ?? '').trim() === t('settings.childReleaseAll', { list: LIST.label }));
  const field = () => [...probe.host.querySelectorAll('input')].find((i) => i.getAttribute('aria-label') === t('day.peopleSearch'));
  const type = (text: string) => {
    const el = field();
    if (!el) throw new Error(`bei ${people.length} Kontakten fehlt „${t('day.peopleSearch')}"`);
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const same = (want: Made[], when: string) => {
    const seen = shown();
    if (seen.join('\n') !== want.map((p) => p.name).join('\n')) throw new Error(`${when} stehen ${quoted(seen)}; erwartet ${quoted(want.map((p) => p.name))}`);
  };
  const choose = () => {
    const pill = pills().find((b) => (b.textContent ?? '').trim() === LIST.label);
    if (!pill) throw new Error('die eigene Liste mit drei Kontakten hat keine Auswahl');
    flushSync(() => pill.click());
  };

  let opened = false;
  const open = async () => {
    if (opened) return;
    // Between two turns the page shows the person's own people; with none the list would go and open anew.
    if (!loadContacts().some((c) => !!c.publicKeyJwk && c.deviceId !== childId)) throw new Error('dieses Gerät hat keinen eigenen Kontakt — nicht geprüft');
    draw();
    let tab: HTMLElement | undefined;
    await until('der Reiter „Einstellungen" des Kindes', () => !!(tab = [...probe.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => (el.textContent ?? '').trim() === t('common.settings'))));
    tab!.click();
    await until('die Karte „Kontakte freigeben"', () => !!header());
    turn(() => flushSync(() => header()!.click()));
    opened = true;
  };

  // The server's answer to a release, stood in for by the call's number; `null` = the real one.
  const realFetch = window.fetch;
  let asked: string[] = [];
  let answer: (n: number) => number | null = () => null;
  const standIn: typeof window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/child-settings/approve-contact')) return realFetch.call(window, input, init);
    asked.push((JSON.parse(String(init?.body)) as { contact_device_id: string }).contact_device_id);
    const status = answer(asked.length);
    if (status === null) return realFetch.call(window, input, init);
    return Promise.resolve(new Response(JSON.stringify({ error: 'rate_limit_category', retry_after: RETRY_AFTER_SEC }), { status, headers: { 'content-type': 'application/json' } }));
  };
  /** A tap on the button, until the run is over: the choice of the list can be used again. */
  const pressAll = async (answers: (n: number) => number | null) => {
    asked = [];
    answer = answers;
    window.fetch = standIn;
    try {
      const locked = turn(() => {
        const b = allButton();
        if (!b) throw new Error('der Knopf „Alle aus … freigeben" fehlt');
        if (b.disabled) throw new Error('der Knopf „Alle aus … freigeben" ist gesperrt');
        flushSync(() => b.click());
        return pills().every((x) => x.disabled) && shown().length > 0 && people.every((p) => row(p)?.disabled !== false);
      });
      if (!locked) throw new Error('während des Freigebens lassen sich Zeilen oder Listen noch antippen');
      await until('das Ende des Freigebens', () => turn(() => pills().length > 0 && pills().every((b) => !b.disabled)), 60_000);
    } finally {
      if (window.fetch === standIn) window.fetch = realFetch;
    }
  };
  const mustAsk = (want: Made[]) => {
    const names = asked.map((id) => people.find((p) => p.id === id)?.name ?? id);
    if (names.join('\n') !== want.map((p) => p.name).join('\n')) throw new Error(`freigegeben werden sollte ${quoted(want.map((p) => p.name))}, an den Server ging ${quoted(names)}`);
  };
  /** The one who met the brake reads the minutes, whoever comes after reads nothing, all can be used. */
  const stopped = (at: Made, after: Made[]) => turn(() => {
    same(inList, 'nach der Bremse');
    const want = t('contactDetail.insertAtChildRateLimited', { count: MINUTES });
    if (!errorAt(at).includes(want)) throw new Error(`bei „${at.name}" steht „${errorAt(at)}" statt „${want}"`);
    for (const p of after) if (errorAt(p) || isReleased(p)) throw new Error(`„${p.name}" kam nach der Bremse und ist nicht unberührt`);
    if (!allButton() || allButton()!.disabled) throw new Error('nach der Bremse fehlt der Knopf für die übrigen oder er ist gesperrt');
    const stuck = inList.filter((p) => row(p)!.disabled);
    if (stuck.length) throw new Error(`nach der Bremse bleibt gesperrt: ${quoted(stuck.map((p) => p.name))}`);
  });

  const takeBack = async () => {
    const ids = loadCallGrants().filter((g) => g.childId === childId && people.some((p) => p.id === g.contactId)).map((g) => g.contactId);
    for (const id of ids) removeCallGrant(childId, id);
    if (ids.length) await notifyContactRevoked(ids.map((contactId) => ({ childId, contactId })));
  };

  return {
    async search() {
      await open();
      turn(() => {
        same(people, 'nach dem Öffnen');
        type(`  ${people[4].name.toLocaleUpperCase()} `);
        same([people[4]], 'nach der Suche');
        type('Testlauf gibt es nicht');
        same([], 'nach einer Suche ohne Treffer');
        const none = t('day.peopleSearchNone', { query: 'Testlauf gibt es nicht' });
        if (!(probe.host.textContent ?? '').includes(none)) throw new Error(`ohne Treffer fehlt „${none}"`);
        type('');
        same(people, 'nach dem Leeren der Suche');
      });
    },
    async list() {
      await open();
      turn(() => {
        const labels = pills().map((b) => (b.textContent ?? '').trim());
        const want = [t('spaces.filterAll'), LIST.label];
        if (labels.join('\n') !== want.join('\n')) throw new Error(`zur Wahl stehen ${quoted(labels)} statt ${quoted(want)}`);
        if (pills()[0].getAttribute('aria-checked') !== 'true') throw new Error('am Anfang ist nicht „Alle" gewählt');
        if (allButton()) throw new Error('der Knopf „Alle aus … freigeben" steht schon ohne gewählte Liste da');
        choose();
        same(inList, 'in der gewählten Liste');
        if (!allButton()) throw new Error('in der gewählten Liste fehlt der Knopf „Alle aus … freigeben"');
        type(inList[1].name);
        same([inList[1]], 'nach der Suche in der Liste');
        if (allButton()) throw new Error('der Knopf „Alle aus … freigeben" steht während der Suche da');
        type('');
        if (!allButton()) throw new Error('nach dem Leeren der Suche kommt der Knopf nicht wieder');
      });
    },
    async braked() {
      await pressAll((n) => (n === 1 ? 500 : 429));
      mustAsk([inList[0], inList[1]]);
      stopped(inList[1], [inList[2]]);
      turn(() => {
        const want = t('settings.childReleaseFailed');
        if (!errorAt(inList[0]).includes(want)) throw new Error(`bei „${inList[0].name}" steht „${errorAt(inList[0])}" statt „${want}"`);
      });
    },
    async released() {
      if (!real) throw new Error('nur mit eigenen Konten');
      await open();
      turn(choose);
      await pressAll((n) => (n === 3 ? 429 : null));
      mustAsk(inList);
      stopped(inList[2], []);
      turn(() => {
        const missing = [inList[0], inList[1]].filter((p) => !isReleased(p));
        if (missing.length) throw new Error(`nicht als freigegeben steht da: ${missing.map((p) => `„${p.name}" (${errorAt(p) || 'ohne Meldung'})`).join(', ')}`);
      });
    },
    async rest() {
      await pressAll(() => null);
      mustAsk([inList[2]]);
      turn(() => {
        same(inList, 'nach dem Freigeben');
        if (!isReleased(inList[2])) throw new Error(`„${inList[2].name}" steht nicht als freigegeben da (${errorAt(inList[2]) || 'ohne Meldung'})`);
        if (allButton()) throw new Error('alle sind freigegeben, der Knopf steht noch da');
      });
    },
    async gone() {
      await takeBack();
      const held = () => loadHeldContactRevokes([childId]).filter((h) => people.some((p) => p.id === h.contactId)).length;
      await until('die Bestätigung des Kindes für alle Rücknahmen', () => held() === 0, 90_000);
    },
    async end() {
      if (window.fetch === standIn) window.fetch = realFetch;
      probe.done();
      await takeBack();
    },
  };
}
