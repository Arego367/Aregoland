// Wächter: Das „Weck-Typ → Sprung-Ziel"-Mapping gibt es ZWEIMAL — in
// TypeScript (`targetForWakeupKind`, src/app/lib/notification-target.ts) und in
// Kotlin (`WakeupNotifier.targetForKind`).
//
// Das Doppel ist unvermeidbar: Der FCM-Dienst muss die Meldung samt Ziel posten
// können, wenn die WebView gar nicht läuft, und über den Push darf das Ziel
// nicht kommen (eiserne Regel). Unvermeidbar heißt aber nicht ungefährlich —
// läuft es auseinander, springt der Tap auf dem Handy woandershin als im
// Browser, und das merkt niemand, bis sich ein Nutzer meldet.
//
// Dieser Test liest die Kotlin-Quelle und hält sie gegen die TS-Wahrheit.
//
// What is read (2373b): Kotlin cannot run here, so this stays a source check —
// but over the CODE, not the text. `kotlinCode()` (local to this file; the
// shared tests/harness/source-reader.mjs parses TS only) blanks every Kotlin
// comment, so a commented-out mapping row or action line is gone. The tap
// action is then held by its FORM: a statement of its own at the top level of
// openAppPendingIntent's body, not behind an `if`, not after a `return`, set
// before the target extra and before the returned PendingIntent is built, and
// the function's result is the notification's content intent.
// Measured mutants (WakeupNotifier.kt), each red:
//   `// intent.action = ACTION_NOTIFICATION_TAP`          -> red (action set, own statement)
//   `if (false) intent.action = ACTION_NOTIFICATION_TAP`  -> red (own statement)
//   `if (false)` on its own line before the action line   -> red (own statement)
//   an early `return PendingIntent…` before the action     -> red (no return before it)
//   a mapping row `"moment" -> …` commented out            -> red (parity)
//
// Läuft als:  npx tsx tests/notification-target-native-parity.smoke.mjs

import { readFileSync } from 'fs';
import { targetForWakeupKind } from '../src/app/lib/notification-target.ts';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const KOTLIN = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

/**
 * Kotlin source with every comment (`//`, nested block comments) replaced by
 * blanks; line breaks and offsets stay. String and raw-string literals are
 * kept as they are (the mapping targets live in them), and a `//` inside a
 * string is not taken for a comment.
 */
function kotlinCode(text) {
  const out = text.split('');
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      i = end < 0 ? text.length : end + 3;
    } else if (text[i] === '"' || text[i] === "'") {
      const q = text[i];
      i++;
      while (i < text.length && text[i] !== q && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (text.startsWith('//', i)) {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (text.startsWith('/*', i)) {
      let depth = 0;
      let j = i;
      do {
        if (text.startsWith('/*', j)) { depth++; j += 2; }
        else if (text.startsWith('*/', j)) { depth--; j += 2; }
        else j++;
      } while (depth > 0 && j < text.length);
      blank(i, j);
      i = j;
    } else i++;
  }
  return out.join('');
}

/** The `{ … }` body of the function declared at `at` (braces matched, strings skipped). */
function kotlinBody(code, at) {
  const open = code.indexOf('{', at);
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code.startsWith('"""', i)) { i = code.indexOf('"""', i + 3) + 2; continue; }
    if (code[i] === '"') { i++; while (i < code.length && code[i] !== '"') i += code[i] === '\\' ? 2 : 1; continue; }
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return code.slice(open + 1, i);
  }
  return null;
}

/**
 * The top-level statements of a Kotlin body, one entry per logical line: a
 * line that leaves a `(`/`{` open continues into the next, and so does a line
 * that is only the head of an `if (…)`/`else`/`?:` continuation.
 */
function headOnly(line) {
  if (/^(\}\s*)?else$/.test(line)) return true;
  const m = /^(?:\}\s*else\s+)?(?:if|while|for)\s*\(/.exec(line);
  if (!m) return false;
  let depth = 0;
  for (let i = m[0].length - 1; i < line.length; i++) {
    if (line[i] === '(') depth++;
    else if (line[i] === ')' && --depth === 0) return line.slice(i + 1).trim() === '';
  }
  return false;
}

function topStatements(body) {
  const stmts = [];
  let depth = 0;
  let cur = '';
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const continues = depth > 0 || (cur && (/^(\?:|\.|\?\.)/.test(line) || headOnly(cur.split('\n').pop())));
    for (const ch of line.replace(/"(?:[^"\\]|\\.)*"/g, '""')) {
      if (ch === '{' || ch === '(') depth++;
      else if (ch === '}' || ch === ')') depth--;
    }
    if (continues) cur += '\n' + line;
    else { if (cur) stmts.push(cur); cur = line; }
  }
  if (cur) stmts.push(cur);
  return stmts;
}

const src = kotlinCode(readFileSync(new URL(`../${KOTLIN}`, import.meta.url), 'utf8'));

// Den `targetForKind`-Rumpf ausschneiden.
const fnStart = src.indexOf('private fun targetForKind(');
ok(fnStart > 0, 'WakeupNotifier.targetForKind gefunden');
if (fnStart < 0) process.exit(1);
const body = src.slice(fnStart, src.indexOf('\n    }', fnStart));

/** Kotlin-Mapping nachschlagen: `"a", "b" -> """{...}"""` bzw. `else -> null`. */
function kotlinTargetFor(kind) {
  for (const line of body.split('\n')) {
    const m = /^\s*(.+?)\s*->\s*"""(.+?)"""\s*$/.exec(line);
    if (!m) continue;
    const keys = m[1].split(',').map((k) => k.trim().replace(/^"|"$/g, ''));
    if (keys.includes(kind)) return m[2];
  }
  return null; // fällt in den else-Zweig
}

// Alle Weck-Typen aus 4.68 plus die stillen: Geräte-Abgleich und Rückzug.
const KINDS = [
  'message', 'file', 'contact', 'calendar', 'task', 'list',
  'guardian', 'family', 'moment', 'space',
  'reminder', 'sync', 'revoke',
];

// Erst die Kotlin-Seite auslesen, damit die Gleichheits-Prüfung über die
// VEREINIGUNG beider Seiten läuft. Stünde hier nur die feste Liste, könnte ein
// Typ, den allein Kotlin kennt, mit einem falschen Ziel unbemerkt durchlaufen.
const kotlinKinds = [...body.matchAll(/^\s*(.+?)\s*->/gm)]
  .flatMap((m) => m[1].split(','))
  .map((k) => k.trim())
  .filter((k) => /^"[a-z]+"$/.test(k))
  .map((k) => k.replace(/"/g, ''));
const ALL_KINDS = [...new Set([...KINDS, ...kotlinKinds])];

console.log('\n— TypeScript und Kotlin müssen dasselbe Ziel liefern —');
for (const kind of ALL_KINDS) {
  const ts = targetForWakeupKind(kind);
  const kotlinRaw = kotlinTargetFor(kind);
  if (ts === null) {
    ok(kotlinRaw === null, `${kind}: beide ohne Ziel (kein Ziel, keine Meldung)`);
    continue;
  }
  let kotlin = null;
  try {
    kotlin = kotlinRaw ? JSON.parse(kotlinRaw) : null;
  } catch {
    ok(false, `${kind}: Kotlin-Ziel ist kein gültiges JSON (${kotlinRaw})`);
    continue;
  }
  ok(
    kotlin !== null && kotlin.screen === ts.screen,
    `${kind}: TS „${ts.screen}" = Kotlin „${kotlin?.screen ?? '—'}"`,
  );
}

// Das Kotlin-Ziel darf NIE eine Kennung tragen: An dieser Stelle weiß niemand,
// welcher Chat/Termin gemeint ist — der Push trägt nur den Typ. Stünde hier eine,
// käme sie zwangsläufig aus dem Push und das wäre ein Bruch der eisernen Regel.
console.log('\n— Kein Kotlin-Ziel trägt eine Kennung —');
for (const kind of ALL_KINDS) {
  const raw = kotlinTargetFor(kind);
  if (!raw) continue;
  const keys = Object.keys(JSON.parse(raw));
  warnPoint(keys.length === 1 && keys[0] === 'screen', `${kind}: nur „screen", keine Kennung (${keys.join(',')})`);
}

// Ein neuer Weck-Typ in der TS-Wahrheit muss auch nativ ankommen — sonst öffnet
// der Tap auf dem Handy still nur die App.
console.log('\n— Kein Typ nur auf einer Seite —');
// (kotlinKinds steht schon oben — nur die Schlüssel LINKS vom `->`.)
for (const kind of kotlinKinds) {
  ok(targetForWakeupKind(kind) !== null, `Kotlin kennt „${kind}" — TypeScript auch`);
}

// ── Das Ziel muss auch ANKOMMEN ────────────────────────────────────────────
// Die Prüfungen oben halten die beiden Mapping-Tabellen zusammen. Sie sagen
// aber nichts darüber, ob das Ziel den Weg in die App je schafft — und genau
// dort riss die Kette (1336): Der Tap trug ein tadelloses Ziel und landete
// trotzdem auf der Startseite, während dieser Wächter grün blieb.
//
// Grund: Android vergleicht einen startenden Intent per `filterEquals` mit dem
// Wurzel-Intent der laufenden Task — Action, Kategorie, Komponente, Daten, aber
// NICHT die Extras. Der blanke Launch-Intent aus `getLaunchIntentForPackage`
// ist damit ununterscheidbar von „App-Symbol angetippt": Android holt die Task
// nach vorn, ruft kein `onNewIntent`, und das Ziel-Extra ist still weg.
//
// Der Fehler ist von außen unsichtbar (die Meldung erscheint, sie ist nur
// wirkungslos) und fällt beim Lesen nicht auf — die Zeile SIEHT richtig aus.
// Darum steht er hier fest verdrahtet und nicht im Ermessen des nächsten Lesers.
console.log('\n— Der Tap-Intent trägt eine eigene Action (sonst verwirft Android das Ziel) —');
{
  const fnAt = src.indexOf('private fun openAppPendingIntent(');
  warnPoint(fnAt > 0, 'WakeupNotifier.openAppPendingIntent gefunden');
  if (fnAt > 0) {
    const fn = src.slice(fnAt, src.indexOf('\n    }', fnAt));
    // Der Rumpf muss das ACTION_MAIN des Launch-Intents überschreiben.
    warnPoint(
      /\bintent\.action\s*=\s*ACTION_NOTIFICATION_TAP\b/.test(fn),
      'openAppPendingIntent setzt intent.action = ACTION_NOTIFICATION_TAP',
    );
    // The assignment must RUN on every tap: a statement of its own at the top
    // level of the body (not the tail of an `if (…)`/`else`), no `return` or
    // `throw` before it, and the returned PendingIntent is built after it.
    const stmts = topStatements(kotlinBody(src, fnAt) ?? '');
    const actIdx = stmts.findIndex((st) => /^intent\.action\s*=\s*ACTION_NOTIFICATION_TAP$/.test(st));
    warnPoint(actIdx > 0, 'the tap action is a top-level statement of its own in openAppPendingIntent (not conditional)');
    warnPoint(
      actIdx > 0 && !stmts.slice(0, actIdx).some((st) => /^(return|throw)\b/.test(st)),
      'no return/throw stands before the tap action',
    );
    const retIdx = stmts.findIndex((st) => /^return\s+PendingIntent\.getActivity\([\s\S]*\bintent\b/.test(st));
    warnPoint(actIdx > 0 && retIdx > actIdx, 'the returned PendingIntent is built from that intent after the action is set');
    // Und sie muss VOR dem Anhängen des Ziels stehen: steht das Extra auf einem
    // Intent, der noch als Launcher-Intent gilt, ist die Reihenfolge zwar
    // technisch egal — die Lesbarkeit aber nicht, und genau diese Stelle wurde
    // schon einmal falsch gelesen.
    const actAt = fn.search(/\bintent\.action\s*=/);
    const extraAt = fn.indexOf('putExtra(EXTRA_TARGET');
    warnPoint(extraAt > 0, 'openAppPendingIntent hängt EXTRA_TARGET an');
    warnPoint(actAt > 0 && extraAt > 0 && actAt < extraAt, 'die Action steht vor dem Ziel-Extra');
    // Die Action darf nie wieder ACTION_MAIN werden — dann wäre der Tap
    // buchstabengleich mit dem Start über das App-Symbol.
    warnPoint(
      !/\bintent\.action\s*=\s*Intent\.ACTION_MAIN\b/.test(fn),
      'die Action ist NICHT Intent.ACTION_MAIN',
    );
  }
  // The function's result must reach the notification as its content intent.
  warnPoint(
    /\.setContentIntent\(\s*openAppPendingIntent\(/.test(src),
    'openAppPendingIntent is the content intent of the posted notification',
  );
  // Die Action selbst muss eigen und paket-eindeutig sein.
  warnPoint(
    /const val ACTION_NOTIFICATION_TAP = "eu\.aregoland\.[^"]+"/.test(src),
    'ACTION_NOTIFICATION_TAP ist eine eigene, paket-eindeutige Action',
  );
  // Gegenprobe am funktionierenden Vorbild: Der Anruf-Weg entkommt derselben
  // Sperre seit jeher, indem er seine Action setzt. Läuft das dort je zurück,
  // sind die Anrufe genauso still kaputt — dann soll es hier auffallen.
  const CALL_KT = new URL(
    '../desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/IncomingCallNotifier.kt',
    import.meta.url,
  );
  const callSrc = kotlinCode(readFileSync(CALL_KT, 'utf8'));
  const callAt = callSrc.indexOf('private fun activityPendingIntent(');
  warnPoint(callAt > 0, 'IncomingCallNotifier.activityPendingIntent gefunden');
  if (callAt > 0) {
    const callFn = callSrc.slice(callAt, callSrc.indexOf('\n    }', callAt));
    warnPoint(/\bintent\.action\s*=\s*action\b/.test(callFn), 'der Anruf-Weg setzt weiterhin seine eigene Action');
  }
}

console.log('');
if (failed === 0) {
  console.log('— Native Ziel-Parität OK —');
} else {
  console.error(`— ${failed} Abweichung(en): Kotlin und TypeScript laufen auseinander —`);
  process.exit(1);
}
