// Hintergrund-Betrieb der PC-App (907f): Die zwei Schalter leben an ZWEI
// Stellen — in der Oberfläche (TypeScript) und in der Hülle (Rust, die sie
// speichert und beim Betriebssystem durchsetzt). Laufen die auseinander, merkt
// es niemand beim Klicken:
//
//   • Andere VORGABE auf einer Seite → die Einstellungs-Seite zeigt „an",
//     während die App vor dem ersten Speichern etwas anderes tut.
//   • Andere FELDNAMEN → die gespeicherte Datei passt nicht mehr zur
//     Oberfläche; beide Schalter fallen bei jedem Start still auf die Vorgabe
//     zurück, und der Autostart-Wunsch ist weg.
//
// Darum hier ein Abgleich beider Seiten, ohne Browser und ohne Rust-Bau.
//
// Läuft als:  npx tsx tests/desktop-background-parity.smoke.mjs

import { readFileSync } from 'node:fs';
import { DESKTOP_BEHAVIOR_DEFAULTS } from '../src/app/lib/desktop-background.ts';

const RUST = readFileSync('desktop/src-tauri/src/background.rs', 'utf8');
const BRIDGE = readFileSync('src/app/lib/desktop-background.ts', 'utf8');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── 1. Gleiche Vorgabe auf beiden Seiten ────────────────────────────────────
// Aras' Wunsch (907e): startet mit dem PC, X schiebt in den Hintergrund.
const rustDefault = RUST.match(/fn default\(\) -> Self \{[\s\S]*?\}/)?.[0] ?? '';
ok(/start_with_system:\s*true/.test(rustDefault), 'Hülle: „mit dem PC starten" ist ab Werk AN');
ok(/close_to_tray:\s*true/.test(rustDefault), 'Hülle: X schiebt ab Werk in den Hintergrund');
ok(DESKTOP_BEHAVIOR_DEFAULTS.startWithSystem === true, 'Oberfläche: „mit dem PC starten" ab Werk AN');
ok(DESKTOP_BEHAVIOR_DEFAULTS.closeToTray === true, 'Oberfläche: X schiebt ab Werk in den Hintergrund');

// ── 2. Gleiche Feldnamen ────────────────────────────────────────────────────
// Die Hülle schreibt die Datei in camelCase (serde) — genau so, wie die
// Oberfläche liest und wie die Befehls-Argumente heißen.
ok(
  /#\[serde\(rename_all = "camelCase"\)\]\s*pub struct Behavior/.test(RUST),
  'Hülle speichert die Felder in camelCase (sonst passt die Datei nicht zur Oberfläche)',
);
for (const feld of ['start_with_system', 'close_to_tray']) {
  ok(new RegExp(`pub ${feld}: bool`).test(RUST), `Hülle kennt das Feld ${feld}`);
}
for (const feld of ['startWithSystem', 'closeToTray']) {
  ok(BRIDGE.includes(feld), `Oberfläche schickt das Feld ${feld}`);
}

// ── 3. Gleiche Befehlsnamen ─────────────────────────────────────────────────
// Ein umbenannter Befehl fällt sonst erst am fertigen PC auf: Der Aufruf
// scheitert still, der Schalter springt zurück.
for (const cmd of ['desktop_get_behavior', 'desktop_set_behavior', 'desktop_present_window']) {
  ok(BRIDGE.includes(cmd), `Oberfläche ruft ${cmd}`);
  ok(
    readFileSync('desktop/src-tauri/src/lib.rs', 'utf8').includes(`fn ${cmd}(`),
    `Hülle hat ${cmd}`,
  );
}
const HANDLER = readFileSync('desktop/src-tauri/src/lib.rs', 'utf8')
  .match(/invoke_handler\(tauri::generate_handler!\[([\s\S]*?)\]\)/)?.[1] ?? '';
for (const cmd of ['desktop_get_behavior', 'desktop_set_behavior', 'desktop_present_window']) {
  ok(HANDLER.includes(cmd), `${cmd} ist auch eingetragen (sonst kennt die App ihn nicht)`);
}

// ── 4. Der Autostart wird bei JEDEM Start durchgesetzt ──────────────────────
// Nur beim Umschalten zu setzen reicht nicht: Der Eintrag kann von außen
// verschwinden (Aufräum-Werkzeug, neuer Pfad nach einem Update). Dann stünde
// der Schalter auf „an" und nichts passierte.
ok(
  /apply_autostart\(behavior\.start_with_system\)/.test(readFileSync('desktop/src-tauri/src/lib.rs', 'utf8')),
  'Autostart wird beim Start gegen den gespeicherten Wunsch nachgezogen',
);

console.log(failed === 0 ? '\nAlle Prüfungen bestanden.' : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
