/**
 * String generator (Vision 1B.2A.3L sheet N3, cover 3500; cards 0.30, 0.32).
 *
 * The 27 locale files → what each native platform reads:
 *
 *   strings/index.json                            per key: argument order, plural forms, lists
 *   strings/android/values[-<lang>]/strings.xml   Android resources (values/ = de, the source)
 *   strings/apple/Localizable.xcstrings           one String Catalog, all languages
 *   strings/windows/<lang>/Resources.resw         WinUI resources
 *   strings/linux/po/<lang>.po                    gettext catalogues (msgid = the key)
 *
 * Each language is first completed from German exactly as the web bundle is
 * (`completeLocale`, card 0.30), so a native app shows what the web app shows.
 *
 * NOT committed (gitignored), for the reason `src/i18n/locales.generated.ts` is
 * not (cover 2458): a committed copy of something every second cover sheet
 * edits can only go stale — two sheets change `de.json`, the rebase keeps one
 * of the two generated files. `pnpm native:gen` writes them; each platform
 * build runs the same before it compiles.
 *
 * What the check holds instead (the drift): every generated file is parsed
 * back and must give exactly the source text, placeholders included; a
 * translation may only use placeholders its German source has (a platform
 * passes arguments by position, an unknown name has no position); only
 * `{{name}}` and `{{name, number}}` exist; resource names never collide after
 * sanitising. What a platform cannot say natively is expressed one documented
 * way and counted:
 *
 *   - `_zero` is the web's exact-0 form, looked up before the language's plural
 *     category (card 0.26). Android's quantity="zero" and Apple's plural zero
 *     follow CLDR instead (Latvian: 10, 11 … 20), so `_zero` is always its own
 *     string `<key>_zero`, and the app asks for it first when count is 0.
 *   - A group without an `_other` form takes the bare key's text as its `other`
 *     (4477qx) — the text the web shows there; without it Android crashes on
 *     every count but the ones written.
 *   - Windows and gettext get no plural forms: every form is its own string
 *     `<key>_<category>`, and the core picks the category (CLDR, as
 *     `Intl.PluralRules` does on the web). Apple's plural entry is `<key>_plural`
 *     (a key may be a plain text and a plural group at once).
 *   - `{{x, number}}` reaches every platform as a string argument the core has
 *     formatted (Intl.NumberFormat rules); index.json says which arguments are
 *     numbers. Only an Apple plural's selector is a number (`lld`).
 *   - The space before „…“ is written as a non-breaking one on every platform; the
 *     locale files keep the plain space.
 *   - lists (`returnObjects`) become `<string-array>` on Android and indexed
 *     keys (`<key>.0` …) everywhere else.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { completeLocale, type LocaleNode } from '../../src/i18n/locale-complete';
import type { Output, Part } from './types';

const LOCALES = 'src/i18n/locales';
const SOURCE = 'de';
const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
const PLURAL = /^(.+)_(zero|one|two|few|many|other)$/;
const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;
/** An amount of money beside its sign: „1 €“, „€1“, „1 EUR“, in Arabic the word. */
const PRICE = /(?:€|EUR)\s*\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s*(?:€|EUR(?!\p{L})|يورو)/gu;

/** Platform language tags where they differ from ours. */
const PLATFORM_LANG: Record<string, string> = { no: 'nb' };
const platformLang = (code: string) => PLATFORM_LANG[code] ?? code;

/* ------------------------------------------------------------ the model */

type Entry =
  | { kind: 'string'; key: string }
  | { kind: 'plural'; key: string }
  | { kind: 'array'; key: string };

interface Arg {
  name: string;
  number: boolean;
}

/** One language: per entry (same order as the entry list) its texts by suffix ('' / category / index). */
interface Lang {
  code: string;
  rows: Map<string, string>[];
}

function flatten(node: unknown, prefix: string, out: Map<string, string | string[]>, problems: string[], code: string): void {
  if (typeof node === 'string') {
    out.set(prefix, node);
    return;
  }
  if (Array.isArray(node)) {
    if (node.every((x) => typeof x === 'string')) {
      out.set(prefix, node as string[]);
      return;
    }
    // A list of objects (help.securityFaqItems): indexed keys, the same on every platform.
    node.forEach((x, i) => flatten(x, `${prefix}.${i}`, out, problems, code));
    return;
  }
  if (node !== null && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) flatten(v, prefix ? `${prefix}.${k}` : k, out, problems, code);
    return;
  }
  problems.push(`${code}: ${prefix} is a ${typeof node}; only texts and lists can be expressed`);
}

function entriesOf(flat: Map<string, string | string[]>): Entry[] {
  const out: Entry[] = [];
  const plurals = new Set<string>();
  for (const [key, v] of flat) {
    if (Array.isArray(v)) out.push({ kind: 'array', key });
    else {
      const m = PLURAL.exec(key);
      if (!m) out.push({ kind: 'string', key });
      else if (!plurals.has(m[1])) {
        plurals.add(m[1]);
        out.push({ kind: 'plural', key: m[1] });
      }
    }
  }
  return out;
}

function rowOf(e: Entry, flat: Map<string, string | string[]>): Map<string, string> {
  const row = new Map<string, string>();
  if (e.kind === 'string') {
    const v = flat.get(e.key);
    if (typeof v === 'string') row.set('', v);
  } else if (e.kind === 'plural') {
    for (const c of CATEGORIES) {
      const v = flat.get(`${e.key}_${c}`);
      if (typeof v === 'string') row.set(c, v);
    }
    // A group written as `key` + `key_one` has its other counts under the bare
    // key, where the web looks last. Android throws on a count whose form is
    // missing (`getQuantityString`), so the bare text is the group's `other`.
    const bare = flat.get(e.key);
    if (row.size > 0 && !row.has('other') && typeof bare === 'string') row.set('other', bare);
  } else {
    const v = flat.get(e.key);
    if (Array.isArray(v)) v.forEach((x, i) => row.set(String(i), x));
  }
  return row;
}

/** The web key of one text of an entry. */
function webKey(e: Entry, suffix: string): string {
  if (suffix === '') return e.key;
  return e.kind === 'array' ? `${e.key}.${suffix}` : `${e.key}_${suffix}`;
}

function placeholders(t: string): { name: string; number: boolean }[] {
  return [...t.matchAll(PLACEHOLDER)].map((m) => {
    const [name, format] = m[1].split(',').map((x) => x.trim());
    return { name, number: format === 'number', format };
  });
}

/* ------------------------------------------------------------ resource names */

const JAVA_KEYWORDS = new Set(
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null'.split(' '),
);

const resNames = new Map<string, string>();

/** `spaces.title` → `spaces__title`; `x.30min` → `x__n30min`; `a-b` → `a_b`. Android and Windows. */
function resName(key: string): string {
  const hit = resNames.get(key);
  if (hit !== undefined) return hit;
  const raw = key
    .split('.')
    .map((seg) => {
      const s = seg.replace(/[^A-Za-z0-9_]/g, '_');
      return /^[0-9]/.test(s) ? `n${s}` : s;
    })
    .join('__');
  const name = JAVA_KEYWORDS.has(raw) ? `k_${raw}` : raw;
  resNames.set(key, name);
  return name;
}

/** The flat Windows name of one text (the tightest namespace of the four). */
function flatName(e: Entry, suffix: string): string {
  const n = resName(e.key);
  if (suffix === '') return n;
  return e.kind === 'array' ? `${n}__${suffix}` : `${n}_${suffix}`;
}

/* ------------------------------------------------------------ converting */

/**
 * Text with each `{{name[, number]}}` replaced through `ph(index, name)` and every
 * literal stretch between them through `lit` (the platform's escaping).
 */
function convert(text: string, args: Arg[], ph: (i: number, name: string) => string, lit: (s: string) => string): string {
  if (!text.includes('{{')) return lit(text);
  let out = '';
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    out += lit(text.slice(last, m.index));
    const name = m[1].split(',')[0].trim();
    out += ph(
      args.findIndex((a) => a.name === name),
      name,
    );
    last = m.index! + m[0].length;
  }
  return out + lit(text.slice(last));
}

/** „Warte …“ never leaves the ellipsis alone on the next line: the space before it does not break (4476da). */
export const keepEllipsis = (t: string) => t.replace(/ (?=…)/g, '\u00a0');

/** Placeholders compared by name only: the number format reaches no platform (it stands in index.json). */
const nameOnly = (t: string) => t.replace(PLACEHOLDER, (_, inner: string) => `{{${inner.split(',')[0].trim()}}}`);

const xml = (s: string) => (!/[&<>]/.test(s) ? s : s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
const unxml = (s: string) => (!s.includes('&') ? s : s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));

/** Android: escapes inside a literal stretch (placeholders are added unescaped). */
const androidEsc = (s: string) => (!/[\\"'\n\t]/.test(s) ? s : s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\t/g, '\\t'));
const androidLitPlain = (s: string) => xml(androidEsc(s));
const androidLitFormatted = (s: string) => xml(s.includes('%') ? androidEsc(s).replace(/%/g, '%%') : androidEsc(s));
const androidPh = (i: number) => `%${i + 1}$s`;

function androidText(t: string, args: Arg[]): { body: string; attr: string } {
  const formatted = args.length > 0;
  let body = convert(t, args, androidPh, formatted ? androidLitFormatted : androidLitPlain);
  if (/^[@?]/.test(body)) body = `\\${body}`;
  // Android trims and collapses white space unless the text is quoted.
  if (/^\s|\s$|\s\s/.test(t)) body = `"${body}"`;
  return { body, attr: !formatted && t.includes('%') ? ' formatted="false"' : '' };
}

function unAndroid(s: string, args: Arg[], formatted: boolean): string {
  if (!/[\\%&"]/.test(s)) return s;
  let t = unxml(s);
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1);
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\') {
      const c = t[++i];
      out += c === 'n' ? '\n' : c === 't' ? '\t' : c;
    } else if (ch === '%' && formatted) {
      if (t[i + 1] === '%') {
        out += '%';
        i++;
      } else {
        const m = /^%(\d+)\$s/.exec(t.slice(i));
        if (!m) return `<bad format at ${i}>`;
        out += `{{${args[Number(m[1]) - 1]?.name ?? '?'}}}`;
        i += m[0].length - 1;
      }
    } else out += ch;
  }
  return out;
}

/** Brace formats (Windows `{0}`, gettext `{name}`): literal braces doubled. */
const braceLit = (s: string) => (!/[{}]/.test(s) ? s : s.replace(/\{/g, '{{').replace(/\}/g, '}}'));

function unbrace(text: string, ph: (inner: string) => string): string {
  if (!text.includes('{') && !text.includes('}')) return text;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === '{' || ch === '}') && text[i + 1] === ch) {
      out += ch;
      i++;
    } else if (ch === '{') {
      const end = text.indexOf('}', i);
      out += ph(text.slice(i + 1, end));
      i = end;
    } else out += ch;
  }
  return out;
}

const appleLit = (s: string) => (!s.includes('%') ? s : s.replace(/%/g, '%%'));

function unApple(t: string, args: Arg[], selector?: string): string {
  if (!t.includes('%')) return t;
  let out = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] !== '%') {
      out += t[i];
      continue;
    }
    if (t[i + 1] === '%') {
      out += '%';
      i++;
    } else if (t.startsWith('%arg', i)) {
      out += `{{${selector}}}`;
      i += 3;
    } else {
      const m = /^%(\d+)\$@/.exec(t.slice(i));
      if (!m) return `<bad format at ${i}>`;
      out += `{{${args[Number(m[1]) - 1]?.name ?? '?'}}}`;
      i += m[0].length - 1;
    }
  }
  return out;
}

const poText = (s: string) => (!/[\\"\n\t]/.test(s) ? s : s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t'));
const unPo = (s: string) => (!s.includes('\\') ? s : s.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)));

/* ------------------------------------------------------------ the build */

interface Ctx {
  langs: Lang[];
  list: Entry[];
  args: Arg[][];
  /** Apple plural selector per plural entry index (count, else the first argument, else none). */
  selector: (string | undefined)[];
}

const HEAD = 'Generated by scripts/native-shared/strings.ts from src/i18n/locales — do not edit; run `pnpm native:gen`.';

function android(ctx: Ctx, lang: Lang): string {
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', `<!-- ${HEAD} -->`, '<resources>'];
  for (let idx = 0; idx < ctx.list.length; idx++) {
    const e = ctx.list[idx];
    const args = ctx.args[idx];
    const row = lang.rows[idx];
    if (row.size === 0) continue;
    const name = resName(e.key);
    if (e.kind === 'string') {
      const { body, attr } = androidText(row.get('')!, args);
      lines.push(`    <string name="${name}"${attr}>${body}</string>`);
    } else if (e.kind === 'array') {
      lines.push(`    <string-array name="${name}">`);
      for (const t of row.values()) {
        const { body, attr } = androidText(t, args);
        lines.push(`        <item${attr}>${body}</item>`);
      }
      lines.push('    </string-array>');
    } else {
      const zero = row.get('zero');
      if (zero !== undefined) {
        const { body, attr } = androidText(zero, args);
        lines.push(`    <string name="${name}_zero"${attr}>${body}</string>`);
      }
      const forms = [...row].filter(([c]) => c !== 'zero');
      if (forms.length === 0) continue;
      lines.push(`    <plurals name="${name}">`);
      for (const [c, t] of forms) lines.push(`        <item quantity="${c}">${androidText(t, args).body}</item>`);
      lines.push('    </plurals>');
    }
  }
  lines.push('</resources>', '');
  return lines.join('\n');
}

const applePh = (i: number) => `%${i + 1}$@`;

function appleFmt(t: string, args: Arg[], selector?: string): string {
  if (!selector) return convert(t, args, applePh, appleLit);
  return convert(t, args, (i, name) => (name === selector ? '%arg' : `%${i + 1}$@`), appleLit);
}

function apple(ctx: Ctx): string {
  const unit = (value: string) => ({ stringUnit: { state: 'translated', value } });
  const strings = new Map<string, Record<string, unknown>>();
  const put = (key: string, lang: string, value: unknown) => {
    let loc = strings.get(key);
    if (!loc) strings.set(key, (loc = {}));
    loc[lang] = value;
  };
  for (const lang of ctx.langs) {
    const pl = platformLang(lang.code);
    ctx.list.forEach((e, idx) => {
      const args = ctx.args[idx];
      const row = lang.rows[idx];
      if (e.kind !== 'plural') {
        for (const [suffix, t] of row) put(webKey(e, suffix), pl, unit(appleFmt(t, args)));
        return;
      }
      const selector = ctx.selector[idx];
      const forms = [...row].filter(([c]) => c !== 'zero');
      const zero = row.get('zero');
      if (zero !== undefined) put(`${e.key}_zero`, pl, unit(appleFmt(zero, args)));
      if (forms.length === 0) return;
      if (!selector) {
        // Nothing to select on: the forms become keys.
        for (const [c, t] of forms) put(`${e.key}_${c}`, pl, unit(appleFmt(t, args)));
        return;
      }
      const plural: Record<string, unknown> = {};
      for (const [c, t] of forms) plural[c] = unit(appleFmt(t, args, selector));
      put(`${e.key}_plural`, pl, {
        stringUnit: { state: 'translated', value: `%#@${selector}@` },
        substitutions: { [selector]: { argNum: args.findIndex((a) => a.name === selector) + 1, formatSpecifier: 'lld', variations: { plural } } },
      });
    });
  }
  const sorted: Record<string, unknown> = {};
  for (const k of [...strings.keys()].sort()) sorted[k] = { extractionState: 'manual', localizations: strings.get(k) };
  return `${JSON.stringify({ sourceLanguage: SOURCE, strings: sorted, version: '1.0' }, null, 2)}\n`;
}

const windowsPh = (i: number) => `{${i}}`;
const linuxPh = (_: number, name: string) => `{${name}}`;

function windows(ctx: Ctx, lang: Lang): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<!-- ${HEAD} -->`,
    '<root>',
    '  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>',
    '  <resheader name="version"><value>2.0</value></resheader>',
    '  <resheader name="reader"><value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>',
    '  <resheader name="writer"><value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>',
  ];
  for (let idx = 0; idx < ctx.list.length; idx++) {
    const e = ctx.list[idx];
    for (const [suffix, t] of lang.rows[idx]) {
      const v = convert(t, ctx.args[idx], windowsPh, braceLit);
      lines.push(`  <data name="${flatName(e, suffix)}" xml:space="preserve"><value>${xml(v)}</value></data>`);
    }
  }
  lines.push('</root>', '');
  return lines.join('\n');
}

function linux(ctx: Ctx, lang: Lang): string {
  const lines = [`# ${HEAD}`, 'msgid ""', 'msgstr ""', '"Content-Type: text/plain; charset=UTF-8\\n"', `"Language: ${platformLang(lang.code)}\\n"`, ''];
  for (let idx = 0; idx < ctx.list.length; idx++) {
    const e = ctx.list[idx];
    for (const [suffix, t] of lang.rows[idx]) {
      const v = convert(t, ctx.args[idx], linuxPh, braceLit);
      lines.push(`msgid "${poText(webKey(e, suffix))}"`, `msgstr "${poText(v)}"`, '');
    }
  }
  return lines.join('\n');
}

function index(ctx: Ctx): string {
  const keys: Record<string, unknown> = {};
  ctx.list.forEach((e, idx) => {
    const src = ctx.langs.find((l) => l.code === SOURCE)!.rows[idx];
    const row: Record<string, unknown> = { kind: e.kind };
    if (ctx.args[idx].length > 0) row.args = ctx.args[idx];
    if (e.kind === 'plural') {
      row.forms = [...src.keys()];
      if (ctx.selector[idx]) row.appleSelector = ctx.selector[idx];
    }
    if (e.kind === 'array') row.length = src.size;
    keys[e.key] = row;
  });
  return `${JSON.stringify({ generatedBy: 'scripts/native-shared/strings.ts', source: SOURCE, languages: ctx.langs.map((l) => l.code), keys }, null, 2)}\n`;
}

interface Built {
  outputs: Output[];
  problems: string[];
  ctx: Ctx;
  summary: string;
}

const cache = new Map<string, Built>();

function build(root: string): Built {
  const hit = cache.get(root);
  if (hit) return hit;
  const problems: string[] = [];
  const dir = path.join(root, LOCALES);
  const read = (code: string) => JSON.parse(readFileSync(path.join(dir, `${code}.json`), 'utf-8')) as LocaleNode;
  const codes = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort();
  const base = read(SOURCE);
  const flats = codes.map((code) => {
    const flat = new Map<string, string | string[]>();
    flatten(code === SOURCE ? base : completeLocale(base, read(code)).merged, '', flat, problems, code);
    return { code, flat };
  });
  const sourceFlat = flats.find((f) => f.code === SOURCE)!.flat;
  const list = entriesOf(sourceFlat);
  const langs: Lang[] = flats.map(({ code, flat }) => ({ code, rows: list.map((e) => rowOf(e, flat)) }));
  const source = langs.find((l) => l.code === SOURCE)!;

  // Argument order: first appearance in the German texts. Number-ness: any language formats it so.
  const args: Arg[][] = list.map((_, idx) => {
    const seen = new Map<string, boolean>();
    for (const t of source.rows[idx].values()) for (const p of placeholders(t)) if (!seen.has(p.name)) seen.set(p.name, false);
    return [...seen.keys()].map((name) => ({ name, number: false }));
  });
  for (const lang of langs) {
    list.forEach((e, idx) => {
      for (const [suffix, t] of lang.rows[idx]) {
        for (const p of placeholders(t) as ({ format?: string } & Arg)[]) {
          const a = args[idx].find((x) => x.name === p.name);
          const where = `${lang.code}: ${webKey(e, suffix)}`;
          if (!a) problems.push(`${where} uses {{${p.name}}}, which its German source does not have — no platform can pass it`);
          else if (p.number) a.number = true;
          if (p.format !== undefined && p.format !== 'number') problems.push(`${where} uses the format "${p.format}"; only {{x}} and {{x, number}} exist`);
        }
      }
    });
  }
  const selector = list.map((e, idx) =>
    e.kind === 'plural' ? (args[idx].find((a) => a.name === 'count') ?? args[idx][0])?.name : undefined,
  );

  // Wording the platforms' lints read (cover 4093). „..." is written „…". Where a
  // language's `one` also means other numbers (ru 21, fr 0, sl 101 …), a `one` form
  // of a group that names its number must name it too, or 21 items read as one.
  // A translation that breaks this is refused; a German text standing in for a
  // missing translation is only counted — new texts are German first.
  let impliedFallback = 0;
  for (const lang of langs) {
    const own = new Map<string, string | string[]>();
    flatten(lang.code === SOURCE ? base : read(lang.code), '', own, [], lang.code);
    for (const [key, v] of own) {
      for (const t of typeof v === 'string' ? [v] : v) if (t.includes('...')) problems.push(`${lang.code}: ${key} writes „..." — the ellipsis is „…"`);
    }
    // A counting form never writes the number itself: „1 Eintrag" reads „1" for 21 too
    // once a translation copies it (card 0.26, rule 1). A price („1 €“) counts nothing.
    list.forEach((e, idx) => {
      if (e.kind !== 'plural' || selector[idx] === undefined) return;
      for (const [c, t] of lang.rows[idx]) {
        if (own.get(webKey(e, c)) === t && /(?<![\p{L}\d.,])1(?![\p{L}\d]|[.,]\d)/u.test(t.replace(PLACEHOLDER, '').replace(PRICE, ''))) {
          problems.push(`${lang.code}: ${webKey(e, c)} writes the number 1 itself — it is {{${selector[idx]}}}`);
        }
      }
    });
    const rules = new Intl.PluralRules(platformLang(lang.code));
    const alsoOne = Array.from({ length: 1001 }, (_, n) => n).filter((n) => n !== 1 && rules.select(n) === 'one');
    if (alsoOne.length === 0) continue;
    list.forEach((e, idx) => {
      const one = lang.rows[idx].get('one');
      const sel = selector[idx];
      if (e.kind !== 'plural' || one === undefined || sel === undefined) return;
      if (placeholders(one).some((p) => p.name === sel)) return;
      if (own.get(`${e.key}_one`) === one) problems.push(`${lang.code}: ${e.key}_one names no {{${sel}}}, but "one" in ${lang.code} also means ${alsoOne.slice(0, 3).join(', ')} …`);
      else impliedFallback++;
    });
  }

  // Names must stay distinct after sanitising (Windows is one flat namespace).
  const seen = new Map<string, string>();
  list.forEach((e, idx) => {
    const suffixes = new Set<string>();
    for (const lang of langs) for (const s of lang.rows[idx].keys()) suffixes.add(s);
    for (const s of suffixes) {
      const n = flatName(e, s);
      const k = webKey(e, s);
      const other = seen.get(n);
      if (other !== undefined && other !== k) problems.push(`${other} and ${k} both become the resource name ${n}`);
      seen.set(n, k);
    }
  });

  // After the checks above, which compare with the locale files as they are.
  const bound = langs.map(({ code, rows }) => ({ code, rows: rows.map((row) => new Map([...row].map(([s, t]) => [s, keepEllipsis(t)]))) }));
  const ctx: Ctx = { langs: bound, list, args, selector };
  const outputs: Output[] = [
    { path: 'strings/index.json', data: index(ctx) },
    { path: 'strings/apple/Localizable.xcstrings', data: apple(ctx) },
  ];
  for (const lang of bound) {
    const pl = platformLang(lang.code);
    outputs.push({ path: `strings/android/${lang.code === SOURCE ? 'values' : `values-${pl}`}/strings.xml`, data: android(ctx, lang) });
    outputs.push({ path: `strings/windows/${pl}/Resources.resw`, data: windows(ctx, lang) });
    outputs.push({ path: `strings/linux/po/${pl}.po`, data: linux(ctx, lang) });
  }

  const pluralIdx = list.flatMap((e, i) => (e.kind === 'plural' ? [i] : []));
  let incomplete = 0;
  for (const lang of langs) {
    const cats = new Intl.PluralRules(platformLang(lang.code)).resolvedOptions().pluralCategories;
    for (const i of pluralIdx) if (lang.rows[i].size > 0 && cats.some((c) => !lang.rows[i].has(c))) incomplete++;
  }
  const summary =
    `${list.length} keys × ${langs.length} languages; ${pluralIdx.length} plural groups ` +
    `(${pluralIdx.filter((i) => source.rows[i].has('zero')).length} with an exact-0 form, kept as its own string), ` +
    `${args.flat().filter((a) => a.number).length} number arguments (formatted by the core); ` +
    `${incomplete} language plural groups lack a form their language has (Android/Apple fall back to "other", as the web falls back to the bare key); ` +
    `${impliedFallback} German "one" forms without a number stand in where that language's "one" means more numbers`;
  const built = { outputs, problems, ctx, summary };
  cache.set(root, built);
  return built;
}

/* ------------------------------------------------------------ verify: parse back */

const asText = (o: Output | undefined) => (o === undefined ? '' : typeof o.data === 'string' ? o.data : Buffer.from(o.data).toString('utf-8'));

function readAndroid(ctx: Ctx, src: string): Map<string, string> {
  // Android keeps strings, plurals and arrays in separate namespaces (R.string / R.plurals / R.array).
  const byName = { string: new Map<string, number>(), plural: new Map<string, number>(), array: new Map<string, number>() };
  ctx.list.forEach((e, i) => byName[e.kind].set(resName(e.key), i));
  const out = new Map<string, string>();
  let cur: { idx: number; i: number } | null = null;
  for (const line of src.split('\n')) {
    let m: RegExpExecArray | null;
    if ((m = /^ {4}<string name="([^"]+)"( formatted="false")?>(.*)<\/string>$/.exec(line))) {
      let idx = byName.string.get(m[1]);
      let key = idx === undefined ? undefined : ctx.list[idx].key;
      const pidx = m[1].endsWith('_zero') ? byName.plural.get(m[1].slice(0, -5)) : undefined;
      if (pidx !== undefined) [idx, key] = [pidx, `${ctx.list[pidx].key}_zero`];
      if (idx !== undefined && key) out.set(key, unAndroid(m[3], ctx.args[idx], ctx.args[idx].length > 0));
    } else if ((m = /^ {4}<(string-array|plurals) name="([^"]+)">$/.exec(line))) {
      const idx = (m[1] === 'plurals' ? byName.plural : byName.array).get(m[2]);
      cur = idx === undefined ? null : { idx, i: 0 };
    } else if (cur && (m = /^ {8}<item(?: quantity="(\w+)")?( formatted="false")?>(.*)<\/item>$/.exec(line))) {
      const e = ctx.list[cur.idx];
      out.set(webKey(e, m[1] ?? String(cur.i++)), unAndroid(m[3], ctx.args[cur.idx], ctx.args[cur.idx].length > 0));
    }
  }
  return out;
}

interface CatalogUnit {
  stringUnit: { value: string };
}
interface CatalogLocalization extends CatalogUnit {
  substitutions?: Record<string, { variations: { plural: Record<string, CatalogUnit> } }>;
}

function readApple(ctx: Ctx, src: string): Map<string, Map<string, string>> {
  const cat = JSON.parse(src) as { strings: Record<string, { localizations: Record<string, CatalogLocalization> }> };
  const argsOf = new Map<string, Arg[]>();
  ctx.list.forEach((e, i) => argsOf.set(e.key, ctx.args[i]));
  const lookup = (key: string) => argsOf.get(key) ?? argsOf.get(PLURAL.exec(key)?.[1] ?? /^(.+)_plural$/.exec(key)?.[1] ?? /^(.+)\.\d+$/.exec(key)?.[1] ?? '') ?? [];
  const out = new Map<string, Map<string, string>>();
  for (const [key, entry] of Object.entries(cat.strings)) {
    const args = lookup(key);
    for (const [lang, loc] of Object.entries(entry.localizations)) {
      let m = out.get(lang);
      if (!m) out.set(lang, (m = new Map()));
      if (loc.substitutions) {
        const base = key.replace(/_plural$/, '');
        const [selector, sub] = Object.entries(loc.substitutions)[0];
        for (const [c, v] of Object.entries(sub.variations.plural)) m.set(`${base}_${c}`, unApple(v.stringUnit.value, args, selector));
      } else m.set(key, unApple(loc.stringUnit.value, args));
    }
  }
  return out;
}

const windowsNames = new WeakMap<Ctx, Map<string, { key: string; args: Arg[] }>>();

function readWindows(ctx: Ctx, src: string): Map<string, string> {
  let byName = windowsNames.get(ctx);
  if (!byName) {
    byName = new Map();
    windowsNames.set(ctx, byName);
    ctx.list.forEach((e, idx) => {
      const suffixes = new Set<string>();
      for (const lang of ctx.langs) for (const s of lang.rows[idx].keys()) suffixes.add(s);
      for (const s of suffixes) byName!.set(flatName(e, s), { key: webKey(e, s), args: ctx.args[idx] });
    });
  }
  const out = new Map<string, string>();
  for (const m of src.matchAll(/<data name="([^"]+)" xml:space="preserve"><value>([\s\S]*?)<\/value><\/data>/g)) {
    const hit = byName.get(m[1]);
    if (hit) out.set(hit.key, unbrace(unxml(m[2]), (inner) => `{{${hit.args[Number(inner)]?.name ?? '?'}}}`));
  }
  return out;
}

function readPo(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = src.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].startsWith('msgid "') || lines[i] === 'msgid ""') continue;
    const key = unPo(lines[i].slice(7, -1));
    const str = unPo(lines[i + 1].slice(8, -1));
    out.set(key, unbrace(str, (name) => `{{${name}}}`));
  }
  return out;
}

function diff(platform: string, code: string, want: Map<string, string>, got: Map<string, string> | undefined, bad: string[]): void {
  const g = got ?? new Map<string, string>();
  const found: string[] = [];
  for (const [k, v] of want) {
    const x = g.get(k);
    if (x !== v) found.push(`${k} ${x === undefined ? 'is missing' : `reads back as ${JSON.stringify(x)}, source ${JSON.stringify(v)}`}`);
  }
  for (const k of g.keys()) if (!want.has(k)) found.push(`${k} has no source`);
  for (const f of found.slice(0, 4)) bad.push(`${platform} ${code}: ${f}`);
  if (found.length > 4) bad.push(`${platform} ${code}: … ${found.length - 4} more differences`);
}

async function verify(root: string, outs: Output[]): Promise<string[]> {
  const b = build(root);
  const bad = [...b.problems];
  const byPath = new Map(outs.map((o) => [o.path, o]));
  const apple_ = readApple(b.ctx, asText(byPath.get('strings/apple/Localizable.xcstrings')));
  for (const lang of b.ctx.langs) {
    const want = new Map<string, string>();
    for (let idx = 0; idx < b.ctx.list.length; idx++) {
      for (const [s, t] of lang.rows[idx]) want.set(webKey(b.ctx.list[idx], s), t.includes('{{') ? nameOnly(t) : t);
    }
    const pl = platformLang(lang.code);
    diff('android', lang.code, want, readAndroid(b.ctx, asText(byPath.get(`strings/android/${lang.code === SOURCE ? 'values' : `values-${pl}`}/strings.xml`))), bad);
    diff('apple', lang.code, want, apple_.get(pl), bad);
    diff('windows', lang.code, want, readWindows(b.ctx, asText(byPath.get(`strings/windows/${pl}/Resources.resw`))), bad);
    diff('gettext', lang.code, want, readPo(asText(byPath.get(`strings/linux/po/${pl}.po`))), bad);
  }
  console.log(`native-shared strings: ${b.summary}`);
  return bad;
}

export const part: Part = {
  name: 'strings',
  dir: 'strings',
  committed: false,
  async generate(root) {
    return build(root).outputs;
  },
  verify,
};
