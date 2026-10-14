// Löschen fragt zweimal — der Prüfer (0 App Module.md 0.1.8, Deckblatt 3276l).
//
// ── Worum es geht ───────────────────────────────────────────────────────────
//
// Jede Lösch-Frage der App hat zwei Stufen, und die zweite tauscht die Knöpfe:
// wo eben „Löschen" stand, steht „Abbrechen" (grün, Wort und Zeichen). Ein
// versehentlicher Doppel-Tipp bricht so ab, statt zu löschen. Gebaut ist das
// EINMAL, in `ConfirmDialog variant="delete"` (ui/AppDialog.tsx). Vor 3276 gab
// es rund 34 selbst gebaute Lösch-Fragen daneben — jede mit eigenem Knopf an
// eigener Stelle, keine mit dem Tausch. Dieser Lauf sorgt dafür, dass keine
// neue dazukommt (S12: eine Zusage, die an „daran denken" hängt, hält nicht).
//
// ── Was er ablehnt — am Syntaxbaum, nicht am Text ───────────────────────────
//
//   A  Eine selbst gebaute Frage: ein Rahmen (`CenteredAlertDialog`,
//      `CenteredDialog`, `AdaptiveSheet`, `BottomSheet`, `FullScreenDialog`),
//      in dem ein GEFAHR-Knopf (`<Button variant="danger">`,
//      `<Button variant="soft" tone="danger">`, ein `<button>` mit `bg-danger`)
//      UND ein Abbrechen stehen (`AlertDialogCancel`, `common.cancel`,
//      „Abbrechen"). Nur ein Gefahr-Knopf ohne Abbrechen ist ein Auslöser
//      (er öffnet die Frage) und geht durch.
//   B  Ein scharf gestellter Knopf in der Zeile: ein Gefahr-Knopf, der nur
//      erscheint, solange ein Zustand `confirm…`/`…Confirm…`/`armed` gesetzt
//      ist (`{confirmDelete ? <Button variant="danger">…`), oder ein
//      pulsierender roter Knopf (`bg-danger` mit `animate-pulse`).
//   C  `ConfirmDialog variant="destructive"`: eine Stufe, rot. Das ist NUR für
//      Gefährliches, das nichts löscht (ID wechseln, verstecken, Feed neu) —
//      jede Stelle trägt darum ihren Grund (unten).
//
// ── Ausnahmen stehen an der Stelle, nicht hier ──────────────────────────────
//
// Wie beim Live-Region-Prüfer: in den 6 Zeilen über dem Element ein Kommentar
// `delete-confirm-ok:` mit einem Grund von mindestens 20 Zeichen. Der Satz
// steht dort, wo der nächste sucht, und eine Ausnahme ohne Grund zählt nicht.
//
// ── Was er NICHT sieht ──────────────────────────────────────────────────────
//
// Er liest JSX, keine Wirkung: ein Knopf, der ohne Rot und ohne Abbrechen
// sofort löscht, ist für ihn ein Auslöser. Das ist eine Lücke, kein Versehen —
// „was löscht dieser Knopf?" steht nicht im Quelltext. Die Regel dafür steht
// in 0.1.8, die Prüfliste je Bildschirm fragt sie ab.
//
// ── Eichung ─────────────────────────────────────────────────────────────────
//
// Vor dem Bestand läuft der Prüfer über nachgebaute Fälle, die anschlagen
// MÜSSEN und die durchgehen müssen. Schlägt einer falsch an, ist der Lauf rot,
// bevor er über den Bestand etwas sagt — ein Prüfer, der nie anschlägt, sähe
// aus wie ein grüner.
//
// Läuft im Bau (`pnpm build`, vor tsc) — also im Bau-Start-Check, den jede
// Landung durchläuft. Dauer: wenige Sekunden.

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'src');
const MARKER = 'delete-confirm-ok:';
const MARKER_REASON_MIN = 20;
const MARKER_LOOKBACK = 6;
const FRAMES = new Set(['CenteredAlertDialog', 'CenteredDialog', 'AdaptiveSheet', 'BottomSheet', 'FullScreenDialog']);
const ARM_STATE = /(^|[^a-z])(confirm\w*|\w*Confirm\w*|armed|isArmed)$/;

// ── Hilfen am Baum ───────────────────────────────────────────────────────────

function openingOf(node) {
  if (ts.isJsxElement(node)) return node.openingElement;
  if (ts.isJsxSelfClosingElement(node)) return node;
  return null;
}

function attrText(opening, name) {
  const a = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  if (!a || !a.initializer) return null;
  return a.initializer.getText();
}

/** Ein Knopf in der Gefahr-Rolle? */
function isDangerButton(opening) {
  const tag = opening.tagName.getText();
  if (tag === 'Button') {
    const variant = attrText(opening, 'variant') ?? '';
    const tone = attrText(opening, 'tone') ?? '';
    return /["']danger["']/.test(variant) || (/["']soft["']/.test(variant) && /["']danger["']/.test(tone));
  }
  if (tag === 'button') {
    const cls = attrText(opening, 'className') ?? '';
    return /(^|[\s"'`])bg-danger(?![-/\w])/.test(cls);
  }
  return false;
}

/** Ein roher roter Knopf, der pulsiert — die alte „scharf"-Form. Ein Punkt
 *  (`<div>`) pulsiert auch, etwa die Aufnahme-Anzeige; der zählt nicht. */
function isPulsingDanger(opening) {
  if (opening.tagName.getText() !== 'button') return false;
  const cls = attrText(opening, 'className') ?? '';
  return /(^|[\s"'`])bg-danger(?![-/\w])/.test(cls) && /animate-pulse/.test(cls);
}

/**
 * Öffnet der Knopf nur etwas (`onClick={() => setAsk(true)}`)? Dann ist er
 * ein Auslöser — die Frage, die er öffnet, beurteilt der Lauf an ihrer
 * eigenen Stelle.
 */
function isTrigger(opening) {
  const a = opening.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === 'onClick');
  const expr = a?.initializer && ts.isJsxExpression(a.initializer) ? a.initializer.expression : null;
  if (!expr || !ts.isArrowFunction(expr)) return false;
  const calls = [];
  const body = expr.body;
  if (ts.isBlock(body)) {
    for (const st of body.statements) {
      if (!ts.isExpressionStatement(st)) return false;
      calls.push(st.expression);
    }
  } else calls.push(body);
  return calls.length > 0 && calls.every((c) => ts.isCallExpression(c) && /^(set|open)[A-Z]\w*$/.test(c.expression.getText()));
}

/** Ein Abbrechen in diesem Element? */
function isCancel(node) {
  const opening = openingOf(node);
  if (opening && opening.tagName.getText() === 'AlertDialogCancel') return true;
  if (ts.isJsxElement(node)) {
    const own = node.children.map((c) => c.getText()).join(' ');
    if (/common\.cancel|["'`]Abbrechen["'`]|>\s*Abbrechen\s*</.test(own) || /^\s*Abbrechen\s*$/.test(own)) return true;
  }
  return false;
}

function walk(node, fn) {
  fn(node);
  ts.forEachChild(node, (c) => walk(c, fn));
}

/** Steht in den MARKER_LOOKBACK Zeilen vor `line` eine begründete Ausnahme? */
function exemptAt(lines, line) {
  for (let i = line; i >= Math.max(0, line - MARKER_LOOKBACK); i--) {
    const idx = lines[i].indexOf(MARKER);
    if (idx >= 0) {
      const reason = lines[i].slice(idx + MARKER.length).replace(/\*\/.*$/, '').trim();
      // Die Folgezeile zählt nur, wenn sie selbst Kommentar ist — sonst lieh
      // sich ein Grund wie „weil" den Code darunter als Begründung.
      const raw = lines[i + 1] ?? '';
      const next = /^\s*(\/\/|\*|\{\/\*)/.test(raw) ? raw.replace(/^[\s/*{]+/, '').replace(/\*\/.*$/, '').trim() : '';
      return (reason + ' ' + next).trim().length >= MARKER_REASON_MIN;
    }
  }
  return false;
}

// ── Der Lauf über eine Datei ────────────────────────────────────────────────

export function checkSource(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = text.split('\n');
  const findings = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const report = (node, form, what) => {
    const line = lineOf(node);
    if (exemptAt(lines, line)) return;
    findings.push({ file, line: line + 1, form, what });
  };

  walk(sf, (node) => {
    const opening = openingOf(node);
    if (!opening) return;
    const tag = opening.tagName.getText();

    // A — Rahmen mit Gefahr-Knopf UND Abbrechen.
    if (FRAMES.has(tag) && ts.isJsxElement(node)) {
      let danger = null;
      let cancel = false;
      walk(node, (inner) => {
        if (inner === node) return;
        const o = openingOf(inner);
        if (o && !danger && isDangerButton(o) && !isTrigger(o)) danger = o;
        if (!cancel && isCancel(inner)) cancel = true;
      });
      if (danger && cancel) report(node, 'A', `<${tag}> mit Gefahr-Knopf und Abbrechen — eine selbst gebaute Lösch-Frage; nimm ConfirmDialog variant="delete"`);
    }

    // B — scharf gestellter Knopf in der Zeile.
    if (isPulsingDanger(opening)) {
      report(node, 'B', 'pulsierender roter Knopf — ein scharf gestelltes Löschen; nimm ConfirmDialog variant="delete"');
    } else if (isDangerButton(opening)) {
      for (let p = node.parent; p && !ts.isSourceFile(p); p = p.parent) {
        let cond = null;
        if (ts.isConditionalExpression(p) && (p.whenTrue === node || p.whenTrue.getText() === node.getText() || p.whenTrue.pos <= node.pos && node.end <= p.whenTrue.end)) cond = p.condition;
        if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right.pos <= node.pos && node.end <= p.right.end) cond = p.left;
        if (cond) {
          const ids = [];
          walk(cond, (c) => { if (ts.isIdentifier(c)) ids.push(c.text); });
          if (ids.some((id) => ARM_STATE.test(id))) {
            report(node, 'B', `Gefahr-Knopf nur bei „${cond.getText().slice(0, 40)}" — ein scharf gestelltes Löschen; nimm ConfirmDialog variant="delete"`);
            break;
          }
        }
        // Über einen Rahmen hinaus sucht der Lauf nicht: was in einem Dialog
        // bedingt steht, beurteilt A.
        const po = openingOf(p);
        if (po && (FRAMES.has(po.tagName.getText()) || po.tagName.getText() === 'ConfirmDialog')) break;
      }
    }

    // C — ConfirmDialog in der einstufigen Gefahr-Form.
    if (tag === 'ConfirmDialog') {
      const variant = attrText(opening, 'variant') ?? '';
      if (/["']destructive["']/.test(variant)) {
        report(node, 'C', 'ConfirmDialog variant="destructive" (eine Stufe) — löscht es etwas, ist es variant="delete"; sonst den Grund als delete-confirm-ok dazuschreiben');
      }
    }
  });
  return findings;
}

// ── Eichung ─────────────────────────────────────────────────────────────────

const CASES = [
  { name: 'A: selbst gebaute Frage im Alarm-Dialog', expect: ['A'], code: `
    export const X = () => <CenteredAlertDialog open><AlertDialogCancel asChild><Button>{t('common.cancel')}</Button></AlertDialogCancel><Button variant="danger" onClick={del}>Löschen</Button></CenteredAlertDialog>;` },
  { name: 'A: im CenteredDialog mit „Abbrechen"-Text', expect: ['A'], code: `
    export const X = () => <CenteredDialog open><Button variant="secondary" onClick={c}>{t("common.cancel")}</Button><Button variant="soft" tone="danger" onClick={del}>Weg</Button></CenteredDialog>;` },
  { name: 'A: roher <button> mit bg-danger im Blatt', expect: ['A'], code: `
    export const X = () => <AdaptiveSheet open><button className="px-4 bg-danger text-danger-fg" onClick={del}>Löschen</button><button onClick={c}>Abbrechen</button></AdaptiveSheet>;` },
  { name: 'A: Auslöser ohne Abbrechen geht durch', expect: [], code: `
    export const X = () => <AdaptiveSheet open><Button variant="soft" tone="danger" onClick={() => setAsk(true)}>Gruppe entfernen</Button></AdaptiveSheet>;` },
  { name: 'A: Editor mit Lösch-AUSLÖSER und Abbrechen geht durch', expect: [], code: `
    export const X = () => <CenteredDialog open><Button variant="danger" onClick={() => setConfirmDelete(true)}>Löschen</Button><Button variant="secondary">{t('common.cancel')}</Button></CenteredDialog>;` },
  { name: 'A: Editor, der im Blatt sofort löscht, schlägt an', expect: ['A'], code: `
    export const X = () => <AdaptiveSheet open><Button variant="soft" tone="danger" onClick={() => { deleteHoliday(id); setShow(false); }}>x</Button><Button variant="secondary">{t('common.cancel')}</Button></AdaptiveSheet>;` },
  { name: 'B: pulsierender Punkt (Aufnahme) geht durch', expect: [], code: `
    export const X = () => <div className="w-2 h-2 rounded-full bg-danger animate-pulse" />;` },
  { name: 'A: Abbrechen ohne Gefahr-Knopf geht durch', expect: [], code: `
    export const X = () => <CenteredDialog open><Button onClick={save}>Speichern</Button><Button variant="secondary">{t('common.cancel')}</Button></CenteredDialog>;` },
  { name: 'A: begründete Ausnahme geht durch', expect: [], code: `
    // delete-confirm-ok: Rettungs-Angebot nach der zweistufigen Frage, keine Frage selbst
    export const X = () => <CenteredAlertDialog open><Button variant="danger">Weiter ohne Sicherung</Button><Button variant="secondary">{t('common.cancel')}</Button></CenteredAlertDialog>;` },
  { name: 'A: Ausnahme ohne Grund zählt nicht', expect: ['A'], code: `
    // delete-confirm-ok: weil
    export const X = () => <CenteredAlertDialog open><Button variant="danger">Weg</Button><AlertDialogCancel /></CenteredAlertDialog>;` },
  { name: 'B: scharf gestellter Knopf nach confirmDelete', expect: ['B'], code: `
    export const X = () => <div>{confirmDelete ? <Button variant="danger" onClick={onDelete}>Wirklich löschen?</Button> : <Button onClick={() => setConfirmDelete(true)}>Löschen</Button>}</div>;` },
  { name: 'B: scharf gestellter Knopf hinter && mit showConfirm', expect: ['B'], code: `
    export const X = () => <div>{showConfirm && <Button variant="danger" onClick={onDelete}>Ja</Button>}</div>;` },
  { name: 'B: pulsierender roter Knopf', expect: ['B'], code: `
    export const X = () => <button className={\`p-2 \${armed ? "bg-danger text-danger-fg animate-pulse" : ""}\`} onClick={go} />;` },
  { name: 'B: Gefahr-Knopf hinter einem anderen Zustand geht durch', expect: [], code: `
    export const X = () => <div>{isOwner && <Button variant="soft" tone="danger" onClick={() => setAsk(true)}>Haus löschen</Button>}</div>;` },
  { name: 'C: einstufige Gefahr-Frage ohne Grund', expect: ['C'], code: `
    export const X = () => <ConfirmDialog open variant="destructive" title="x" confirmLabel="Verstecken" onConfirm={go} onOpenChange={c} />;` },
  { name: 'C: mit Grund geht durch', expect: [], code: `
    {/* delete-confirm-ok: verstecken löscht nichts, ein Druck holt es zurück */}
    export const X = () => <ConfirmDialog open variant="destructive" title="x" confirmLabel="Verstecken" onConfirm={go} onOpenChange={c} />;` },
  { name: 'ConfirmDialog delete geht durch', expect: [], code: `
    export const X = () => <ConfirmDialog open variant="delete" title="x" confirmLabel="Löschen" onConfirm={go} onOpenChange={c}><Button variant="danger">x</Button></ConfirmDialog>;` },
];

function calibrate() {
  let bad = 0;
  for (const c of CASES) {
    const got = checkSource(`eichung/${c.name}.tsx`, c.code).map((f) => f.form).sort();
    const want = [...c.expect].sort();
    if (got.join(',') !== want.join(',')) {
      bad++;
      console.error(`✗ Eichung „${c.name}": erwartet [${want}], bekommen [${got}]`);
    }
  }
  return bad;
}

// ── Lauf ────────────────────────────────────────────────────────────────────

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
    console.error(`✗ Lösch-Prüfer: ${bad} Eichfall(e) falsch — der Lauf sagt nichts über den Bestand.`);
    process.exit(1);
  }
  // ConfirmDialog selbst baut die Frage — er ist die eine Stelle, die es darf.
  const own = path.join(SRC, 'app', 'components', 'ui', 'AppDialog.tsx');
  const files = sourceFiles(SRC).filter((f) => f !== own);
  const findings = [];
  for (const f of files) findings.push(...checkSource(path.relative(ROOT, f), fs.readFileSync(f, 'utf8')));
  if (findings.length) {
    console.error(`✗ Löschen fragt zweimal (0 App Module.md 0.1.8): ${findings.length} Stelle(n) daneben gebaut:`);
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.form} — ${f.what}`);
    console.error(`\n  Ausnahme nur mit Grund an der Stelle: Kommentar „${MARKER} <Grund, mind. ${MARKER_REASON_MIN} Zeichen>" in den ${MARKER_LOOKBACK} Zeilen darüber.`);
    process.exit(1);
  }
  console.log(`✓ Löschen fragt zweimal: ${CASES.length} Eichfälle, ${files.length} Dateien, keine selbst gebaute Lösch-Frage.`);
}
