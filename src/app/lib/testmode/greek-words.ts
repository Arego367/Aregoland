/**
 * 6785 — is every word of a surface from the language files? The surface is
 * drawn while the app speaks Greek: whatever then still stands in Latin
 * letters is a text written into the code (or one the Greek file lacks). Read
 * are the visible words and what a screen reader or a tooltip says. The chosen
 * language stays as set and comes back when the check ends or is given up.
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

/** Runs `look` with a host on the page, behind everything and not reachable, while the app speaks Greek. */
export async function drawnInGreek(signal: AbortSignal, look: (probe: GreekProbe) => void | Promise<void>): Promise<void> {
  const before = i18n.language;
  const back = () => { if (i18n.language !== before) void i18n.changeLanguage(before); };
  signal.addEventListener('abort', back, { once: true });
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:400px;height:700px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  try {
    await i18n.changeLanguage(LANGUAGE);
    if (i18n.language !== LANGUAGE || languageLoadFailed(LANGUAGE)) throw new Error('die griechische Sprachdatei kam nicht — nichts geprüft');
    await look({ host, root, draw: (node) => { flushSync(() => root.render(node)); return host; } });
  } finally {
    done();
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
