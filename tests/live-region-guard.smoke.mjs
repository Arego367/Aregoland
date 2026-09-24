// Prüflauf Live-Region (Deckblatt 1745d, Card 0.1.13 / 0.1.64, **R5**).
//
// ── Worum es geht ───────────────────────────────────────────────────────────
//
// Eine Sprachausgabe liest eine Live-Region nur vor, wenn sich deren INHALT
// ändert, während sie schon im Baum steht. Kommt sie zusammen mit ihrem Text
// herein, sagt sie in aller Regel nichts. An diesem Deckblatt wurden sechs
// Bauformen im Browser gefahren (1745f): B (eine Wurzel über beide Zustände, die
// Rolle darauf) und D (die Region steht immer, nur der Inhalt wechselt) tragen;
// A, C, E und F sind stumm. Gebaut ist dagegen `LiveRegion` (0.1.64), und der
// Bestand ist umgestellt (1745c/i/j/k/l/m/u, at, ay). Dieser Lauf sorgt dafür,
// dass es so bleibt: die Zusage sitzt an einem Baustein und wirkt an vielen
// Aufrufstellen, und so etwas hält nicht durch „daran denken" (**S12**) — der
// Griff stand seit 1525 begründet in einer Datei, der nächste Nachbau hatte ihn
// nicht, und beim übernächsten stand er da und wirkte nicht.
//
// ── Was er prüft — am Syntaxbaum, nicht am Text ─────────────────────────────
//
// „Ansage" heißt hier: ein HTML-Element mit `role="status|alert|log"` oder
// `aria-live` (außer "off") — ODER ein Ansage-Baustein. Ansage-Bausteine
// findet der Lauf SELBST, statt sie aufzuzählen: `LiveRegion` und jede
// Komponente, deren sämtliche `return`s einen `LiveRegion` als Wurzel geben
// (heute u. a. `InlineError`, `StorageFailureNotice`, `CrisisHelpCard`, die
// App-Banner). Wer morgen einen neuen baut, ist ohne Listen-Pflege mit drin.
//
//   A  Die Ansage wird bedingt eingehängt: `{x && <p role="alert">…}`,
//      `{x ? <InlineError>… : …}` — auch hinter einer Hülle, die nur für die
//      Ansage da ist (`{x && <div className="mt-2"><InlineError/></div>}`).
//      Das ist zugleich die Aufrufstellen-Regel: ein sauberer Baustein, den die
//      Aufrufstelle per `&&` einhängt, ist genauso stumm.
//   F  Eine Komponente gibt `null` zurück und sonst eine Ansage als Wurzel.
//   C  Eine Komponente gibt in einem Zweig eine Ansage als Wurzel und in einem
//      anderen etwas anderes — React behält den Knoten, die Rolle fällt weg
//      (der Befund an `GuardianCertBanner` vor 1657g).
//   E  `role`/`aria-live` einer Ansage hängt an einem Ausdruck — die Rolle
//      wird am stehenden Knoten umgeschaltet.
//
// ── What it does NOT check — the boundary, and the ledger beside it ───────
//
// **It checks markup, not text without a role.** A `NoticeBox`, a `StatusCard`
// or a hand-built box that appears after an error carries no mark: in source it
// cannot be told apart from an explain-box that is already there on opening.
// The effect question („does text appear that nobody gets announced?") could
// only be measured in the browser, with a coverage that hangs on the drive —
// a green run would look the same had it never visited half the app. So it is
// deliberately not in the gate (decided in 1745bg).
//
// **Instead every such place stands in a LEDGER** —
// `tests/live-region-roleless.ledger.json`: one entry per conditionally mounted
// `NoticeBox`/`StatusCard` without an announcement above it, each with the
// decision and its reason in prose (`why`). The ledger forces a human look at
// every new box: is it an announcement (it appears after an action or in the
// background while the person is already on the page) → a `LiveRegion` around
// it; is it an explain-box that stands there on opening → an entry with its
// reason.
//
// **The ledger is checked in the maintenance loop, NOT in the gate** (2238).
// It measures no accessibility defect — it is a bookkeeping device whose
// resolution needs a human judgement, and as a cap in the gate it stopped
// everybody's delivery for a ledger entry, once because the number FELL. So:
// the gate run (no switch) judges the exact forms only and prints the count as
// information; `--ledger` compares the tree against the ledger and exits 1 on
// any move, in both directions, naming the places that are NEW or GONE — not
// all of them. Where that runs and who reads it: `Work/Maintenance-Loop.md`.
//
// **An entry is keyed by its file and its own source, never by its line**
// (2238d): a commit that inserts lines above a box shifts every line number
// below, and a `file:line` ledger then reported 8 candidates where 1 was new.
// The key is a hash of the box's source with whitespace collapsed — so a box
// that is only moved stays the same entry, and a box that is reworded shows up
// as one gone and one new, which is exactly the look it needs.
//
// The hand-built boxes are additionally guarded by 1765c from the other side.
//
// ── Ausnahmen stehen an der Stelle, nicht hier ──────────────────────────────
//
// Eine bedingte Ansage, die keinen Rahmen braucht (die ganze Ansicht wechselt,
// oder sie steht beim Öffnen schon da), trägt in den 6 Zeilen darüber einen
// Kommentar mit `live-region-ok:` und einem Grund von mindestens 20 Zeichen.
// So steht der Satz dort, wo der nächste Durchgang sucht (1745, Punkt 2 des
// Deckblatts), und eine Ausnahme ohne Grund zählt nicht.
//
// ── Eichung ─────────────────────────────────────────────────────────────────
//
// Vor dem Bestand läuft der Prüfer über nachgebaute Fälle: die sechs gefahrenen
// Bauformen, die Aufrufstellen-Formen, die Nachbauten von `GuardianCertBanner`
// vor 1657g (muss anschlagen) und `SpaceAnchorFailureNotice` (muss durchgehen),
// dazu die Fälle, die NICHT anschlagen dürfen (Ansage tief in einem Dialog, der
// als Ganzes aufgeht; ein Bildschirm mit `return null` vor einem Rahmen weit
// drin). Schlägt ein Fall falsch an oder nicht an, wird der Lauf rot, bevor er
// über den Bestand etwas sagt — ein Prüfer, der nie anschlägt, ist von einem
// grünen nicht zu unterscheiden.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src');
const LIVE_ROLES = new Set(['status', 'alert', 'log']);
const MARKER = 'live-region-ok:';
const MARKER_REASON_MIN = 20;
const MARKER_LOOKBACK = 6;

/** The ledger of roleless boxes — see „What it does NOT check" in the head. */
const LEDGER = path.join(ROOT, 'tests', 'live-region-roleless.ledger.json');
const WHY_MIN = 20;

// ── Hilfen am Baum ───────────────────────────────────────────────────────────

function unwrap(expr) {
  let e = expr;
  while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e))) e = e.expression;
  return e;
}

function openingOf(node) {
  if (!node) return null;
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function tagName(opening) {
  return opening.tagName.getText();
}

function isIntrinsic(opening) {
  const n = tagName(opening);
  return /^[a-z]/.test(n) && !n.includes('.');
}

function attr(opening, name) {
  return opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name) ?? null;
}

/** Stringliterale in einem Ausdruck (für `role={x ? "status" : undefined}`). */
function literalsIn(node) {
  const out = [];
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** Trägt dieses HTML-Element eine Live-Rolle? Liefert zusätzlich, ob sie an einem Ausdruck hängt. */
function liveMarkup(opening) {
  if (!isIntrinsic(opening)) return null;
  const role = attr(opening, 'role');
  const live = attr(opening, 'aria-live');
  let hit = false;
  let dynamic = false;
  for (const a of [role, live]) {
    if (!a || !a.initializer) continue;
    const init = a.initializer;
    if (ts.isStringLiteral(init)) {
      if (a === role ? LIVE_ROLES.has(init.text) : init.text !== 'off') hit = true;
    } else if (ts.isJsxExpression(init) && init.expression) {
      const lits = literalsIn(init.expression);
      const liveLits = a === role ? lits.filter((l) => LIVE_ROLES.has(l)) : lits.filter((l) => l !== 'off');
      const inner = unwrap(init.expression);
      const constant = ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner);
      if (liveLits.length) { hit = true; if (!constant) dynamic = true; }
    }
  }
  return hit ? { dynamic } : null;
}

function isAnnouncer(opening, frames) {
  if (!opening) return false;
  if (liveMarkup(opening)) return true;
  return frames.has(tagName(opening));
}

/** Kinder eines Elements, ohne Leer-Text. */
function meaningfulChildren(el) {
  if (!ts.isJsxElement(el)) return [];
  return el.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
}

/**
 * Von der Wurzel eines Zweigs durch Hüllen hinab, die NUR ein Kind haben — ist
 * am Ende eine Ansage? Dann existiert die Bedingung für die Ansage.
 */
function announcerAtChainRoot(node, frames) {
  let cur = unwrap(node);
  for (let depth = 0; depth < 8 && cur; depth++) {
    if (ts.isJsxFragment(cur)) {
      const kids = cur.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
      if (kids.length !== 1) return false;
      cur = kids[0];
      continue;
    }
    const op = openingOf(cur);
    if (!op) return false;
    if (isAnnouncer(op, frames)) return true;
    // Eine Hülle ist nur dann „nur für die Ansage da", wenn sie ein
    // HTML-Element ist; ein Baustein-Kasten (NoticeBox o. ä.) trägt selbst.
    if (!isIntrinsic(op)) return false;
    const kids = meaningfulChildren(cur);
    if (kids.length !== 1) return false;
    const k = kids[0];
    cur = ts.isJsxExpression(k) ? k.expression : k;
  }
  return false;
}

/** Steht in den MARKER_LOOKBACK Zeilen vor `line` eine begründete Ausnahme? */
function exemptAt(lines, line) {
  for (let i = line; i >= Math.max(0, line - MARKER_LOOKBACK); i--) {
    const idx = lines[i].indexOf(MARKER);
    if (idx >= 0) {
      const rest = lines[i].slice(idx + MARKER.length);
      const geschlossen = /\*\//.test(rest);
      const reason = rest.replace(/\*\/\}?\s*$/, '').trim();
      // Der Grund darf in der nächsten Zeile weitergehen — aber nur, solange der
      // Kommentar dort noch offen ist; sonst zählte der Code darunter mit.
      let next = '';
      if (!geschlossen) {
        const zeile = lines[i + 1] ?? '';
        if (/^\s*(\/\/|\*)/.test(zeile) || !/[<{};]/.test(zeile)) next = zeile.replace(/^\s*(\/\/|\*)?/, '').replace(/\*\/\}?\s*$/, '').trim();
      }
      return (reason + ' ' + next).trim().length >= MARKER_REASON_MIN;
    }
  }
  return false;
}

// ── Pass 1: Ansage-Bausteine finden ──────────────────────────────────────────

function componentName(fn) {
  if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.text;
  const p = fn.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  return null;
}

function returnsOf(fn) {
  const out = [];
  if (fn.body && !ts.isBlock(fn.body)) { out.push(fn.body); return out; }
  const visit = (n) => {
    if (n !== fn && (ts.isFunctionLike(n))) return; // eigene Funktionen zählen nicht
    if (ts.isReturnStatement(n)) out.push(n.expression ?? null);
    ts.forEachChild(n, visit);
  };
  if (fn.body) ts.forEachChild(fn.body, visit);
  return out;
}

function discoverFrames(sf, frames) {
  const visit = (n) => {
    if (ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const name = componentName(n);
      if (name && /^[A-Z]/.test(name) && name !== 'LiveRegion') {
        const rets = returnsOf(n);
        // Ansage-Baustein: jede Wurzel ist ein `LiveRegion` ODER ein HTML-Element,
        // das selbst eine feste Live-Rolle trägt (so war `InlineError` vor 1745i
        // gebaut — ein Baustein, dessen Aufrufstelle ihn per `&&` einhängt, ist
        // genauso stumm, egal wie seine Wurzel heißt).
        const wurzelTraegt = (r) => {
          const op = openingOf(unwrap(r));
          if (!op) return false;
          if (tagName(op) === 'LiveRegion') return true;
          const lm = liveMarkup(op);
          return !!lm && !lm.dynamic;
        };
        if (rets.length && rets.every(wurzelTraegt)) {
          frames.add(name);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// ── Pass 2: prüfen ───────────────────────────────────────────────────────────

function analyse(text, fileName, frames) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const findings = [];
  const exempted = [];
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const add = (form, n, what) => {
    const line = lineOf(n);
    const rec = { form, file: fileName, line: line + 1, what };
    if (exemptAt(lines, line)) exempted.push(rec); else findings.push(rec);
  };
  const isFrameFile = path.basename(fileName) === 'LiveRegion.tsx';

  const visit = (n) => {
    // A — bedingt eingehängte Ansage.
    if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
      if (announcerAtChainRoot(n.right, frames)) add('A', n, `bedingt eingehängt: ${n.right.getText(sf).split('\n')[0].slice(0, 70)}`);
    }
    if (ts.isConditionalExpression(n)) {
      for (const branch of [n.whenTrue, n.whenFalse]) {
        if (announcerAtChainRoot(branch, frames)) add('A', branch, `in einem Zweig von „? :": ${branch.getText(sf).split('\n')[0].slice(0, 70)}`);
      }
    }
    // E — Rolle an einem Ausdruck.
    const op = openingOf(n);
    if (op && !isFrameFile) {
      const lm = liveMarkup(op);
      if (lm && lm.dynamic) add('E', op, `Rolle/aria-live hängt an einem Ausdruck: <${tagName(op)} …>`);
    }
    // C / F — Zweige einer Komponente.
    if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && !isFrameFile) {
      const rets = returnsOf(n);
      if (rets.length >= 2) {
        const roots = rets.map((r) => (r ? unwrap(r) : null));
        const liveRoots = roots.filter((r) => r && announcerAtChainRoot(r, frames));
        if (liveRoots.length) {
          const nulls = roots.filter((r) => !r || r.kind === ts.SyntaxKind.NullKeyword);
          if (nulls.length) add('F', n, `${componentName(n) ?? 'Funktion'}: „return null" neben einer Ansage als Wurzel`);
          // C braucht mindestens zwei JSX-Zweige: jeder muss DIESELBE Ansage
          // selbst als Wurzel geben. Eine Ansage erst eine Hülle tiefer, oder
          // eine andere Wurzel daneben, heißt: der Knoten wechselt oder verliert
          // die Rolle.
          const jsxRoots = roots.filter((r) => r && openingOf(r));
          if (jsxRoots.length >= 2) {
            const erste = openingOf(jsxRoots[0]);
            const traegt = (r) => {
              const o = openingOf(r);
              return o && isAnnouncer(o, frames) && tagName(o) === tagName(erste);
            };
            if (!jsxRoots.every(traegt)) add('C', n, `${componentName(n) ?? 'Funktion'}: nicht jeder Zweig gibt dieselbe Ansage als Wurzel`);
          }
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { findings, exempted };
}

/** Breite der Wirkungsfrage: bedingt eingehängte Kästen ohne Rolle und ohne Rahmen darüber. */
function breite(text, fileName, frames) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const stellen = [];
  // Position-independent key (2238d): the box's own source, whitespace collapsed.
  const merke = (node) => {
    const source = node.getText(sf).replace(/\s+/g, ' ').trim();
    stellen.push({
      file: fileName,
      line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      key: createHash('sha1').update(source).digest('hex').slice(0, 12),
      snippet: source.length > 140 ? source.slice(0, 139) + '…' : source,
    });
  };
  const insideFrame = (node) => {
    for (let p = node.parent; p; p = p.parent) {
      const o = openingOf(p);
      if (o && isAnnouncer(o, frames)) return true;
    }
    return false;
  };
  const kastenAtRoot = (node) => {
    let cur = unwrap(node);
    for (let d = 0; d < 6 && cur; d++) {
      const o = openingOf(cur);
      if (!o) return false;
      const t = tagName(o);
      if (t === 'NoticeBox' || t === 'StatusCard') return true;
      if (!isIntrinsic(o)) return false;
      const kids = meaningfulChildren(cur);
      if (kids.length !== 1) return false;
      cur = ts.isJsxExpression(kids[0]) ? kids[0].expression : kids[0];
    }
    return false;
  };
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && kastenAtRoot(node.right) && !insideFrame(node)) merke(node);
    if (ts.isConditionalExpression(node)) for (const b of [node.whenTrue, node.whenFalse]) if (kastenAtRoot(b) && !insideFrame(node)) merke(b);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return stellen;
}

// ── Eichung ──────────────────────────────────────────────────────────────────

const FIXTURES = [
  // Die sechs gefahrenen Bauformen (1745f).
  { name: 'Bauform A — {x && <div role="status">}', expect: ['A'], code: `
    export function A({ x }) { return <div>{x && <div role="status">Text</div>}</div>; }` },
  { name: 'Bauform B — eine Wurzel über beide Zustände, Rolle darauf', expect: [], code: `
    export function B({ x }) {
      if (!x) return <div role="status" aria-live="polite" className="sr-only" />;
      return <div role="status" aria-live="polite"><Karte /></div>;
    }` },
  { name: 'Bauform C — GuardianCertBanner vor 1657g', expect: ['C'], code: `
    export default function GuardianCertBanner() {
      const hint = useHint();
      if (hint === "none") return <div role="status" aria-live="polite" className="sr-only" />;
      return (
        <div className="px-3 pt-3">
          <div role="status" aria-live="polite" className="max-w-2xl mx-auto"><StatusCard /></div>
        </div>
      );
    }` },
  { name: 'Bauform D — Region steht immer, nur der Inhalt wechselt', expect: [], code: `
    export function D({ msg }) { return <div><p role="status" aria-live="polite">{msg}</p></div>; }` },
  { name: 'Bauform E — Rolle am selben Knoten an/aus', expect: ['E'], code: `
    export function E({ x }) { return <p role={x ? "status" : undefined}>{x}</p>; }` },
  { name: 'Bauform F — return null, dann Rolle am Kind (DeviceUnlistedBanner vor 1745c)', expect: ['F'], code: `
    export default function DeviceUnlistedBanner() {
      const [unlisted] = useState(false);
      if (!unlisted) return null;
      return (
        <div className="px-3 pt-3">
          <div role="status" aria-live="polite" className="max-w-2xl mx-auto"><StatusCard /></div>
        </div>
      );
    }` },
  // Der gebaute Weg.
  { name: 'SpaceAnchorFailureNotice — LiveRegion mit && darin', expect: [], code: `
    export default function SpaceAnchorFailureNotice({ failure }) {
      return <LiveRegion tone="polite">{failure && <AnchorFailureCard />}</LiveRegion>;
    }` },
  { name: 'Aufrufstelle — Ansage-Baustein per && eingehängt', expect: ['A'], code: `
    function InlineError({ children }) { return <LiveRegion tone="assertive">{children && <p>{children}</p>}</LiveRegion>; }
    export function Form({ err }) { return <form>{err && <InlineError>{err}</InlineError>}</form>; }` },
  { name: 'Aufrufstelle — Ansage-Baustein unbedingt, Satz bedingt', expect: [], code: `
    function InlineError({ children }) { return <LiveRegion tone="assertive">{children && <p>{children}</p>}</LiveRegion>; }
    export function Form({ err }) { return <form><InlineError>{err ? "x" : null}</InlineError></form>; }` },
  { name: 'Aufrufstelle — Hülle nur für die Ansage', expect: ['A'], code: `
    export function Form({ err }) { return <form>{err && <div className="mt-2"><LiveRegion tone="assertive">x</LiveRegion></div>}</form>; }` },
  { name: 'Aufrufstelle — Rahmen selbst im Ternär', expect: ['A'], code: `
    export function T({ busy }) { return <div>{busy ? <LiveRegion tone="polite">lädt</LiveRegion> : <Liste />}</div>; }` },
  // Was NICHT anschlagen darf.
  { name: 'Dialog geht als Ganzes auf, Region tief darin', expect: [], code: `
    export function Dlg({ open, msg }) {
      return <div>{open && <Sheet><h2>Titel</h2><Formular /><p role="status">{msg}</p></Sheet>}</div>;
    }` },
  { name: 'Bildschirm mit return null vor einem Rahmen weit drin', expect: [], code: `
    export function Screen({ id }) {
      if (!id) return null;
      return <main><Kopf /><section><LiveRegion tone="polite">{id && <p>x</p>}</LiveRegion></section></main>;
    }` },
  { name: 'Rolle dialog/alertdialog ist keine Live-Region', expect: [], code: `
    export function Dlg({ alert }) { return <div role={alert ? "alertdialog" : "dialog"} />; }` },
  { name: 'Begründete Ausnahme an der Stelle', expect: [], code: `
    export function Q({ failed }) {
      return <div>
        {/* live-region-ok: die ganze Ansicht wechselt mit dem Scan-Ergebnis */}
        {failed && <p role="alert">x</p>}
      </div>;
    }` },
  { name: 'Ausnahme ohne Grund zählt nicht', expect: ['A'], code: `
    export function Q({ failed }) {
      return <div>
        {/* live-region-ok: kurz */}
        {failed && <p role="alert">x</p>}
      </div>;
    }` },
];

/**
 * Calibration of the counter under the ledger — both directions: what must
 * count, counts; what must not (inside a frame, mounted unconditionally, an
 * announcement with a role) does not. Without it a ledger over a counter that
 * never counts would always be green.
 */
const ZAEHL_FIXTURES = [
  { name: 'bedingte NoticeBox ohne Rahmen', expect: 1, code: `
    export function K({ err }) { return <div>{err && <NoticeBox tone="danger">{err}</NoticeBox>}</div>; }` },
  { name: 'bedingte StatusCard im Ternär, hinter einer Hülle', expect: 1, code: `
    export function K({ ok }) { return <div>{ok ? <div className="mt-2"><StatusCard title="x" /></div> : null}</div>; }` },
  { name: 'bedingte NoticeBox IN einem Rahmen', expect: 0, code: `
    export function K({ err }) { return <LiveRegion tone="assertive">{err && <NoticeBox tone="danger">{err}</NoticeBox>}</LiveRegion>; }` },
  { name: 'unbedingte NoticeBox', expect: 0, code: `
    export function K() { return <div><NoticeBox tone="info">Hinweis</NoticeBox></div>; }` },
];

function eichen() {
  const fehler = [];
  for (const f of ZAEHL_FIXTURES) {
    const frames = new Set(['LiveRegion']);
    const got = breite(f.code, 'fixture.tsx', frames).length;
    if (got !== f.expect) fehler.push(`Zähler — ${f.name}: erwartet ${f.expect}, gezählt ${got}`);
  }
  // The key must not hang on the line (2238d): the same box with lines inserted
  // above keeps its key, and a second box beside it gets a key of its own.
  {
    const box = ZAEHL_FIXTURES[0].code;
    const k = (code) => breite(code, 'fixture.tsx', new Set(['LiveRegion'])).map((x) => x.key);
    const [before] = k(box);
    const [after] = k('// inserted\n// above\n\n' + box);
    if (!before || before !== after) fehler.push(`Ledger key — shifted lines: ${before} became ${after}, the key hangs on the position`);
    const two = k(box + '\n' + box.replace('danger', 'info'));
    if (two.length !== 2 || two[0] === two[1]) fehler.push(`Ledger key — two different boxes must give two keys, got [${two.join(', ')}]`);
  }
  for (const f of FIXTURES) {
    const frames = new Set(['LiveRegion']);
    const sf = ts.createSourceFile('fixture.tsx', f.code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    discoverFrames(sf, frames);
    const { findings } = analyse(f.code, 'fixture.tsx', frames);
    const got = [...new Set(findings.map((x) => x.form))].sort().join(',');
    const want = [...f.expect].sort().join(',');
    if (got !== want) fehler.push(`${f.name}: erwartet [${want}], bekommen [${got}]`);
  }
  return fehler;
}

// ── Lauf ─────────────────────────────────────────────────────────────────────

function tsxFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const eichFehler = eichen();
if (eichFehler.length) {
  console.error('✗ EICHUNG ROT — der Prüfer misst nicht, was er soll; über den Bestand wird nichts gesagt:');
  for (const f of eichFehler) console.error('  - ' + f);
  process.exit(1);
}
console.log(`✓ Eichung: ${FIXTURES.length} nachgebaute Fälle und ${ZAEHL_FIXTURES.length} Zähl-Fälle, jeder wie erwartet`);

// `--wurzel <ordner>`: einen ANDEREN Baum prüfen (z. B. einen alten Stand aus
// `git archive`) — für die Eichung an echten Dateien, nicht fürs Gate.
const wurzelArg = process.argv.indexOf('--wurzel');
const srcRoot = wurzelArg > 0 ? path.resolve(process.argv[wurzelArg + 1]) : SRC;
// Paths relative to the tree's own root (`src/…`), so two trees compare line by line.
const treeRoot = path.dirname(srcRoot);
const files = tsxFiles(srcRoot);
const texts = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
const frames = new Set(['LiveRegion']);
for (const [f, t] of texts) discoverFrames(ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), frames);
// ANKER: die gebauten Ansage-Bausteine müssen gefunden werden — sonst prüft
// die Aufrufstellen-Regel gegen eine leere Menge und bestünde trivial.
for (const pflicht of wurzelArg > 0 ? [] : ['InlineError', 'StorageFailureNotice', 'CrisisHelpCard']) {
  if (!frames.has(pflicht)) {
    console.error(`✗ Anker: „${pflicht}" wurde nicht als Ansage-Baustein erkannt — die Aufrufstellen-Regel wäre blind.`);
    process.exit(1);
  }
}
console.log(`✓ Anker: ${frames.size} Ansage-Bausteine erkannt (${[...frames].sort().join(', ')})`);

let alle = [];
let ausnahmen = [];
for (const [f, t] of texts) {
  const rel = path.relative(treeRoot, f);
  const { findings, exempted } = analyse(t, rel, frames);
  alle.push(...findings);
  ausnahmen.push(...exempted);
}
console.log(`  ${texts.size} Dateien geprüft, ${ausnahmen.length} begründete Ausnahmen an der Stelle`);

const ohneRolle = [];
for (const [f, t] of texts) ohneRolle.push(...breite(t, path.relative(treeRoot, f), frames));
console.log(`  ${ohneRolle.length} conditionally mounted NoticeBox/StatusCard without an announcement above — not judged here; the ledger is checked in maintenance (--ledger)`);
if (process.argv.includes('--breite')) for (const st of ohneRolle) console.log(`  (ohne Rolle) ${st.file}:${st.line} [${st.key}] ${st.snippet}`);
if (process.argv.includes('--ausnahmen')) for (const a of ausnahmen) console.log(`  (ok) ${a.file}:${a.line} ${a.form} — ${a.what}`);

let rot = false;

if (alle.length) {
  console.error(`✗ ${alle.length} Ansage(n), die beim Erscheinen stumm bleiben (Card 0.1.13 / 0.1.64):`);
  for (const a of alle) console.error(`  ${a.file}:${a.line}  Bauform ${a.form} — ${a.what}`);
  console.error('\n  Umstellen auf `LiveRegion` (0.1.64): der Rahmen steht, das `&&` gehört hinein.');
  console.error('  Braucht die Stelle keinen Rahmen (die ganze Ansicht wechselt, oder der Text steht beim Öffnen');
  console.error(`  schon da), gehört darüber ein Kommentar „${MARKER} <Grund>" — der Satz steht dann an der Stelle.`);
  rot = true;
} else {
  console.log('✓ keine Ansage, die beim Erscheinen stumm bleibt');
}

// ── Ledger (maintenance only — never in the gate, 2238) ─────────────────────

/** Which state of the code was measured — the shared checkout can be days old. */
function treeState(dir) {
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const head = git('rev-parse', '--short=8', 'HEAD');
    const date = git('log', '-1', '--format=%cI', 'HEAD');
    const dirty = git('status', '--porcelain', '--', 'src').length > 0;
    return `${head} (${date})${dirty ? ' plus uncommitted changes under src/' : ''}`;
  } catch {
    return 'not a git tree — commit unknown';
  }
}

function checkLedger() {
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
  } catch (e) {
    console.error(`✗ Ledger unreadable: ${path.relative(ROOT, LEDGER)} — ${e.message}`);
    return false;
  }
  const entries = Array.isArray(ledger.entries) ? ledger.entries : [];
  console.log(`  Compared: tree ${wurzelArg > 0 ? srcRoot : treeState(ROOT)}`);
  console.log(`       against ledger ${path.relative(ROOT, LEDGER)} (${entries.length} entries, last written against ${ledger.measuredAt ?? 'unknown'})`);

  const bad = entries.filter((e) => typeof e.why !== 'string' || e.why.trim().length < WHY_MIN);
  // Multiset by file + key: the same box twice in one file needs two entries.
  const pool = new Map();
  for (const e of entries) {
    const id = `${e.file}\u0000${e.key}`;
    pool.set(id, [...(pool.get(id) ?? []), e]);
  }
  const added = [];
  for (const st of ohneRolle) {
    const id = `${st.file}\u0000${st.key}`;
    const left = pool.get(id);
    if (left?.length) { left.shift(); continue; }
    added.push(st);
  }
  const gone = [...pool.values()].flat();

  if (!added.length && !gone.length && !bad.length) {
    console.log(`✓ Ledger holds: ${ohneRolle.length} places, every one recorded with its reason`);
    return true;
  }
  if (bad.length) {
    console.error(`✗ ${bad.length} ledger entr${bad.length === 1 ? 'y has' : 'ies have'} no reason of at least ${WHY_MIN} characters (\`why\`):`);
    for (const e of bad) console.error(`    ${e.file} [${e.key}] ${e.snippet ?? ''}`);
  }
  if (added.length) {
    console.error(`✗ ${added.length} NEW conditionally mounted NoticeBox/StatusCard without an announcement above:`);
    for (const st of added) console.error(`    ${st.file}:${st.line} [${st.key}] ${st.snippet}`);
    console.error('  Look at each one:');
    console.error('   • Does the box appear after an action or in the background, while the person is already on');
    console.error('     the page? Then it is an announcement → a `LiveRegion` around it (0.1.64); no ledger entry.');
    console.error('   • Does it stand there when the view opens (an explain-box)? Then add its entry to');
    console.error(`     ${path.relative(ROOT, LEDGER)} → "entries", with the reason in prose:`);
    for (const st of added) console.error(`       ${JSON.stringify({ file: st.file, key: st.key, snippet: st.snippet, why: '<why this is an explain-box, not an announcement>' })}`);
  }
  if (gone.length) {
    console.error(`✗ ${gone.length} ledger entr${gone.length === 1 ? 'y no longer matches' : 'ies no longer match'} a place in the code — removed, framed, or reworded:`);
    for (const e of gone) console.error(`    ${e.file} [${e.key}] ${e.snippet ?? ''}`);
    console.error(`  Remove these entries from ${path.relative(ROOT, LEDGER)}. If one of them was only reworded, it`);
    console.error('  also appears above as NEW — carry its `why` over to the new key instead of deciding afresh.');
  }
  console.error(`  Afterwards set "measuredAt" in the ledger to the commit you measured. The count now: ${ohneRolle.length}, the ledger: ${entries.length}.`);
  return false;
}

if (rot) process.exit(1);
if (process.argv.includes('--ledger') && !checkLedger()) process.exit(1);
