/**
 * Nothing lies over the shut-latch notice, and nothing can scroll it away
 * (Deckblatt 1966, findings 1966af/1966aj, card 0.35).
 *
 * THE FALL. The notice „Nachrichten kommen gerade nicht an" is its own row above
 * the screen area (1966r). In a house channel it still stood at `y = -116`: the
 * channel jumps to its newest message with `scrollIntoView`, and `#root` — only
 * `overflow: hidden`, which the USER cannot scroll but code can — moved the whole
 * shell up. And every surface fixed to the window (`fixed inset-0`: call window,
 * image viewer, dialog backdrop) lay over the row anyway.
 *
 * THE FORM, held here in the source (`tests/listen-latch-banner.spec.ts` measures
 * it in the running app):
 *   1. No ancestor of the notice is scrollable: `#root` and `body` clip
 *      (`overflow: clip`), and the screen area below the notice clips upwards.
 *   2. Every surface fixed to the window — derived from the source by
 *      `tests/fixed-surfaces.mjs`, not listed — has one of the forms that keep it
 *      off the notice: `inset-visible` (whose top edge is the notice),
 *      `--listen-notice-bottom` in its own edge or height cap, or it is an
 *      invisible measuring copy. `inset-gate` covers the notice and is allowed
 *      only in the locks and update constraints (S16); each of those files is
 *      rendered outside `LockShield` in `App.tsx`, and each still uses it.
 *   3. The fixed style objects are the two named ones: anchored surfaces, whose
 *      room is computed from a visible viewport that starts below the notice, and
 *      the drag preview, which follows the finger and takes no input.
 *   4. The notice writes its lower edge (`writeListenNoticeBottom`), and
 *      `inset-visible` reads it.
 *
 * Aufruf: npx tsx tests/listen-notice-cover.smoke.mjs
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixedSurfaces, surfaceForm, GATE_FILES } from './fixed-surfaces.mjs';

const lies = (p) => readFileSync(path.join(ROOT, p), 'utf8');

let rot = 0;
let gruen = 0;
const ok = (bedingung, text) => {
  if (bedingung) gruen++;
  else { rot++; console.error(`  ✗ ${text}`); }
};

// ── 1. No ancestor of the notice scrolls ──────────────────────────────────────
{
  const css = lies('src/styles/app-lock.css');
  const rule = (sel) => (css.match(new RegExp(`(?:^|\\n)${sel.replace('#', '\\#')}\\s*\\{([^}]*)\\}`)) ?? [])[1] ?? '';
  for (const sel of ['body', '#root']) {
    const body = rule(sel).replace(/\/\*[\s\S]*?\*\//g, '');
    const values = [...body.matchAll(/(?:^|;|\n)\s*overflow\s*:\s*([a-z-]+)/g)].map((m) => m[1]);
    ok(values.length > 0 && values[values.length - 1] === 'clip',
      `app-lock.css: ${sel} must end on \`overflow: clip\` — \`hidden\` is still scrollable by code (found: ${values.join(', ') || 'none'})`);
  }
  const app = lies('src/app/App.tsx');
  const row = app.match(/<ListenLatchBanner \/>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<div className="([^"]*)">/);
  ok(!!row, 'App.tsx: ListenLatchBanner no longer stands directly above the screen area');
  const area = row ? row[1].split(/\s+/) : [];
  ok(area.includes('overflow-y-clip') || area.includes('overflow-clip'),
    'App.tsx: the screen area below the notice does not clip — a screen could paint over the notice');
  ok(!area.some((t) => /^overflow(-[xy])?-(hidden|auto|scroll)$/.test(t)),
    'App.tsx: the screen area below the notice became a scroll container — code could scroll the notice away');
}

// ── 2. Every fixed class surface keeps off the notice ─────────────────────────
const surfaces = fixedSurfaces();
{
  ok(surfaces.filter((s) => s.kind === 'class').length >= 20,
    `fixed-surfaces.mjs found only ${surfaces.filter((s) => s.kind === 'class').length} class surfaces — the reader is broken, not the app`);
  for (const s of surfaces.filter((x) => x.kind === 'class')) {
    const form = surfaceForm(s);
    ok(form !== null, `${s.file}:${s.line}: fixed surface without a form that keeps it off the notice — use \`inset-visible\` (\`${s.text.slice(0, 80)}\`)`);
    if (form === 'gate') {
      ok(GATE_FILES.includes(s.file), `${s.file}:${s.line}: \`inset-gate\` covers the notice and is only for the locks and update constraints`);
    }
    // A raw `inset-0` or `top-0` beside a form would win or lose by CSS order.
    if (form === 'visible' || form === 'gate') {
      ok(!s.tokens.some((t) => /(^|:)(inset-0|inset-y-0|top-0)$/.test(t)),
        `${s.file}:${s.line}: an own top edge beside \`${form === 'gate' ? 'inset-gate' : 'inset-visible'}\` — which wins depends on the order in the built CSS`);
    }
  }
  const app = lies('src/app/App.tsx');
  const shieldOpen = app.indexOf('<LockShield locked=');
  const shieldClose = app.indexOf('</LockShield>');
  ok(shieldOpen > 0 && shieldClose > shieldOpen, 'App.tsx: LockShield not found — the gate check has nothing to measure against');
  for (const file of GATE_FILES) {
    ok(surfaces.some((s) => s.file === file && surfaceForm(s) === 'gate'), `${file} is named a gate but no longer uses \`inset-gate\` — drop it from GATE_FILES`);
    const name = path.basename(file, '.tsx');
    const uses = [...app.matchAll(new RegExp(`<${name}\\b`, 'g'))].map((m) => m.index);
    ok(uses.length > 0, `App.tsx does not render ${name} — a gate nobody renders`);
    ok(uses.every((i) => i < shieldOpen || i > shieldClose),
      `App.tsx renders ${name} inside LockShield — only what stands above the locks may cover the notice`);
  }
}

// ── 3. Fixed style objects and CSS text ───────────────────────────────────────
{
  const allowed = {
    // Anchored menus, selects, popovers: placed inside `visibleViewport()`.
    'src/app/components/ui/overlay.tsx': 'style',
    // Follows the pointer while dragging, `pointer-events: none`.
    'src/app/components/ui/DragDrop.tsx': 'style',
  };
  for (const s of surfaces.filter((x) => x.kind === 'style')) {
    ok(allowed[s.file] === 'style', `${s.file}:${s.line}: \`position: "fixed"\` in a style object — use a class form that keeps off the notice`);
  }
  for (const s of surfaces.filter((x) => x.kind === 'css')) {
    ok(/visibility\s*:\s*hidden/.test(s.text) && /width\s*:\s*0/.test(s.text),
      `${s.file}:${s.line}: \`position:fixed\` in CSS text that is not an invisible measuring probe`);
  }
  const overlay = lies('src/app/components/ui/overlay.tsx');
  const viewport = overlay.match(/function visibleViewport\(\)[\s\S]*?\n\}/)?.[0] ?? '';
  ok(/top:\s*Math\.max\(.*listenNoticeBottom\(\)\)/.test(viewport),
    'ui/overlay.tsx: visibleViewport() no longer starts below the notice — an anchored surface opening upwards could cover it');
}

// ── 4. The notice writes its edge, the utility reads it ───────────────────────
{
  const banner = lies('src/app/components/ListenLatchBanner.tsx');
  ok(/writeListenNoticeBottom\(r\.height > 0 \? r\.bottom : 0\)/.test(banner),
    'ListenLatchBanner.tsx: the notice no longer writes its lower edge');
  const tw = lies('src/styles/tailwind.css');
  const visible = tw.match(/@utility inset-visible \{([^}]*)\}/)?.[1] ?? '';
  ok(/top:\s*var\(--listen-notice-bottom,\s*0px\)/.test(visible), 'tailwind.css: `inset-visible` no longer starts at the notice');
  const gate = tw.match(/@utility inset-gate \{([^}]*)\}/)?.[1] ?? '';
  ok(/top:\s*0;/.test(gate), 'tailwind.css: `inset-gate` missing or not at the top edge');
  const lib = lies('src/app/lib/listen-notice-inset.ts');
  ok(/LISTEN_NOTICE_BOTTOM_VAR = "--listen-notice-bottom"/.test(lib), 'listen-notice-inset.ts: the variable name changed — every class form names it literally');
}

console.log(`listen-notice-cover: ${gruen} grün, ${rot} rot`);
process.exit(rot === 0 ? 0 : 1);
