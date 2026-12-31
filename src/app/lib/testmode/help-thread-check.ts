/**
 * 7237 (card 2.3.9) — a request's thread on the real page, run by
 * `connection.help-thread`. Three made-up requests stand in this device's own
 * list for the run; the answers take the app's real way (fetch, store, confirm)
 * with a stand-in for the server's `/support/answers`, so nothing goes out and
 * a real answer that waits stays on the server for the next fetch. `clear`
 * takes the requests out again and puts back what they pushed off the list.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { getSessionToken } from '@/app/auth/session-token';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { reportsLoaded, reportsReady } from '@/app/lib/reports-core';
import {
  SUPPORT_TICKETS_EVENT, TICKETS_KEY, fetchSupportAnswers, loadSupportTickets, recordSupportTicket, type SupportTicket,
} from '@/app/lib/support-tickets';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const OFF_SCREEN = 'position:fixed;left:-10000px;top:0;width:390px;height:844px;visibility:hidden';
const WAIT_MS = 10_000;

export interface HelpThreadRun {
  waiting(): Promise<void>;
  person(): Promise<void>;
  agent(): Promise<void>;
  closed(): Promise<void>;
  clear(): void;
}

const newTicket = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
const stored = (): SupportTicket[] => JSON.parse(readLocal(TICKETS_KEY) ?? '[]') as SupportTicket[];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

export async function helpThreadRun(signal: AbortSignal): Promise<HelpThreadRun> {
  await Promise.race([reportsReady(), new Promise((r) => setTimeout(r, 30_000))]);
  if (!reportsLoaded()) throw new Error('der Support-Teil des Kerns ist nach 30 s nicht geladen');
  if (!getSessionToken()) throw new Error('das Gerät ist nicht angemeldet');
  const { default: SupportThreadTab } = await import('@/app/components/SupportThreadTab');
  const t = (key: string) => i18n.t(key) as string;
  const nothing = () => {};

  const before = stored();
  const mine = { person: newTicket(), agent: newTicket(), closed: newTicket() };
  const ids = new Set(Object.values(mine));
  let reply: Record<string, unknown> = {};
  let confirmed: string[] = [];

  const realFetch = window.fetch;
  const standIn: typeof window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (/\/support\/answers\/ack$/.test(url)) {
      confirmed.push(...(JSON.parse(String(init?.body)) as { tickets: string[] }).tickets);
      return json({ ok: true });
    }
    if (/\/support\/answers$/.test(url)) {
      const body = { answers: [], closed: [], ...reply };
      reply = {};
      return json(body);
    }
    return realFetch.call(window, input, init);
  };

  const { host, root, done } = probeRoot(signal, OFF_SCREEN);
  let cleared = false;
  const clear = () => {
    if (cleared) return;
    cleared = true;
    signal.removeEventListener('abort', clear);
    if (window.fetch === standIn) window.fetch = realFetch;
    done();
    const now = stored().filter((x) => !ids.has(x.ticket));
    const kept = new Set(now.map((x) => x.ticket));
    writeLocal(TICKETS_KEY, JSON.stringify([...before.filter((x) => !kept.has(x.ticket)), ...now]));
    window.dispatchEvent(new CustomEvent(SUPPORT_TICKETS_EVENT));
  };
  signal.addEventListener('abort', clear, { once: true });

  const until = async (what: string, there: () => boolean): Promise<void> => {
    for (const end = performance.now() + WAIT_MS; !there();) {
      signal.throwIfAborted();
      if (performance.now() > end) throw new Error(`${what} (auf der Seite: ${(host.textContent ?? '').slice(0, 200)})`);
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const open = (ticket: string) => flushSync(() => root.render(createElement(SupportThreadTab, {
    key: ticket, ticket, onBack: nothing, onNewRequest: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
  })));
  const button = (key: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === t(key));
  /** The badge is a line of its own: exactly this word, not a sentence that holds it. */
  const says = (key: string) => [...host.querySelectorAll('span')].some((s) => s.textContent?.trim() === t(key));
  /** What stands over an answer. */
  const heading = (text: string) => [...host.querySelectorAll('p')].find((p) => p.textContent === text)?.previousElementSibling?.textContent ?? null;
  const row = (ticket: string) => loadSupportTickets().find((x) => x.ticket === ticket);

  /** The server's reply comes in the way every answer does; a fetch already under way may not carry it. */
  const comesIn = async (ticket: string, body: Record<string, unknown>) => {
    confirmed = [];
    reply = body;
    for (let i = 0; i < 3 && !confirmed.includes(ticket); i++) await fetchSupportAnswers();
    if (!confirmed.includes(ticket)) throw new Error('das Gerät bestätigt dem Server nicht, dass es die Antwort hat');
  };
  const answer = (ticket: string, text: string, by: 'person' | null) => ({
    answers: [{ ticket, text, video: null, section: null, answered_at: Date.now(), by }],
  });

  try {
    window.fetch = standIn;
    for (const [name, ticket] of Object.entries(mine)) recordSupportTicket(ticket, `Testlauf ${name}`);
  } catch (e) { clear(); throw e; }

  return {
    async waiting() {
      open(mine.person);
      await until('das Anliegen wartet nicht', () => says('help.requestBadgeWaiting'));
      if (!button('help.requestClose')) throw new Error('„Anliegen schließen“ fehlt');
    },
    async person() {
      // 7296: a person's answer has no length limit; it stands there whole (the server once refused over 2000).
      const text = `Testlauf: Antwort eines Menschen. ${'Ein langer Satz über Größe und Maß. '.repeat(150)}Ende.`;
      open(mine.person);
      await comesIn(mine.person, answer(mine.person, text, 'person'));
      await until('die Antwort steht nicht da', () => heading(text) !== null);
      if (heading(text) !== t('help.supportWindowPersonName')) throw new Error(`über der Antwort eines Menschen steht „${heading(text)}“`);
      await until('das Anliegen ist nicht beantwortet', () => says('help.requestBadgeAnswered'));
      await until('die gezeigte Antwort bleibt ungelesen', () => !row(mine.person)?.unread);
      const yes = button('help.requestHelpedYes');
      if (!yes) throw new Error('„Ja, erledigt“ fehlt');
      yes.click();
      await until('nach „Ja, erledigt“ ist das Anliegen nicht erledigt', () => says('help.requestBadgeDone'));
    },
    async agent() {
      const text = 'Testlauf: Antwort der Support-KI';
      open(mine.agent);
      await comesIn(mine.agent, answer(mine.agent, text, null));
      await until('die Antwort steht nicht da', () => heading(text) !== null);
      if (heading(text) !== t('help.supportWindowAgentName')) throw new Error(`über der Antwort der Support-KI steht „${heading(text)}“`);
    },
    async closed() {
      open(mine.closed);
      await until('das Anliegen wartet nicht', () => says('help.requestBadgeWaiting'));
      await comesIn(mine.closed, { closed: [{ ticket: mine.closed, closed_at: Date.now() }] });
      await until('das ohne Antwort beendete Anliegen ist nicht erledigt', () => says('help.requestBadgeDone'));
      if (button('help.requestClose')) throw new Error('„Anliegen schließen“ steht noch da');
      if (row(mine.closed)?.unread) throw new Error('ein Ende ohne Antwort meldet sich als neue Antwort');
    },
    clear,
  };
}
