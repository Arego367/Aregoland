// Aufgabe 860 — Absender-Mitgliedschaft im Gruppen-Empfang.
//
// Vorbestehender Befund aller Gruppen-Chats (`group-` wie `fg-`): Der
// group_msg-/group_file-Empfang (`onGroupMessage`, use-p2p-handlers.ts) legte
// eingehende Pakete UNGEPRÜFT im lokalen Gruppen-Verlauf ab — er sah nur die
// mitgeführte groupId. Ein aus der Gruppe/Familie ENTFERNTES Mitglied konnte
// darum weiter in den Verlauf aller anderen schreiben, solange seine
// 1:1-Pair-Leitungen standen. (Der group_event-Pfad prüft Rechte, der
// group_msg-Pfad prüfte nichts.)
//
// Fix: `isGroupMessageSenderAuthorized` (group-message-guard.ts) gated den
// Empfang mit zwei Riegeln — Transport-Bindung (senderDeviceId == verifizierter
// Pair-Room-Peer, exakt) UND Mitgliedschaft gegen die AUTORITATIVE Liste
// (bekannte Gruppe) bzw. die mitgelieferte Liste (Bootstrap unbekannter
// Gruppen). Der Aufrufer wählt Autorität + Zuordnung je Sorte: normale Gruppe →
// loadGroupMembers + exakte Geräte-Gleichheit; Familien-Gruppe →
// getFamilyGroup().members + konto-gebundene Zuordnung (isSenderAccountBound),
// damit ein Zweitgerät für den kanonischen Mitglieder-Eintrag sprechen darf.
//
// Gegenprobe (rot ohne den Fix):
//  - In group-message-guard.ts die Funktion auf `return true` verkürzen →
//    Test 2/3/5/6/7/9/11/12 werden rot.
//  - Nur die Transport-Bindung entfernen (transportPeer-Vergleich streichen) →
//    Test 3 wird rot.
//  - `matches` fest auf exakte Gleichheit zwingen (Konto-Bindung ignorieren) →
//    der fg-Mehrgerät-Test 10 wird rot (Zweitgerät verworfen).
//  - Den allowBootstrap-Riegel entfernen (`if (args.allowBootstrap === false)
//    return false;` streichen) → Test 12 wird rot (fg-Bootstrap wieder
//    fälschlich akzeptiert — die 860b-Härtung).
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

// Stub für isSenderAccountBound (Familien-Zuordnung): Geräte mit gleichem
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

// ── Familien-Gruppen (fg-): Autorität = getFamilyGroup().members, Zuordnung ──
// konto-gebunden (matches = isSenderAccountBound-Stub). Mitglieder-Einträge
// tragen die kanonische Geräte-ID; gesendet wird auch mal vom Zweitgerät.

// ── 8) fg: kanonisches Mitglied darf schreiben ──────────────────────────────
ok(
  "fg-Gruppe: kanonisches Mitglied darf schreiben",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE}`, ME),
    senderDeviceId: ALICE,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
  }) === true,
);

// ── 9) fg: Ex-Mitglied (nicht in Autorität, kein Konto-Bezug) → verworfen ───
ok(
  "fg-Gruppe: entferntes Familien-Mitglied wird verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    broughtMembers: [mem(MALLORY), mem(ALICE), mem(ME)], // Selbst-Auskunft ignoriert
    matches: accountBound,
  }) === false,
);

// ── 10) fg: Zweitgerät desselben Kontos spricht fürs kanonische Mitglied ────
// Alice steht als ALICE im Spiegel, sendet aber von ihrem Zweitgerät ALICE2.
// Ohne Konto-Bindung (nur exakt) würde das legitime Zweitgerät verworfen.
ok(
  "fg-Gruppe: Zweitgerät desselben Kontos wird akzeptiert (Konto-Bindung)",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME), // echte Leitung = Zweitgerät
    senderDeviceId: ALICE2,
    priorMembers: [mem(ALICE, "admin"), mem(ME)], // nur kanonisches Gerät gelistet
    matches: accountBound,
  }) === true,
);

// ── 11) fg: Fremdes Zweitgerät ohne Konto-Bezug → verworfen ─────────────────
ok(
  "fg-Gruppe: fremdes Gerät ohne Konto-Bezug wird verworfen",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${MALLORY}`, ME),
    senderDeviceId: MALLORY,
    priorMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
  }) === false,
);

// ── 12) fg-Bootstrap VERBOTEN (860b): leere fg-Autorität → verworfen, auch mit
// mitgelieferter Liste. fg-Mitgliedschaft kommt NUR aus getFamilyGroup (Pfad
// onFamilyGroup), nie aus der Chat-Nachricht — sonst schriebe ein entferntes
// Ex-Mitglied bei einem Empfänger ohne gefüllte fg-Autorität dauerhaft weiter.
// Der Aufrufer (use-p2p-handlers) setzt für fg- `allowBootstrap:false`.
ok(
  "fg-Bootstrap verboten: leere Autorität wird verworfen (allowBootstrap:false)",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME),
    senderDeviceId: ALICE2,
    priorMembers: [], // Familie (noch) unbekannt → keine Autorität
    broughtMembers: [mem(ALICE, "admin"), mem(ME)], // Selbst-Auskunft wird IGNORIERT
    matches: accountBound,
    allowBootstrap: false,
  }) === false,
);

// ── 13) fg bekannt: allowBootstrap:false ändert NICHTS, solange die Autorität
// (getFamilyGroup) gefüllt ist — der Riegel trifft nur den Leer-/Bootstrap-Fall,
// nicht den Normalbetrieb einer bekannten Familie. Zweitgerät kommt durch.
ok(
  "fg bekannt: gefüllte Autorität trägt trotz allowBootstrap:false",
  isGroupMessageSenderAuthorized({
    transportPeer: peerId(`${ME}:${ALICE2}`, ME),
    senderDeviceId: ALICE2,
    priorMembers: [mem(ALICE, "admin"), mem(ME)], // Familie bekannt → Autorität da
    broughtMembers: [mem(ALICE, "admin"), mem(ME)],
    matches: accountBound,
    allowBootstrap: false,
  }) === true,
);

// ── 14) Normale Gruppe: Bootstrap bleibt erlaubt (allowBootstrap default/true) —
// die 860b-Härtung gilt NUR für fg-, normale Gruppen lernen sich weiter per
// Erst-Nachricht (loadGroupMembers ist server-blind, kein anderer Lern-Pfad).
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
