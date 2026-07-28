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
// Läuft als:  npx tsx tests/notification-target-native-parity.smoke.mjs

import { readFileSync } from 'fs';
import { targetForWakeupKind } from '../src/app/lib/notification-target.ts';

const KOTLIN = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const src = readFileSync(new URL(`../${KOTLIN}`, import.meta.url), 'utf8');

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
  ok(keys.length === 1 && keys[0] === 'screen', `${kind}: nur „screen", keine Kennung (${keys.join(',')})`);
}

// Ein neuer Weck-Typ in der TS-Wahrheit muss auch nativ ankommen — sonst öffnet
// der Tap auf dem Handy still nur die App.
console.log('\n— Kein Typ nur auf einer Seite —');
// (kotlinKinds steht schon oben — nur die Schlüssel LINKS vom `->`.)
for (const kind of kotlinKinds) {
  ok(targetForWakeupKind(kind) !== null, `Kotlin kennt „${kind}" — TypeScript auch`);
}

console.log('');
if (failed === 0) {
  console.log('— Native Ziel-Parität OK —');
} else {
  console.error(`— ${failed} Abweichung(en): Kotlin und TypeScript laufen auseinander —`);
  process.exit(1);
}
