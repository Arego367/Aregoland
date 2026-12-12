/**
 * Glyph export (Vision 1B.2A.3L sheet N3, cover 3500; Designer 3496l).
 *
 * Source: Lucide as pinned in the app (`lucide-react` 0.487.0), limited to the
 * icons `src` imports. Per icon four outputs under `glyphs/`:
 *
 *   android/ic_<snake>.xml        VectorDrawable, strokes kept as strokes
 *   apple/<name>.pdf              one-page vector PDF (template image)
 *   windows/<name>.xaml           ResourceDictionary with a PathGeometry
 *   linux/<name>-symbolic.svg     GTK symbolic icon, strokes turned into fills
 *
 * App glyphs drawn on the same grid with `createLucideIcon("name", [...])` in
 * `src` (the Kreis tile's circle-of-people) are exported the same way. The
 * logo is not a glyph and stays its own SVG (0.1.66) — not here.
 *
 * NOT committed (gitignored, cover 6217), like the strings and the manual: the
 * icon set follows every sheet that imports or drops a Lucide icon, and once
 * `pnpm build` no longer compared the committed copy (6091p) it drifted —
 * 6136 and 6290 landed new icons without their glyphs. The Android build writes
 * them before it compiles (native/android-app/build-app.sh), so what ships is
 * always the icon set of the same commit; each later platform build does the same.
 *
 * The package is read as data, never run: the export list of
 * `dist/esm/lucide-react.js` maps every exported name (incl. `XIcon`,
 * `LucideX` and the legacy aliases) to its icon file, and the `__iconNode`
 * array literal of that file is read by a small literal parser below.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Output, Part } from './types';

const PINNED = '0.487.0';
const PKG_REL = 'node_modules/lucide-react';
/** Lucide's own attributes (defaultAttributes.js): 24 grid, stroke 2, round caps and joins. */
const STROKE_WIDTH = 2;
const HALF = STROKE_WIDTH / 2;

/* ------------------------------------------------------------ imports in src */

interface OwnIcon {
  name: string;
  file: string; // repo-relative
  at: number; // index of the node array literal
}

interface ImportScan {
  names: Map<string, string[]>; // exported Lucide name → files importing it
  own: OwnIcon[]; // app glyphs drawn with `createLucideIcon("name", [...])` — same grid, same stroke
  problems: string[];
}

function walkSources(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walkSources(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
}

function scanImports(root: string): ImportScan {
  const files: string[] = [];
  walkSources(path.join(root, 'src'), files);
  const names = new Map<string, string[]>();
  const own: OwnIcon[] = [];
  const problems: string[] = [];
  const drawn = /createLucideIcon\(\s*["']([a-z0-9-]+)["']\s*,\s*\[/g;
  const named = /(?:import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]lucide-react['"]/g;
  const other = /import\s+(?!type\s*\{|\{)[^;'"]*from\s*['"]lucide-react['"]/g;
  for (const file of files) {
    const text = readFileSync(file, 'utf-8');
    if (!text.includes('lucide-react')) continue;
    const rel = path.relative(root, file).split(path.sep).join('/');
    for (const m of text.matchAll(named)) {
      if (m[1]) continue; // `import type { … }` names no icon
      for (const raw of m[2].split(',')) {
        const spec = raw.replace(/\/\/.*$/gm, '').trim();
        if (!spec || spec.startsWith('type ')) continue;
        const name = spec.split(/\s+as\s+/)[0].trim();
        if (name === 'createLucideIcon' || name === 'Icon') continue; // tools, not icons
        if (!names.has(name)) names.set(name, []);
        names.get(name)!.push(rel);
      }
    }
    for (const m of text.matchAll(drawn)) own.push({ name: m[1], file: rel, at: m.index + m[0].length - 1 });
    for (const m of text.matchAll(other)) {
      if (!/import\s+type\s/.test(m[0])) problems.push(`${rel} imports lucide-react without naming its icons: ${m[0].trim()}`);
    }
  }
  return { names, own, problems };
}

/** Exported name → icon file stem, from the package's export list. */
function exportMap(root: string): Map<string, string> {
  const text = readFileSync(path.join(root, PKG_REL, 'dist/esm/lucide-react.js'), 'utf-8');
  const map = new Map<string, string>();
  for (const m of text.matchAll(/export\s*\{([^}]*)\}\s*from\s*'\.\/icons\/([a-z0-9-]+)\.js'/g)) {
    for (const spec of m[1].split(',')) {
      const alias = /default\s+as\s+(\w+)/.exec(spec.trim());
      if (alias) map.set(alias[1], m[2]);
    }
  }
  return map;
}

/* ------------------------------------------------------- icon node literal */

type Attrs = Record<string, string>;
type IconNode = [string, Attrs][];

/** Reads an icon node array literal starting at `from`: arrays, objects, strings, numbers, bare keys, comments. */
function parseIconNode(source: string, file: string, from?: number): IconNode {
  let i = from ?? -1;
  if (from === undefined) {
    const start = source.indexOf('const __iconNode = ');
    if (start < 0) throw new Error(`${file}: no __iconNode`);
    i = start + 'const __iconNode = '.length;
  }
  const ws = () => {
    for (;;) {
      while (/\s/.test(source[i])) i++;
      if (source.startsWith('//', i)) i = source.indexOf('\n', i);
      else if (source.startsWith('/*', i)) i = source.indexOf('*/', i) + 2;
      else return;
    }
  };
  const value = (): unknown => {
    ws();
    const ch = source[i];
    if (ch === '[') {
      i++;
      const arr: unknown[] = [];
      for (;;) {
        ws();
        if (source[i] === ']') { i++; return arr; }
        arr.push(value());
        ws();
        if (source[i] === ',') i++;
      }
    }
    if (ch === '{') {
      i++;
      const obj: Record<string, unknown> = {};
      for (;;) {
        ws();
        if (source[i] === '}') { i++; return obj; }
        const key = /^[A-Za-z_$][\w$-]*/.exec(source.slice(i));
        if (!key) throw new Error(`${file}: bad key at ${i}`);
        i += key[0].length;
        ws();
        if (source[i] !== ':') throw new Error(`${file}: expected : at ${i}`);
        i++;
        obj[key[0]] = value();
        ws();
        if (source[i] === ',') i++;
      }
    }
    if (ch === '"' || ch === "'") {
      const end = source.indexOf(ch, i + 1);
      const s = source.slice(i + 1, end);
      if (s.includes('\\')) throw new Error(`${file}: escapes are not expected`);
      i = end + 1;
      return s;
    }
    const num = /^-?[\d.]+/.exec(source.slice(i));
    if (num) { i += num[0].length; return num[0]; }
    throw new Error(`${file}: unexpected ${JSON.stringify(ch)} at ${i}`);
  };
  const node = value();
  if (!Array.isArray(node)) throw new Error(`${file}: __iconNode is no array`);
  return node.map((el) => {
    if (!Array.isArray(el) || typeof el[0] !== 'string') throw new Error(`${file}: bad element`);
    const attrs: Attrs = {};
    for (const [k, v] of Object.entries(el[1] as Record<string, unknown>)) if (k !== 'key') attrs[k] = String(v);
    return [el[0], attrs] as [string, Attrs];
  });
}

/* ---------------------------------------------------------------- geometry */

interface Pt { x: number; y: number }
type Seg = { t: 'L'; p: Pt } | { t: 'C'; c1: Pt; c2: Pt; p: Pt };
interface Sub { start: Pt; segs: Seg[]; closed: boolean }
interface Shape { subs: Sub[]; filled: boolean }

const K = 0.5522847498307936; // cubic handle length for a quarter circle

function ellipseSubs(cx: number, cy: number, rx: number, ry: number): Sub[] {
  const kx = rx * K, ky = ry * K;
  return [{
    start: { x: cx + rx, y: cy },
    closed: true,
    segs: [
      { t: 'C', c1: { x: cx + rx, y: cy + ky }, c2: { x: cx + kx, y: cy + ry }, p: { x: cx, y: cy + ry } },
      { t: 'C', c1: { x: cx - kx, y: cy + ry }, c2: { x: cx - rx, y: cy + ky }, p: { x: cx - rx, y: cy } },
      { t: 'C', c1: { x: cx - rx, y: cy - ky }, c2: { x: cx - kx, y: cy - ry }, p: { x: cx, y: cy - ry } },
      { t: 'C', c1: { x: cx + kx, y: cy - ry }, c2: { x: cx + rx, y: cy - ky }, p: { x: cx + rx, y: cy } },
    ],
  }];
}

function rectSubs(x: number, y: number, w: number, h: number, rxIn?: number, ryIn?: number): Sub[] {
  let rx = rxIn ?? ryIn ?? 0;
  let ry = ryIn ?? rxIn ?? 0;
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  if (rx <= 0 || ry <= 0) {
    return [{ start: { x, y }, closed: true, segs: [
      { t: 'L', p: { x: x + w, y } }, { t: 'L', p: { x: x + w, y: y + h } }, { t: 'L', p: { x, y: y + h } }, { t: 'L', p: { x, y } },
    ] }];
  }
  const kx = rx * K, ky = ry * K;
  const r = x + w, b = y + h;
  return [{
    start: { x: x + rx, y },
    closed: true,
    segs: [
      { t: 'L', p: { x: r - rx, y } },
      { t: 'C', c1: { x: r - rx + kx, y }, c2: { x: r, y: y + ry - ky }, p: { x: r, y: y + ry } },
      { t: 'L', p: { x: r, y: b - ry } },
      { t: 'C', c1: { x: r, y: b - ry + ky }, c2: { x: r - rx + kx, y: b }, p: { x: r - rx, y: b } },
      { t: 'L', p: { x: x + rx, y: b } },
      { t: 'C', c1: { x: x + rx - kx, y: b }, c2: { x, y: b - ry + ky }, p: { x, y: b - ry } },
      { t: 'L', p: { x, y: y + ry } },
      { t: 'C', c1: { x, y: y + ry - ky }, c2: { x: x + rx - kx, y }, p: { x: x + rx, y } },
    ],
  }];
}

function pointsSubs(points: string, closed: boolean): Sub[] {
  const n = (points.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number);
  if (n.length < 2) return [];
  const segs: Seg[] = [];
  for (let i = 2; i + 1 < n.length; i += 2) segs.push({ t: 'L', p: { x: n[i], y: n[i + 1] } });
  const start = { x: n[0], y: n[1] };
  if (closed) segs.push({ t: 'L', p: { ...start } });
  return [{ start, segs, closed }];
}

/** Endpoint arc → cubics (SVG implementation notes F.6), split into ≤ 90° pieces. */
function arcToCubics(p0: Pt, rxIn: number, ryIn: number, phiDeg: number, large: boolean, sweep: boolean, p: Pt): Seg[] {
  if (p0.x === p.x && p0.y === p.y) return [];
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [{ t: 'L', p }];
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (p0.x - p.x) / 2, dy = (p0.y - p.y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = (co * rx * y1) / ry, cyp = (-co * ry * x1) / rx;
  const cx = cos * cxp - sin * cyp + (p0.x + p.x) / 2;
  const cy = sin * cxp + cos * cyp + (p0.y + p.y) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
  let dt = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n;
  const kk = (4 / 3) * Math.tan(step / 4);
  const at = (t: number): Pt => ({
    x: cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin,
    y: cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos,
  });
  const deriv = (t: number): Pt => ({
    x: -rx * Math.sin(t) * cos - ry * Math.cos(t) * sin,
    y: -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos,
  });
  const out: Seg[] = [];
  for (let i = 0; i < n; i++) {
    const a = t1 + i * step, b = a + step;
    const pa = i === 0 ? p0 : at(a);
    const pb = i === n - 1 ? p : at(b);
    const da = deriv(a), db = deriv(b);
    out.push({
      t: 'C',
      c1: { x: pa.x + kk * da.x, y: pa.y + kk * da.y },
      c2: { x: pb.x - kk * db.x, y: pb.y - kk * db.y },
      p: pb,
    });
  }
  return out;
}

/** SVG path data → absolute subpaths of lines and cubics. */
function pathSubs(d: string, file: string): Sub[] {
  let i = 0;
  const ws = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
  const number = (): number => {
    ws();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i));
    if (!m) throw new Error(`${file}: number expected in path at ${i}: ${d}`);
    i += m[0].length;
    return Number(m[0]);
  };
  const flag = (): boolean => {
    ws();
    const ch = d[i++];
    if (ch !== '0' && ch !== '1') throw new Error(`${file}: arc flag expected in ${d}`);
    return ch === '1';
  };
  const hasNumber = () => { ws(); return i < d.length && /[+\-.\d]/.test(d[i]); };

  const subs: Sub[] = [];
  let cur: Sub | null = null;
  let pos: Pt = { x: 0, y: 0 };
  let lastC: Pt | null = null; // last cubic control (for S)
  let lastQ: Pt | null = null; // last quadratic control (for T)
  let cmd = '';
  const add = (s: Seg) => {
    if (!cur) { cur = { start: { ...pos }, segs: [], closed: false }; subs.push(cur); }
    cur.segs.push(s);
    pos = s.p;
  };
  while (true) {
    ws();
    if (i >= d.length) break;
    if (/[A-Za-z]/.test(d[i])) cmd = d[i++];
    else if (!cmd) throw new Error(`${file}: path starts without command: ${d}`);
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? pos.x : 0, oy = rel ? pos.y : 0;
    let nextC: Pt | null = null, nextQ: Pt | null = null;
    switch (C) {
      case 'M': {
        pos = { x: ox + number(), y: oy + number() };
        cur = { start: { ...pos }, segs: [], closed: false };
        subs.push(cur);
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L': add({ t: 'L', p: { x: ox + number(), y: oy + number() } }); break;
      case 'H': add({ t: 'L', p: { x: ox + number(), y: pos.y } }); break;
      case 'V': add({ t: 'L', p: { x: pos.x, y: oy + number() } }); break;
      case 'C': {
        const c1 = { x: ox + number(), y: oy + number() };
        const c2 = { x: ox + number(), y: oy + number() };
        const p = { x: ox + number(), y: oy + number() };
        add({ t: 'C', c1, c2, p });
        nextC = c2;
        break;
      }
      case 'S': {
        const c1 = lastC ? { x: 2 * pos.x - lastC.x, y: 2 * pos.y - lastC.y } : { ...pos };
        const c2 = { x: ox + number(), y: oy + number() };
        const p = { x: ox + number(), y: oy + number() };
        add({ t: 'C', c1, c2, p });
        nextC = c2;
        break;
      }
      case 'Q':
      case 'T': {
        const q: Pt = C === 'Q'
          ? { x: ox + number(), y: oy + number() }
          : lastQ ? { x: 2 * pos.x - lastQ.x, y: 2 * pos.y - lastQ.y } : { ...pos };
        const p = { x: ox + number(), y: oy + number() };
        const p0 = pos;
        add({
          t: 'C',
          c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
          c2: { x: p.x + (2 / 3) * (q.x - p.x), y: p.y + (2 / 3) * (q.y - p.y) },
          p,
        });
        nextQ = q;
        break;
      }
      case 'A': {
        const rx = number(), ry = number(), phi = number();
        const large = flag(), sweep = flag();
        const p = { x: ox + number(), y: oy + number() };
        const from = pos;
        const segs = arcToCubics(from, rx, ry, phi, large, sweep, p);
        for (const s of segs) add(s);
        if (segs.length === 0) pos = p;
        break;
      }
      case 'Z': {
        if (cur) {
          const s: Sub = cur;
          if (pos.x !== s.start.x || pos.y !== s.start.y) s.segs.push({ t: 'L', p: { ...s.start } });
          s.closed = true;
          pos = { ...s.start };
        }
        cur = null; // a command after Z starts a new subpath at the start point
        break;
      }
      default: throw new Error(`${file}: unknown path command ${cmd} in ${d}`);
    }
    lastC = nextC;
    lastQ = nextQ;
    if (C === 'Z') continue;
    if (!hasNumber() && i < d.length && !/[A-Za-z]/.test(d[i])) throw new Error(`${file}: stray text in ${d}`);
  }
  return subs;
}

function shapesOf(node: IconNode, file: string): Shape[] {
  const num = (a: Attrs, k: string, dflt = 0) => (a[k] === undefined ? dflt : Number(a[k]));
  return node.map(([tag, a]) => {
    let subs: Sub[];
    switch (tag) {
      case 'path': subs = pathSubs(a.d ?? '', file); break;
      case 'circle': subs = ellipseSubs(num(a, 'cx'), num(a, 'cy'), num(a, 'r'), num(a, 'r')); break;
      case 'ellipse': subs = ellipseSubs(num(a, 'cx'), num(a, 'cy'), num(a, 'rx'), num(a, 'ry')); break;
      case 'rect':
        subs = rectSubs(num(a, 'x'), num(a, 'y'), num(a, 'width'), num(a, 'height'),
          a.rx === undefined ? undefined : Number(a.rx), a.ry === undefined ? undefined : Number(a.ry));
        break;
      case 'line': subs = [{ start: { x: num(a, 'x1'), y: num(a, 'y1') }, closed: false, segs: [{ t: 'L', p: { x: num(a, 'x2'), y: num(a, 'y2') } }] }]; break;
      case 'polyline': subs = pointsSubs(a.points ?? '', false); break;
      case 'polygon': subs = pointsSubs(a.points ?? '', true); break;
      default: throw new Error(`${file}: element <${tag}> is not handled`);
    }
    for (const k of Object.keys(a)) {
      if (!['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'points', 'fill'].includes(k)) {
        throw new Error(`${file}: attribute ${k} on <${tag}> is not handled`);
      }
    }
    if (a.fill !== undefined && a.fill !== 'currentColor' && a.fill !== 'none') throw new Error(`${file}: fill=${a.fill} is not handled`);
    return { subs, filled: a.fill === 'currentColor' };
  });
}

/* --------------------------------------------------------------- formatting */

function fmt(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  if (Object.is(r, -0) || r === 0) return '0';
  return String(r);
}

/** Absolute M/L/C/Z path data — the one form all three markup targets read alike. */
function pathData(subs: Sub[]): string {
  const parts: string[] = [];
  for (const s of subs) {
    parts.push(`M${fmt(s.start.x)} ${fmt(s.start.y)}`);
    for (const g of s.segs) {
      if (g.t === 'L') parts.push(`L${fmt(g.p.x)} ${fmt(g.p.y)}`);
      else parts.push(`C${fmt(g.c1.x)} ${fmt(g.c1.y)} ${fmt(g.c2.x)} ${fmt(g.c2.y)} ${fmt(g.p.x)} ${fmt(g.p.y)}`);
    }
    if (s.closed) parts.push('Z');
  }
  return parts.join('');
}

const header = (name: string) => `Generated from glyph "${name}" (lucide-react ${PINNED} grid) by scripts/native-shared/glyphs.ts — do not edit.`;

function androidXml(name: string, shapes: Shape[]): string {
  const paths = shapes.map((s) =>
    `  <path\n      android:pathData="${pathData(s.subs)}"\n      android:fillColor="${s.filled ? '#FF000000' : '#00000000'}"\n` +
    `      android:strokeColor="#FF000000"\n      android:strokeWidth="${STROKE_WIDTH}"\n` +
    `      android:strokeLineCap="round"\n      android:strokeLineJoin="round" />`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${header(name)} -->\n` +
    `<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="24dp"\n    android:height="24dp"\n` +
    `    android:viewportWidth="24"\n    android:viewportHeight="24">\n${paths.join('\n')}\n</vector>\n`;
}

function applePdf(name: string, shapes: Shape[]): Uint8Array {
  const ops: string[] = ['1 0 0 -1 0 24 cm', `${STROKE_WIDTH} w`, '1 J', '1 j', '0 g', '0 G'];
  for (const s of shapes) {
    for (const sub of s.subs) {
      ops.push(`${fmt(sub.start.x)} ${fmt(sub.start.y)} m`);
      for (const g of sub.segs) {
        if (g.t === 'L') ops.push(`${fmt(g.p.x)} ${fmt(g.p.y)} l`);
        else ops.push(`${fmt(g.c1.x)} ${fmt(g.c1.y)} ${fmt(g.c2.x)} ${fmt(g.c2.y)} ${fmt(g.p.x)} ${fmt(g.p.y)} c`);
      }
      if (sub.closed) ops.push('h');
    }
    ops.push(s.filled ? 'B' : 'S');
  }
  const stream = `${ops.join('\n')}\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 24 24] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`,
    `<< /Title (${name}) /Producer (scripts/native-shared/glyphs.ts, lucide-react ${PINNED}) >>`,
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, idx) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${idx + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) body += `${String(off).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const pascal = (name: string) => name.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('');

function windowsXaml(name: string, shapes: Shape[]): string {
  const pt = (p: Pt) => `${fmt(p.x)},${fmt(p.y)}`;
  const figures: string[] = [];
  for (const s of shapes) {
    for (const sub of s.subs) {
      const segs = sub.segs.map((g) => g.t === 'L'
        ? `        <LineSegment Point="${pt(g.p)}" />`
        : `        <BezierSegment Point1="${pt(g.c1)}" Point2="${pt(g.c2)}" Point3="${pt(g.p)}" />`);
      figures.push(`      <PathFigure StartPoint="${pt(sub.start)}" IsClosed="${sub.closed ? 'True' : 'False'}" IsFilled="${s.filled ? 'True' : 'False'}">\n${segs.join('\n')}\n      </PathFigure>`);
    }
  }
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${header(name)}\n` +
    `     Draw on a 24x24 grid: Path Data="{StaticResource Glyph${pascal(name)}}" with Stroke and Fill = the foreground brush,\n` +
    `     StrokeThickness="${STROKE_WIDTH}", StrokeStartLineCap/StrokeEndLineCap="Round", StrokeLineJoin="Round".\n` +
    `     Only figures with IsFilled="True" take the fill. -->\n` +
    `<ResourceDictionary\n    xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"\n    xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">\n` +
    `  <PathGeometry x:Key="Glyph${pascal(name)}" FillRule="Nonzero">\n${figures.join('\n')}\n  </PathGeometry>\n</ResourceDictionary>\n`;
}

/* ------------------------------------------------- stroke → fill (symbolic) */

const TOLERANCE = 0.03; // px on the 24 grid
const BEVEL_MAX = (20 * Math.PI) / 180; // smaller turns: bevel instead of a round join

function flattenCubic(p0: Pt, c1: Pt, c2: Pt, p3: Pt, out: Pt[], depth = 0): void {
  const dx = p3.x - p0.x, dy = p3.y - p0.y;
  const len = Math.hypot(dx, dy) || 1e-12;
  const dist = (p: Pt) => Math.abs((p.x - p0.x) * dy - (p.y - p0.y) * dx) / len;
  const flat = Math.hypot(dx, dy) < 1e-9
    ? Math.max(Math.hypot(c1.x - p0.x, c1.y - p0.y), Math.hypot(c2.x - p0.x, c2.y - p0.y))
    : Math.max(dist(c1), dist(c2));
  if (flat <= TOLERANCE || depth > 16) { out.push(p3); return; }
  const m = (a: Pt, b: Pt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const a = m(p0, c1), b = m(c1, c2), c = m(c2, p3), ab = m(a, b), bc = m(b, c), mid = m(ab, bc);
  flattenCubic(p0, a, ab, mid, out, depth + 1);
  flattenCubic(mid, bc, c, p3, out, depth + 1);
}

function flatten(sub: Sub): Pt[] {
  const pts: Pt[] = [sub.start];
  let pos = sub.start;
  for (const g of sub.segs) {
    if (g.t === 'L') pts.push(g.p);
    else flattenCubic(pos, g.c1, g.c2, g.p, pts);
    pos = g.p;
  }
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-6) out.push(p);
  }
  return out;
}

const area = (poly: Pt[]) => {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
};
/** Every outline piece runs the same way round, so nonzero filling gives their union. */
const positive = (poly: Pt[]) => (area(poly) < 0 ? [...poly].reverse() : poly);

const polyD = (poly: Pt[]) => `M${poly.map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join('L')}Z`;
// Two half-circle arcs with sweep 1 run the same way as a positive polygon.
const circleD = (c: Pt, r: number) =>
  `M${fmt(c.x + r)} ${fmt(c.y)}A${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(c.x - r)} ${fmt(c.y)}A${fmt(r)} ${fmt(r)} 0 0 1 ${fmt(c.x + r)} ${fmt(c.y)}Z`;

const unit = (a: Pt, b: Pt): Pt => {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};
const normal = (d: Pt): Pt => ({ x: -d.y, y: d.x });

/**
 * The outline of a round-cap, round-join stroke of half width HALF along a
 * polyline: smooth runs become one offset polygon (bevel on the outer side of
 * each small turn, miter point on the inner side), every run end and sharp
 * turn gets a round disc. Pieces that could fold over themselves fall back to
 * one quad per segment plus discs — always exact for round joins.
 */
function strokeOutline(pts: Pt[], closed: boolean): string[] {
  const out: string[] = [];
  if (closed && pts.length > 1) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y) <= 1e-6) pts = pts.slice(0, -1);
  }
  if (pts.length === 1) return [circleD(pts[0], HALF)];
  const n = pts.length;
  const segCount = closed ? n : n - 1;
  const seg = (i: number): [Pt, Pt] => [pts[i % n], pts[(i + 1) % n]];
  const dir = Array.from({ length: segCount }, (_, i) => unit(...seg(i)));
  const len = Array.from({ length: segCount }, (_, i) => { const [a, b] = seg(i); return Math.hypot(b.x - a.x, b.y - a.y); });
  // Vertex v joins segment v-1 and v. Smooth = small turn whose inner miter fits on both segments.
  const smooth = (v: number): boolean => {
    if (!closed && (v === 0 || v === n - 1)) return false;
    const d1 = dir[(v - 1 + segCount) % segCount], d2 = dir[v % segCount];
    const cosT = d1.x * d2.x + d1.y * d2.y;
    const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
    if (theta >= BEVEL_MAX) return false;
    const shift = HALF * Math.tan(theta / 2);
    return shift < len[(v - 1 + segCount) % segCount] && shift < len[v % segCount];
  };
  const smoothAt = Array.from({ length: n }, (_, v) => smooth(v));

  const sideOffsets = (v: number, sign: 1 | -1): Pt[] => {
    const p = pts[v];
    const d1 = dir[(v - 1 + segCount) % segCount], d2 = dir[v % segCount];
    const n1 = normal(d1), n2 = normal(d2);
    const cross = d1.x * d2.y - d1.y * d2.x;
    const inner = cross * sign > 0; // turning towards this side
    if (inner) {
      const k = HALF / (1 + n1.x * n2.x + n1.y * n2.y);
      return [{ x: p.x + sign * k * (n1.x + n2.x), y: p.y + sign * k * (n1.y + n2.y) }];
    }
    return [
      { x: p.x + sign * HALF * n1.x, y: p.y + sign * HALF * n1.y },
      { x: p.x + sign * HALF * n2.x, y: p.y + sign * HALF * n2.y },
    ];
  };

  const runPolygon = (verts: number[]): Pt[] => {
    // verts: vertex indices along the run; first and last are run ends.
    const left: Pt[] = [], right: Pt[] = [];
    const first = verts[0], last = verts[verts.length - 1];
    const dFirst = dir[first % segCount], dLast = dir[(last - 1 + segCount) % segCount];
    const nF = normal(dFirst), nL = normal(dLast);
    left.push({ x: pts[first].x + HALF * nF.x, y: pts[first].y + HALF * nF.y });
    right.push({ x: pts[first].x - HALF * nF.x, y: pts[first].y - HALF * nF.y });
    for (let k = 1; k < verts.length - 1; k++) {
      left.push(...sideOffsets(verts[k] % n, 1));
      right.push(...sideOffsets(verts[k] % n, -1));
    }
    left.push({ x: pts[last % n].x + HALF * nL.x, y: pts[last % n].y + HALF * nL.y });
    right.push({ x: pts[last % n].x - HALF * nL.x, y: pts[last % n].y - HALF * nL.y });
    return [...left, ...right.reverse()];
  };

  const quads = () => {
    for (let i = 0; i < segCount; i++) {
      const [a, b] = seg(i);
      const nn = normal(dir[i]);
      out.push(polyD(positive([
        { x: a.x + HALF * nn.x, y: a.y + HALF * nn.y }, { x: b.x + HALF * nn.x, y: b.y + HALF * nn.y },
        { x: b.x - HALF * nn.x, y: b.y - HALF * nn.y }, { x: a.x - HALF * nn.x, y: a.y - HALF * nn.y },
      ])));
    }
    for (let v = 0; v < n; v++) out.push(circleD(pts[v], HALF));
  };

  if (closed && smoothAt.every(Boolean)) {
    // A ring: outer offset loop one way, inner loop the other way (a hole).
    const loopA: Pt[] = [], loopB: Pt[] = [];
    for (let v = 0; v < n; v++) { loopA.push(...sideOffsets(v, 1)); loopB.push(...sideOffsets(v, -1)); }
    const base = area(pts);
    const [outer, inner] = Math.abs(area(loopA)) > Math.abs(area(loopB)) ? [loopA, loopB] : [loopB, loopA];
    // The inner loop must keep the shape's own orientation and stay clear of its centre line;
    // a loop smaller than the stroke folds over — then the exact fallback.
    if (Math.sign(area(inner)) === Math.sign(base) && Math.abs(area(inner)) > 1e-3) {
      const o = positive(outer);
      const h = area(inner) > 0 ? [...inner].reverse() : inner;
      out.push(polyD(o), polyD(h));
      return out;
    }
    quads();
    return out;
  }

  // Cut into runs at the non-smooth vertices.
  let breaks = Array.from({ length: n }, (_, v) => v).filter((v) => !smoothAt[v]);
  if (!closed) breaks = [...new Set([0, ...breaks, n - 1])].sort((a, b) => a - b);
  const runs: number[][] = [];
  if (closed) {
    for (let b = 0; b < breaks.length; b++) {
      const from = breaks[b], to = b + 1 < breaks.length ? breaks[b + 1] : breaks[0] + n;
      const run: number[] = [];
      for (let v = from; v <= to; v++) run.push(v);
      runs.push(run);
    }
  } else {
    for (let b = 0; b + 1 < breaks.length; b++) {
      const run: number[] = [];
      for (let v = breaks[b]; v <= breaks[b + 1]; v++) run.push(v);
      runs.push(run);
    }
  }
  for (const run of runs) {
    const poly = runPolygon(run);
    out.push(polyD(positive(poly)));
  }
  for (const v of breaks) out.push(circleD(pts[v % n], HALF));
  return out;
}

function linuxSvg(name: string, shapes: Shape[]): string {
  const pieces: string[] = [];
  for (const s of shapes) {
    for (const sub of s.subs) {
      const pts = flatten(sub);
      if (s.filled && pts.length > 2) pieces.push(polyD(positive(pts)));
      pieces.push(...strokeOutline(pts, sub.closed));
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- ${header(name)} GTK symbolic: the stroke is turned into filled outlines. -->\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">\n` +
    `  <path fill="#2e3436" fill-rule="nonzero" d="${pieces.join('')}"/>\n</svg>\n`;
}

/* -------------------------------------------------------------------- part */

interface Glyph {
  name: string; // kebab name = file stem
  source: string; // file the node is read from (repo-relative)
  at?: number; // own glyphs: where their node literal starts
}

interface Resolved {
  icons: Glyph[]; // sorted by name
  problems: string[];
}

function resolve(root: string): Resolved {
  const problems: string[] = [];
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8')) as { dependencies?: Record<string, string> };
  if (pkg.dependencies?.['lucide-react'] !== PINNED) problems.push(`package.json must pin lucide-react exactly ${PINNED} (glyph source, Designer 3496l), found ${pkg.dependencies?.['lucide-react']}`);
  const installed = JSON.parse(readFileSync(path.join(root, PKG_REL, 'package.json'), 'utf-8')) as { version: string };
  if (installed.version !== PINNED) problems.push(`installed lucide-react is ${installed.version}, not the pinned ${PINNED}`);
  const scan = scanImports(root);
  problems.push(...scan.problems);
  const exports = exportMap(root);
  const icons = new Map<string, Glyph>();
  for (const [name, files] of scan.names) {
    const file = exports.get(name);
    if (!file) problems.push(`${name} (imported in ${files[0]}) is no Lucide icon of ${PINNED}`);
    else icons.set(file, { name: file, source: `${PKG_REL}/dist/esm/icons/${file}.js` });
  }
  for (const o of scan.own) {
    if (icons.has(o.name) || [...exports.values()].includes(o.name)) problems.push(`own glyph "${o.name}" (${o.file}) has the name of a Lucide icon`);
    else icons.set(o.name, { name: o.name, source: o.file, at: o.at });
  }
  return { icons: [...icons.values()].sort((a, b) => (a.name < b.name ? -1 : 1)), problems };
}

/** The exported glyph names in the Android form (`message_circle`), read from the source — not from the uncommitted folder (6217). */
export const glyphNames = (root: string): Set<string> => new Set(resolve(root).icons.map((g) => g.name.replace(/-/g, '_')));

export const outputsFor = (icon: string) => [
  `glyphs/android/ic_${icon.replace(/-/g, '_')}.xml`,
  `glyphs/apple/${icon}.pdf`,
  `glyphs/windows/${icon}.xaml`,
  `glyphs/linux/${icon}-symbolic.svg`,
];

export const part: Part = {
  name: 'glyphs',
  dir: 'glyphs',
  committed: false,
  async generate(root) {
    const { icons } = resolve(root);
    const out: Output[] = [];
    for (const glyph of icons) {
      const icon = glyph.name;
      const node = parseIconNode(readFileSync(path.join(root, glyph.source), 'utf-8'), glyph.source, glyph.at);
      const shapes = shapesOf(node, glyph.source);
      const [android, apple, windows, linux] = outputsFor(icon);
      out.push({ path: android, data: androidXml(icon, shapes) });
      out.push({ path: apple, data: applePdf(icon, shapes) });
      out.push({ path: windows, data: windowsXaml(icon, shapes) });
      out.push({ path: linux, data: linuxSvg(icon, shapes) });
    }
    return out;
  },
  async verify(root, outputs) {
    const { icons, problems } = resolve(root);
    const byPath = new Map(outputs.map((o) => [o.path, o]));
    const expected = new Set<string>();
    for (const { name: icon } of icons) {
      for (const p of outputsFor(icon)) {
        expected.add(p);
        const o = byPath.get(p);
        if (!o) { problems.push(`${icon}: ${p} is not generated`); continue; }
        const text = typeof o.data === 'string' ? o.data : Buffer.from(o.data).toString('latin1');
        const ok = p.endsWith('.pdf')
          ? text.startsWith('%PDF-') && text.trimEnd().endsWith('%%EOF')
          : p.endsWith('.svg')
            ? /<svg [^>]*viewBox="0 0 24 24"/.test(text) && /<path fill="#2e3436"[^>]* d="M/.test(text)
            : p.endsWith('.xaml')
              ? text.includes('<ResourceDictionary') && text.includes('<PathFigure ')
              : text.includes('<vector ') && text.includes('android:pathData="M');
        if (!ok) problems.push(`${icon}: ${p} is not well formed`);
      }
    }
    for (const o of outputs) if (!expected.has(o.path)) problems.push(`${o.path} belongs to no imported icon`);
    return problems;
  },
};
