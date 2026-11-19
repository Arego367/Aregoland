/**
 * Mailto vectors (cover 4458, piece 4458k; card 6 public page „Kontakt",
 * 3347r): `mailtoHref` of `src/app/lib/mailto-href.ts`, written by the web
 * app's own code before it ran on the core's page module — a contact field
 * links as `mailto:` only when it is ONE plain address (the form `a@b.c`,
 * none of ? & # % , ; / : < > "), else it stays text (`null`).
 *
 * Every step: its input as JSON text (`raw` absent for `undefined`), the
 * answer as JSON text (or what it threw). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_people_mailto.rs`).
 */
import { installEnv } from './env';

type Step = { op: string; label: string; input: string; ret: string | null; error: string | null };

export const RAWS: unknown[] = [
  'info@haus.de', '  info@haus.de ', "o'neill+haus@münchen.de", 'a.b@c.d.e', ' a@b.de　', '﻿a@b.de\n',
  'a@b.de?cc=x@y.de', 'a@b.de?body=hallo', 'a@b.de&cc=x@y.de', 'a@b.de#x', 'a%40b@c.de', 'a@b.de,x@y.de', 'a@b.de;x@y.de',
  'a@b.de/x', 'javascript:a@b.de', '<a@b.de>', '"a"@b.de', 'a b@c.de', 'a b@c.de', 'ab.de', 'a@bde', '@b.de', 'a@.de',
  'a@b.', 'a@b..de', 'a@@b.de', 'a@b@c.de', '.a@b.de', 'a.@b.de', 'a..b@c.de', 'ä@ö.üü', '🌱@b.de', 'a@🌱.de', '\ud83c@b.de',
  'a@b.\udc00', 'x'.repeat(300) + '@b.de', '', '   ', null, undefined, 5, true, ['a@b.de'], { e: 'a@b.de' },
];

export async function build() {
  const env = installEnv('people-mailto-vectors-4458k');
  try {
    const M = await import('../../../src/app/lib/mailto-href');
    const steps: Step[] = [];
    for (const [n, raw] of RAWS.entries()) {
      let ret: string | null = null;
      let error: string | null = null;
      try { ret = JSON.stringify(M.mailtoHref(raw as never) ?? null); } catch (e) { error = `threw ${(e as Error).name}`; }
      steps.push({ op: 'mailtoHref', label: String(n), input: JSON.stringify({ raw }), ret, error });
    }
    return { about: 'the e-mail link of a house\'s public page and of a page report: one plain address links, anything else stays text (card 6, 3347r; cover 4458 piece k)', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const at = (raw: unknown) => doc.steps.find((s) => s.input === JSON.stringify({ raw }));
  if (at('info@haus.de')?.ret !== '"mailto:info@haus.de"') problems.push('people-mailto: a plain address does not link');
  if (at('a@b.de?cc=x@y.de')?.ret !== 'null') problems.push('people-mailto: a second recipient links');
  return problems;
}
