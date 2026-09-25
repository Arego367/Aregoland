// Prüf-Lauf: Welche Meldungs-Typen zieht die Test-Benachrichtigung?
//
// Die Falle, um die es hier geht: Zöge der Test eine ABGESCHALTETE Kategorie,
// käme nichts an — und der Nutzer hielte den Test für kaputt, obwohl alles
// richtig funktioniert. Genau dieser Fall ist der Grund, warum es den Knopf
// gibt („bei mir kommt nichts an"), also darf er nicht selbst falsch anzeigen.
//
// Zweitens hält der Lauf die DREI Typ-Listen gegeneinander, die es zwangsläufig
// gibt (Web-Service-Worker, native Hülle, Test-Tabelle). Läuft eine auseinander,
// ist ein Kanal still nicht mehr testbar bzw. der Test zieht einen Typ, den das
// Empfangsgerät gar nicht kennt — und niemand merkt es.
//
// Läuft als:  npx tsx tests/test-notification-kinds.smoke.mjs

import { readFileSync } from 'fs';
import {
  TEST_NOTIFICATION_KINDS,
  enabledTestKinds,
  pickTestKind,
} from '../src/app/lib/test-notification-kinds.ts';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

/** Alle Schalter an (wie ein frisches Erwachsenen-Konto). */
function allOn() {
  const s = { push: true };
  for (const k of TEST_NOTIFICATION_KINDS) s[k.setting] = true;
  return s;
}

console.log('\n— Es wird NUR aus eingeschalteten Kategorien gezogen —');
{
  // Zwei an, der Rest aus: 300 Ziehungen dürfen nie etwas Abgeschaltetes bringen.
  const s = allOn();
  for (const k of TEST_NOTIFICATION_KINDS) s[k.setting] = false;
  s.calendar = true;
  s.moments = true;
  const gezogen = new Set();
  for (let i = 0; i < 300; i++) gezogen.add(pickTestKind(s)?.kind);
  ok([...gezogen].every((k) => k === 'calendar' || k === 'moment'), 'nur die zwei eingeschalteten Typen kommen vor');
  ok(gezogen.has('calendar') && gezogen.has('moment'), 'beide eingeschalteten Typen kommen auch wirklich dran');
  ok(enabledTestKinds(s).length === 2, 'genau zwei gelten als eingeschaltet');
}

console.log('\n— Ohne eingeschaltete Kategorie wird gar nicht erst gesendet —');
{
  const s = allOn();
  for (const k of TEST_NOTIFICATION_KINDS) s[k.setting] = false;
  ok(pickTestKind(s) === null, 'alle Kategorien aus → kein Typ (die Seite sagt es stattdessen)');
}
{
  // Master aus: Auch mit lauter eingeschalteten Kategorien käme nichts an.
  const s = { ...allOn(), push: false };
  ok(pickTestKind(s) === null, 'Master-Schalter aus → kein Typ');
  ok(enabledTestKinds(s).length === 0, 'Master-Schalter aus → keine Kategorie zählt als an');
}

console.log('\n— Jeder Typ hängt an einem Schalter, den es wirklich gibt —');
{
  const src = readFileSync(new URL('../src/app/lib/notif-settings.ts', import.meta.url), 'utf8');
  const felder = new Set(
    [...src.matchAll(/^\s{2}(\w+): boolean;/gm)].map((m) => m[1]),
  );
  for (const k of TEST_NOTIFICATION_KINDS) {
    warnPoint(felder.has(k.setting), `${k.kind} → Schalter „${k.setting}" existiert in NotifSettings`);
  }
}

console.log('\n— Dieselben Typen wie im Service Worker (Web-Weg) —');
{
  const sw = readFileSync(new URL('../src/sw.ts', import.meta.url), 'utf8');
  const fn = sw.slice(sw.indexOf('function notifTypeOn('), sw.indexOf('\n}', sw.indexOf('function notifTypeOn(')));
  const swKinds = [...fn.matchAll(/case "(\w+)":/g)].map((m) => m[1]);
  warnPoint(swKinds.length > 0, 'notifTypeOn im Service Worker gefunden');
  for (const k of TEST_NOTIFICATION_KINDS) {
    warnPoint(swKinds.includes(k.kind), `${k.kind} kennt auch der Service Worker`);
  }
  // Andersherum: ein neuer Typ im Service Worker muss testbar werden.
  // 'guardian' ist nur das alte Wort für 'family' (gleicher Schalter) und
  // bewusst nicht doppelt in der Test-Tabelle.
  const testbar = new Set(TEST_NOTIFICATION_KINDS.map((k) => k.kind));
  for (const k of swKinds) {
    if (k === 'guardian') continue;
    warnPoint(testbar.has(k), `Service-Worker-Typ „${k}" ist testbar`);
  }
}

console.log('\n— Dieselben Typen wie in der nativen Hülle (Handy-Weg) —');
{
  const kt = readFileSync(
    new URL('../desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/NotifPrefsStore.kt', import.meta.url),
    'utf8',
  );
  const fn = kt.slice(kt.indexOf('fun typeEnabled('), kt.indexOf('\n    }', kt.indexOf('fun typeEnabled(')));
  const nativeKinds = [...fn.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  warnPoint(nativeKinds.length > 0, 'typeEnabled in der Hülle gefunden');
  for (const k of TEST_NOTIFICATION_KINDS) {
    warnPoint(nativeKinds.includes(k.kind), `${k.kind} kennt auch die native Hülle`);
  }
}

console.log(failed === 0 ? '\n— Test-Benachrichtigung: Typ-Auswahl OK —' : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
