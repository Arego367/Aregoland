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
//
// WHAT IS DRIVEN, NOT READ (2373b). Section 1 used to match the body of
// `isDesktopShell` as text, so a `return isTauri();` put in front of the
// real line kept the wording and the test green (1352h). Now the function is
// cut out of desktop-updater.ts and driven with `isTauri` / `isNativeShell`
// under the test's control: the Android shell (Tauri AND native) must get
// `false`, the PC shell `true`, the browser `false`. Measured mutants (each
// red twice): `return isTauri();` prepended, `const isNativeShell = () =>
// false;` shadowed inside it, `!isNativeShell()` behind `true ||` -> 1.

import { readFileSync } from 'fs';
import { cut, drive } from './harness/source-reader.mjs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const libRs = read('desktop/src-tauri/src/lib.rs');
const settings = read('src/app/components/settings/AppSettingsTab.tsx');

// ── 1. Die Schranke schließt die native Hülle aus ────────────────────────────
// Driven, not matched: the real function, with the two shells it has to tell
// apart handed in by the test.
{
  const fn = cut('src/app/lib/desktop-updater.ts', 'isDesktopShell');
  ok(!!fn.text, 'isDesktopShell gefunden');
  if (fn.text) {
    const huelle = { tauri: false, nativ: false };
    const isDesktopShell = drive(fn.text, {
      isTauri: () => huelle.tauri,
      isNativeShell: () => huelle.nativ,
    }, { strict: true }).value;
    const fall = (tauri, nativ) => { huelle.tauri = tauri; huelle.nativ = nativ; return isDesktopShell(); };
    ok(fall(true, false) === true, 'counter-probe: in the PC shell (Tauri, not native) isDesktopShell is true — the updater card shows');
    ok(fall(false, false) === false, 'isDesktopShell still asks for Tauri: in the browser it is false');
    ok(fall(true, true) === false,
      'isDesktopShell excludes the native (Android) shell: Tauri AND native -> false, no updater card on the phone');
  }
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

// ── 4. Der Pfad, den das Plugin WIRKLICH aufruft, ist in nginx geroutet ─────
//
// Deckblatt 1407: Der Updater fragt nicht `/api/desktop-update`, sondern den
// Plattform-Pfad aus tauri.conf.json (`{{target}}/{{arch}}` → z. B.
// `/api/desktop-update/windows/x86_64`). Im nginx-Snippet stand dafür ein
// Exakt-Match `location = /api/desktop-update` — der deckt den Unterpfad NICHT
// ab. Der Aufruf fiel in den SPA-Fallback und bekam 200 + index.html; der
// Selbst-Updater war auf Windows und Linux tot, ohne dass irgendetwas rot wurde.
//
// Warum das hier statisch geprüft wird und nicht nur im Deploy-Health-Check:
// `signaling-server/desktop-update-editions.smoke.mjs` spricht den Node-Prozess
// DIREKT an und war die ganze Zeit grün — der Server konnte den Pfad ja. Kaputt
// war die Strecke davor. Diese Prüfung vergleicht darum die beiden Enden, die
// zusammenpassen müssen: den Endpoint, den die Hülle ausliefert, und die
// nginx-Location, die ihn durchlassen muss.
{
  // nginx-Auswahlregeln (nachgebaut, Reihenfolge wie in der nginx-Doku):
  // 1. `=` exakt gewinnt sofort. 2. längster Prefix; ist er `^~`, gewinnt er
  //    sofort. 3. sonst erste passende Regex. 4. sonst der längste Prefix.
  const locationsOf = (conf) => {
    const out = [];
    const re = /^[ \t]*location[ \t]+(=[ \t]*|\^~[ \t]*|~\*?[ \t]*)?(\S+)[ \t]*\{/gm;
    let m;
    while ((m = re.exec(conf))) out.push({ mod: (m[1] || '').trim(), pfad: m[2] });
    return out;
  };
  const treffer = (locs, url) => {
    const exakt = locs.find((l) => l.mod === '=' && l.pfad === url);
    if (exakt) return exakt;
    let best = null;
    for (const l of locs) {
      if (l.mod === '=' || l.mod === '~' || l.mod === '~*') continue;
      if (url.startsWith(l.pfad) && (!best || l.pfad.length > best.pfad.length)) best = l;
    }
    if (best && best.mod === '^~') return best;
    const rx = locs.find((l) => (l.mod === '~' || l.mod === '~*')
      && new RegExp(l.pfad, l.mod === '~*' ? 'i' : '').test(url));
    return rx || best;
  };

  const locs = locationsOf(read('deploy/nginx/snippets/aregoland-api-locations.conf'));
  ok(locs.length > 10, 'nginx-Snippet gelesen und Locations erkannt');

  const endpoints = JSON.parse(read('desktop/src-tauri/tauri.conf.json'))?.plugins?.updater?.endpoints ?? [];
  ok(endpoints.length > 0, 'tauri.conf.json trägt einen Updater-Endpoint');

  // Der Server kennt beide Formen (server.js). Beide müssen durch nginx kommen:
  // die Plattform-Form für neue Hüllen, die nackte für die bereits installierten.
  const pfade = ['/api/desktop-update'];
  for (const ep of endpoints) {
    for (const [os, arch] of [['windows', 'x86_64'], ['linux', 'x86_64']]) {
      pfade.push(new URL(ep.replace('{{target}}', os).replace('{{arch}}', arch)).pathname);
    }
  }

  for (const pfad of pfade) {
    const t = treffer(locs, pfad);
    // Nicht nur „irgendeine Location trifft" — es muss die Updater-Location sein.
    // Griffe hier eines Tages ein breiterer Nachbar-Prefix, ginge der Aufruf an
    // den falschen Handler, und das waere derselbe stille Ausfall in Gruen.
    ok(!!t && t.pfad.startsWith('/api/desktop-update'),
      `nginx routet ${pfad} an den Signaling-Server (sonst SPA-Fallback: 200 + index.html)`);
  }

  // Und die Gegenprobe am anderen Ende: der Server-Handler muss genau diese
  // Pfade annehmen. Stimmt nur eine Seite, ist der Weg wieder tot.
  const serverJs = read('signaling-server/server.js');
  const rm = /(\/\^\\\/api\\\/desktop-update.*?\$\/)/.exec(serverJs);
  ok(!!rm, 'Server-Handler für /api/desktop-update gefunden');
  if (rm) {
    const serverRe = new RegExp(rm[1].slice(1, -1));
    for (const pfad of pfade) {
      ok(serverRe.test(pfad), `Server-Handler nimmt ${pfad} an`);
    }
  }
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
