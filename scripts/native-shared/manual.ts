/**
 * The manual („Bedienung", card 2 2.3.2) as the native apps read it (cover
 * 6097g): `public/bedienung/*.md` → `native/shared/generated/manual/manual.json`
 * (part `manual`). Not committed, like the strings: the chapters change with
 * every mirrored manual edit (scripts/sync-bedienung.mjs), and a committed copy
 * would lag behind them — the Android build writes it before it builds
 * (native/android-app/build-app.sh), so what ships is always the manual of the
 * same commit.
 *
 * The chapters in the web's order and with the web's titles
 * (`scripts/gen-bedienung-index.ts` `bauen`), each cut into segments the same
 * way the web cuts its parts above a level (`cutSections`,
 * `BEDIENUNG_SECTIONS`): the chapter's own text, and each cut part with the
 * feature it needs. A segment carries its raw text (the web searches the raw
 * text, `bedienungTreffer`) and its blocks, parsed here by the web's own
 * parser (`parseText`, card 0 0.1.28) — the native app draws blocks and holds
 * no parser of its own, so the two can never read a chapter differently.
 *
 * Which chapter and which part a device may read is the core's (card 0 `fsk`
 * `mayReadBedienung` / `has`), asked by the app at reading time.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parseText } from '../../src/app/lib/text-format';
import { cutSections, KAPITEL_REL, partPlaceholder } from '../gen-bedienung-index';
import { keepEllipsis } from './strings';
import type { Part } from './types';

export const MANUAL_OUT = 'manual/manual.json';

interface Segment {
  /** The feature this segment needs (card 0 `fsk` `has`); null = the chapter's own text. */
  feature: string | null;
  text: string;
  blocks: ReturnType<typeof parseText>;
}

/** The blocks as drawn, with a „…“ kept at its word like in the app's own texts; the raw text stays as written, it is what the search reads. */
function drawn(text: string): ReturnType<typeof parseText> {
  return JSON.parse(JSON.stringify(parseText(text)), (_, v: unknown) => (typeof v === 'string' ? keepEllipsis(v) : v)) as ReturnType<typeof parseText>;
}

/** The web's chapter order: by leading number, then by name. */
function chapterOrder(a: string, b: string): number {
  const na = a.match(/^(\d+(?:\.\d+)?)/);
  const nb = b.match(/^(\d+(?:\.\d+)?)/);
  if (na && nb) return parseFloat(na[1]) - parseFloat(nb[1]);
  if (na) return -1;
  if (nb) return 1;
  return a.localeCompare(b, 'de');
}

export function manualJson(root: string): string {
  const dir = path.join(root, KAPITEL_REL);
  const chapters = readdirSync(dir).filter((f) => f.endsWith('.md')).sort(chapterOrder).map((file) => {
    const body = readFileSync(path.join(dir, file), 'utf-8');
    const title = body.match(/^#\s+(.+?)\s*$/m)?.[1].trim() ?? file.replace(/\.md$/, '');
    const cut = cutSections(file, body);
    const segments: Segment[] = [];
    const own = (text: string) => {
      if (text.trim() !== '') segments.push({ feature: null, text, blocks: drawn(text) });
    };
    // The rest holds one placeholder line per cut part, in part order.
    let rest = cut.rest;
    cut.parts.forEach((p, i) => {
      const at = rest.indexOf(partPlaceholder(i));
      own(rest.slice(0, at));
      segments.push({ feature: p.feature, text: p.text, blocks: drawn(p.text) });
      rest = rest.slice(at + partPlaceholder(i).length);
    });
    own(rest);
    return { file, title, segments };
  });
  return `${JSON.stringify({ source: KAPITEL_REL, chapters })}\n`;
}

export const part: Part = {
  name: 'manual',
  dir: 'manual',
  committed: false,
  async generate(root) {
    return [{ path: MANUAL_OUT, data: manualJson(root) }];
  },
  async verify() {
    return [];
  },
};
