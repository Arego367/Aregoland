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

// ── 3. Quelltext: einmal heißt einmal ────────────────────────────────────────
{
  const src = read('src/app/lib/battery-exemption.ts');
  ok(/if \(alreadyAsked\(\)\) return;/.test(src),
    'ein schon erfolgter Versuch bricht sofort ab');
  ok(/if \(unrestricted === null\) return;/.test(src),
    'ohne native Hülle wird nicht gefragt');
  ok(/if \(unrestricted\) return;/.test(src),
    'wer schon ausgenommen ist, wird nicht gefragt');
  // Der Merker MUSS vor dem Öffnen gesetzt werden: Ob der Nutzer zusagt, ablehnt
  // oder den Dialog wegwischt, erfahren wir nicht — ein zweiter ungefragter
  // Anlauf wäre in jedem Fall falsch.
  const iMark = src.indexOf('markAsked();');
  const iAsk = src.indexOf('nativeRequestBatteryUnrestricted();');
  ok(iMark > 0 && iAsk > 0 && iMark < iAsk,
    'der Merker wird VOR dem Öffnen des Dialogs gesetzt');
  // Kein Speicher → lieber gar nicht fragen als bei jedem Start erneut.
  ok(/catch \{[\s\S]{0,200}return true;/.test(src),
    'ohne Speicher gilt „schon gefragt" (kein Dauer-Dialog)');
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
