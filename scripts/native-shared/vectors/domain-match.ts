/**
 * Vault entry matching vectors (N2 follow-up 4460f; card 13 13.8, 597aw,
 * 597ax, 3005aa): which vault entries belong to the page or app asking,
 * written by the web app's own `passwords/domain-match.ts` —
 *
 *   * `hostOf`: schemes, users, ports, paths, queries, fragments, trailing
 *     dots, `www.`, case, white space, Unicode and punycode hosts, texts
 *     that are no host, lone surrogates;
 *   * `registrableDomain` / `registrableDomainOrNull` over the public suffix
 *     list with its private section: ICANN and multi-label suffixes, shared
 *     hosts, wildcard and exception rules, a host that is a suffix, unknown
 *     endings, empty labels;
 *   * `entryMatches` for a web page and for an app (the package itself, the
 *     reversed registrable domain with a dot boundary), nothing known;
 *   * values that are no text where the web calls a string method;
 *   * `hostChars`: the code points the host check takes (`/^[\p{L}\p{N}.-]$/u`)
 *     in the JavaScript that wrote this file, as ranges — the core's table
 *     (`host_chars.rs`) must equal them.
 *
 * Arguments as JSON text (absent = `undefined`), the answer as JSON text or
 * the error it threw. Since 4460f the file is an adapter over the core, so
 * writing this file runs the core (`core/tests/vectors_domain_match.rs`); the
 * browser extension's stand-in (`extension/src/stand-ins/domain-match.ts`)
 * is held against it by `tests/extension-domain-match.smoke.mjs`.
 */
import { hostCharRanges } from '../../update-host-chars.mjs';

type Step = { op: string; [k: string]: unknown };
const j = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

const HOSTS: unknown[] = [
  'github.com', 'https://me@Login.GitHub.com:443/x?y#z', 'www.sparkasse.de', 'localhost', '', '   ', '  Example.COM  ',
  'http://example.com.', 'example.com...', 'www.', 'www.www.example.com', 'WWW.Example.com', 'ftp://a.b/c', 'a.b?c=d.e', 'a.b#x.y',
  'user:pass@host.example:8080', 'a@b@c.example', 'https://', '://x.y', 'x://y://z.w', 'host.example/path/with.dots', '[::1]', '127.0.0.1',
  'müller.de', 'MÜLLER.DE', 'xn--mller-kva.de', 'пример.рф', '例子.中国', 'a_b.example', 'a b.example', 'a.b-c.example', '-.-', '..', '.',
  'example.com:', 'İstanbul.example', 'ΣΊΣΥΦΟΣ.gr', 'a.١٢٣', 'a.²', 'x.\u00a0y', '\ufeffx.y', 'x.y\u2028', 'a.\ud800', 'a.\ud83d\ude00', 'a.\u0301b',
  'a.\u0130', 'émoji.👍', 'a.ǅ', 'a.ⅷ', 'https://www.github.com/login', 'mailto:me@example.com',
];
const REG: unknown[] = [
  'a.b.login.github.com', 'x.alice.github.io', 'github.io', 'www.shop.co.ck', 'a.www.ck', 'www.ck', 'ck', 'co.ck', 'shop.example.xn--p1ai',
  'a.b.example-unknown-tld', 'Login.GitHub.com', 'shop.foo.com.cn', 'com.cn', 'www.naver.co.kr', 'co.uk', 'example.co.uk', 'a..b...example.com', '',
  '.', 'com', 'a.city.kawasaki.jp', 'city.kawasaki.jp', 'b.a.kawasaki.jp', 'a.kawasaki.jp', 'kawasaki.jp', 'x.y.z.compute.amazonaws.com',
  'foo.s3.amazonaws.com', 'пример.рф', 'a.пример.рф', 'a.b.xn--p1ai', 'herokuapp.com', 'alice.herokuapp.com', 'a.\ud800', 'ÄÖÜ.DE', 'a.ΣΣ',
];
const MATCH: [unknown, unknown, unknown][] = [
  ['github.com', 'login.github.com', 'com.android.chrome'], ['https://www.github.com/login', 'github.com', 'com.android.chrome'],
  ['github.com', 'github.com.evil.example', 'com.android.chrome'], ['github.com', 'evilgithub.com', 'com.android.chrome'],
  ['example.co.uk', 'shop.example.co.uk', 'x'], ['example.co.uk', 'other.co.uk', 'x'], ['com.github.android', 'evil.example', 'x'],
  ['github.com', null, 'com.github.android'], ['sparkasse.de', null, 'de.sparkasse.app'], ['com.example.bank', null, 'com.example.bank'],
  ['sparkasse.de', null, 'com.fake.sparkasse'], ['github.com', null, 'com.githubfake.android'], ['', 'github.com', 'x'], ['github.com', null, null],
  ['WLAN Zuhause', 'wlan.example', null], ['alice.github.io', 'mallory.github.io', 'x'], ['foo.github.io', 'www.foo.github.io', 'x'],
  ['foo.github.io', 'docs.foo.github.io', 'x'], ['alice.pages.dev', 'mallory.pages.dev', 'x'], ['a.b.co.uk', 'c.b.co.uk', 'x'],
  ['github.io', 'alice.github.io', 'x'], ['github.io', 'github.io', 'x'], ['foo.com.cn', 'bar.com.cn', 'x'],
  ['  github.com  ', '  github.com ', undefined], ['github.com', '   ', 'com.github.app'], ['github.com', '', 'com.github'], ['github.com', undefined, 'com.github'],
  ['github.com', null, '  com.github.x  '], ['github.com', null, 'com.github.'], ['github.com', null, 'com.githu'], ['WLAN', null, 'WLAN'], [' WLAN ', null, 'WLAN '],
  ['alice.github.io', null, 'io.github.alice.app'], ['alice.github.io', null, 'io.github.app'], ['github.io', null, 'io.github'],
  ['müller.de', 'MÜLLER.de', 'x'], ['müller.de', 'xn--mller-kva.de', 'x'], ['müller.de', null, 'de.müller.app'], ['a.\ud800.com', 'b.\ud800.com', 'x'],
  ['github.com', 'localhost', 'x'], ['localhost', 'localhost', 'x'], [null, 'github.com', 'x'], [undefined, undefined, undefined],
  ['github.com', 0, 'com.github'], ['github.com', false, 'com.github'],
  // Values that are no text where the web calls `.trim()`: a TypeError.
  [5, 'github.com', 'x'], [false, 'github.com', 'x'], ['github.com', 5, 'x'], ['github.com', { a: 1 }, 'x'], ['github.com', null, 7], ['', null, 7], ['github.com', 'github.com', 7],
];

const steps = (op: string, list: unknown[], key: string): Step[] => list.map((v) => ({ op, [key]: j(v) }));
export const SCENARIOS = [
  { name: 'the host of a text', steps: steps('host', [...HOSTS, null, 5, undefined, ['a.b']], 'value') },
  { name: 'the registrable domain', steps: [...steps('registrable', [...REG, ...HOSTS.filter((h) => typeof h === 'string')], 'host'), ...steps('registrable', [null, 5], 'host')] },
  { name: 'the registrable domain or none', steps: [...steps('registrableOrNull', [...REG, ...HOSTS.filter((h) => typeof h === 'string')], 'host'), ...steps('registrableOrNull', [undefined, {}], 'host')] },
  { name: 'an entry for a page or an app', steps: MATCH.map(([hint, web, pkg]) => ({ op: 'matches', hint: j(hint), web: j(web), pkg: j(pkg) })) },
];

const val = (t: unknown) => (t === undefined ? undefined : JSON.parse(t as string));

export async function build() {
  // Since 4460f the file asks card 13 in the cards module (HEAD's web code needed none).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const D = await import('../../../src/app/lib/passwords/domain-match');
  const run = (st: Step): unknown => {
    switch (st.op) {
      case 'host': return D.hostOf(val(st.value) as string);
      case 'registrable': return D.registrableDomain(val(st.host) as string);
      case 'registrableOrNull': return D.registrableDomainOrNull(val(st.host) as string);
      case 'matches': return D.entryMatches(val(st.hint) as string, val(st.web) as string, val(st.pkg) as string);
      default: throw new Error(`domain-match vectors: no op ${st.op}`);
    }
  };
  const scenarios = SCENARIOS.map((sc) => ({
    name: sc.name,
    steps: sc.steps.map((st) => {
      let ret: unknown;
      try {
        ret = JSON.stringify(run(st));
      } catch (e) {
        ret = { throws: (e as Error).name };
      }
      return { ...st, ret };
    }),
  }));
  return {
    note: 'Card 13 entry matching (4460f): every step is one web function of passwords/domain-match.ts with its arguments as JSON text (absent = undefined) and its answer ret as JSON text, or the error it threw. hostChars: the code points /^[\\p{L}\\p{N}.-]$/u takes in the JavaScript that wrote the file, as inclusive ranges.',
    sources: ['src/app/lib/passwords/domain-match.ts', 'src/app/lib/passwords/public-suffix-data.ts'],
    hostChars: hostCharRanges(),
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const all = doc.scenarios.flatMap((s) => s.steps as { op: string; ret: unknown }[]);
  const out: string[] = [];
  const need = (what: string, f: (s: { op: string; ret: unknown }) => boolean) => { if (!all.some(f)) out.push(`domain-match: ${what}`); };
  need('no shared host stayed its own site', (s) => s.op === 'registrable' && s.ret === '"alice.github.io"');
  need('no entry matched', (s) => s.op === 'matches' && s.ret === 'true');
  need('no entry was refused', (s) => s.op === 'matches' && s.ret === 'false');
  need('no host was refused', (s) => s.op === 'host' && s.ret === 'null');
  need('nothing threw', (s) => typeof s.ret === 'object' && s.ret !== null);
  if (doc.hostChars.length < 500) out.push('domain-match: the host character ranges are missing');
  return out;
}
