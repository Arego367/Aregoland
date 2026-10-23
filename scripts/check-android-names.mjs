// Button names reach Android — the checker (0 App Module.md 0.3, cover sheet 3636).
//
// ── What it is about ────────────────────────────────────────────────────────
//
// Chromium's Android bridge (browser_accessibility_android.cc,
// ComputeAndroidNameTo) puts a name that comes from an ATTRIBUTE
// (`aria-label`) into contentDescription only for roles that may be named by
// their content — a plain button is one. A toggle button (`aria-pressed`) and
// a popup button (`aria-haspopup` other than "dialog", which every AppMenu
// trigger gets) are not: their `aria-label` lands in supplementalDescription,
// and text and contentDescription stay empty. uiautomator reports such a
// button as NAF ("not accessibility friendly"), Voice Access and our own adb
// steps cannot find it by name (3522t: chat „+", header avatar, emoji switch).
//
// A name that comes from the CONTENT goes into `text` for every role. So
// these buttons carry their name as content — a `sr-only` span — and no
// `aria-label`. Screen readers on every other platform read the same name.
//
// ── What it refuses — on the syntax tree, not the text ──────────────────────
//
//   P  An element with `aria-label` and `aria-pressed`.
//   H  An element with `aria-label` and an `aria-haspopup` other than
//      "dialog"/false.
//   M  An `<AppMenu trigger={…}>` whose trigger element carries `aria-label`
//      (AppMenu adds `aria-haspopup="menu"` itself). A trigger held in a
//      `const` of the same file is followed.
//
// An exception stands at the place: a comment `android-name-ok:` with a
// reason of at least 20 characters in the 6 lines above the element.
//
// ── What it does NOT see ────────────────────────────────────────────────────
//
// Attributes spread in (`{...rest}`) and triggers handed over from another
// file. The two shared triggers (AppMenuDotsButton, ProfileAvatar) take a
// `label` and render it as content themselves.
//
// Runs in the build (`pnpm build`, before tsc), calibrated first like the
// delete checker: a checker that never fires would look like a green one.

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src');
const MARKER = 'android-name-ok:';
const MARKER_REASON_MIN = 20;
const MARKER_LOOKBACK = 6;

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function attr(opening, name) {
  return opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name) ?? null;
}

/** Does `aria-haspopup` make this a popup button? "dialog" and false do not. */
function popupValue(a) {
  if (!a) return false;
  if (!a.initializer) return true;
  const v = a.initializer.getText().replace(/^\{|\}$/g, '').trim();
  return !/^["'`](dialog|false)["'`]$|^false$/.test(v);
}

function unwrap(expr) {
  while (expr && (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr))) expr = expr.expression;
  return expr;
}

function walk(node, fn) {
  fn(node);
  ts.forEachChild(node, (c) => walk(c, fn));
}

function exemptAt(lines, line) {
  for (let i = line; i >= Math.max(0, line - MARKER_LOOKBACK); i--) {
    const idx = lines[i].indexOf(MARKER);
    if (idx >= 0) {
      const reason = lines[i].slice(idx + MARKER.length).replace(/\*\/.*$/, '').trim();
      return reason.length >= MARKER_REASON_MIN;
    }
  }
  return false;
}

export function checkSource(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const findings = [];
  const report = (node, form, what) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (exemptAt(lines, line)) return;
    findings.push({ file, line: line + 1, form, what });
  };

  // JSX held in a const of this file — a trigger may be passed by name.
  const consts = new Map();
  walk(sf, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      consts.set(node.name.text, unwrap(node.initializer));
    }
  });

  walk(sf, (node) => {
    const opening = openingOf(node);
    if (!opening) return;
    const tag = opening.tagName.getText();
    const label = attr(opening, 'aria-label');

    if (label && attr(opening, 'aria-pressed')) {
      report(node, 'P', `<${tag}> with aria-label and aria-pressed — Android drops the name; give it as content (sr-only span)`);
    }
    if (label && popupValue(attr(opening, 'aria-haspopup'))) {
      report(node, 'H', `<${tag}> with aria-label and aria-haspopup — Android drops the name; give it as content (sr-only span)`);
    }

    if (tag === 'AppMenu') {
      const trig = attr(opening, 'trigger');
      let expr = trig?.initializer && ts.isJsxExpression(trig.initializer) ? unwrap(trig.initializer.expression) : null;
      if (expr && ts.isIdentifier(expr)) expr = consts.get(expr.text) ?? null;
      const to = expr ? openingOf(expr) : null;
      if (to && attr(to, 'aria-label')) {
        report(to, 'M', `AppMenu trigger <${to.tagName.getText()}> with aria-label — the trigger is a popup button, Android drops the name; give it as content (sr-only span)`);
      }
    }
  });
  return findings;
}

// ── Calibration ─────────────────────────────────────────────────────────────

const CASES = [
  { name: 'P: toggle with aria-label', expect: ['P'], code: `
    export const X = () => <button aria-label="Emoji" aria-pressed={on}><Smile aria-hidden="true" /></button>;` },
  { name: 'P: toggle named by content passes', expect: [], code: `
    export const X = () => <Button aria-pressed={on}><span className="sr-only">Emoji</span><Smile aria-hidden="true" /></Button>;` },
  { name: 'H: menu popup with aria-label', expect: ['H'], code: `
    export const X = () => <button aria-haspopup="menu" aria-label="Auswahl">x</button>;` },
  { name: 'H: dialog popup passes', expect: [], code: `
    export const X = () => <button aria-haspopup="dialog" aria-label="Datum wählen">x</button>;` },
  { name: 'H: listbox popup as expression', expect: ['H'], code: `
    export const X = () => <button aria-haspopup={"listbox"} aria-label="Kontakte">x</button>;` },
  { name: 'M: AppMenu trigger inline', expect: ['M'], code: `
    export const X = () => <AppMenu trigger={<Button size="icon" aria-label="Anhang"><Plus /></Button>} actions={a} />;` },
  { name: 'M: AppMenu trigger held in a const', expect: ['M'], code: `
    const trigger = (<button type="button" aria-label="Menü"><MoreVertical /></button>);
    export const X = () => <AppMenu trigger={trigger} actions={a} />;` },
  { name: 'M: AppMenu trigger with label prop passes', expect: [], code: `
    export const X = () => <AppMenu trigger={<AppMenuDotsButton label="Mehr" />} actions={a} />;` },
  { name: 'plain button with aria-label passes', expect: [], code: `
    export const X = () => <button aria-label="Schließen"><X /></button>;` },
  { name: 'exception with reason passes', expect: [], code: `
    // android-name-ok: the label only repeats the visible text, never empty
    export const X = () => <button aria-label="Emoji" aria-pressed={on}>Emoji</button>;` },
  { name: 'exception without reason does not count', expect: ['P'], code: `
    // android-name-ok: because
    export const X = () => <button aria-label="Emoji" aria-pressed={on}>x</button>;` },
];

function calibrate() {
  let bad = 0;
  for (const c of CASES) {
    const got = checkSource(`calibration/${c.name}.tsx`, c.code).map((f) => f.form).sort();
    const want = [...c.expect].sort();
    if (got.join(',') !== want.join(',')) {
      bad++;
      console.error(`✗ calibration "${c.name}": expected [${want}], got [${got}]`);
    }
  }
  return bad;
}

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const bad = calibrate();
  if (bad) {
    console.error(`✗ Android names: ${bad} calibration case(s) wrong — the run says nothing about the code.`);
    process.exit(1);
  }
  const files = sourceFiles(SRC);
  const findings = [];
  for (const f of files) findings.push(...checkSource(path.relative(ROOT, f), fs.readFileSync(f, 'utf8')));
  if (findings.length) {
    console.error(`✗ Button names reach Android (0 App Module.md 0.3): ${findings.length} place(s) name a toggle or popup button by aria-label:`);
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.form} — ${f.what}`);
    console.error(`\n  Exception only with a reason at the place: comment "${MARKER} <reason, min. ${MARKER_REASON_MIN} chars>" in the ${MARKER_LOOKBACK} lines above.`);
    process.exit(1);
  }
  console.log(`✓ Button names reach Android: ${CASES.length} calibration cases, ${files.length} files, no toggle or popup button named by aria-label.`);
}
