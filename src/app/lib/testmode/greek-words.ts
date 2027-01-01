/**
 * 6785 — is every word of a surface from the language files? The surface is
 * drawn while the app speaks Greek: whatever then still stands in Latin
 * letters is a text written into the code. A text the Greek file lacks is no
 * finding — translations follow later (5530lb): for the time of the check it
 * stands in Greek letters. Read are the visible words and what a screen reader
 * or a tooltip says. The chosen language stays as set and comes back when the
 * check ends or is given up.
 */

import { flushSync } from 'react-dom';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import i18n, { languageLoadFailed } from '@/i18n/i18n';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/** Its letters are not ours: a German word cannot hide in it. */
const LANGUAGE = 'el';

export interface GreekProbe {
  host: HTMLElement;
  root: Root;
  draw(node: ReactNode): HTMLElement;
}

const LATIN = 'abcdefghijklmnopqrstuvwxyz';
const GREEK = [...'αβγδεζηθικλμνξοπρστυφχψωϊϋ'];
/** What stays when a text is put into Greek letters: places for values, and tags. */
const PLACES = /\{\{[^}]*\}\}|\{\w+\}|%\d\$s|<[^>]*>/;

/** The text letter by letter in the other script, as long as before; `keep` and the places for values stay. */
function inGreekLetters(text: string, keep: readonly string[]): string {
  const stays = new RegExp([...keep.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), PLACES.source].join('|'), 'g');
  const turn = (part: string) => part.normalize('NFD').replace(/\p{Script=Latin}/gu, (c) => GREEK[LATIN.indexOf(c.toLowerCase())] ?? 'ς');
  let out = '';
  let at = 0;
  for (const m of text.matchAll(stays)) { out += turn(text.slice(at, m.index)) + m[0]; at = m.index + m[0].length; }
  return out + turn(text.slice(at));
}

function everyText(value: unknown, turn: (text: string) => string): unknown {
  if (typeof value === 'string') return turn(value);
  if (Array.isArray(value)) return value.map((v) => everyText(v, turn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, everyText(v, turn)]));
  return value;
}

/** Puts every text the build took from German (`testmode.filledFromSource`) into Greek letters; gives the way back. */
function coverUntranslated(keep: readonly string[]): () => void {
  const tree = i18n.getResourceBundle(LANGUAGE);
  const filled = (tree?.testmode as Record<string, unknown> | undefined)?.filledFromSource;
  if (!Array.isArray(filled)) throw new Error('die griechische Sprachdatei sagt nicht, was ihr fehlt — nichts geprüft');
  const undo: Array<() => void> = [];
  for (const key of filled as string[]) {
    const path = key.split('.');
    const last = path.pop()!;
    const node = path.reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], tree) as Record<string, unknown> | undefined;
    if (!node || !(last in node)) continue;
    const was = node[last];
    node[last] = everyText(was, (text) => inGreekLetters(text, keep));
    undo.push(() => { node[last] = was; });
  }
  return () => { for (const back of undo.splice(0)) back(); };
}

/**
 * Runs `look` with a host on the page, behind everything and not reachable, while
 * the app speaks Greek. `keep`: names that stay as they are in a text whose
 * translation is still missing.
 */
export async function drawnInGreek(signal: AbortSignal, look: (probe: GreekProbe) => void | Promise<void>, keep: readonly string[] = []): Promise<void> {
  const before = i18n.language;
  let uncover = () => {};
  const back = () => { uncover(); if (i18n.language !== before) void i18n.changeLanguage(before); };
  signal.addEventListener('abort', back, { once: true });
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:400px;height:700px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  try {
    await i18n.changeLanguage(LANGUAGE);
    if (i18n.language !== LANGUAGE || languageLoadFailed(LANGUAGE)) throw new Error('die griechische Sprachdatei kam nicht — nichts geprüft');
    signal.throwIfAborted();
    uncover = coverUntranslated(keep);
    await look({ host, root, draw: (node) => { flushSync(() => root.render(node)); return host; } });
  } finally {
    done();
    uncover();
    signal.removeEventListener('abort', back);
    if (i18n.language !== before) await i18n.changeLanguage(before);
  }
}

const SPOKEN = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'] as const;

/** Every text on the drawn surface, with where it stands. */
export function wordsOf(host: Element): Array<readonly [where: string, text: string]> {
  const out: Array<readonly [string, string]> = [];
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) out.push(['Text', walk.currentNode.nodeValue ?? '']);
  for (const el of host.querySelectorAll('*')) {
    for (const name of SPOKEN) { const text = el.getAttribute(name); if (text) out.push([name, text]); }
  }
  return out;
}

/**
 * Red on a word in Latin letters; two letters may be somebody's initials,
 * except our „Du". `allowed`: what stands in Latin letters in every language
 * (a proper name, an address), taken out before looking.
 */
export function noFixedWord(state: string, host: Element, allowed: ReadonlyArray<string | RegExp> = []): void {
  const words = wordsOf(host);
  if (!words.some(([, text]) => text.trim())) throw new Error(`${state}: die Fläche blieb leer`);
  const rest = (text: string) => allowed.reduce<string>((left, a) => left.replaceAll(typeof a === 'string' ? a : new RegExp(a.source, 'gu'), ' '), text);
  const fixed = words.filter(([, text]) => /\p{Script=Latin}{3,}/u.test(rest(text)) || text.trim() === 'Du');
  if (fixed.length) throw new Error(`${state}: nicht übersetzt — ${[...new Set(fixed.map(([where, text]) => `${where} „${text.trim()}“`))].join(', ')}`);
}
