// Wächter für die Schranke „nur Desktop-Hülle" am Selbst-Updater.
//
// Der Fehler, den das hier festnagelt: `isDesktopShell()` war schlicht
// `isTauri()`. Seit die ANDROID-Hülle ebenfalls auf Tauri läuft, ist das dort
// auch wahr — die Einstellungs-Karte „App-Aktualisierung" erschien also am
// Handy, obwohl das Updater-Plugin dort gar nicht eingebaut ist
// (`#[cfg(desktop)]`). Ein Tipp auf „Nach Updates suchen" konnte nur scheitern
// und meldete „Prüfe deine Internetverbindung" — bei bestem Netz. Aras kam so
// nicht an ein Update heran.
//
// Beides bleibt geprüft: die Schranke selbst UND die Annahme, auf der sie
// beruht (Android hat keinen Updater). Fällt eine der beiden, ist die andere
// falsch begründet.
//
// Läuft als:  npx tsx tests/desktop-update-gate.smoke.mjs

import { readFileSync } from 'fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const updater = read('src/app/lib/desktop-updater.ts');
const libRs = read('desktop/src-tauri/src/lib.rs');
const settings = read('src/app/components/settings/AppSettingsTab.tsx');

// ── 1. Die Schranke schließt die native Hülle aus ────────────────────────────
{
  const m = /export function isDesktopShell\(\)[^{]*\{([\s\S]*?)\n\}/.exec(updater);
  ok(!!m, 'isDesktopShell gefunden');
  const body = m ? m[1] : '';
  ok(/isTauri\(\)/.test(body), 'isDesktopShell prüft weiterhin auf Tauri');
  ok(/!\s*isNativeShell\(\)/.test(body),
    'isDesktopShell schließt die native (Android-)Hülle ausdrücklich aus');
}

// ── 2. Die Annahme dahinter: Android hat keinen Updater ─────────────────────
// Stünde das Plugin eines Tages auch auf Mobil zur Verfügung, wäre die Schranke
// oben zu streng — dann gehört dieser Test angepasst, nicht stillschweigend
// übergangen.
{
  const i = libRs.indexOf('tauri_plugin_updater::Builder');
  ok(i > 0, 'Updater-Plugin in lib.rs gefunden');
  const davor = libRs.slice(0, i);
  const letzterCfg = davor.lastIndexOf('#[cfg(');
  ok(letzterCfg > 0 && /#\[cfg\(desktop\)\]/.test(davor.slice(letzterCfg, letzterCfg + 24)),
    'Updater-Plugin hängt an #[cfg(desktop)] — auf Android nicht vorhanden');
}

// ── 3. Die Fehlermeldung zeigt nur bei echtem Offline aufs Netz ─────────────
{
  ok(/checkErrorOffline/.test(settings),
    'die Karte kennt einen eigenen Text für „wirklich offline"');
  ok(/navigator\.onLine === false/.test(settings),
    'offline wird am Gerät festgestellt, nicht geraten');
  const de = JSON.parse(read('src/i18n/locales/de.json'));
  const u = de.settings.desktopUpdate;
  ok(typeof u.checkErrorOffline === 'string' && u.checkErrorOffline.length > 0,
    'Text für den Offline-Fall ist auf Deutsch vorhanden');
  ok(!/Internetverbindung/.test(u.checkError),
    'der allgemeine Fehlertext schickt NICHT mehr auf die Internet-Fährte');
  ok(/Internet/.test(u.checkErrorOffline),
    'der Offline-Text darf das Internet nennen — dort stimmt es');
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
