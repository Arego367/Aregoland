// Wächter: Ein ANRUF hängt nicht am Benachrichtigungs-Schalter.
//
// Aras' Entscheidung (Deckblatt 905): „das ist ein Anruf und nicht
// Benachrichtigung, das dürfe sowieso auf gar kein Fall zusammen gekoppelt
// werden." Wer Meldungen abschaltet, bleibt telefonisch erreichbar.
//
// Der reale Schaden vorher: Bei Kind-Konten ist der Master-Schalter ab Werk
// aus. Weil die Anruf-Anzeige zusätzlich an ihm hing, klingelte ein gesperrtes
// Kind-Handy NIE — auch nicht für den eigenen Verwalter. Nichts wurde rot,
// der Anruf verschwand still.
//
// Dazu der zweite Riegel aus derselben Runde: In der nativen Hülle darf die
// WEB-Notification-Erlaubnis den Push-Schalter weder sperren noch auf „aus"
// zwingen — die WebView bekommt sie dort nie, meldet also dauerhaft „denied".
// Solange das galt, ließ sich der Schalter am Handy gar nicht einschalten und
// sagte auch nicht, warum.
//
// Läuft als:  npx tsx tests/call-not-notification.smoke.mjs

import { readFileSync } from 'fs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const fcm = read('desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt');
const sw = read('src/sw.ts');
const tab = read('src/app/components/settings/NotificationsTab.tsx');

// ── 1. Native Hülle: Anruf + verpasster Anruf ohne Master-Schalter ───────────
{
  // Der `call`-Zweig: vom Gate bis zum Anzeigen der Anruf-Benachrichtigung.
  const i = fcm.indexOf('IncomingCallNotifier.show(applicationContext, room, callType)');
  ok(i > 0, 'Anruf-Anzeige in der Hülle gefunden');
  const gate = fcm.slice(fcm.lastIndexOf('if (!AregolandNativePlugin.isAppVisible.get()', i), i);
  ok(/callsEnabled\(/.test(gate), 'Anruf prüft weiterhin den Anruf-Schalter');
  ok(!/pushEnabled\(/.test(gate), 'Anruf hängt NICHT mehr am Master-Schalter push');

  // Der verpasste Anruf (callcancel) — dieselbe Regel.
  const j = fcm.indexOf('MissedCallNotifier.show(');
  ok(j > 0, 'Verpasster-Anruf-Anzeige gefunden');
  const gate2 = fcm.slice(fcm.lastIndexOf('if (wasRinging', j), j);
  ok(/callsEnabled\(/.test(gate2), 'verpasster Anruf prüft den Anruf-Schalter');
  ok(!/pushEnabled\(/.test(gate2), 'verpasster Anruf hängt NICHT mehr am Master-Schalter');

  // Gegenprobe: Für NACHRICHTEN muss der Master weiterhin gelten — sonst hätte
  // der Fix zu viel abgeräumt.
  ok(/kind != null && kind != "sync"[\s\S]{0,200}pushEnabled\(/.test(fcm),
    'Nachrichten-Meldungen hängen weiterhin am Master-Schalter');
}

// ── 2. Web/PWA: dieselbe Trennung ───────────────────────────────────────────
{
  const i = sw.indexOf('const prefs = await loadNotifPrefs();', sw.indexOf('data._t === "call"'));
  ok(i > 0, 'Anruf-Gate im Service Worker gefunden');
  const gate = sw.slice(i, i + 220);
  ok(/if \(!prefs\.calls\)/.test(gate), 'Service Worker prüft den Anruf-Schalter');
  ok(!/!prefs\.push \|\| !prefs\.calls/.test(gate), 'Service Worker koppelt Anruf NICHT mehr an push');
}

// ── 3. Der Push-Schalter lässt sich in der nativen Hülle umlegen ────────────
{
  ok(/key === "push" && !notif\.push && !isNativeShell\(\)/.test(tab),
    'Umschalten: Browser-Riegel greift nur außerhalb der nativen Hülle');
  ok(/const pushBlocked = !isNativeShell\(\)/.test(tab),
    'Anzeige: „blockiert" gilt nur außerhalb der nativen Hülle');
  ok(/\{pushBlocked && \(/.test(tab),
    'der rote Hinweis hängt am selben Merkmal (nicht an einer zweiten Kopie)');
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(failed ? 1 : 0);
