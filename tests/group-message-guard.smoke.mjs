// Aufgabe 860 — Absender-Mitgliedschaft im Gruppen-Empfang.
//
// Vorbestehender Befund aller Gruppen-Chats (`group-` wie `fg-`): Der
// group_msg-/group_file-Empfang (`onGroupMessage`, use-p2p-handlers.ts) legte
// eingehende Pakete UNGEPRÜFT im lokalen Gruppen-Verlauf ab — er sah nur die
// mitgeführte groupId. Ein aus der Gruppe ENTFERNTES Mitglied konnte
// darum weiter in den Verlauf aller anderen schreiben, solange seine
// 1:1-Pair-Leitungen standen. (Der group_event-Pfad prüft Rechte, der
// group_msg-Pfad prüfte nichts.)
//
// Fix: `isGroupMessageSenderAuthorized` (group-message-guard.ts) gated den
// Empfang mit zwei Riegeln — Transport-Bindung (senderDeviceId == verifizierter
// Pair-Room-Peer, exakt) UND Mitgliedschaft gegen die AUTORITATIVE Liste
// (bekannte Gruppe) bzw. die mitgelieferte Liste (Bootstrap unbekannter
// Gruppen). Der Aufrufer waehlt Autoritaet + Zuordnung: heute loadGroupMembers
// + exakte Geraete-Gleichheit. Beide Stellschrauben bleiben geprueft, weil die
// Funktion sie anbietet — eine konto-gebundene Zuordnung (`matches`) laesst ein
// Zweitgeraet fuer den kanonischen Mitglieder-Eintrag sprechen, und ein
// gesperrter Bootstrap (`allowBootstrap:false`) laesst eine leere Autoritaet
// fail-closed verwerfen, statt der absender-kontrollierten Liste zu glauben.
//
// Gegenprobe (rot ohne den Fix):
//  - In group-message-guard.ts die Funktion auf `return true` verkürzen →
//    Test 2/3/5/6/7/9/11/12 werden rot.
//  - Nur die Transport-Bindung entfernen (transportPeer-Vergleich streichen) →
//    Test 3 wird rot.
//  - `matches` fest auf exakte Gleichheit zwingen (Konto-Bindung ignorieren) →
//    der Mehrgeraet-Test 10 wird rot (Zweitgeraet verworfen).
//  - Den allowBootstrap-Riegel entfernen (`if (args.allowBootstrap === false)
//    return false;` streichen) → Test 12 wird rot (gesperrter Bootstrap wieder
//    faelschlich akzeptiert).
//
// Lauf:  npx tsx tests/group-message-guard.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const { isGroupMessageSenderAuthorized } = await import(
  "../src/app/lib/group-message-guard.ts"
);

const ME = "meDev";
const ALICE = "aliceDev";
const ALICE2 = "aliceDev2"; // Zweitgerät desselben Kontos wie ALICE
const BOB = "bobDev";
const MALLORY = "malloryDev";
const mem = (deviceId, role = "member") => ({ deviceId, displayName: deviceId, role });

// Spiegelt getPeerIdFromRoomId (app-helpers) — der Handler löst damit den
// verifizierten Peer aus der Pair-Room auf und übergibt ihn als transportPeer.
// Hier lokal nachgebildet, damit der Test ohne den schweren app-helpers-
// Import-Graph (i18n) läuft und trotzdem den vollen Spoofing-Fall zeigt.
const peerId = (room, myId) =>
  !myId || !room.includes(":") ? null : room.split(":").find((p) => p !== myId) ?? null;

// Stub für isSenderAccountBound (konto-gebundene Zuordnung): Geräte mit gleichem
// Konto-Kürzel gehören derselben Person; sonst exakte Gleichheit.
const ACCOUNT = { [ALICE]: "A", [ALICE2]: "A", [BOB]: "B", [MALLORY]: "M", [ME]: "ME" };
const accountBound = (a, b) => a === b || (!!ACCOUNT[a] && ACCOUNT[a] === ACCOUNT[b]);

// ── 1) Bekannte Gruppe, Absender IST Mitglied → akzeptiert ──────────────────
ok(
  "bekannte Gruppe: Mitglied darf schreiben",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: ALICE,
    priorMembers: [mem(ALICE), mem(ME)],
    broughtMembers: [mem(ALICE), mem(ME)],
  }) === true,
);

// ── 2) Bekannte Gruppe, Absender ENTFERNT → verworfen (Kern-Fix) ────────────
ok(
  "bekannte Gruppe: entferntes Mitglied wird verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [mem(ALICE), mem(ME)], // Mallory nicht (mehr) drin
    broughtMembers: [mem(MALLORY), mem(ALICE), mem(ME)], // Selbst-Auskunft ignoriert
  }) === false,
);

// ── 3) Spoofing: fremde deviceId behauptet, eigene Leitung → verworfen ──────
// Mallory schickt über SEINE Pair-Room, behauptet im Body aber Alices ID.
// Ohne Transport-Bindung stünde Alice im Spiegel → fälschlich akzeptiert.
ok(
  "Spoofing: behauptete fremde Mitglieds-ID wird an Transport-Peer entlarvt",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME), // echte Leitung = Mallory
    senderDeviceId: ALICE, // behauptet Alice
    priorMembers: [mem(ALICE), mem(ME)],
    broughtMembers: [mem(ALICE), mem(ME)],
  }) === false,
);

// ── 4) Bootstrap: unbekannte Gruppe, Absender in mitgelieferter Liste → ok ──
ok(
  "Bootstrap unbekannte Gruppe: Absender in mitgelieferter Liste wird akzeptiert",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: ALICE,
    priorMembers: [], // Gruppe unbekannt
    broughtMembers: [mem(ALICE, "owner"), mem(ME)],
  }) === true,
);

// ── 5) Bootstrap-Missbrauch: Absender NICHT in mitgelieferter Liste → nein ──
ok(
  "Bootstrap: Absender fehlt in eigener mitgelieferter Liste → verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [],
    broughtMembers: [mem(BOB), mem(ME)], // Mallory selbst fehlt
  }) === false,
);

// ── 6) Keine Pair-Room (kein Transport-Peer) → verworfen ────────────────────
ok(
  "kein Transport-Peer (Nicht-Pair-Room) → verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId("keine-pair-room", ME), // null
    senderDeviceId: ALICE,
    priorMembers: [mem(ALICE), mem(ME)],
    broughtMembers: [mem(ALICE), mem(ME)],
  }) === false,
);

// ── 7) Fehlender senderDeviceId → verworfen ─────────────────────────────────
ok(
  "fehlender senderDeviceId → verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: undefined,
    priorMembers: [mem(ALICE), mem(ME)],
    broughtMembers: [mem(ALICE), mem(ME)],
  }) === false,
);

// ── Konto-gebundene Zuordnung (matches = isSenderAccountBound-Stub) ─────────
// Mitglieder-Eintraege tragen die kanonische Geraete-ID; gesendet wird auch mal
// vom Zweitgeraet desselben Kontos.

// ── 8) kanonisches Mitglied darf schreiben ─────────────────────────────────
ok(
  "Konto-Bindung: kanonisches Mitglied darf schreiben",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: ALICE,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
  }) === true,
);

// ── 9) Ex-Mitglied (nicht in Autoritaet, kein Konto-Bezug) → verworfen ─────
ok(
  "Konto-Bindung: entferntes Mitglied wird verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    broughtMembers: [mem(MALLORY), mem(ALICE), mem(ME)], // Selbst-Auskunft ignoriert
    matches: accountBound,
  }) === false,
);

// ── 10) Zweitgeraet desselben Kontos spricht fuers kanonische Mitglied ─────
// Alice steht als ALICE im Spiegel, sendet aber von ihrem Zweitgerät ALICE2.
// Ohne Konto-Bindung (nur exakt) würde das legitime Zweitgerät verworfen.
ok(
  "Konto-Bindung: Zweitgerät desselben Kontos wird akzeptiert",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME), // echte Leitung = Zweitgerät
    senderDeviceId: ALICE2,
    priorMembers: [mem(ALICE, "admin"), mem(ME)], // nur kanonisches Gerät gelistet
    matches: accountBound,
  }) === true,
);

// ── 11) Fremdes Geraet ohne Konto-Bezug → verworfen ────────────────────────
ok(
  "Konto-Bindung: fremdes Gerät ohne Konto-Bezug wird verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
  }) === false,
);

// ── 12) Gesperrter Bootstrap (860b): leere Autoritaet → verworfen, auch mit
// mitgelieferter Liste. Der Riegel ist fuer jeden Aufrufer da, dessen
// Mitgliedschaft NUR aus einer eigenen autoritativen Quelle kommen darf — sonst
// schriebe ein entferntes Ex-Mitglied bei einem Empfaenger mit noch leerer
// Autoritaet dauerhaft weiter (die mitgelieferte Liste ist absender-kontrolliert).
ok(
  "fg-Bootstrap verboten: leere Autorität wird verworfen (allowBootstrap:false)",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME),
    senderDeviceId: ALICE2,
    priorMembers: [], // Gruppe (noch) unbekannt → keine Autorität
    broughtMembers: [mem(ALICE, "admin"), mem(ME)], // Selbst-Auskunft wird IGNORIERT
    matches: accountBound,
    allowBootstrap: false,
  }) === false,
);

// ── 13) Bekannte Gruppe: allowBootstrap:false aendert NICHTS, solange die
// Autoritaet gefuellt ist — der Riegel trifft nur den Leer-/Bootstrap-Fall,
// nicht den Normalbetrieb. Zweitgeraet kommt durch.
ok(
  "bekannte Gruppe: gefüllte Autorität trägt trotz allowBootstrap:false",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME),
    senderDeviceId: ALICE2,
    priorMembers: [mem(ALICE, "admin"), mem(ME)], // Gruppe bekannt → Autorität da
    broughtMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
    allowBootstrap: false,
  }) === true,
);

// ── 14) Normale Gruppe: Bootstrap bleibt erlaubt (allowBootstrap default/true).
// So laeuft der heutige Empfang: Gruppen lernen sich per Erst-Nachricht
// (loadGroupMembers ist server-blind, es gibt keinen anderen Lern-Pfad).
ok(
  "normale Gruppe: Bootstrap bleibt erlaubt (allowBootstrap:true)",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: ALICE,
    priorMembers: [], // Gruppe unbekannt
    broughtMembers: [mem(ALICE, "owner"), mem(ME)],
    allowBootstrap: true,
  }) === true,
);

console.log("");
console.log(failed === 0 ? "ALLE GRÜN" : `${failed} FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
