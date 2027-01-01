/**
 * 7240 (card 2.3.13) — the wishes for Aregoland, played through by one test
 * device (scenario `connection.public-wishes`): it writes as a person and
 * releases, answers, lays and shows designs as Aras, which the DEV server allows a test
 * role (`isTestRole`, signaling-server/public-wishes.js). Everything it lays
 * carries „Testlauf" and goes in {@link PublicWishesRun.clear}.
 */
import { createElement } from 'react';
import { getSessionToken } from '@/app/auth/session-token';
import { serverHttpBase } from '@/app/lib/server-base';
import {
  fetchWish, fetchWishes, listedWordIn, markWishSeen, newWishRequest, pickDesign, sendWishText, setWishOnScreen, voteWish, wishPicture, type WishAnswer,
} from '@/app/lib/public-wishes';
import type { PublicWishDetail } from '@/app/lib/public-wishes-types';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const PHONE = 'position:fixed;left:-10000px;top:0;width:360px;height:640px;visibility:hidden';
const SCREEN_WAIT_MS = 10_000;

/** One door of Aras', with this device's session. */
async function aras<T = { id?: string }>(name: string, body: unknown): Promise<T> {
  const res = await fetch(`${serverHttpBase()}/admin/public-wishes/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': getSessionToken() ?? '' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
  return (await res.json()) as T;
}

/** Every wish as Aras sees it, with the designs he has not shown. */
async function arasList(): Promise<{ id: string; designs: { id: string }[] }[]> {
  const res = await fetch(`${serverHttpBase()}/admin/public-wishes`, { headers: { 'x-session-token': getSessionToken() ?? '' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`list: HTTP ${res.status}`);
  return ((await res.json()) as { wishes: { id: string; designs: { id: string }[] }[] }).wishes;
}

function got<T>(what: string, a: WishAnswer<T>): T {
  if (!a.ok) throw new Error(`${what}: ${a.error}`);
  return a.value;
}

const need = (that: unknown, said: string): void => { if (!that) throw new Error(said); };

/** Why this device cannot play it, or null. */
export async function closedHere(): Promise<string | null> {
  const res = await fetch(`${serverHttpBase()}/admin/public-wishes`, { headers: { 'x-session-token': getSessionToken() ?? '' }, signal: AbortSignal.timeout(20_000) });
  if (res.status === 401 || res.status === 403 || res.status === 503) return 'only a test role on the dev server plays Aras here';
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = await fetchWishes();
  if (!list.ok) return list.error === 'closed' ? 'the wishes are closed on this server' : null;
  return list.value.may_write ? null : 'this device is not confirmed with EUDI';
}

/** A picture of its own colour, as JPEG in base64. */
function picture(colour: string): string {
  const c = document.createElement('canvas');
  c.width = 90; c.height = 120;
  const x = c.getContext('2d')!;
  x.fillStyle = colour;
  x.fillRect(0, 0, 90, 120);
  return c.toDataURL('image/jpeg', 0.8).split(',')[1];
}

export interface PublicWishesRun {
  write(): Promise<void>;
  release(): Promise<void>;
  talk(): Promise<void>;
  pick(): Promise<void>;
  screen(signal: AbortSignal): Promise<void>;
  clear(): Promise<void>;
}

export function publicWishesRun(): PublicWishesRun {
  // Letters only, and none of a real word.
  const mark = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'bcdfghjklm'[b % 10]).join('');
  const word = `xq${mark}`;
  const title = `Testlauf ${mark}`;
  let wish = '';
  let wordId = '';

  const open = async (id: string): Promise<PublicWishDetail> => got('Wunsch lesen', await fetchWish(id)).wish;
  /** What a visitor of aregoland.de/wishes gets. */
  const everybodySees = async (id: string): Promise<boolean> => {
    const res = await fetch(`${serverHttpBase()}/public-wishes/public`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`public: HTTP ${res.status}`);
    return ((await res.json()) as { wishes: { id: string }[] }).wishes.some((w) => w.id === id);
  };

  return {
    async write() {
      wordId = (await aras<{ entry: { id: string } }>('words/add', { word, reason: 'swear', language: 'de', meaning: '' })).entry.id;
      const list = got('Liste', await fetchWishes());
      const spaced = `Ein ${word.toUpperCase().split('').join('.')} hier`;
      need(listedWordIn(spaced, list.words)?.reason === 'swear', 'die App findet das Wort der Liste beim Tippen nicht');
      need(!listedWordIn(title, list.words), 'die App hält einen erlaubten Titel auf');
      const refused = await sendWishText({ kind: 'wish', title: spaced, text: '', pictures: [] }, newWishRequest());
      need(!refused.ok && refused.word?.reason === 'swear', `der Server nimmt das Wort der Liste an (${refused.ok ? 'ok' : refused.error})`);
      const request = newWishRequest();
      const text = { kind: 'wish' as const, title, text: 'Zeile 1\nZeile 2', pictures: [picture('teal')] };
      wish = got('Wunsch senden', await sendWishText(text, request)).id;
      need(got('noch einmal senden', await sendWishText(text, request)).id === wish, 'zweimal gesendet steht der Wunsch zweimal da');
      const w = await open(wish);
      need(w.own && !w.released && w.text === text.text, 'der eigene Wunsch steht nicht so da, wie er geschrieben wurde');
      need(w.pictures?.length === 1 && (await wishPicture(w.pictures[0])), 'das eigene Bild kommt nicht');
      need(!(await everybodySees(wish)), 'der Wunsch ist ohne Freigabe öffentlich');
      const outside = await fetch(`${serverHttpBase()}/public-wishes/picture/${w.pictures![0]}`, { signal: AbortSignal.timeout(20_000) });
      need(outside.status === 404, `das Bild ist ohne Freigabe öffentlich (HTTP ${outside.status})`);
    },
    async release() {
      setWishOnScreen(wish); // its notice would lie over the next scenario
      await aras('release', { id: wish });
      need(await everybodySees(wish), 'der freigegebene Wunsch ist nicht öffentlich');
      need((await open(wish)).fresh, 'nach der Freigabe steht nichts Neues da');
      await markWishSeen(wish);
      need(!(await open(wish)).fresh, 'geöffnet bleibt das Neue stehen');
    },
    async talk() {
      const say = async (text: string, to?: string) => got('Kommentar', await sendWishText({ kind: 'comment', wish, text, ...(to ? { to } : {}) }, newWishRequest())).id;
      const comment = await say('Kommentar');
      const reply = await say('Antwort', comment);
      const second = await say('Antwort auf die Antwort', reply);
      const point = got('Unterpunkt', await sendWishText({ kind: 'point', wish, text: 'Unterpunkt' }, newWishRequest())).id;
      got('Stimme', await voteWish(wish, 'ja'));
      got('Stimme', await voteWish(wish, 'nein'));
      got('Stimme', await voteWish(point, 'egal'));
      await aras('answer', { id: wish, state: 'geplant', text: 'Unsere Antwort' });
      let w = await open(wish);
      const under = (id: string) => w.comment_list.find((c) => c.id === id)?.to;
      need(under(comment) === null && under(reply) === comment && under(second) === comment, 'eine Antwort steht nicht in ihrem Gespräch');
      need(w.votes?.ja === 0 && w.votes.nein === 1 && w.mine === 'nein', 'die geänderte Stimme zählt falsch');
      need(w.point_list[0]?.votes.egal === 1, 'die Stimme am Unterpunkt fehlt');
      need(w.state === 'geplant' && w.answer === 'Unsere Antwort' && w.bell, 'unsere Antwort oder die Benachrichtigung fehlt');
      got('Stimme', await voteWish(wish, null));
      await aras('delete', { id: comment });
      w = await open(wish);
      need(w.votes?.nein === 0 && w.comment_list.length === 0, 'zurückgenommene Stimme oder gelöschtes Gespräch steht noch da');
      await markWishSeen(wish);
    },
    async pick() {
      await aras('designs', { id: wish, designs: ['navy', 'maroon'].map((c) => ({ name: c, picture: picture(c) })) });
      const laid = (await arasList()).find((w) => w.id === wish)?.designs ?? [];
      need(laid.length === 2, `${laid.length} Entwürfe statt 2`);
      need(!(await open(wish)).designs, 'der Entwurf ist zu sehen, bevor er gezeigt wurde');
      const early = await fetch(`${serverHttpBase()}/public-wishes/picture/${laid[0].id}`, { headers: { 'x-session-token': getSessionToken() ?? '' }, signal: AbortSignal.timeout(20_000) });
      need(early.status === 404, `das Bild des Entwurfs kommt, bevor er gezeigt wurde (HTTP ${early.status})`);
      need(!(await pickDesign(wish, laid[0].id)).ok, 'ein nicht gezeigter Entwurf lässt sich aussuchen');
      await aras('designs-show', { id: wish });
      got('Stimme', await voteWish(wish, 'ja'));
      const chosen = async (id: string | null) => {
        const w = got('Aussuchen', await pickDesign(wish, id)).wish;
        need((w.picked ?? null) === id && (w.designs ?? []).every((d) => d.votes === (d.id === id ? 1 : 0)), 'die Auswahl zählt falsch');
        need(w.mine === 'ja' && w.votes?.ja === 1, 'das Aussuchen ändert die Stimme zum Wunsch');
      };
      await chosen(laid[0].id);
      await chosen(null);
      await chosen(laid[1].id);
      await aras('build', { id: wish, design: laid[1].id });
      need((await open(wish)).built === laid[1].id, 'der Entwurf, der gebaut wird, ist nicht markiert');
      need(!(await pickDesign(wish, laid[0].id)).ok, 'es lässt sich noch aussuchen, obwohl schon gebaut wird');
    },
    async screen(signal) {
      const { default: PublicWishesTab } = await import('@/app/components/PublicWishesTab');
      const nothing = () => {};
      const { host, root, done } = probeRoot(signal, PHONE);
      const until = async <T,>(what: string, look: () => T | null | undefined | false): Promise<T> => {
        for (const end = performance.now() + SCREEN_WAIT_MS; ;) {
          signal.throwIfAborted();
          const hit = look();
          if (hit) return hit;
          if (performance.now() > end) throw new Error(`${what} fehlt auf dem Bildschirm`);
          await new Promise((r) => setTimeout(r, 100));
        }
      };
      const card = (text: string) => [...host.querySelectorAll<HTMLElement>('article')].find((a) => a.textContent?.includes(text));
      try {
        root.render(createElement(PublicWishesTab, { onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing }));
        (await until('der Wunsch', () => [...host.querySelectorAll<HTMLElement>('article > button')].find((b) => b.textContent?.includes(title)))).click();
        await until('der Entwurf am Wunsch', () => [...host.querySelectorAll<HTMLElement>('section')].find((s) => s.textContent?.includes('maroon')));
        const answer = await until('unsere Antwort', () => [...host.querySelectorAll('section')].find((s) => s.textContent?.includes('Unsere Antwort')));
        need(answer.querySelector('h4'), 'unsere Antwort steht ohne Überschrift da');
        await until('das Bild', () => host.querySelector<HTMLImageElement>('article img')?.naturalWidth);
        await until('das Feld zum Schreiben', () => host.querySelector('textarea'));
      } finally { done(); }
    },
    async clear() {
      if (wish) await aras('delete', { id: wish }).catch(nothingToDo);
      if (wordId) await aras('words/delete', { id: wordId }).catch(nothingToDo);
      setWishOnScreen(null);
    },
  };
}

const nothingToDo = () => {};
