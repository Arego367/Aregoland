// Wächter für die Akku-Ausnahme (Deckblatt 956, Schritt O).
//
// WORUM ES GEHT: Eine Nachricht liegt IMMER beim Absender und fließt nur P2P.
// Legt Android die App schlafen, geht sie nicht raus — das ist die Wurzel von
// „Meldung da, Nachricht nicht". Die App hat den Nutzer NIE gefragt, ob sie vom
// Akku-Sparen ausgenommen werden darf; das ist der einzige Hebel, der ihm nichts
// Dauerhaftes kostet (kein Hinweis in der Leiste, kein Dauer-Dienst).
//
// Zwei Eigenschaften müssen halten, sonst wird aus dem Hebel eine Plage:
//   • EINMAL heißt EINMAL. Android zeigt den Dialog nach einer Ablehnung nicht
//     beliebig oft; wer ihn bei jedem Start wiederholt, erzieht den Nutzer zum
//     Wegtippen — und verbrennt die Chance dauerhaft.
//   • Wer schon ausgenommen ist, wird gar nicht erst gefragt.
//
// Läuft als:  npx tsx tests/battery-exemption.smoke.mjs

import { readFileSync } from 'fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.dispatchEvent = () => true;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// Android gibt es hier nicht, und tsx kennt kein Modul-Mocking. Geprüft wird
// deshalb, was OHNE Gerät entscheidbar ist: das Verhalten des Merkers (echter
// Aufruf gegen die echte Brücke, die außerhalb von Tauri sauber auf „nichts"
// fällt) und die Zusicherungen, die der Quelltext über die Kette gibt.
const mod = await import('../src/app/lib/battery-exemption.ts');
const { askBatteryExemptionOnce, scheduleBatteryExemptionAsk, resetBatteryExemptionForTests } = mod;

// ── 1. Ohne native Hülle passiert nichts ─────────────────────────────────────
// bridge.ts gibt außerhalb von Tauri-Android `null` zurück — dann darf weder
// gefragt noch der Merker gesetzt werden (sonst bliebe die echte Frage auf dem
// Handy für immer aus, nur weil die App einmal im Browser lief).
{
  resetBatteryExemptionForTests();
  await askBatteryExemptionOnce();
  ok(localStorage.getItem('aregoland_battery_exemption_asked') === null,
    'im Browser wird nicht gefragt UND kein Merker gesetzt');
}

// ── 2. Der Zeitgeber lässt sich abräumen ─────────────────────────────────────
{
  const stop = scheduleBatteryExemptionAsk();
  ok(typeof stop === 'function', 'Anstoß gibt eine Aufräum-Funktion zurück');
  stop();
  ok(true, 'Aufräumen wirft nicht');
}

// ── 3. Behaviour on a faked Android shell: once means once ───────────────────
// Until 1352 this part matched the source text (`if (alreadyAsked()) return;`),
// and commenting that line out left it green — the comment still carried the
// words (1352f). It now drives the real module through the real bridge against
// a stand-in for Tauri's IPC, so a bolt that is switched off turns it red
// however the source is written. Section 1 above had to run first: the bridge
// decides once whether it sits in the Android shell.
{
  const bridge = await import('../src/app/lib/native/bridge.ts');
  let unrestricted = false;
  const asked = [];
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke: async (cmd) => {
      if (cmd === 'plugin:aregolandnative|shell_info') return { platform: 'android' };
      if (cmd === 'plugin:aregolandnative|battery_unrestricted') return { unrestricted };
      if (cmd === 'plugin:aregolandnative|request_battery_unrestricted') {
        // Reading the marker must not throw here: in the no-storage case below
        // a throw would be swallowed by the bridge's catch and hide the dialog.
        let mark;
        try { mark = localStorage.getItem('aregoland_battery_exemption_asked'); } catch { mark = 'no storage'; }
        asked.push(mark);
        return null;
      }
      throw new Error(`not faked: ${cmd}`);
    },
  };
  await bridge.initNativeBridge();
  // The dialog is fire-and-forget behind a dynamic import, so one tick is not
  // enough to see it (measured: red on a healthy build). Wait until it shows up,
  // and give a "not asked" a fixed window to prove itself wrong.
  // Waits for the dialog with a deadline, not a 40x25 ms budget: under gate load
  // the clock lost (2585). A dialog that never opens goes red after the limit.
  const waitAsked = async (want) => {
    const bis = Date.now() + 10_000;
    while (asked.length < want && Date.now() < bis) await new Promise((r) => setTimeout(r, 25));
  };
  // Fixed wait on purpose: absence check — no (further) dialog may open in this window
  // (1100 ms = the old 40x25 ms budget + 100 ms, which absence used in full).
  const quiet = (ms) => new Promise((r) => setTimeout(r, ms));
  ok(bridge.hasTauriAndroidShell(), 'rig: the bridge believes it sits in the Android shell');

  resetBatteryExemptionForTests();
  await askBatteryExemptionOnce();
  await waitAsked(1);
  await quiet(100);
  ok(asked.length === 1, 'not yet exempt and never asked: the dialog opens once');
  ok(asked[0] === '1', 'the marker is already set when the dialog opens');

  await askBatteryExemptionOnce();
  await askBatteryExemptionOnce();
  await quiet(1100);
  ok(asked.length === 1, 'once asked, never again by itself');

  resetBatteryExemptionForTests();
  unrestricted = true;
  await askBatteryExemptionOnce();
  await quiet(1100);
  ok(asked.length === 1, 'already exempt: not asked');
  ok(localStorage.getItem('aregoland_battery_exemption_asked') === null,
    'already exempt: no marker either (a later loss of the exemption can still be asked about)');

  // No storage → better never ask than ask at every start.
  unrestricted = false;
  const realGet = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = () => { throw new Error('no storage'); };
  await askBatteryExemptionOnce();
  await quiet(1100);
  globalThis.localStorage.getItem = realGet;
  ok(asked.length === 1, 'without storage counts as "already asked" (no dialog at every start)');
  delete globalThis.__TAURI_INTERNALS__;
}

// ── 4. Quelltext: die native Seite ───────────────────────────────────────────
{
  const kt = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt');
  ok(/fun batteryUnrestricted\(/.test(kt), 'Nachsehen-Befehl da');
  ok(/fun requestBatteryUnrestricted\(/.test(kt), 'Frage-Befehl da');
  ok(/isIgnoringBatteryOptimizations\(activity\.packageName\)/.test(kt),
    'gefragt wird das System, nicht ein eigener Merker');
  ok(/Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.M\) true/.test(kt),
    'vor Android 6 gab es kein Akku-Sparen → gilt als ausgenommen');
  // Auffangnetz: Fehlt der Dialog auf einem Hersteller-Build, muss der Nutzer
  // trotzdem an die richtige Stelle kommen — sonst tippt er ins Leere.
  ok(/ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/.test(kt), 'erster Weg: Dialog für diese App');
  ok(/ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS/.test(kt), 'zweiter Weg: System-Liste');
  ok(/ACTION_APPLICATION_DETAILS_SETTINGS/.test(kt), 'letzter Weg: App-Detail-Seite');

  const manifest = read('desktop/tauri-plugin-aregolandnative/android/src/main/AndroidManifest.xml');
  ok(/REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/.test(manifest),
    'die Berechtigung für den Dialog steht im Manifest');
  ok(/Google Play prueft diese Berechtigung gesondert/.test(manifest),
    'der Play-Vorbehalt steht als Warnung beim Eintrag (vor dem Live-Gang zu klären)');
}

// ── 5. Quelltext: die Brücke und der Weg zum Nachholen ───────────────────────
{
  const bridge = read('src/app/lib/native/bridge.ts');
  ok(/export async function nativeBatteryUnrestricted/.test(bridge), 'Brücke: nachsehen');
  ok(/export function nativeRequestBatteryUnrestricted/.test(bridge), 'Brücke: fragen');
  ok(/if \(!hasTauriAndroidShell\(\)\) return null;/.test(bridge),
    'außerhalb der nativen Hülle gibt es keine Auskunft (kein falscher Hinweis)');

  const tab = read('src/app/components/settings/NotificationsTab.tsx');
  ok(/batteryUnrestricted === false && \(/.test(tab),
    'der Hinweis erscheint nur, wenn die Ausnahme wirklich fehlt');
  ok(/nativeRequestBatteryUnrestricted\(\)/.test(tab), 'der Knopf führt zum System-Dialog');
  ok(/visibilitychange/.test(tab),
    'nach der Rückkehr aus den System-Einstellungen wird neu geprüft');
  // Eiserne Regel: Oberflächen nur aus den Bausteinen — keine erfundene Variante.
  ok(/<NoticeBox tone="warning"[\s\S]{0,200}notifBatteryHint/.test(tab)
     && /<NoticeBox tone="info"[\s\S]{0,200}notifBatteryDone/.test(tab),
    'gebaut aus NoticeBox in vorhandenen Tönen (kein neuer Ton im Screen)');

  const rust = read('desktop/tauri-plugin-aregolandnative/src/lib.rs');
  ok(/commands::battery_unrestricted/.test(rust) && /commands::request_battery_unrestricted/.test(rust),
    'beide Befehle sind registriert');
  const perms = read('desktop/tauri-plugin-aregolandnative/permissions/default.toml');
  ok(/allow-battery-unrestricted/.test(perms) && /allow-request-battery-unrestricted/.test(perms),
    'beide Befehle sind für die Web-App freigegeben (sonst schlägt jeder Aufruf fehl)');
  const build = read('desktop/tauri-plugin-aregolandnative/build.rs');
  ok(/"battery_unrestricted"/.test(build) && /"request_battery_unrestricted"/.test(build),
    'beide Befehle stehen in der Befehlsliste (sonst entsteht die Berechtigung gar nicht)');
}

// ── 6. Die deutschen Texte sind da ───────────────────────────────────────────
{
  const de = JSON.parse(read('src/i18n/locales/de.json'));
  for (const k of ['notifBatteryHint', 'notifBatteryAction', 'notifBatteryDone']) {
    ok(typeof de.settings?.[k] === 'string' && de.settings[k].length > 0, `Text ${k} vorhanden`);
  }
  ok(!/Akkuoptimierung|Doze|Battery Optimization/i.test(de.settings.notifBatteryHint),
    'der Hinweis erklärt es in Alltagsdeutsch, ohne Fach-Jargon');
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
