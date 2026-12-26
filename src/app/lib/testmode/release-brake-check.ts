/**
 * 7099 — the server brakes releases (429, cards 2.5.8 and 4.26), run by
 * `family.release-brake` on elternteil: the real page „Familie & Kinder", the
 * real row under „Kontakte freigeben", only the server's answer to the release is
 * stood in for. Nothing is released and none of the five releases an hour is used.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import FamilyTab from '@/app/components/settings/FamilyTab';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const RETRY_AFTER_SEC = 700;
const MINUTES = 12;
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

export interface ReleaseBrakeRun {
  /** The child's page, „Einstellungen", „Kontakte freigeben" opened. */
  open(): Promise<void>;
  /** A tap on a contact not yet released: the list names the wait in minutes. */
  braked(): Promise<void>;
  done(): void;
}

export function releaseBrakeRun(childId: string, signal: AbortSignal): ReleaseBrakeRun {
  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:390px;height:844px;overflow:auto');
  const realFetch = window.fetch;
  let asked = 0;
  const standIn: typeof window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/child-settings/approve-contact')) return realFetch.call(window, input, init);
    asked++;
    return Promise.resolve(new Response(JSON.stringify({ error: 'rate_limit_category', retry_after: RETRY_AFTER_SEC }), {
      status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(RETRY_AFTER_SEC) },
    }));
  };
  const buttons = () => [...probe.host.querySelectorAll<HTMLButtonElement>('button')];
  const header = () => buttons().find((b) => b.hasAttribute('aria-expanded') && (b.textContent ?? '').includes(t('settings.childReleaseTitle')));
  // The label of a row that releases, whoever the contact and the child are.
  const [before, between, after] = t('settings.childReleaseGrantAria', { contact: '\u0001', name: '\u0001' }).split('\u0001');
  const grantRow = () => buttons().find((b) => {
    const label = b.getAttribute('aria-label') ?? '';
    return !b.disabled && label.startsWith(before) && label.endsWith(after) && label.includes(between) && !!b.querySelector('.text-accent');
  });
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    signal.removeEventListener('abort', done);
    if (window.fetch === standIn) window.fetch = realFetch;
    probe.done();
  };
  signal.addEventListener('abort', done, { once: true });

  return {
    done,
    async open() {
      const no = () => {};
      flushSync(() => probe.root.render(createElement(FamilyTab, { onBack: no, t: i18n.t.bind(i18n) as never, onOpenProfile: no, onOpenQRCode: no, onOpenSettings: no, initialChildId: childId })));
      (await until('der Reiter „Einstellungen" des Kindes', signal, () =>
        [...probe.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => (el.textContent ?? '').trim() === t('common.settings')))).click();
      const head = await until('die Karte „Kontakte freigeben"', signal, header);
      if (head.getAttribute('aria-expanded') !== 'true') head.click();
      await until('ein Kontakt zum Freigeben', signal, grantRow);
    },
    async braked() {
      window.fetch = standIn;
      const row = grantRow();
      if (!row) throw new Error('die Zeile zum Freigeben ist weg');
      row.click();
      const said = await until('eine Meldung nach der gebremsten Freigabe', signal, () =>
        [...probe.host.querySelectorAll<HTMLElement>('[role="alert"]')].map((el) => (el.textContent ?? '').trim()).find(Boolean));
      if (!asked) throw new Error(`die Freigabe ging nicht an den Server, gemeldet wird „${said}"`);
      const want = t('contactDetail.insertAtChildRateLimited', { count: MINUTES });
      if (!said.includes(want)) throw new Error(`nach der Bremse (429) steht „${said}" statt „${want}"`);
      // The answer stands in the row that was tapped, not above a long list.
      const own = document.getElementById(row.getAttribute('aria-describedby') ?? '');
      if (!own?.textContent?.includes(want) || !row.parentElement?.contains(own)) throw new Error('die Meldung steht nicht in der Zeile des angetippten Kontakts');
    },
  };
}
