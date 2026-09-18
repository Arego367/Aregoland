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
 * THE FORM, held here in the source (`tests/listen-latch-banner.spec.ts` and
 * `tests/banner-row-reflow.spec.ts` measure it in the running app):
 *   0. Every app-wide banner stands in ONE row above the screen area
 *      (`BannerRow.tsx`), and that row is bounded: a share of the window, with a
 *      scrolling area inside, so no banner can take the screen away (1966an).
 *      None is rendered inside the screen area, where it would take height
 *      without the bound.
 *   1. No ancestor of the row is scrollable: `#root` and `body` clip
 *      (`overflow: clip`), and the screen area below the row clips upwards.
 *   2. Every surface fixed to the window — derived from the source by
 *      `tests/fixed-surfaces.mjs`, not listed — has one of the forms that keep it
 *      off the notice: `inset-visible` (whose top edge is the notice),
 *      `--banner-row-bottom` in its own edge or height cap, or it is an
 *      invisible measuring copy. `inset-gate` covers the notice and is allowed
 *      only in the locks and update constraints (S16); each of those files is
 *      rendered outside `LockShield` in `App.tsx`, and each still uses it.
 *   3. The fixed style objects are the two named ones: anchored surfaces, whose
 *      room is computed from a visible viewport that starts below the notice, and
 *      the drag preview, which follows the finger and takes no input.
 *   4. The notice writes its lower edge (`writeBannerRowBottom`), and
 *      `inset-visible` reads it.
 *
 * Aufruf: npx tsx tests/listen-notice-cover.smoke.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, fixedSurfaces, surfaceForm, GATE_FILES } from './fixed-surfaces.mjs';

const lies = (p) => readFileSync(path.join(ROOT, p), 'utf8');

let rot = 0;
let gruen = 0;
const ok = (bedingung, text) => {
  if (bedingung) gruen++;
  else { rot++; console.error(`  ✗ ${text}`); }
};

// ── 0. One bounded row carries every app-wide banner ─────────────────────────
{
  const app = lies('src/app/App.tsx');
  const rowStart = app.indexOf('<BannerRow>');
  const rowEnd = app.indexOf('</BannerRow>');
  ok(rowStart > 0 && rowEnd > rowStart, 'App.tsx: no banner row — every banner would take the screen on its own');
  const inRow = rowStart > 0 ? app.slice(rowStart, rowEnd) : '';
  ok(/<ListenLatchBanner \/>/.test(inRow), 'App.tsx: the shut-latch notice no longer stands in the banner row');
  // Whatever else is app-wide belongs there too — and NOT below, in the screen
  // area, where it would take height without the row's bound.
  const shieldClose = app.indexOf('</LockShield>');
  const below = app.slice(rowEnd, shieldClose > rowEnd ? shieldClose : app.length);
  for (const m of below.matchAll(/<([A-Z][A-Za-z]*Banner)\b/g)) {
    ok(false, `App.tsx: <${m[1]}> stands below the banner row — it would push the screen away unbounded (1966an)`);
  }
  ok((inRow.match(/<[A-Z][A-Za-z]*Banner\b/g) ?? []).length >= 5,
    'App.tsx: the banner row carries fewer banners than the app has — one of them moved out');

  const bannerRow = lies('src/app/components/BannerRow.tsx');
  const rowCls = bannerRow.match(/className=\{filled\s*\n?\s*\? "([^"]*)"/)?.[1] ?? '';
  const tokens = rowCls.split(/\s+/);
  ok(/^max-h-\[\d+%\]$/.test(tokens.find((t) => t.startsWith('max-h-')) ?? ''),
    `BannerRow.tsx: no share of the window as a bound (\`max-h-[N%]\`) — found \`${rowCls}\``);
  ok(tokens.includes('shrink-0'), 'BannerRow.tsx: the row may be squeezed by the screen area');
  ok(tokens.includes('overflow-clip'),
    'BannerRow.tsx: the row itself is scrollable again — code could scroll a banner out of it (1966af)');
  ok(/data-banner-scroll=""/.test(bannerRow) && /"overflow-y-auto min-h-0"/.test(bannerRow),
    'BannerRow.tsx: the open state has no scroll area of its own — a text longer than the bound would be cut off (P14)');
  // 1966bb: Die Rolle gehört zum Namen. `tabindex` + `aria-label` allein ergibt
  // im Baum `role: generic` mit Namen — und den gibt keine Sprachausgabe weiter.
  ok(/role=\{filled && cut \? "region" : undefined\}/.test(bannerRow),
    'BannerRow.tsx: the scroll area is no named region — a screen reader learns nothing about it');
  ok(/tabIndex=\{filled && cut \? 0 : undefined\}/.test(bannerRow) && /aria-label=\{filled && cut \? open\?\.title : undefined\}/.test(bannerRow),
    'BannerRow.tsx: the scroll area lost its focus or its name');
  // 1966az: Die Aufschrift der Aktion muss brechen können — an DIESER Stelle,
  // nicht in `Button.tsx` (das träfe jeden Knopf der App).
  const actions = bannerRow.match(/className="mt-3 flex[^"]*"/)?.[0] ?? '';
  for (const token of ['[&>*]:whitespace-normal', '[&>*]:shrink', '[&>*]:max-w-full', '[&>*]:h-auto']) {
    ok(actions.includes(token), `BannerRow.tsx: the action row lacks \`${token}\` — a long label would overflow instead of breaking (\`${actions}\`)`);
  }
  ok(!/whitespace-normal/.test(lies('src/app/components/Button.tsx')),
    'Button.tsx carries the wrapping now — that reaches every button in the app (0.1.7); it belongs at the wrapped place');
  ok(/writeBannerRowBottom\(r\.height > 0 \? r\.bottom : 0\)/.test(bannerRow),
    'BannerRow.tsx: the row no longer writes its lower edge — overlays would lie over the banners');

  // 1966au: Mehr als ein Zustand — genau EINER steht offen, der Rest hinter
  // einer angehefteten Zeile. Die Zeile liegt AUSSERHALB der Rollfläche, ist ein
  // echter Knopf, mindestens 44 px, und öffnet die Vollbild-Fläche.
  const line = bannerRow.match(/data-banner-more=""[\s\S]{0,400}?className="([^"]*)"/)?.[1] ?? '';
  ok(/min-h-\[44px\]/.test(line), `BannerRow.tsx: the line for the other states is below 44 px (R5) — \`${line}\``);
  ok(/<Button[\s\S]{0,200}?data-banner-more/.test(bannerRow),
    'BannerRow.tsx: the line is no real button — a keyboard would not reach the other states');
  ok(bannerRow.indexOf('data-banner-more') > bannerRow.indexOf('data-banner-scroll'),
    'BannerRow.tsx: the line no longer stands after the scroll area — it could scroll away with it');
  ok(/<FullScreenDialog/.test(bannerRow),
    'BannerRow.tsx: nothing opens the full list any more — the other states would be unreachable');
  ok(/others\.map\(|others\[0\]/.test(bannerRow) && /t\("bannerRow\.moreLabel"/.test(bannerRow),
    'BannerRow.tsx: the line no longer names the states behind it');

  // Jede Kennung eines Eintrags steht in der Band-Reihenfolge — sonst stünde ein
  // Zustand am Ende, ohne dass jemand das entschieden hätte.
  const order = [...bannerRow.matchAll(/^\s{2}"([a-z-]+)",$/gm)].map((m) => m[1]);
  ok(order.length >= 6, `BannerRow.tsx: BANNER_ORDER could not be read (${order.length} entries)`);
  for (const file of readdirSync(path.join(ROOT, 'src/app/components')).filter((f) => f.endsWith('.tsx'))) {
    const text = readFileSync(path.join(ROOT, 'src/app/components', file), 'utf8');
    for (const m of text.matchAll(/<BannerEntry[\s\S]{0,120}?id="([a-z-]+)"/g)) {
      ok(order.includes(m[1]), `${file}: the state „${m[1]}" is not in BANNER_ORDER — its place in the row would be an accident`);
    }
  }
}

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
  const row = app.match(/<\/BannerRow>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<div className="([^"]*)">/);
  ok(!!row, 'App.tsx: the screen area no longer stands directly below the banner row');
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
  ok(/top:\s*Math\.max\(.*bannerRowBottom\(\)\)/.test(viewport),
    'ui/overlay.tsx: visibleViewport() no longer starts below the notice — an anchored surface opening upwards could cover it');
}

// ── 4. The notice writes its edge, the utility reads it ───────────────────────
{
  const tw = lies('src/styles/tailwind.css');
  const visible = tw.match(/@utility inset-visible \{([^}]*)\}/)?.[1] ?? '';
  ok(/top:\s*var\(--banner-row-bottom,\s*0px\)/.test(visible), 'tailwind.css: `inset-visible` no longer starts at the notice');
  const gate = tw.match(/@utility inset-gate \{([^}]*)\}/)?.[1] ?? '';
  ok(/top:\s*0;/.test(gate), 'tailwind.css: `inset-gate` missing or not at the top edge');
  const lib = lies('src/app/lib/banner-row-inset.ts');
  ok(/BANNER_ROW_BOTTOM_VAR = "--banner-row-bottom"/.test(lib), 'banner-row-inset.ts: the variable name changed — every class form names it literally');
}

console.log(`listen-notice-cover: ${gruen} grün, ${rot} rot`);
process.exit(rot === 0 ? 0 : 1);
