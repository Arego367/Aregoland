/**
 * The house page's and the house emojis' limits (N2 follow-up 5202at; card 6
 * 6.38/6.102): written by the web app's own `space-site-publish.ts` and
 * `space-custom-emojis.ts` for the rules that stayed beside the core:
 *
 *   * the house page's table of field lengths and entry counts per block and
 *     the blocks that may stand open (the forms read their limits from it);
 *   * the emojis' limits the forms and the picture's shrinking read (the
 *     shortcode's length, the raw upload, the picture's edge, the picker's
 *     types, a data URL's length, the count and total of a house);
 *   * whether a typed shortcode is taken and whether a picked file's type
 *     makes a picture.
 *
 * Since 5202at these answers come from the core (`siteLimits` of
 * `core/src/cards/house/site.rs`, `limits`/`shortcodeOk`/`fileType` of
 * `core/src/cards/house/emojis.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_site_emoji_limits.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const SHORTCODES: unknown[] = [
  'a', 'A_9', 'smile', 'x'.repeat(32), 'x'.repeat(33), '', ' a', 'a ', 'a-b', 'a.b', 'ä', 'ß', '😀', 'a\n', '\na', 'Ａ',
  'logo_2026', '_', '__', '0', 'a:b', ':a:', 'null', 5, null, true,
];
const TYPES: unknown[] = ['image/png', 'image/webp', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/PNG', 'IMAGE/png', 'image/png ', ' image/png',
  'image/png\n', 'image/webpx', 'image/', '', 'png', 'image/png;charset=x', 'application/octet-stream'];

const SITE: Scenario = { name: 'the house page table', steps: [step('site')] };
const LIMITS: Scenario = { name: 'the emoji limits', steps: [step('limits')] };
const CODES: Scenario = { name: 'a typed shortcode', steps: SHORTCODES.map((sc) => step('shortcode', { sc })) };
const FILES: Scenario = { name: 'a picked file type', steps: TYPES.map((type) => step('fileType', { type })) };

export const SCENARIOS = [SITE, LIMITS, CODES, FILES];

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const pub = await import('../../../src/app/lib/space-site-publish') as unknown as Record<string, unknown>;
  const E = await import('../../../src/app/lib/space-custom-emojis') as unknown as Record<string, unknown>;
  const fn = <T>(name: string) => E[name] as ((...a: unknown[]) => T) | undefined;
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    let ret: unknown;
    switch (st.op) {
      case 'site': {
        const open = typeof pub.siteOffenBausteine === 'function' ? (pub.siteOffenBausteine as () => unknown)() : pub.SITE_OFFEN_BAUSTEINE;
        ret = { limits: JSON.parse(JSON.stringify(pub.SITE_LIMITS)), open: [...(open as string[])] };
        break;
      }
      case 'limits': {
        const l = fn<Record<string, unknown>>('emojiLimits');
        ret = l ? l() : {
          shortcodeMax: 32, maxBytes: E.EMOJI_MAX_BYTES, maxDim: E.EMOJI_MAX_DIM, accept: E.EMOJI_ACCEPT,
          dataUrlMaxChars: E.EMOJI_DATAURL_MAX_CHARS, perSpace: E.MAX_CUSTOM_EMOJIS_PER_SPACE, totalChars: E.MAX_CUSTOM_EMOJIS_TOTAL_CHARS,
        };
        break;
      }
      case 'shortcode': {
        const sc = val(a.sc);
        const ok = fn<boolean>('emojiShortcodeOk');
        ret = ok ? ok(sc) : (E.EMOJI_SHORTCODE_PATTERN as RegExp).test(sc as string);
        break;
      }
      case 'fileType': {
        const type = val(a.type) as string;
        const ok = fn<boolean>('emojiFileTypeOk');
        // Before 5202at the type check stood first in `resizeEmojiImage`, as
        // its first pattern (the rig has no picture to load): that pattern.
        const head = /\/(\^image[^/]*\/\(png\|webp\)\$)\//.exec(String(E.resizeEmojiImage));
        if (!ok && !head) throw new Error('house-site-emoji-limits vectors: no type pattern in resizeEmojiImage');
        ret = ok ? ok(type) : new RegExp(head![1].replace(/\\\//g, '/')).test(type);
        break;
      }
      default: throw new Error(`house-site-emoji-limits vectors: no op ${st.op}`);
    }
    return { ret: text(ret) };
  };
}

export async function build() {
  return withRig('house-site-emoji-limits-5202at', [], async (rig) => {
    const run = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
    return {
      note: "Card 6 house page and house emoji limits (5202at): the page's field lengths and entry counts per block and the blocks that may stand open; the emojis' shortcode length, raw upload, picture edge, picker types, data URL length, count and total per house; whether a typed shortcode is taken; whether a picked file's type makes a picture. Each step: its answer.",
      sources: ['src/app/lib/space-site-publish.ts', 'src/app/lib/space-custom-emojis.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-site-emoji-limits', [
    ['a shortcode was refused', (s) => s.op === 'shortcode' && s.ret === 'false'],
    ['a shortcode was taken', (s) => s.op === 'shortcode' && s.ret === 'true'],
    ['a file type was refused', (s) => s.op === 'fileType' && s.ret === 'false'],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
