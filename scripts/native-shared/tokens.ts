/**
 * Token generator (Vision 1B.2A.3L sheet N3, cover 3500; card 0 App Module.md 0.1.2).
 *
 * Reads the web app's one source — `src/styles/theme.css` (roles in OKLCH,
 * palette, radii), the appearance choices in `src/app/lib/theme.ts` (accent
 * hues, tints, icon chroma, density, roundness) and `MODULE_COLORS` in
 * `src/app/lib/module-colors.ts` — and writes what the four native apps read:
 *
 *   tokens/tokens.json                    every value, its OKLCH source and the AA pairs
 *   tokens/android/AregolandTokens.kt     Compose: ColorScheme + extension object
 *   tokens/apple/AregolandTokens.swift    SwiftUI: ShapeStyle extension (+ the asset catalog)
 *   tokens/apple/AregolandTokens.xcassets colour sets with light/dark appearances
 *   tokens/windows/AregolandTheme.xaml    WinUI ThemeResources incl. HighContrast fallbacks
 *   tokens/linux/style.css                libadwaita CSS variables (dark + high contrast by @media)
 *   tokens/<platform>/*DeviceAccent*, linux/device_accent.rs   „Wie das Gerät": the 360 fitted rows
 *
 * The CSS is evaluated, not copied: `calc`, `clamp`, `var`, `oklch` and
 * `color-mix(in oklab, X p%, transparent)` are computed for each appearance,
 * then OKLCH goes to sRGB with a per-channel clip — the same clip the browser
 * paints (0.1.2 „certified as a plain clip"). So a native role and the web role
 * are the same 8-bit pixel.
 *
 * The accent is one of the eight palette hues, or „Wie das Gerät" (O4, Aras
 * 3496aq): the device's hue with a pair fitted for every whole hue 0–359 by the
 * same rule as the eight (`deviceAccent`, one file per platform). A system
 * accent's own lightness is never painted. The contrast themes of the platforms (Windows HighContrast,
 * GNOME high contrast) replace our colours with system colours instead.
 *
 * NOT committed (gitignored, cover 6303), like the glyphs: once `pnpm build`
 * stopped comparing committed native outputs (6091p, Rule 73) a committed copy
 * could drift unseen. The platform build writes them (Android: build-app.sh).
 *
 * verify() reads the colours back out of every generated platform file,
 * insists they agree with tokens.json, and recomputes the 0.1.2 AA pairs on
 * those 8-bit values.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { Output, Part } from './types';

const THEME_CSS = 'src/styles/theme.css';
const THEME_TS = 'src/app/lib/theme.ts';
const MODULE_COLORS_TS = 'src/app/lib/module-colors.ts';

const TONES = ['amber', 'green', 'teal', 'cyan', 'blue', 'indigo', 'violet', 'pink'] as const;
type Tone = (typeof TONES)[number];
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

/* ------------------------------------------------------------ CSS reading */

type Decls = Map<string, string>;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** All custom-property declarations of every top-level block with this head. */
function blocks(css: string, head: string): Decls {
  const out: Decls = new Map();
  let from = 0;
  for (;;) {
    const at = css.indexOf(`${head} {`, from);
    if (at === -1) break;
    if (at > 0 && !/\s/.test(css[at - 1])) {
      from = at + 1;
      continue;
    }
    let depth = 0;
    let i = css.indexOf('{', at);
    const start = i + 1;
    for (; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) break;
    }
    const body = css.slice(start, i);
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim());
    from = i;
  }
  return out;
}

/* ----------------------------------------------------- expression evaluating */

interface Oklch {
  kind: 'oklch';
  l: number;
  c: number;
  h: number;
  alpha: number;
}
interface Rgb {
  kind: 'rgb';
  /** 0..1 */
  r: number;
  g: number;
  b: number;
  alpha: number;
}
type Color = Oklch | Rgb;
type Value = number | Color;

function splitTop(s: string, sep: ',' | ' '): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth === 0 && (sep === ',' ? ch === ',' : /\s/.test(ch))) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

class Evaluator {
  constructor(private readonly vars: Decls) {}

  value(name: string, seen: string[] = []): Value {
    if (seen.includes(name)) throw new Error(`theme.css: ${name} refers to itself (${seen.join(' → ')})`);
    const raw = this.vars.get(name);
    if (raw === undefined) throw new Error(`theme.css: ${name} is not defined`);
    return this.expr(raw, [...seen, name]);
  }

  number(name: string): number {
    const v = this.value(name);
    if (typeof v !== 'number') throw new Error(`theme.css: ${name} is a colour, a number was expected`);
    return v;
  }

  color(name: string): Color {
    const v = this.value(name);
    if (typeof v === 'number') throw new Error(`theme.css: ${name} is a number, a colour was expected`);
    return v;
  }

  /** A length expression in px (rem × 16). */
  length(src: string): number {
    return this.arith(src, []);
  }

  private expr(src: string, seen: string[]): Value {
    const s = src.trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) {
      const n = parseInt(s.slice(1), 16);
      return { kind: 'rgb', r: (n >> 16) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, alpha: 1 };
    }
    if (s === 'transparent') return { kind: 'rgb', r: 0, g: 0, b: 0, alpha: 0 };
    const fn = /^([a-z-]+)\(([\s\S]*)\)$/i.exec(s);
    if (fn && this.balanced(fn[2])) {
      const [, name, inner] = fn;
      switch (name) {
        case 'var':
          return this.value(inner.trim(), seen);
        case 'calc':
          return this.arith(inner, seen);
        case 'clamp': {
          const [lo, v, hi] = splitTop(inner, ',').map((p) => this.num(p, seen));
          return Math.min(Math.max(v, lo), hi);
        }
        case 'oklch': {
          const [l, c, h] = splitTop(inner, ' ').map((p) => this.num(p, seen));
          return { kind: 'oklch', l, c, h, alpha: 1 };
        }
        case 'rgba': {
          const [r, g, b, a] = splitTop(inner, ',').map((p) => this.num(p, seen));
          return { kind: 'rgb', r: r / 255, g: g / 255, b: b / 255, alpha: a };
        }
        case 'color-mix': {
          const [space, first, second] = splitTop(inner, ',');
          const [colorSrc, pct] = splitTop(first, ' ');
          if (space !== 'in oklab' || second !== 'transparent' || !pct?.endsWith('%')) {
            throw new Error(`theme.css: color-mix form not understood: ${s}`);
          }
          // Mixing with transparent (premultiplied) keeps the colour and scales its alpha.
          const base = this.expr(colorSrc, seen);
          if (typeof base === 'number') throw new Error(`theme.css: color-mix of a number: ${s}`);
          return { ...base, alpha: base.alpha * (parseFloat(pct) / 100) };
        }
      }
    }
    return this.arith(s, seen);
  }

  private balanced(s: string): boolean {
    let d = 0;
    for (const ch of s) {
      if (ch === '(') d++;
      if (ch === ')' && --d < 0) return false;
    }
    return d === 0;
  }

  private num(src: string, seen: string[]): number {
    const v = this.expr(src, seen);
    if (typeof v !== 'number') throw new Error(`theme.css: a colour where a number belongs: ${src}`);
    return v;
  }

  /** + - * / with parentheses over numbers, rem lengths (×16) and var()/calc(). */
  private arith(src: string, seen: string[]): number {
    const toks = src.match(/var\(--[\w-]+\)|[a-z-]+\(|\d*\.?\d+(?:rem|px|%)?|[-+*/()]|,/gi) ?? [];
    let i = 0;
    const peek = () => toks[i];
    const atom = (): number => {
      const t = toks[i++];
      if (t === undefined) throw new Error(`theme.css: expression ends early: ${src}`);
      if (t === '(') {
        const v = sum();
        i++;
        return v;
      }
      if (t === '-') return -atom();
      if (t.startsWith('var(')) return this.num(t, seen);
      if (/^[a-z-]+\($/i.test(t)) {
        // nested function: collect up to its closing parenthesis
        let depth = 1;
        let inner = '';
        while (depth > 0) {
          const u = toks[i++];
          if (u === undefined) throw new Error(`theme.css: unbalanced: ${src}`);
          if (u === '(' || u.endsWith('(')) depth++;
          if (u === ')') depth--;
          if (depth > 0) inner += `${u} `;
        }
        return this.num(`${t}${inner})`, seen);
      }
      const m = /^(\d*\.?\d+)(rem|px|%)?$/.exec(t);
      if (!m) throw new Error(`theme.css: token not understood: ${t} in ${src}`);
      const n = parseFloat(m[1]);
      return m[2] === 'rem' ? n * 16 : n;
    };
    const product = (): number => {
      let v = atom();
      while (peek() === '*' || peek() === '/') v = toks[i++] === '*' ? v * atom() : v / atom();
      return v;
    };
    const sum = (): number => {
      let v = product();
      while (peek() === '+' || peek() === '-') v = toks[i++] === '+' ? v + product() : v - product();
      return v;
    };
    return sum();
  }
}

/* ------------------------------------------------------------- colour maths */

export interface Rgba8 {
  r: number;
  g: number;
  b: number;
  a: number;
}

function toSrgb8(c: Color): Rgba8 {
  let r: number;
  let g: number;
  let b: number;
  if (c.kind === 'rgb') {
    ({ r, g, b } = c);
  } else {
    const hr = (c.h * Math.PI) / 180;
    const A = c.c * Math.cos(hr);
    const B = c.c * Math.sin(hr);
    const l_ = c.l + 0.3963377774 * A + 0.2158037573 * B;
    const m_ = c.l - 0.1055613458 * A - 0.0638541728 * B;
    const s_ = c.l - 0.0894841775 * A - 1.291485548 * B;
    const l = l_ ** 3;
    const m = m_ ** 3;
    const s = s_ ** 3;
    const lin = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    [r, g, b] = lin.map((v) => {
      const x = Math.min(Math.max(v, 0), 1);
      return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    });
  }
  const q = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 255);
  return { r: q(r), g: q(g), b: q(b), a: q(c.alpha) };
}

export function hex(c: Rgba8, withAlpha = c.a !== 255): string {
  const h = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return withAlpha ? `#${h(c.a)}${h(c.r)}${h(c.g)}${h(c.b)}` : `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function parseHex(s: string): Rgba8 {
  const m = /^#([0-9A-F]{2})?([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/i.exec(s);
  if (!m) throw new Error(`not a colour: ${s}`);
  const n = (x: string) => parseInt(x, 16);
  return { a: m[1] ? n(m[1]) : 255, r: n(m[2]), g: n(m[3]), b: n(m[4]) };
}

/** A translucent colour painted over an opaque ground, as the browser composites it. */
export function over(fg: Rgba8, bg: Rgba8): Rgba8 {
  const a = fg.a / 255;
  const mix = (f: number, b: number) => Math.round(f * a + b * (1 - a));
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 255 };
}

export function contrast(x: Rgba8, y: Rgba8): number {
  const lum = (c: Rgba8) => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

/* ------------------------------------------------------------ the sources */

interface Choices {
  accentHue: Record<Tone, number>;
  accentL: Record<Tone, { light: number; dark: number }>;
  tintHue: Record<string, number>;
  bgTintC: number;
  textTintC: number;
  iconC: Record<string, number>;
  radiusScale: Record<string, number>;
  spacingRem: Record<string, number>;
}

function readRecord(src: string, name: string): Record<string, number> {
  const m = new RegExp(`const ${name}\\b[^=]*=\\s*\\{([^}]*)\\}`).exec(src);
  if (!m) throw new Error(`${THEME_TS}: ${name} not found`);
  const out: Record<string, number> = {};
  for (const e of m[1].matchAll(/(\w+)\s*:\s*([\d.]+)/g)) out[e[1]] = Number(e[2]);
  return out;
}

function readAccentL(src: string): Record<Tone, { light: number; dark: number }> {
  const m = /const ACCENT_L\b[^=]*=\s*\{([\s\S]*?)\n\};/.exec(src);
  if (!m) throw new Error(`${THEME_TS}: ACCENT_L not found`);
  const out = {} as Record<Tone, { light: number; dark: number }>;
  for (const e of m[1].matchAll(/(\w+)\s*:\s*\{\s*light:\s*([\d.]+),\s*dark:\s*([\d.]+)\s*\}/g)) {
    out[e[1] as Tone] = { light: Number(e[2]), dark: Number(e[3]) };
  }
  for (const t of TONES) if (!out[t]) throw new Error(`${THEME_TS}: ACCENT_L lacks ${t}`);
  return out;
}

function readConst(src: string, name: string): number {
  const m = new RegExp(`const ${name}\\s*=\\s*([\\d.]+)`).exec(src);
  if (!m) throw new Error(`${THEME_TS}: ${name} not found`);
  return Number(m[1]);
}

function readChoices(root: string): Choices {
  const src = readFileSync(path.join(root, THEME_TS), 'utf-8');
  const accentHue = readRecord(src, 'ACCENT_HUE') as Record<Tone, number>;
  for (const t of TONES) if (typeof accentHue[t] !== 'number') throw new Error(`${THEME_TS}: ACCENT_HUE lacks ${t}`);
  return {
    accentHue,
    accentL: readAccentL(src),
    tintHue: readRecord(src, 'TINT_HUE'),
    bgTintC: readConst(src, 'BG_TINT_C'),
    textTintC: readConst(src, 'TEXT_TINT_C'),
    iconC: readRecord(src, 'ICON_C'),
    radiusScale: readRecord(src, 'RADIUS_SCALE'),
    spacingRem: readRecord(src, 'SPACING_REM'),
  };
}

function readModuleColors(root: string): Record<string, Tone> {
  const src = readFileSync(path.join(root, MODULE_COLORS_TS), 'utf-8');
  const out: Record<string, Tone> = {};
  for (const m of src.matchAll(/^\s*(\w+):\s*\{\s*bg:\s*"bg-icon-(\w+)-solid"/gm)) {
    if (!(TONES as readonly string[]).includes(m[2])) throw new Error(`${MODULE_COLORS_TS}: ${m[1]} uses unknown tone ${m[2]}`);
    out[m[1]] = m[2] as Tone;
  }
  if (Object.keys(out).length === 0) throw new Error(`${MODULE_COLORS_TS}: no MODULE_COLORS rows found`);
  return out;
}

/* ------------------------------------------------------------ computing */

/** One appearance: theme + the user's choices, as applyTheme sets them inline. */
interface Settings {
  theme: Theme;
  accent: Tone;
  /** „Wie das Gerät" (0.1.2 Native): a free hue with its fitted pair, in place of `accent`. */
  accentAt?: { h: number; light: number; dark: number };
  bgTint: string;
  textTint: string;
  iconVivid: string;
}

const DEFAULTS: Omit<Settings, 'theme'> = { accent: 'blue', bgTint: 'neutral', textTint: 'neutral', iconVivid: 'standard' };

const ROLE_VARS = {
  background: '--background',
  surface: '--surface',
  surface2: '--surface-2',
  line: '--line',
  lineStrong: '--line-strong',
  toggleOff: '--toggle-off',
  text: '--text',
  textMuted: '--text-muted',
  accent: '--accent',
  accentFg: '--accent-fg',
  accentSoft: '--accent-soft',
  danger: '--danger',
  dangerFg: '--danger-fg',
  dangerSoft: '--danger-soft',
  warning: '--warning',
  warningFg: '--warning-fg',
  warningSoft: '--warning-soft',
  safe: '--safe',
  safeFg: '--safe-fg',
  safeSoft: '--safe-soft',
  voteJa: '--vote-ja',
  voteJaSoft: '--vote-ja-soft',
  voteJaSolid: '--vote-ja-solid',
  voteEgal: '--vote-egal',
  voteEgalSoft: '--vote-egal-soft',
  voteEgalSolid: '--vote-egal-solid',
  voteNein: '--vote-nein',
  voteNeinSoft: '--vote-nein-soft',
  voteNeinSolid: '--vote-nein-solid',
} as const;

type RoleName = keyof typeof ROLE_VARS | `icon${Capitalize<Tone>}` | `icon${Capitalize<Tone>}Soft` | `icon${Capitalize<Tone>}Solid`;

const cap = <T extends string>(s: T) => (s[0].toUpperCase() + s.slice(1)) as Capitalize<T>;

function roleVars(): [RoleName, string][] {
  const out: [RoleName, string][] = Object.entries(ROLE_VARS) as [RoleName, string][];
  for (const t of TONES) {
    out.push([`icon${cap(t)}`, `--icon-${t}`]);
    out.push([`icon${cap(t)}Soft`, `--icon-${t}-soft`]);
    out.push([`icon${cap(t)}Solid`, `--icon-${t}-solid`]);
  }
  return out;
}

function roleVar(role: RoleName): string {
  const v = roleVars().find(([r]) => r === role);
  if (!v) throw new Error(`unknown role ${role}`);
  return v[1];
}

interface Computed {
  hex: string;
  oklch?: { l: number; c: number; h: number; alpha: number };
}

class Model {
  readonly root: Decls;
  readonly dark: Decls;
  readonly themeInline: Decls;

  constructor(
    css: string,
    readonly choices: Choices,
  ) {
    const clean = stripComments(css);
    this.root = blocks(clean, ':root');
    this.dark = blocks(clean, '.dark');
    this.themeInline = blocks(clean, '@theme inline');
  }

  evaluator(s: Settings): Evaluator {
    const vars: Decls = new Map(this.root);
    if (s.theme === 'dark') for (const [k, v] of this.dark) vars.set(k, v);
    for (const [k, v] of this.themeInline) if (!vars.has(k)) vars.set(k, v);
    const ch = this.choices;
    // What applyTheme() writes inline on <html> — it wins over :root and .dark.
    const a = s.accentAt ?? { h: ch.accentHue[s.accent], ...ch.accentL[s.accent] };
    vars.set('--accent-h', String(a.h));
    vars.set('--accent-l-light', String(a.light));
    vars.set('--accent-l-dark', String(a.dark));
    vars.set('--bg-c', s.bgTint === 'neutral' ? '0' : String(ch.bgTintC));
    vars.set('--bg-h', s.bgTint === 'neutral' ? '0' : String(ch.tintHue[s.bgTint]));
    vars.set('--text-c', s.textTint === 'neutral' ? '0' : String(ch.textTintC));
    vars.set('--text-h', s.textTint === 'neutral' ? '0' : String(ch.tintHue[s.textTint]));
    vars.set('--icon-c', String(ch.iconC[s.iconVivid]));
    return new Evaluator(vars);
  }

  roles(s: Settings): Record<RoleName, Computed> {
    const ev = this.evaluator(s);
    const out = {} as Record<RoleName, Computed>;
    for (const [role, v] of roleVars()) {
      const c = ev.color(v);
      const round = (n: number) => Math.round(n * 1e4) / 1e4;
      out[role] = {
        hex: hex(toSrgb8(c)),
        ...(c.kind === 'oklch' ? { oklch: { l: round(c.l), c: round(c.c), h: round(c.h), alpha: round(c.alpha) } } : {}),
      };
    }
    return out;
  }

  /** Only the named roles, as 8-bit hex — for the per-hue fit, where all roles would be slow. */
  hexOf<R extends RoleName>(s: Settings, names: readonly R[]): Record<R, string> {
    const ev = this.evaluator(s);
    const out = {} as Record<R, string>;
    for (const n of names) out[n] = hex(toSrgb8(ev.color(roleVar(n))));
    return out;
  }

  /** Radii in px at radius scale 1 (multiply by the roundness factor). */
  radii(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.themeInline) {
      const m = /^--radius-(\w+)$/.exec(k);
      if (!m) continue;
      const vars: Decls = new Map(this.root);
      vars.set('--radius-scale', '1');
      out[m[1]] = new Evaluator(vars).length(v);
    }
    if (Object.keys(out).length === 0) throw new Error(`${THEME_CSS}: no --radius-* steps found`);
    return out;
  }
}

/* ------------------------------------------------------------ the model as data */

interface TokenData {
  source: string[];
  roles: Record<Theme, Record<string, Computed>>;
  accentByHue: Record<Tone, Record<Theme, { accent: string; accentSoft: string }>>;
  backgroundTints: Record<string, Record<Theme, { background: string; surface: string; surface2: string }>>;
  textTints: Record<string, Record<Theme, { text: string; textMuted: string; line: string; lineStrong: string }>>;
  iconVivid: Record<string, Record<Theme, Record<string, string>>>;
  moduleColors: Record<string, Tone>;
  radiusPx: Record<string, number>;
  roundness: Record<string, number>;
  spacingUnitPx: Record<string, number>;
  /** „Wie das Gerät" (0.1.2 Native): one fitted row per whole hue. */
  deviceAccent: DeviceAccent;
  /** The worst cell per pair and theme over every appearance (all cells are recomputed by verify). */
  aaPairs: AaSummary[];
}

interface AaSummary {
  name: string;
  theme: Theme;
  min: number;
  worst: number;
  worstAt: string;
  cells: number;
}

interface AaPair {
  name: string;
  min: number;
  fg: (r: Record<string, string>) => string;
  /** Translucent layers under the foreground, bottom first, over the ground. */
  under?: (r: Record<string, string>) => string[];
  bg: (r: Record<string, string>) => string;
}

interface AaResult {
  name: string;
  appearance: string;
  ratio: number;
  min: number;
}

const GROUNDS = ['background', 'surface', 'surface2'] as const;

/** The pairs 0.1.2 measures, written once; verify() computes them on generated values. */
function aaPairs(): AaPair[] {
  const pairs: AaPair[] = [];
  for (const g of GROUNDS) {
    pairs.push({ name: `text on ${g}`, min: 4.5, fg: (r) => r.text, bg: (r) => r[g] });
    pairs.push({ name: `textMuted on ${g}`, min: 4.5, fg: (r) => r.textMuted, bg: (r) => r[g] });
    pairs.push({ name: `lineStrong on ${g}`, min: 3, fg: (r) => r.lineStrong, bg: (r) => r[g] });
    for (const role of ['accent', 'danger', 'warning', 'safe']) {
      pairs.push({ name: `${role} on ${role}Soft over ${g}`, min: 4.5, fg: (r) => r[role], under: (r) => [r[`${role}Soft`]], bg: (r) => r[g] });
    }
    for (const t of TONES) {
      const T = cap(t);
      pairs.push({ name: `icon${T} on icon${T}Soft over ${g}`, min: 4.5, fg: (r) => r[`icon${T}`], under: (r) => [r[`icon${T}Soft`]], bg: (r) => r[g] });
    }
  }
  for (const role of ['accent', 'danger', 'warning', 'safe']) {
    pairs.push({ name: `${role}Fg on ${role}`, min: 4.5, fg: (r) => r[`${role}Fg`], bg: (r) => r[role] });
  }
  for (const t of TONES) {
    const T = cap(t);
    pairs.push({ name: `white on icon${T}Solid`, min: 4.5, fg: () => '#FFFFFF', bg: (r) => r[`icon${T}Solid`] });
  }
  pairs.push({ name: 'white knob on toggleOff', min: 3, fg: () => '#FFFFFF', bg: (r) => r.toggleOff });
  return pairs;
}

/**
 * Cells that compute short of their line although 0.1.2 records them as held,
 * each with the reason and who decides. A listed cell must still compute at
 * exactly its recorded ratio: if it gets worse, or if it passes, the check
 * fails — so the list cannot outlive its reason.
 */
const KNOWN_SHORT: { name: string; appearance: RegExp; ratio: number; why: string }[] = [];

function knownShort(res: AaResult) {
  return KNOWN_SHORT.find((k) => k.name === res.name && k.appearance.test(res.appearance));
}

function evalPair(p: AaPair, r: Record<string, string>): number {
  let ground = parseHex(p.bg(r));
  if (ground.a !== 255) throw new Error(`${p.name}: the ground is not opaque`);
  for (const layer of p.under?.(r) ?? []) ground = over(parseHex(layer), ground);
  const fg = over(parseHex(p.fg(r)), ground);
  return contrast(fg, ground);
}

/** Every appearance a user can choose that 0.1.2 guarantees, as flat role tables. */
function appearances(d: TokenData): { name: string; roles: Record<string, string> }[] {
  const out: { name: string; roles: Record<string, string> }[] = [];
  for (const theme of THEMES) {
    const base = Object.fromEntries(Object.entries(d.roles[theme]).map(([k, v]) => [k, v.hex]));
    for (const [bgTint, bgv] of Object.entries(d.backgroundTints)) {
      for (const [textTint, tv] of Object.entries(d.textTints)) {
        out.push({ name: `${theme} · ground ${bgTint} · text ${textTint}`, roles: { ...base, ...bgv[theme], ...tv[theme] } });
      }
    }
    for (const [vivid, iv] of Object.entries(d.iconVivid)) out.push({ name: `${theme} · icons ${vivid}`, roles: { ...base, ...iv[theme] } });
    // The accent at each of the eight hues, over every ground tint (0.1.2 „Accent lightness per hue").
    for (const t of TONES) {
      for (const [bgTint, bgv] of Object.entries(d.backgroundTints)) {
        out.push({ name: `${theme} · accent ${t} · ground ${bgTint}`, roles: { ...base, ...bgv[theme], ...d.accentByHue[t][theme] } });
      }
    }
  }
  return out;
}

function computeAa(d: TokenData): AaResult[] {
  const out: AaResult[] = [];
  const pairs = aaPairs();
  for (const a of appearances(d)) {
    for (const p of pairs) out.push({ name: p.name, appearance: a.name, ratio: Math.round(evalPair(p, a.roles) * 100) / 100, min: p.min });
  }
  return out;
}

function summarize(results: AaResult[]): AaSummary[] {
  const by = new Map<string, AaSummary>();
  for (const r of results) {
    const theme = r.appearance.split(' · ')[0] as Theme;
    const k = `${theme}|${r.name}`;
    const cur = by.get(k);
    if (!cur) by.set(k, { name: r.name, theme, min: r.min, worst: r.ratio, worstAt: r.appearance, cells: 1 });
    else {
      cur.cells += 1;
      if (r.ratio < cur.worst) Object.assign(cur, { worst: r.ratio, worstAt: r.appearance });
    }
  }
  return [...by.values()];
}

/* ------------------------------------------------------------ „Wie das Gerät": every whole hue */

/*
 * 0.1.2 Native (Aras 3496aq): the native apps offer the device's own accent. Only its hue is
 * taken; chroma stays --accent-c, and the light/dark L come from the rule of „Accent lightness
 * per hue", fitted here for every whole hue 0–359 the same way the eight rows were: the tightest
 * L at which `accent` on `accentSoft` holds on all three grounds under all five background tints,
 * measured on the painted 8-bit value, one step further when the fit lands closer than 0.05 to
 * 4.5 — and `accentFg` on `accent` keeps 4.5. verify() proves the fit gives the eight recorded
 * rows of theme.ts back, so the 360 rows cannot follow another rule than the eight.
 */
const DEVICE_HUES = 360;
/** A device colour below this OKLCH chroma has no hue to take: the accent falls back to Blau. */
const DEVICE_GREY_BELOW = 0.03;
const DEVICE_FALLBACK: Tone = 'blue';
/** 0.1.2 „Blue moves once": a fit closer than 0.05 to 4.5 goes one step further. */
const FIT_LINE = 4.55;
const FG_LINE = 4.5;
const L_RANGE = { light: { from: 0.7, to: 0.3 }, dark: { from: 0.5, to: 0.9 } } as const;

type Grounds = Record<Theme, string[]>;

interface DeviceRow {
  h: number;
  light: number;
  dark: number;
  /** The painted colours of this row: accent, accentSoft, accentFg. */
  colors: Record<Theme, { accent: string; accentSoft: string; accentFg: string }>;
  /** Tightest accent-on-soft cell and accentFg on accent, as fitted. */
  soft: Record<Theme, number>;
  fg: Record<Theme, number>;
}

interface DeviceAccent {
  chroma: number;
  greyBelow: number;
  fallback: Tone;
  rows: DeviceRow[];
  /** sRGB device colours with the row the rule picks (null = fallback), for every implementation of the lookup. */
  vectors: { srgb: string; row: number | null }[];
}

const ACCENT_TRIPLE = ['accent', 'accentSoft', 'accentFg'] as const;

function cellAt(c: { accent: string; accentSoft: string; accentFg: string }, grounds: string[]) {
  let soft = Infinity;
  for (const g of grounds) {
    const ground = over(parseHex(c.accentSoft), parseHex(g));
    soft = Math.min(soft, contrast(over(parseHex(c.accent), ground), ground));
  }
  const fg = contrast(over(parseHex(c.accentFg), parseHex(c.accent)), parseHex(c.accent));
  return { soft: Math.round(soft * 100) / 100, fg: Math.round(fg * 100) / 100 };
}

/**
 * The tightest L for one hue and theme: walking from the loose end of the range, the first L
 * that holds. `start` (the neighbour hue's L, three steps looser) only shortens the walk; a start
 * that already holds is no start, and the walk begins at the loose end.
 */
function fitL(model: Model, grounds: Grounds, theme: Theme, h: number, start?: number) {
  const { from, to } = L_RANGE[theme];
  const dir = to > from ? 1 : -1;
  const at = (L: number) => {
    const c = model.hexOf({ theme, ...DEFAULTS, accentAt: { h, light: L, dark: L } }, ACCENT_TRIPLE);
    const cell = cellAt(c, grounds[theme]);
    return { L, colors: c, ...cell, holds: cell.soft >= FIT_LINE && cell.fg >= FG_LINE };
  };
  let first = from;
  if (start !== undefined) {
    const s = Math.round((start - dir * 0.03) * 100) / 100;
    if ((dir > 0 ? s > from : s < from) && !at(s).holds) first = s;
  }
  for (let i = 0; ; i++) {
    const L = Math.round((first + dir * i * 0.01) * 100) / 100;
    if ((dir > 0 && L > to) || (dir < 0 && L < to)) throw new Error(`hue ${h}: no ${theme} L in ${from}–${to} holds ${FIT_LINE}`);
    const r = at(L);
    if (r.holds) return { L: r.L, colors: r.colors, soft: r.soft, fg: r.fg };
  }
}

function deviceRow(model: Model, grounds: Grounds, h: number, prev?: DeviceRow): DeviceRow {
  const light = fitL(model, grounds, 'light', h, prev?.light);
  const dark = fitL(model, grounds, 'dark', h, prev?.dark);
  return {
    h,
    light: light.L,
    dark: dark.L,
    colors: { light: light.colors, dark: dark.colors },
    soft: { light: light.soft, dark: dark.soft },
    fg: { light: light.fg, dark: dark.fg },
  };
}

/** sRGB (8-bit) → OKLCH chroma and hue, the inverse of toSrgb8's OKLab step. */
export function oklchOf(c: Rgba8): { c: number; h: number } {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = [lin(c.r), lin(c.g), lin(c.b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { c: Math.hypot(A, B), h: (h + 360) % 360 };
}

/** The row „Wie das Gerät" uses for a device colour: its whole hue, or null (grey → Blau). */
export function deviceAccentRow(c: Rgba8): number | null {
  const o = oklchOf(c);
  if (o.c < DEVICE_GREY_BELOW) return null;
  return Math.round(o.h) % DEVICE_HUES;
}

/** Device colours for the lookup's vectors: greys, the eight tones, typical system accents, the wrap at 359.5°. */
const DEVICE_VECTOR_COLOURS = [
  '#000000', '#FFFFFF', '#808080', '#7F7F86',
  '#0078D4', '#007AFF', '#3584E4', '#6750A4', '#B3261E', '#FF9500', '#34C759', '#AF52DE', '#FF2D55',
  '#E01B24', '#2EC27E', '#F6D32D', '#986A44', '#00B7C3', '#C239B3', '#FF4F9A', '#D0BCFF', '#4A4458',
];

/** The fifteen grounds a soft cell is measured over, per theme: three grounds × five background tints. */
function groundsOf(tints: TokenData['backgroundTints']): Grounds {
  const out = { light: [], dark: [] } as Grounds;
  for (const theme of THEMES) for (const t of Object.values(tints)) out[theme].push(t[theme].background, t[theme].surface, t[theme].surface2);
  return out;
}

/** The eight recorded rows of theme.ts, recomputed by the fit (verify compares). */
export function fitTones(root: string): Record<Tone, { light: number; dark: number }> {
  const d = build(root);
  const out = {} as Record<Tone, { light: number; dark: number }>;
  for (const t of TONES) {
    const r = d.deviceAccent.rows[readChoices(root).accentHue[t]];
    out[t] = { light: r.light, dark: r.dark };
  }
  return out;
}

function deviceAccent(model: Model, grounds: Grounds, chroma: number): DeviceAccent {
  const rows: DeviceRow[] = [];
  for (let h = 0; h < DEVICE_HUES; h++) rows.push(deviceRow(model, grounds, h, rows[h - 1]));
  return {
    chroma,
    greyBelow: DEVICE_GREY_BELOW,
    fallback: DEVICE_FALLBACK,
    rows,
    vectors: DEVICE_VECTOR_COLOURS.map((srgb) => ({ srgb, row: deviceAccentRow(parseHex(srgb)) })),
  };
}

function build(root: string): TokenData {
  const css = readFileSync(path.join(root, THEME_CSS), 'utf-8');
  const choices = readChoices(root);
  const model = new Model(css, choices);
  const at = (theme: Theme, over_: Partial<Settings> = {}) => model.roles({ theme, ...DEFAULTS, ...over_ });

  const roles = { light: at('light'), dark: at('dark') } as TokenData['roles'];
  const accentByHue = {} as TokenData['accentByHue'];
  for (const t of TONES) {
    accentByHue[t] = {} as Record<Theme, { accent: string; accentSoft: string }>;
    for (const theme of THEMES) {
      const r = at(theme, { accent: t });
      accentByHue[t][theme] = { accent: r.accent.hex, accentSoft: r.accentSoft.hex };
    }
  }
  const tints = ['neutral', ...Object.keys(choices.tintHue)];
  const backgroundTints: TokenData['backgroundTints'] = {};
  const textTints: TokenData['textTints'] = {};
  for (const tint of tints) {
    backgroundTints[tint] = {} as TokenData['backgroundTints'][string];
    textTints[tint] = {} as TokenData['textTints'][string];
    for (const theme of THEMES) {
      const b = at(theme, { bgTint: tint });
      backgroundTints[tint][theme] = { background: b.background.hex, surface: b.surface.hex, surface2: b.surface2.hex };
      const x = at(theme, { textTint: tint });
      textTints[tint][theme] = { text: x.text.hex, textMuted: x.textMuted.hex, line: x.line.hex, lineStrong: x.lineStrong.hex };
    }
  }
  const iconVivid: TokenData['iconVivid'] = {};
  for (const vivid of Object.keys(choices.iconC)) {
    iconVivid[vivid] = {} as Record<Theme, Record<string, string>>;
    for (const theme of THEMES) {
      const r = at(theme, { iconVivid: vivid });
      const row: Record<string, string> = {};
      for (const t of TONES) for (const suffix of ['', 'Soft', 'Solid']) {
        const k = `icon${cap(t)}${suffix}` as RoleName;
        row[k] = r[k].hex;
      }
      iconVivid[vivid][theme] = row;
    }
  }
  const unit = (rem: number) => Math.round(rem * 16 * 100) / 100;
  const grounds = groundsOf(backgroundTints);
  const chroma = model.evaluator({ theme: 'light', ...DEFAULTS }).number('--accent-c');
  const data: TokenData = {
    source: [THEME_CSS, THEME_TS, MODULE_COLORS_TS],
    roles,
    accentByHue,
    backgroundTints,
    textTints,
    iconVivid,
    moduleColors: readModuleColors(root),
    radiusPx: model.radii(),
    roundness: choices.radiusScale,
    spacingUnitPx: Object.fromEntries(Object.entries(choices.spacingRem).map(([k, v]) => [k, unit(v)])),
    deviceAccent: deviceAccent(model, grounds, chroma),
    aaPairs: [],
  };
  data.aaPairs = summarize(computeAa(data));
  return data;
}

/* ------------------------------------------------------------ platform writers */

const HEAD = 'Generated by scripts/native-shared/tokens.ts from src/styles/theme.css — do not edit; run `pnpm native:gen`.';
const ROLE_ORDER = (d: TokenData) => Object.keys(d.roles.light);

function kotlin(d: TokenData): string {
  const c = (h: string) => `Color(0x${parseHex(h).a.toString(16).padStart(2, '0').toUpperCase()}${hex(parseHex(h), false).slice(1)})`;
  const roles = ROLE_ORDER(d);
  const colorsObj = (theme: Theme) =>
    `val ${cap(theme)}AregolandColors = AregolandColors(\n${roles.map((r) => `    ${r} = ${c(d.roles[theme][r].hex)},`).join('\n')}\n)`;
  const scheme = (theme: Theme) => {
    const f = theme === 'light' ? 'lightColorScheme' : 'darkColorScheme';
    return `    ${f}(
        primary = c.accent, onPrimary = c.accentFg, primaryContainer = c.accentSoft, onPrimaryContainer = c.accent,
        secondary = c.accent, onSecondary = c.accentFg, tertiary = c.accent, onTertiary = c.accentFg,
        secondaryContainer = c.accentSoft, onSecondaryContainer = c.accent,
        tertiaryContainer = c.accentSoft, onTertiaryContainer = c.accent,
        inverseSurface = o.surface, inverseOnSurface = o.text, inversePrimary = o.accent,
        surfaceTint = c.accent, surfaceBright = c.surface, surfaceDim = c.surface2, scrim = Color.Black,
        background = c.background, onBackground = c.text,
        surface = c.surface, onSurface = c.text, surfaceVariant = c.surface2, onSurfaceVariant = c.textMuted,
        surfaceContainer = c.surface, surfaceContainerHigh = c.surface2, surfaceContainerHighest = c.surface2,
        surfaceContainerLow = c.surface, surfaceContainerLowest = c.background,
        outline = c.lineStrong, outlineVariant = c.line,
        error = c.danger, onError = c.dangerFg, errorContainer = c.dangerSoft, onErrorContainer = c.danger,
    )`;
  };
  const toneMap = (theme: Theme) =>
    TONES.map((t) => `        AccentTone.${t.toUpperCase()} to (${c(d.accentByHue[t][theme].accent)} to ${c(d.accentByHue[t][theme].accentSoft)}),`).join('\n');
  const tintMap = (theme: Theme) =>
    Object.entries(d.backgroundTints)
      .map(([k, v]) => `        "${k}" to listOf(${c(v[theme].background)}, ${c(v[theme].surface)}, ${c(v[theme].surface2)}),`)
      .join('\n');
  const textTintMap = (theme: Theme) =>
    Object.entries(d.textTints)
      .map(([k, v]) => `        "${k}" to listOf(${c(v[theme].text)}, ${c(v[theme].textMuted)}, ${c(v[theme].line)}, ${c(v[theme].lineStrong)}),`)
      .join('\n');
  return `// ${HEAD}
// Card: 0 App Module.md 0.1.2. Our roles replace Material's; every Material slot a component reads is mapped onto them
// (containers = accentSoft, inverse = the other appearance, 4075j) — none keeps Material's baseline lilac.
package eu.aregoland.tokens

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Every role of 0.1.2 — read through LocalAregolandColors, not through MaterialTheme. */
@Immutable
data class AregolandColors(
${roles.map((r) => `    val ${r}: Color,`).join('\n')}
)

${colorsObj('light')}

${colorsObj('dark')}

val LocalAregolandColors = staticCompositionLocalOf { LightAregolandColors }

fun aregolandColorScheme(dark: Boolean): ColorScheme {
    val c = if (dark) DarkAregolandColors else LightAregolandColors
    // The inverse slots (Snackbar, 0.1.20) take the other appearance's roles, as Material's do.
    val o = if (dark) LightAregolandColors else DarkAregolandColors
    return if (dark) {
${scheme('dark').replace(/^/gm, '    ')}
    } else {
${scheme('light').replace(/^/gm, '    ')}
    }
}

/** The eight palette tones; „Wie das Gerät" (O4) reads AregolandDeviceAccent instead. */
enum class AccentTone { ${TONES.map((t) => t.toUpperCase()).join(', ')} }

/** Accent and its soft tint per hue: first = accent, second = accentSoft. */
object AregolandAccents {
    val light: Map<AccentTone, Pair<Color, Color>> = mapOf(
${toneMap('light')}
    )
    val dark: Map<AccentTone, Pair<Color, Color>> = mapOf(
${toneMap('dark')}
    )
}

/** Ground tints: background, surface, surface2. */
object AregolandGroundTints {
    val light: Map<String, List<Color>> = mapOf(
${tintMap('light')}
    )
    val dark: Map<String, List<Color>> = mapOf(
${tintMap('dark')}
    )
}

/** Text tints: text, textMuted, line, lineStrong. */
object AregolandTextTints {
    val light: Map<String, List<Color>> = mapOf(
${textTintMap('light')}
    )
    val dark: Map<String, List<Color>> = mapOf(
${textTintMap('dark')}
    )
}

/** Module → palette tone (MODULE_COLORS). */
val ModuleTones: Map<String, AccentTone> = mapOf(
${Object.entries(d.moduleColors).map(([m, t]) => `    "${m}" to AccentTone.${t.toUpperCase()},`).join('\n')}
)

/** Corner radii at roundness "normal"; multiply by AregolandShape.roundness[choice]. */
object AregolandShape {
${Object.entries(d.radiusPx).map(([k, v]) => `    val radius${cap(k.replace(/^(\d)/, 'X$1'))}: Dp = ${v}.dp`).join('\n')}
    val roundness: Map<String, Float> = mapOf(${Object.entries(d.roundness).map(([k, v]) => `"${k}" to ${v}f`).join(', ')})
}

/** The spacing unit (Tailwind --spacing) per density; every gap is a multiple of it. */
object AregolandSpacing {
    val unit: Map<String, Dp> = mapOf(${Object.entries(d.spacingUnitPx).map(([k, v]) => `"${k}" to ${v}.dp`).join(', ')})
}
`;
}

function swiftName(role: string): string {
  return `ag${cap(role)}`;
}

function swift(d: TokenData): string {
  const roles = ROLE_ORDER(d);
  const rgb = (h: string) => {
    const c = parseHex(h);
    const f = (n: number) => (n / 255).toFixed(4);
    return `Color(.sRGB, red: ${f(c.r)}, green: ${f(c.g)}, blue: ${f(c.b)}, opacity: ${f(c.a)})`;
  };
  const toneTable = (theme: Theme) =>
    TONES.map((t) => `            .${t}: (${rgb(d.accentByHue[t][theme].accent)}, ${rgb(d.accentByHue[t][theme].accentSoft)}),`).join('\n');
  return `// ${HEAD}
// Card: 0 App Module.md 0.1.2. The roles live in AregolandTokens.xcassets (light + dark appearance);
// this file names them. Increase Contrast and the per-hue accents follow from the tables below.
import SwiftUI

public extension ShapeStyle where Self == Color {
${roles.map((r) => `    static var ${swiftName(r)}: Color { Color("${swiftName(r)}", bundle: .aregolandTokens) }`).join('\n')}
}

public extension Bundle {
    /// The bundle that carries AregolandTokens.xcassets; the app target sets it.
    nonisolated(unsafe) static var aregolandTokens: Bundle = .main
}

/// The eight palette tones; „Wie das Gerät" (O4) reads AregolandDeviceAccent instead.
public enum AccentTone: String, CaseIterable, Sendable { case ${TONES.join(', ')} }

public enum AregolandAccents {
    /// (accent, accentSoft) per hue and appearance.
    public static func colors(_ tone: AccentTone, dark: Bool) -> (accent: Color, soft: Color) {
        (dark ? darkTable : lightTable)[tone]!
    }
    static let lightTable: [AccentTone: (Color, Color)] = [
${toneTable('light')}
    ]
    static let darkTable: [AccentTone: (Color, Color)] = [
${toneTable('dark')}
    ]
}

/// Module → palette tone (MODULE_COLORS).
public let aregolandModuleTones: [String: AccentTone] = [
${Object.entries(d.moduleColors).map(([m, t]) => `    "${m}": .${t},`).join('\n')}
]

public enum AregolandShape {
${Object.entries(d.radiusPx).map(([k, v]) => `    public static let radius${cap(k.replace(/^(\d)/, 'X$1'))}: CGFloat = ${v}`).join('\n')}
    public static let roundness: [String: CGFloat] = [${Object.entries(d.roundness).map(([k, v]) => `"${k}": ${v}`).join(', ')}]
}

public enum AregolandSpacing {
    /// Points per spacing unit per density; every gap is a multiple of it.
    public static let unit: [String: CGFloat] = [${Object.entries(d.spacingUnitPx).map(([k, v]) => `"${k}": ${v}`).join(', ')}]
}
`;
}

function colorset(light: string, dark: string): string {
  const comp = (h: string) => {
    const c = parseHex(h);
    const f = (n: number) => (n / 255).toFixed(4);
    return { 'color-space': 'srgb', components: { alpha: f(c.a), blue: f(c.b), green: f(c.g), red: f(c.r) } };
  };
  return `${JSON.stringify(
    {
      colors: [
        { color: comp(light), idiom: 'universal' },
        { appearances: [{ appearance: 'luminosity', value: 'dark' }], color: comp(dark), idiom: 'universal' },
      ],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  )}\n`;
}

/** Which Windows system colour stands in for a role under a contrast theme. */
function hcSystemColor(role: string): string {
  if (/^(background|surface|surface2)$/.test(role)) return 'SystemColorWindowColor';
  if (/Fg$/.test(role)) return 'SystemColorHighlightTextColor';
  if (/^(accent|safe)$/.test(role)) return 'SystemColorHighlightColor';
  if (/Soft$/.test(role)) return 'SystemColorWindowColor';
  if (/Solid$/.test(role)) return 'SystemColorButtonFaceColor';
  if (role === 'textMuted') return 'SystemColorGrayTextColor';
  if (role === 'toggleOff') return 'SystemColorButtonTextColor';
  return 'SystemColorWindowTextColor';
}

function xaml(d: TokenData): string {
  const roles = ROLE_ORDER(d);
  const key = (r: string) => `Ag${cap(r)}`;
  const dict = (theme: Theme) =>
    roles
      .map((r) => `            <Color x:Key="${key(r)}Color">${d.roles[theme][r].hex}</Color>\n            <SolidColorBrush x:Key="${key(r)}Brush" Color="{ThemeResource ${key(r)}Color}" />`)
      .join('\n');
  const hc = roles
    .map((r) => `            <StaticResource x:Key="${key(r)}Color" ResourceKey="${hcSystemColor(r)}" />\n            <SolidColorBrush x:Key="${key(r)}Brush" Color="{ThemeResource ${hcSystemColor(r)}}" />`)
    .join('\n');
  const accents = TONES.flatMap((t) =>
    THEMES.map(
      (theme) =>
        `    <Color x:Key="AgAccent${cap(t)}${cap(theme)}Color">${d.accentByHue[t][theme].accent}</Color>\n    <Color x:Key="AgAccentSoft${cap(t)}${cap(theme)}Color">${d.accentByHue[t][theme].accentSoft}</Color>`,
    ),
  ).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${HEAD} -->
<!-- Card: 0 App Module.md 0.1.2. Light/Dark carry our measured roles; under a contrast theme
     (HighContrast) every role is replaced by a system colour — ours are never painted there. -->
<ResourceDictionary
    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
    <ResourceDictionary.ThemeDictionaries>
        <ResourceDictionary x:Key="Light">
${dict('light')}
        </ResourceDictionary>
        <ResourceDictionary x:Key="Dark">
${dict('dark')}
        </ResourceDictionary>
        <ResourceDictionary x:Key="HighContrast">
${hc}
        </ResourceDictionary>
    </ResourceDictionary.ThemeDictionaries>

    <!-- The accent at each of our eight hues, swapped in by the app when the user picks one; „Wie das Gerät" (O4) reads AregolandDeviceAccent.cs. -->
${accents}

    <!-- Module → palette tone (MODULE_COLORS): the app reads AgIcon<Tone>… for the module. -->
${Object.entries(d.moduleColors).map(([m, t]) => `    <x:String x:Key="AgModuleTone.${m}">${t}</x:String>`).join('\n')}

    <!-- Corner radii at roundness "normal" and the spacing unit per density. -->
${Object.entries(d.radiusPx).map(([k, v]) => `    <CornerRadius x:Key="AgRadius${cap(k)}">${v}</CornerRadius>`).join('\n')}
${Object.entries(d.roundness).map(([k, v]) => `    <x:Double x:Key="AgRoundness${cap(k)}">${v}</x:Double>`).join('\n')}
${Object.entries(d.spacingUnitPx).map(([k, v]) => `    <x:Double x:Key="AgSpacingUnit${cap(k)}">${v}</x:Double>`).join('\n')}
</ResourceDictionary>
`;
}

function cssColor(h: string): string {
  const c = parseHex(h);
  return c.a === 255 ? hex(c, false).toLowerCase() : `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.round((c.a / 255) * 1000) / 1000})`;
}

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

function adwaitaCss(d: TokenData): string {
  const roles = ROLE_ORDER(d);
  const vars = (theme: Theme, indent: string) => roles.map((r) => `${indent}--ag-${kebab(r)}: ${cssColor(d.roles[theme][r].hex)};`).join('\n');
  // libadwaita's own named colours, pointed at our roles.
  const adw = (indent: string) =>
    [
      ['window-bg-color', 'background'],
      ['window-fg-color', 'text'],
      ['view-bg-color', 'surface'],
      ['view-fg-color', 'text'],
      ['card-bg-color', 'surface'],
      ['card-fg-color', 'text'],
      ['dialog-bg-color', 'surface'],
      ['dialog-fg-color', 'text'],
      ['popover-bg-color', 'surface'],
      ['popover-fg-color', 'text'],
      ['headerbar-bg-color', 'background'],
      ['headerbar-fg-color', 'text'],
      ['sidebar-bg-color', 'surface2'],
      ['sidebar-fg-color', 'text'],
      ['accent-bg-color', 'accent'],
      ['accent-fg-color', 'accent-fg'],
      ['accent-color', 'accent'],
      ['destructive-bg-color', 'danger'],
      ['destructive-fg-color', 'danger-fg'],
      ['destructive-color', 'danger'],
      ['warning-bg-color', 'warning'],
      ['warning-fg-color', 'warning-fg'],
      ['warning-color', 'warning'],
      ['success-bg-color', 'safe'],
      ['success-fg-color', 'safe-fg'],
      ['success-color', 'safe'],
      ['error-bg-color', 'danger'],
      ['error-fg-color', 'danger-fg'],
      ['error-color', 'danger'],
    ]
      .map(([a, r]) => `${indent}--${a}: var(--ag-${r});`)
      .join('\n');
  const accentClasses = (theme: Theme, indent: string) =>
    TONES.map(
      (t) => `${indent}window.ag-accent-${t} {\n${indent}  --ag-accent: ${cssColor(d.accentByHue[t][theme].accent)};\n${indent}  --ag-accent-soft: ${cssColor(d.accentByHue[t][theme].accentSoft)};\n${indent}}`,
    ).join('\n');
  return `/* ${HEAD} */
/* Card: 0 App Module.md 0.1.2. Needs GTK >= 4.16 / libadwaita >= 1.6 (CSS variables, @media).
   Our roles take libadwaita's named colours only without a contrast preference; under the
   high-contrast setting libadwaita's own palette stays, and --ag-* follow it instead. */
:root {
${vars('light', '  ')}
}

${accentClasses('light', '')}

@media (prefers-color-scheme: dark) {
  :root {
${vars('dark', '    ')}
  }

${accentClasses('dark', '  ')}
}

@media (prefers-contrast: no-preference) {
  :root {
${adw('    ')}
  }
}

@media (prefers-contrast: more) {
  :root {
    --ag-background: var(--window-bg-color);
    --ag-surface: var(--view-bg-color);
    --ag-surface2: var(--view-bg-color);
    --ag-text: var(--window-fg-color);
    --ag-text-muted: var(--window-fg-color);
    --ag-line: var(--border-color);
    --ag-line-strong: var(--window-fg-color);
    --ag-accent: var(--accent-color);
    --ag-accent-fg: var(--accent-fg-color);
    --ag-accent-soft: var(--view-bg-color);
${roles
  .filter((r) => !/^(background|surface|surface2|text|textMuted|line|lineStrong|accent|accentFg|accentSoft)$/.test(r))
  .map((r) => `    --ag-${kebab(r)}: ${/Soft$/.test(r) ? 'var(--view-bg-color)' : /(Fg|Solid)$/.test(r) ? 'var(--window-bg-color)' : 'var(--window-fg-color)'};`)
  .join('\n')}
  }

  ${TONES.map((t) => `window.ag-accent-${t}`).join(', ')} {
    --ag-accent: var(--accent-color);
    --ag-accent-soft: var(--view-bg-color);
  }
}

/* Module → palette tone (MODULE_COLORS): the widget of a module carries the class ag-tone-<tone>. */
${TONES.map((t) => `.ag-tone-${t} { --ag-tone: var(--ag-icon-${t}); --ag-tone-soft: var(--ag-icon-${t}-soft); --ag-tone-solid: var(--ag-icon-${t}-solid); }`).join('\n')}
/* ${Object.entries(d.moduleColors).map(([m, t]) => `${m}=${t}`).join(' ')} */

/* Corner radii (px) at roundness "normal" (${Object.entries(d.roundness).map(([k, v]) => `${k} ×${v}`).join(', ')}),
   spacing unit (px) per density (${Object.entries(d.spacingUnitPx).map(([k, v]) => `${k} ${v}`).join(', ')}). */
:root {
${Object.entries(d.radiusPx).map(([k, v]) => `  --ag-radius-${k}: ${v}px;`).join('\n')}
  --ag-spacing-unit: ${d.spacingUnitPx.normal}px;
}
`;
}

/* „Wie das Gerät": the 360 rows per platform. accentFg does not depend on the hue (it is the role). */

const DEVICE_ARRAYS = ['lightAccent', 'lightSoft', 'darkAccent', 'darkSoft'] as const;
type DeviceArray = (typeof DEVICE_ARRAYS)[number];

function deviceArray(d: TokenData, a: DeviceArray): string[] {
  const theme: Theme = a.startsWith('light') ? 'light' : 'dark';
  const key = a.endsWith('Soft') ? 'accentSoft' : 'accent';
  return d.deviceAccent.rows.map((r) => hex(parseHex(r.colors[theme][key]), true));
}

/** ARGB hex words, 8 per line. */
function words(list: string[], fmt: (argb: string) => string, indent: string): string {
  const out: string[] = [];
  for (let i = 0; i < list.length; i += 8) out.push(indent + list.slice(i, i + 8).map((h) => fmt(h.slice(1))).join(', ') + ',');
  return out.join('\n');
}

const DEVICE_DOC = (d: TokenData) =>
  `„Wie das Gerät" (0 App Module.md 0.1.2 Native): row = the device accent's whole OKLCH hue (0–359); ` +
  `a device colour with chroma below ${d.deviceAccent.greyBelow} takes Blau instead. ` +
  `The lookup lives in the core and is proven by tokens.json → deviceAccent.vectors.`;

function kotlinDevice(d: TokenData): string {
  const arr = (a: DeviceArray) => `    val ${a}: LongArray = longArrayOf(\n${words(deviceArray(d, a), (w) => `0x${w}`, '        ')}\n    )`;
  return `// ${HEAD}
// ${DEVICE_DOC(d)}
package eu.aregoland.tokens

import androidx.compose.ui.graphics.Color

object AregolandDeviceAccent {
    const val HUES = ${DEVICE_HUES}
    const val GREY_BELOW = ${d.deviceAccent.greyBelow}f
    val fallback = AccentTone.${d.deviceAccent.fallback.toUpperCase()}

    /** (accent, accentSoft) of a row, painted for the appearance. */
    fun colors(row: Int, dark: Boolean): Pair<Color, Color> =
        if (dark) Color(darkAccent[row]) to Color(darkSoft[row]) else Color(lightAccent[row]) to Color(lightSoft[row])

${DEVICE_ARRAYS.map(arr).join('\n\n')}
}
`;
}

function swiftDevice(d: TokenData): string {
  const arr = (a: DeviceArray) => `    static let ${a}: [UInt32] = [\n${words(deviceArray(d, a), (w) => `0x${w}`, '        ')}\n    ]`;
  return `// ${HEAD}
// ${DEVICE_DOC(d)}
import SwiftUI

public enum AregolandDeviceAccent {
    public static let hues = ${DEVICE_HUES}
    public static let greyBelow = ${d.deviceAccent.greyBelow}
    public static let fallback = AccentTone.${d.deviceAccent.fallback}

    /// (accent, accentSoft) of a row, painted for the appearance.
    public static func colors(row: Int, dark: Bool) -> (accent: Color, soft: Color) {
        dark ? (color(darkAccent[row]), color(darkSoft[row])) : (color(lightAccent[row]), color(lightSoft[row]))
    }

    static func color(_ argb: UInt32) -> Color {
        let f = { (shift: UInt32) in Double((argb >> shift) & 0xFF) / 255 }
        return Color(.sRGB, red: f(16), green: f(8), blue: f(0), opacity: f(24))
    }

${DEVICE_ARRAYS.map(arr).join('\n\n')}
}
`;
}

function csharpDevice(d: TokenData): string {
  const arr = (a: DeviceArray) => `    public static readonly uint[] ${cap(a)} =\n    {\n${words(deviceArray(d, a), (w) => `0x${w}`, '        ')}\n    };`;
  return `// ${HEAD}
// ${DEVICE_DOC(d)}
namespace Aregoland.Tokens;

public static class AregolandDeviceAccent
{
    public const int Hues = ${DEVICE_HUES};
    public const double GreyBelow = ${d.deviceAccent.greyBelow};
    public const string Fallback = "${d.deviceAccent.fallback}";

    /// <summary>(accent, accentSoft) of a row as ARGB, for the appearance.</summary>
    public static (uint Accent, uint Soft) Colors(int row, bool dark) =>
        dark ? (DarkAccent[row], DarkSoft[row]) : (LightAccent[row], LightSoft[row]);

${DEVICE_ARRAYS.map(arr).join('\n\n')}
}
`;
}

function rustDevice(d: TokenData): string {
  const snake = (a: string) => a.replace(/([A-Z])/g, '_$1').toUpperCase();
  const arr = (a: DeviceArray) => `pub const ${snake(a)}: [u32; HUES] = [\n${words(deviceArray(d, a), (w) => `0x${w}`, '    ')}\n];`;
  return `// ${HEAD}
// ${DEVICE_DOC(d)}

pub const HUES: usize = ${DEVICE_HUES};
pub const GREY_BELOW: f64 = ${d.deviceAccent.greyBelow};
pub const FALLBACK: &str = "${d.deviceAccent.fallback}";

/// (accent, accent_soft) of a row as ARGB, for the appearance.
pub fn colors(row: usize, dark: bool) -> (u32, u32) {
    if dark { (DARK_ACCENT[row], DARK_SOFT[row]) } else { (LIGHT_ACCENT[row], LIGHT_SOFT[row]) }
}

${DEVICE_ARRAYS.map(arr).join('\n\n')}
`;
}

const DEVICE_FILES: Record<string, (d: TokenData) => string> = {
  'tokens/android/AregolandDeviceAccent.kt': kotlinDevice,
  'tokens/apple/AregolandDeviceAccent.swift': swiftDevice,
  'tokens/windows/AregolandDeviceAccent.cs': csharpDevice,
  'tokens/linux/device_accent.rs': rustDevice,
};

function outputs(d: TokenData): Output[] {
  const json = { ...d, generatedBy: 'scripts/native-shared/tokens.ts' };
  const out: Output[] = [
    { path: 'tokens/tokens.json', data: `${JSON.stringify(json, null, 2)}\n` },
    { path: 'tokens/android/AregolandTokens.kt', data: kotlin(d) },
    { path: 'tokens/apple/AregolandTokens.swift', data: swift(d) },
    { path: 'tokens/apple/AregolandTokens.xcassets/Contents.json', data: `${JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2)}\n` },
    { path: 'tokens/windows/AregolandTheme.xaml', data: xaml(d) },
    { path: 'tokens/linux/style.css', data: adwaitaCss(d) },
    ...Object.entries(DEVICE_FILES).map(([p, f]) => ({ path: p, data: f(d) })),
  ];
  for (const r of ROLE_ORDER(d)) {
    out.push({ path: `tokens/apple/AregolandTokens.xcassets/${swiftName(r)}.colorset/Contents.json`, data: colorset(d.roles.light[r].hex, d.roles.dark[r].hex) });
  }
  return out;
}

/* ------------------------------------------------------------ verify: read back */

function text(outs: Output[], p: string): string {
  const o = outs.find((x) => x.path === p);
  if (!o) throw new Error(`${p} was not generated`);
  return typeof o.data === 'string' ? o.data : Buffer.from(o.data).toString('utf-8');
}

/** Every role colour as each platform file states it, keyed `${theme}:${role}`. */
function readBack(outs: Output[], roles: string[]): Record<string, Record<string, string>> {
  const by: Record<string, Record<string, string>> = { android: {}, apple: {}, windows: {}, linux: {} };
  const kt = text(outs, 'tokens/android/AregolandTokens.kt');
  for (const theme of THEMES) {
    const blockM = new RegExp(`val ${cap(theme)}AregolandColors = AregolandColors\\(([\\s\\S]*?)\\n\\)`).exec(kt);
    for (const m of blockM?.[1].matchAll(/(\w+) = Color\(0x([0-9A-F]{8})\)/g) ?? []) {
      by.android[`${theme}:${m[1]}`] = `#${m[2]}`;
    }
  }
  for (const r of roles) {
    const cs = JSON.parse(text(outs, `tokens/apple/AregolandTokens.xcassets/${swiftName(r)}.colorset/Contents.json`));
    for (const entry of cs.colors) {
      const theme = entry.appearances ? 'dark' : 'light';
      const k = entry.color.components;
      const b = (s: string) => Math.round(parseFloat(s) * 255);
      by.apple[`${theme}:${r}`] = hex({ r: b(k.red), g: b(k.green), b: b(k.blue), a: b(k.alpha) }, true);
    }
  }
  const xa = text(outs, 'tokens/windows/AregolandTheme.xaml');
  for (const theme of THEMES) {
    const blockM = new RegExp(`<ResourceDictionary x:Key="${cap(theme)}">([\\s\\S]*?)</ResourceDictionary>`).exec(xa);
    for (const m of blockM?.[1].matchAll(/<Color x:Key="Ag(\w+)Color">(#[0-9A-F]+)<\/Color>/g) ?? []) {
      by.windows[`${theme}:${m[1][0].toLowerCase()}${m[1].slice(1)}`] = hex(parseHex(m[2]), true);
    }
  }
  const css = text(outs, 'tokens/linux/style.css');
  const lightBlock = /^:root \{([\s\S]*?)^\}/m.exec(css)?.[1] ?? '';
  const darkBlock = /@media \(prefers-color-scheme: dark\) \{\s*:root \{([\s\S]*?)\n {2}\}/.exec(css)?.[1] ?? '';
  const fromCss = (v: string): string => {
    const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v);
    if (m) return hex({ r: +m[1], g: +m[2], b: +m[3], a: Math.round(parseFloat(m[4]) * 255) }, true);
    return hex(parseHex(v.toUpperCase()), true);
  };
  const camel = (s: string) => s.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
  for (const [theme, blk] of [['light', lightBlock], ['dark', darkBlock]] as const) {
    for (const m of blk.matchAll(/--ag-([\w-]+): ([^;]+);/g)) by.linux[`${theme}:${camel(m[1])}`] = fromCss(m[2]);
  }
  return by;
}

async function verify(root: string, outs: Output[]): Promise<string[]> {
  const bad: string[] = [];
  const d = JSON.parse(text(outs, 'tokens/tokens.json')) as TokenData;
  const roles = ROLE_ORDER(d);
  const platforms = readBack(outs, roles);
  for (const [platform, values] of Object.entries(platforms)) {
    for (const theme of THEMES) {
      for (const r of roles) {
        const want = hex(parseHex(d.roles[theme][r].hex), true);
        const got = values[`${theme}:${r}`];
        if (got === undefined) bad.push(`${platform} lacks ${theme} ${r}`);
        else if (got !== want) bad.push(`${platform} ${theme} ${r} is ${got}, tokens.json says ${want}`);
      }
    }
  }
  // The AA pairs, recomputed on the values the platforms carry (the Android file's, which the
  // loop above has just proven equal to the other three).
  const fromAndroid: TokenData = JSON.parse(JSON.stringify(d));
  for (const theme of THEMES) for (const r of roles) {
    const v = platforms.android[`${theme}:${r}`];
    if (v) fromAndroid.roles[theme][r].hex = v;
  }
  const usedShort = new Set<(typeof KNOWN_SHORT)[number]>();
  for (const res of computeAa(fromAndroid)) {
    const known = knownShort(res);
    if (known) {
      usedShort.add(known);
      if (res.ratio !== known.ratio) bad.push(`known-short cell moved: ${res.name} (${res.appearance}) is ${res.ratio.toFixed(2)}:1, KNOWN_SHORT says ${known.ratio} — fix or drop the entry`);
      continue;
    }
    if (res.ratio < res.min) bad.push(`AA pair broken: ${res.name} (${res.appearance}) is ${res.ratio.toFixed(2)}:1, needs ${res.min}:1 (0.1.2)`);
  }
  for (const k of KNOWN_SHORT) if (!usedShort.has(k)) bad.push(`KNOWN_SHORT entry no longer matches any cell: ${k.name} — drop it`);
  if (JSON.stringify(summarize(computeAa(fromAndroid))) !== JSON.stringify(d.aaPairs)) {
    bad.push('tokens.json records AA pairs that differ from the ones recomputed on the platform values');
  }
  bad.push(...verifyDevice(root, outs, d));
  return bad;
}

/**
 * Cells where the fit of 0.1.2 gives another L than theme.ts records for one of the eight tones,
 * each with its reason and who decides. Listed cells must still differ exactly so; a fixed one
 * fails until its entry goes.
 */
const KNOWN_FIT_DIFF: { tone: Tone; theme: Theme; recorded: number; fit: number; why: string }[] = [];

function verifyDevice(root: string, outs: Output[], d: TokenData): string[] {
  const bad: string[] = [];
  const da = d.deviceAccent;
  if (da.rows.length !== DEVICE_HUES) bad.push(`deviceAccent has ${da.rows.length} rows, not ${DEVICE_HUES}`);
  // Every platform file carries the same 4 × 360 words as tokens.json.
  for (const p of Object.keys(DEVICE_FILES)) {
    const src = text(outs, p);
    const got = [...src.matchAll(/0x([0-9A-F]{8})\b/g)].map((m) => `#${m[1]}`);
    const want = DEVICE_ARRAYS.flatMap((a) => deviceArray(d, a));
    if (got.length !== want.length || got.some((v, i) => v !== want[i])) bad.push(`${p}: the device accent words differ from tokens.json`);
  }
  // The AA cells, recomputed on the words the Android file carries.
  const kt = text(outs, 'tokens/android/AregolandDeviceAccent.kt');
  const fromKt = (a: DeviceArray) => {
    const m = new RegExp(`val ${a}: LongArray = longArrayOf\\(([\\s\\S]*?)\\)`).exec(kt);
    return [...(m?.[1] ?? '').matchAll(/0x([0-9A-F]{8})/g)].map((x) => `#${x[1]}`);
  };
  const arrays = Object.fromEntries(DEVICE_ARRAYS.map((a) => [a, fromKt(a)])) as Record<DeviceArray, string[]>;
  const grounds = groundsOf(d.backgroundTints);
  for (const r of da.rows) {
    for (const theme of THEMES) {
      const c = {
        accent: arrays[`${theme}Accent`][r.h],
        accentSoft: arrays[`${theme}Soft`][r.h],
        accentFg: d.roles[theme].accentFg.hex,
      };
      if (!c.accent || !c.accentSoft) {
        bad.push(`device accent row ${r.h} ${theme} is missing in the Android file`);
        continue;
      }
      if (c.accentFg !== r.colors[theme].accentFg) bad.push(`device accent row ${r.h} ${theme}: accentFg is not the role`);
      const cell = cellAt(c, grounds[theme]);
      if (cell.soft < FIT_LINE) bad.push(`device accent row ${r.h} ${theme}: accent on accentSoft paints ${cell.soft}:1, the fit needs ${FIT_LINE}:1 (0.1.2)`);
      if (cell.fg < FG_LINE) bad.push(`device accent row ${r.h} ${theme}: accentFg on accent paints ${cell.fg}:1, needs ${FG_LINE}:1`);
      if (cell.soft !== r.soft[theme] || cell.fg !== r.fg[theme]) bad.push(`device accent row ${r.h} ${theme}: tokens.json records other cells than the platform words paint`);
    }
  }
  // The fit gives the eight recorded rows back.
  const choices = readChoices(root);
  const used = new Set<(typeof KNOWN_FIT_DIFF)[number]>();
  for (const t of TONES) {
    const r = da.rows[choices.accentHue[t]];
    for (const theme of THEMES) {
      const known = KNOWN_FIT_DIFF.find((k) => k.tone === t && k.theme === theme);
      if (known) {
        used.add(known);
        if (r[theme] !== known.fit || choices.accentL[t][theme] !== known.recorded) bad.push(`known fit difference moved: ${t} ${theme} fits ${r[theme]}, theme.ts records ${choices.accentL[t][theme]} — fix or drop the KNOWN_FIT_DIFF entry`);
      } else if (r[theme] !== choices.accentL[t][theme]) {
        bad.push(`the fit gives ${t} ${theme} L ${r[theme]}, theme.ts records ${choices.accentL[t][theme]} — the 360 rows and the eight must follow one rule (0.1.2)`);
      }
    }
  }
  for (const k of KNOWN_FIT_DIFF) if (!used.has(k)) bad.push(`KNOWN_FIT_DIFF entry no longer matches: ${k.tone} ${k.theme} — drop it`);
  // The lookup's vectors.
  for (const v of da.vectors) {
    const row = deviceAccentRow(parseHex(v.srgb));
    if (row !== v.row) bad.push(`device accent vector ${v.srgb}: the rule gives ${row}, tokens.json says ${v.row}`);
  }
  if (da.fallback !== DEVICE_FALLBACK || da.greyBelow !== DEVICE_GREY_BELOW) bad.push('deviceAccent fallback or grey line differs from the generator');
  return bad;
}

export const part: Part = {
  name: 'tokens',
  dir: 'tokens',
  committed: false,
  async generate(root) {
    return outputs(build(root));
  },
  verify,
};
