// Aufgabe 883 — Smoke-Test fuer die Gossip-Weiterleitungs-Bremse
// (GossipForwardGate, gossip.ts).
//
// Anlass: Der `space-chat-msg`- und der `space-chat-gossip`-Zweig in
// SpacesScreen.tsx leiteten eine eingehende Nachricht SYNCHRON per
// `ws.send(... 'space-chat-gossip' ...)` an alle Raum-Peers weiter — noch bevor
// die asynchrone Zugangs-Pruefung (`admitToPendingDecrypt`, awaited erst im
// fire-and-forget aufgerufenen `processIncomingMsg`) den Absender ablehnen
// konnte. Gegated war der Forward nur durch `acceptIncomingWire` (Shape/Groesse,
// keine Krypto), den SeenSet und `hopCount < MAX_HOP_COUNT`.
//
// Der Relay faechert JEDEN Frame an ALLE Raum-Peers; jeder Peer leitet weiter,
// bis der Hop-Deckel greift. Aus EINEM eingeschleusten Frame wird damit ein
// Sturm der Groessenordnung O(Peers^Hops) — und die Daempfung des SeenSet haengt
// allein an `msg.id`, die NICHT signatur-gedeckt ist (`signaturePayload` deckt
// senderDeviceId/channelId/timestamp/contentHash): ein Nur-Lese-Peer kann eine
// fremde, echt signierte Nachricht mit frischer id zurueckwerfen und jeden
// SeenSet umgehen.
//
// Der Fix hat zwei Haelften. (a) Die Weiterleitung haengt jetzt am
// `onAdmitted`-Callback von `processIncomingMsg` und laeuft erst NACH
// bestandener Zugangs-Pruefung — das ist Handler-Verdrahtung. (b) Diese Bremse
// deckelt die MENGE unabhaengig von allem, was der Angreifer im Frame setzen
// kann; sie ist die hier geprueste Einheit:
//   1. gepruefter Hop-Wert (fail-closed statt `-1000 < 3`),
//   2. Weiterleit-Gedaechtnis auf der SIGNATUR statt der frei setzbaren `id`,
//   3. Token-Eimer je Verbindung als Deckel, der auch fuer unsignierte
//      Nachrichten und wechselnde echte Signaturen haelt.
// Dazu `sanitizeOriginPeerId`: das durchgereichte Wire-Feld wurde ungeprueft in
// den eigenen Frame geschrieben — beliebig grosse Fremd-Daten wurden so vom
// Relay N-fach gespiegelt.
//
// Der Test importiert die ECHTE Klasse (kein Nachbau, der driften koennte) und
// faehrt sie mit virtueller Uhr (kein echtes Warten, deterministisch).
// gossip.ts ist beim Laden nebenwirkungsfrei — kein Shim noetig.
//
// Lauf:  npx tsx tests/gossip-forward-gate.smoke.mjs

import {
  GossipForwardGate,
  gossipForwardKey,
  sanitizeOriginPeerId,
  GOSSIP_FORWARD_BURST,
  GOSSIP_FORWARD_REFILL_PER_SEC,
  GOSSIP_FORWARD_MEMORY,
  MAX_HOP_COUNT,
} from "../src/app/lib/gossip.ts";

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const T0 = 1_700_000_000_000; // feste virtuelle Uhr
const signed = (id, sig) => ({ id, sig });
const unsigned = (id) => ({ id });

// ── 1) Hop-Deckel: nur eine saubere Zahl unter MAX_HOP_COUNT reist weiter ──────
// Der Deckel las den Wert frueher ungeprueft aus dem Frame — ein negativer oder
// nicht-ganzzahliger hopCount hob ihn ganz auf (`-1000 < 3` ist wahr), die
// Weiterleitung haette sich beliebig tief fortgesetzt.
{
  const gate = new GossipForwardGate();
  expect("hop: direkter Frame (0) geht als 1 weiter",
    gate.nextForwardHop(signed("m1", "s1"), 0, T0), 1);
  expect("hop: letzter erlaubter Hop geht weiter",
    gate.nextForwardHop(signed("m2", "s2"), MAX_HOP_COUNT - 1, T0), MAX_HOP_COUNT);
  expect("hop: am Deckel ist Schluss",
    gate.nextForwardHop(signed("m3", "s3"), MAX_HOP_COUNT, T0), null);
  expect("hop: negativer Wert faellt (frueher: Deckel ausgehebelt)",
    gate.nextForwardHop(signed("m4", "s4"), -1000, T0), null);
  expect("hop: Kommazahl faellt",
    gate.nextForwardHop(signed("m5", "s5"), 0.5, T0), null);
  expect("hop: Zeichenkette faellt (kein `\"0\" < 3`)",
    gate.nextForwardHop(signed("m6", "s6"), "0", T0), null);
  expect("hop: NaN faellt", gate.nextForwardHop(signed("m7", "s7"), NaN, T0), null);
  expect("hop: fehlender Wert faellt", gate.nextForwardHop(signed("m8", "s8"), undefined, T0), null);
  expect("hop: Objekt faellt", gate.nextForwardHop(signed("m9", "s9"), { valueOf: () => 0 }, T0), null);
  // Abgewiesene Frames duerfen weder Token noch Gedaechtnis verbrauchen.
  expect("hop: abgewiesene Frames kosten kein Token", gate.tokensLeft, GOSSIP_FORWARD_BURST - 2);
  expect("hop: abgewiesene Frames landen nicht im Gedaechtnis", gate.remembered, 2);
}

// ── 2) Gedaechtnis auf der SIGNATUR — der Replay mit frischer id faellt ────────
// Das ist der Kern des Befunds: `msg.id` ist nicht signatur-gedeckt, also kann
// ein Nur-Lese-Peer eine fremde, gueltig signierte Nachricht endlos mit neuer id
// zurueckwerfen. Ueber die `sig` gedacht ist es dieselbe Nachricht — er kann sie
// nur kopieren, nicht neu rechnen (dafuer braeuchte er den Private-Key).
{
  const gate = new GossipForwardGate();
  expect("replay: Original wird weitergeleitet",
    gate.nextForwardHop(signed("orig", "SIG-A"), 0, T0), 1);
  expect("replay: dieselbe Nachricht mit FRISCHER id faellt",
    gate.nextForwardHop(signed("frisch-1", "SIG-A"), 0, T0), null);
  expect("replay: auch der zehnte Anlauf faellt",
    gate.nextForwardHop(signed("frisch-10", "SIG-A"), 0, T0), null);
  expect("replay: Wiederholungen kosten kein Token", gate.tokensLeft, GOSSIP_FORWARD_BURST - 1);
  // Eine ANDERE echte Nachricht darf natuerlich durch.
  expect("replay: andere Signatur reist weiter",
    gate.nextForwardHop(signed("m2", "SIG-B"), 0, T0), 1);
  // Unsignierte Bestands-/WebAuthn-Nachrichten fallen auf die id zurueck (wie bisher).
  expect("replay: unsignierte Nachricht per id gemerkt",
    gate.nextForwardHop(unsigned("alt-1"), 0, T0), 1);
  expect("replay: dieselbe unsignierte id faellt",
    gate.nextForwardHop(unsigned("alt-1"), 0, T0), null);
  expect("replay: andere unsignierte id reist weiter",
    gate.nextForwardHop(unsigned("alt-2"), 0, T0), 1);
}

// ── 2b) Der Schluessel selbst: sig schlaegt id ────────────────────────────────
{
  expect("schluessel: signiert -> Signatur", gossipForwardKey(signed("id-1", "SIG")), "s:SIG");
  expect("schluessel: unsigniert -> id", gossipForwardKey(unsigned("id-1")), "i:id-1");
  expect("schluessel: verschiedene ids, gleiche Signatur -> gleicher Schluessel",
    gossipForwardKey(signed("a", "SIG")) === gossipForwardKey(signed("b", "SIG")), true);
  expect("schluessel: Praefixe kollidieren nicht",
    gossipForwardKey(unsigned("X")) === gossipForwardKey(signed("Y", "X")), false);
}

// ── 3) Token-Eimer: der Deckel, der unabhaengig von jedem Frame-Feld haelt ─────
// Sammelt ein Angreifer viele verschiedene ECHTE Nachrichten ein und wirft sie
// im Wechsel zurueck, rutscht er am Gedaechtnis (2) vorbei — hier ist Schluss.
{
  const gate = new GossipForwardGate();
  let forwarded = 0;
  for (let i = 0; i < GOSSIP_FORWARD_BURST + 50; i++) {
    if (gate.nextForwardHop(signed(`m${i}`, `SIG-${i}`), 0, T0) !== null) forwarded++;
  }
  expect("eimer: Burst begrenzt die Weiterleitungen", forwarded, GOSSIP_FORWARD_BURST);
  expect("eimer: leer", gate.tokensLeft < 1, true);
  // Ohne vergangene Zeit kommt nichts nach.
  expect("eimer: ohne Zeitablauf keine weitere Weiterleitung",
    gate.nextForwardHop(signed("spaeter", "SIG-spaet"), 0, T0), null);
  // Eine Sekunde spaeter genau die Nachfluss-Rate.
  let afterOneSecond = 0;
  for (let i = 0; i < GOSSIP_FORWARD_BURST; i++) {
    if (gate.nextForwardHop(signed(`n${i}`, `NSIG-${i}`), 0, T0 + 1000) !== null) afterOneSecond++;
  }
  expect("eimer: nach 1 s genau die Dauerrate", afterOneSecond, GOSSIP_FORWARD_REFILL_PER_SEC);
  // Lange Ruhe fuellt hoechstens bis zum Burst auf (kein Vorrats-Sparen).
  let afterLongIdle = 0;
  for (let i = 0; i < GOSSIP_FORWARD_BURST * 3; i++) {
    if (gate.nextForwardHop(signed(`p${i}`, `PSIG-${i}`), 0, T0 + 3_600_000) !== null) afterLongIdle++;
  }
  expect("eimer: lange Ruhe fuellt nur bis zum Burst", afterLongIdle, GOSSIP_FORWARD_BURST);
}

// ── 3b) Uhr springt rueckwaerts: kein Freifahrtschein, kein Einfrieren ────────
// `Date.now()` ist nicht monoton (NTP-/Zeitzonen-Korrektur). Ein Ruecksprung
// darf weder gutschreiben noch den Eimer dauerhaft stehen lassen.
{
  const gate = new GossipForwardGate();
  for (let i = 0; i < GOSSIP_FORWARD_BURST; i++) gate.nextForwardHop(signed(`m${i}`, `S${i}`), 0, T0);
  expect("uhr: Eimer leer", gate.tokensLeft < 1, true);
  expect("uhr: Ruecksprung schreibt nichts gut",
    gate.nextForwardHop(signed("back", "SIG-back"), 0, T0 - 3_600_000), null);
  // Ab dem zurueckgesprungenen Zeitpunkt laeuft die Uhr normal weiter.
  let after = 0;
  for (let i = 0; i < 10; i++) {
    if (gate.nextForwardHop(signed(`q${i}`, `QSIG-${i}`), 0, T0 - 3_600_000 + 1000) !== null) after++;
  }
  expect("uhr: danach fliesst wieder normal nach", after, GOSSIP_FORWARD_REFILL_PER_SEC);
}

// ── 4) Gedaechtnis ist gedeckelt (aelteste raus) ───────────────────────────────
// Sonst waere das Gedaechtnis selbst der Speicherfresser, den es verhindern soll.
{
  const gate = new GossipForwardGate();
  // Genug Zeit vergehen lassen, damit der Eimer nie leer laeuft.
  let now = T0;
  const forward = (i) => {
    now += 1000; // 1 s pro Nachricht → immer Token da
    return gate.nextForwardHop(signed(`m${i}`, `SIG-${i}`), 0, now);
  };
  for (let i = 0; i < GOSSIP_FORWARD_MEMORY + 20; i++) forward(i);
  expect("gedaechtnis: bleibt gedeckelt", gate.remembered, GOSSIP_FORWARD_MEMORY);
  // Der aelteste Eintrag ist verdraengt — dieselbe Nachricht darf wieder reisen.
  now += 1000;
  expect("gedaechtnis: aeltester verdraengt (reist erneut)",
    gate.nextForwardHop(signed("neu", "SIG-0"), 0, now), 1);
  // Ein junger Eintrag haelt weiter.
  now += 1000;
  expect("gedaechtnis: juengster Eintrag haelt",
    gate.nextForwardHop(signed("neu2", `SIG-${GOSSIP_FORWARD_MEMORY + 19}`), 0, now), null);
}

// ── 5) Je Verbindung getrennt ─────────────────────────────────────────────────
// Der Gate lebt an EINER WS-Verbindung (frisch je `connectToChannel`), damit ein
// Reconnect nicht mit einem leeren Eimer aus der alten Sitzung startet.
{
  const a = new GossipForwardGate();
  const b = new GossipForwardGate();
  for (let i = 0; i < GOSSIP_FORWARD_BURST; i++) a.nextForwardHop(signed(`m${i}`, `S${i}`), 0, T0);
  expect("verbindung: erste leer", a.nextForwardHop(signed("x", "SX"), 0, T0), null);
  expect("verbindung: zweite unberuehrt", b.nextForwardHop(signed("x", "SX"), 0, T0), 1);
}

// ── 6) originPeerId: nur Geraete-ID-Laenge wird gespiegelt ────────────────────
// Das Feld reiste ungeprueft in den eigenen Frame — der Relay verteilte damit
// beliebige fremde Daten N-fach an alle Raum-Peers.
{
  expect("origin: echte Geraete-ID reist weiter",
    sanitizeOriginPeerId("a1b2c3d4e5f6"), "a1b2c3d4e5f6");
  expect("origin: Bestands-Format (AC-…) reist weiter",
    sanitizeOriginPeerId("AC-1A2B-3C4D-5E6F"), "AC-1A2B-3C4D-5E6F");
  expect("origin: 64 Zeichen sind noch erlaubt", sanitizeOriginPeerId("x".repeat(64)), "x".repeat(64));
  expect("origin: 65 Zeichen fallen", sanitizeOriginPeerId("x".repeat(65)), undefined);
  expect("origin: Megabyte-Spiegel faellt", sanitizeOriginPeerId("x".repeat(1_000_000)), undefined);
  expect("origin: leerer Wert faellt", sanitizeOriginPeerId(""), undefined);
  expect("origin: fehlendes Feld faellt", sanitizeOriginPeerId(undefined), undefined);
  expect("origin: Objekt faellt", sanitizeOriginPeerId({ toString: () => "x" }), undefined);
  expect("origin: Array faellt", sanitizeOriginPeerId(["a"]), undefined);
  expect("origin: Zahl faellt", sanitizeOriginPeerId(42), undefined);
}

// ── 7) Alltag: eine lebhafte Runde laeuft ungebremst durch ────────────────────
// Gegenprobe zur Bremse — legitimer Gossip darf nicht ausgebremst werden. Ein
// sehr lebhafter Kanal: 40 verschiedene Nachrichten in 10 Sekunden, jede kommt
// zusaetzlich mehrfach als Gossip-Kopie herein (die Kopien kosten nichts).
{
  const gate = new GossipForwardGate();
  let forwarded = 0;
  let now = T0;
  for (let i = 0; i < 40; i++) {
    now += 250; // 4 Nachrichten je Sekunde
    if (gate.nextForwardHop(signed(`msg-${i}`, `SIG-${i}`), 0, now) !== null) forwarded++;
    // Drei Gossip-Kopien derselben Nachricht von anderen Peers, teils mit
    // frischer id (so kommen sie im Mesh wirklich an) — keine davon darf ein
    // Token kosten oder ein zweites Mal weitergeleitet werden.
    for (let k = 0; k < 3; k++) {
      if (gate.nextForwardHop(signed(`kopie-${i}-${k}`, `SIG-${i}`), 1, now) !== null) forwarded++;
    }
  }
  expect("alltag: jede echte Nachricht genau einmal weitergeleitet", forwarded, 40);
  expect("alltag: Vorrat nie erschoepft", gate.tokensLeft > 0, true);
}

console.log(failed ? "\nFEHLGESCHLAGEN" : "\nALLE OK");
process.exit(failed ? 1 : 0);
