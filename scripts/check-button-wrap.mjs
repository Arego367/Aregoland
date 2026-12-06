// A button label never runs past its button's edges (card 0.1.7, task 5900).
//
// ── What it is about ────────────────────────────────────────────────────────
//
// `Button` holds a 44 px tap floor (`min-w-[44px]`, TAP_ZIEL). In a flex or
// grid row that floor REPLACES the automatic content minimum, so a `flex-1`
// button shrinks below its own label. While the label was `whitespace-nowrap`
// it then overflowed both edges („…eder in Betrieb nehm…", 5356ce) — at about
// a hundred rows that put buttons side by side. Since 5900 the building block
// lets the label wrap (`whitespace-normal wrap-anywhere`); this run keeps it so.
//
// ── What it refuses — on the syntax tree, not on the text ───────────────────
//
//   A  The building block itself: the class list of `buttonClasses` in
//      src/app/components/Button.tsx carries `whitespace-nowrap`/`text-nowrap`,
//      or lacks `whitespace-normal` or `wrap-anywhere`.
//   B  A call site that switches the wrap off again: `<Button className=…>` or
//      `buttonClasses({ className: … })` whose className carries
//      `whitespace-nowrap` or `text-nowrap`. (`truncate` stays allowed: it
//      clips with an ellipsis inside the box, it does not overflow.)
//   C  The page action row `PageBarRow` (src/app/components/PageBar.tsx)
//      giving its buttons equal halves (`flex-1`) instead of sizing them by
//      their words (`flex-auto`): at 320 px equal halves wrapped „Duplizieren"
//      into two lines while „Löschen" had room to spare (task 6001).
//
// ── Exceptions stand at the place, not here ─────────────────────────────────
//
// In the 6 lines above the element a comment `button-wrap-ok:` with a reason
// of at least 20 characters.

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src');
const BUTTON = path.join(SRC, 'app', 'components', 'Button.tsx');
const PAGE_BAR = path.join(SRC, 'app', 'components', 'PageBar.tsx');
const MARKER = 'button-wrap-ok:';
const MARKER_REASON_MIN = 20;
const MARKER_LOOKBACK = 6;
const NOWRAP = /(^|[\s"'`:])(whitespace-nowrap|text-nowrap)(?=[\s"'`]|$)/;

function walk(node, fn) {
  fn(node);
  ts.forEachChild(node, (c) => walk(c, fn));
}

function exemptAt(lines, line) {
  for (let i = Math.max(0, line - MARKER_LOOKBACK); i <= line; i++) {
    const at = lines[i]?.indexOf(MARKER) ?? -1;
    if (at < 0) continue;
    const reason = lines[i].slice(at + MARKER.length).replace(/\*\/|\}/g, '').trim();
    if (reason.length >= MARKER_REASON_MIN) return true;
  }
  return false;
}

/** Text of every string-ish literal under `node`, joined. */
function literalText(node) {
  const parts = [];
  walk(node, (n) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) parts.push(n.text);
  });
  return parts.join(' ');
}

export function checkSource(file, text, { isButton = false, isPageBar = false } = {}) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const findings = [];
  const report = (node, form, what) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (exemptAt(lines, line)) return;
    findings.push({ file, line: line + 1, form, what });
  };

  walk(sf, (node) => {
    // A — the building block's own class list.
    if (isButton && ts.isFunctionDeclaration(node) && node.name?.text === 'buttonClasses') {
      const classes = literalText(node.body);
      if (NOWRAP.test(classes)) report(node, 'A', 'buttonClasses carries whitespace-nowrap/text-nowrap — a squeezed label overflows its button');
      if (!/\bwhitespace-normal\b/.test(classes)) report(node, 'A', 'buttonClasses lacks whitespace-normal — the label must wrap when the button is squeezed');
      if (!/(?<![\w-])wrap-anywhere(?![\w-])/.test(classes)) report(node, 'A', 'buttonClasses lacks wrap-anywhere — one long word would overflow');
    }

    // C — PageBarRow sizes its buttons by their words.
    if (isPageBar && ts.isFunctionDeclaration(node) && node.name?.text === 'PageBarRow') {
      const classes = literalText(node.body);
      if (/(?<![\w-])flex-1(?![\w-])/.test(classes)) report(node, 'C', 'PageBarRow gives equal halves (flex-1) — a longer word wraps at 320 px while its neighbour has room');
      if (!/\[&>\*\]:flex-auto(?![\w-])/.test(classes)) report(node, 'C', 'PageBarRow lacks [&>*]:flex-auto — its buttons must start from their own words');
    }

    // B — <Button className=…>
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(sf) === 'Button') {
      for (const a of node.attributes.properties) {
        if (ts.isJsxAttribute(a) && a.name.getText(sf) === 'className' && a.initializer && NOWRAP.test(literalText(a.initializer))) {
          report(node, 'B', '<Button> with whitespace-nowrap/text-nowrap — the label overflows when the row is narrow');
        }
      }
    }

    // B — buttonClasses({ className: … })
    if (ts.isCallExpression(node) && node.expression.getText(sf) === 'buttonClasses') {
      const arg = node.arguments[0];
      if (arg && ts.isObjectLiteralExpression(arg)) {
        for (const p of arg.properties) {
          if (ts.isPropertyAssignment(p) && p.name.getText(sf) === 'className' && NOWRAP.test(literalText(p.initializer))) {
            report(node, 'B', 'buttonClasses({ className }) with whitespace-nowrap/text-nowrap — the label overflows when the row is narrow');
          }
        }
      }
    }
  });
  return findings;
}

// ── Calibration ─────────────────────────────────────────────────────────────

const CASES = [
  { name: 'A: base with nowrap', button: true, expect: ['A', 'A', 'A'], code: `
    export function buttonClasses() { return cn("inline-flex", "font-semibold whitespace-nowrap", TAP); }` },
  { name: 'A: base with wrap passes', button: true, expect: [], code: `
    export function buttonClasses() { return cn("inline-flex", "font-semibold whitespace-normal wrap-anywhere", TAP); }` },
  { name: 'A: base without wrap-anywhere', button: true, expect: ['A'], code: `
    export function buttonClasses() { return cn("inline-flex", "whitespace-normal", TAP); }` },
  { name: 'C: PageBarRow equal halves', pageBar: true, expect: ['C', 'C'], code: `
    export function PageBarRow({ children }) { return <div className="flex items-center gap-2 [&>*]:flex-1">{children}</div>; }` },
  { name: 'C: PageBarRow by words passes', pageBar: true, expect: [], code: `
    export function PageBarRow({ children }) { return <div className="flex items-center gap-2 [&>*]:flex-auto">{children}</div>; }` },
  { name: 'B: Button className nowrap', expect: ['B'], code: `
    export const X = () => <div className="flex gap-2"><Button className="flex-1 whitespace-nowrap">{t('a')}</Button></div>;` },
  { name: 'B: Button template className text-nowrap', expect: ['B'], code: `
    export const X = () => <Button className={\`flex-1 \${on ? "text-nowrap" : ""}\`}>x</Button>;` },
  { name: 'B: buttonClasses className nowrap', expect: ['B'], code: `
    export const X = () => <a className={buttonClasses({ size: "sm", className: "gap-1 whitespace-nowrap" })}>x</a>;` },
  { name: 'B: truncate passes', expect: [], code: `
    export const X = () => <Button className="flex-1 truncate">{name}</Button>;` },
  { name: 'B: nowrap on a span inside passes', expect: [], code: `
    export const X = () => <Button className="flex-1"><span className="whitespace-nowrap">12:00</span></Button>;` },
  { name: 'B: other element passes', expect: [], code: `
    export const X = () => <div className="whitespace-nowrap">x</div>;` },
  { name: 'B: reasoned exception passes', expect: [], code: `
    // button-wrap-ok: fixed-width clock chip, the label is always five digits
    export const X = () => <Button className="w-24 whitespace-nowrap">12:00</Button>;` },
  { name: 'B: exception without reason counts not', expect: ['B'], code: `
    // button-wrap-ok: short
    export const X = () => <Button className="whitespace-nowrap">x</Button>;` },
];

function calibrate() {
  let bad = 0;
  for (const c of CASES) {
    const got = checkSource(`calibration/${c.name}.tsx`, c.code, { isButton: !!c.button, isPageBar: !!c.pageBar }).map((f) => f.form).sort();
    const want = [...c.expect].sort();
    if (got.join(',') !== want.join(',')) {
      bad++;
      console.error(`✗ calibration „${c.name}": expected [${want}], got [${got}]`);
    }
  }
  return bad;
}

// ── Run ─────────────────────────────────────────────────────────────────────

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
    console.error(`✗ button-wrap check: ${bad} calibration case(s) wrong — the run says nothing about the code.`);
    process.exit(1);
  }
  const findings = [];
  for (const f of sourceFiles(SRC)) {
    findings.push(...checkSource(path.relative(ROOT, f), fs.readFileSync(f, 'utf8'), { isButton: f === BUTTON, isPageBar: f === PAGE_BAR }));
  }
  if (!fs.readFileSync(BUTTON, 'utf8').includes('function buttonClasses')) {
    findings.push({ file: path.relative(ROOT, BUTTON), line: 1, form: 'A', what: 'function buttonClasses not found — the check cannot see the base classes' });
  }
  if (!fs.readFileSync(PAGE_BAR, 'utf8').includes('function PageBarRow')) {
    findings.push({ file: path.relative(ROOT, PAGE_BAR), line: 1, form: 'C', what: 'function PageBarRow not found — the check cannot see the row classes' });
  }
  if (findings.length) {
    console.error(`✗ Button labels wrap (0 App Module.md 0.1.7, task 5900): ${findings.length} place(s):`);
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.form} — ${f.what}`);
    console.error(`\n  Exception only with a reason at the place: comment „${MARKER} <reason, min. ${MARKER_REASON_MIN} chars>" in the ${MARKER_LOOKBACK} lines above.`);
    process.exit(1);
  }
  console.log(`✓ Button labels wrap: base class list holds, no call site switches it off (${CASES.length} calibration cases).`);
}
