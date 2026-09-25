// Verwalter-Bestätigung beim Verknüpfen (Aufgabe 1353d) — das Empfangs-Gate.
//
// Die Bitte eines Kindes reist über den BLINDEN Inbox-Relay zum Verwalter: in
// `inbox:<id>` kann jeder schreiben, der Server prüft dort nichts und speichert
// nichts (**S2**). Was auf dem Verwalter-Gerät als „Kind möchte sich verknüpfen"
// erscheint, entscheidet darum allein `acceptIncomingChildLinkRequest` — und ein
// Knopf „Bestätigen" unter einer erfundenen Kennung wäre genau die Falle, die
// 1353d schließen soll.
//
// Geprüft wird fail-closed in beide Richtungen:
//   1. Echte, vom Kind unterschriebene Bitte an MICH        → angenommen.
//   2. Schlüssel passt nicht zur behaupteten Kind-Kennung   → verworfen.
//   3. Unterschrift von einem Fremden                       → verworfen.
//   4. Bitte an einen ANDEREN Verwalter (nur mitgehört)     → verworfen.
//   5. Bitte, sich selbst zum Verwalter zu machen           → verworfen.
//   6. Bitte älter als die Frist (24 h)                     → verworfen.
//   7. Pflichtfelder fehlen                                 → verworfen.
//   8. Dieselbe Bitte doppelt zugestellt (der Sender wiederholt absichtlich)
//      → EIN Eintrag, nicht zwei.
//   9. Die Absage des Verwalters trägt dieselbe Härte: echt → erkannt,
//      fremd unterschrieben / an ein anderes Kind gerichtet → verworfen.
//
// Und seit 1357 der Einmal-Teil aus dem gezeigten Code:
//  10. Ohne Einmal-Teil (Code aus der Zeit davor)           → verworfen.
//  11. Erfundener/nie ausgestellter Teil                    → verworfen.
//  12. Teil eines FRÜHEREN Öffnens                          → angenommen; ein
//      neu ausgestellter Teil macht die älteren bewusst nicht ungültig
//      (Begründung bei `issueChildLinkTicket`).
//  13. Verbrauchter Teil, jetzt von einem ANDEREN Kind      → verworfen.
//      Dasselbe Kind darf ihn wiederholen (das ist Fall 8).
//  14. Gefälschte Unterschrift auf einem ECHTEN Teil        → verworfen, UND der
//      Teil ist danach noch da: sonst verbrennt ein Fremder mit einem
//      abfotografierten Code den Platz des echten Kindes.
//  15. Der Code selbst: erzeugen → lesen ergibt wieder Kennung + Teil; ein Code
//      ohne Teil und eine bare Kennung ergeben nichts.
//  16. Abgetippt mit Feststelltaste → dieselbe Kennung, kanonisch geschrieben.
//      Beide Hälften sind Hex, die Schreibweise trägt keine Bedeutung; die
//      Bestands-Kennung `AC-…` wird GROSS kanonisiert, nicht klein.
//  17. Endgültige Server-Absagen räumen die wartende Bitte weg, vorübergehende
//      lassen sie liegen.
//  18. Jede endgültige Absage hat ihren eigenen Text — keine fällt in den
//      generischen „versuche es noch einmal". Und die zwei Zeitstempel-Codes
//      sind auseinandergehalten: Alter der Bitte vs. Uhr des Verwalters.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): in
// `acceptIncomingChildLinkRequest` die `isKeySelfCertifying`-Zeile entfernen
// → 2 wird rot; die `parentId !== myDeviceId`-Zeile entfernen → 4 wird rot.
//
// Für den Einmal-Teil (1357) gemessen, nicht geschätzt — jede Mutation einmal
// gefahren, heiler Stand dreimal grün:
//   * `claimChildLinkTicket`-Zeile entfernt → genau 11 und 13 rot. Das ist der
//     Einmal-/Nie-ausgestellt-Riegel, und nur er.
//   * Einmal-Teil aus `childLinkSignedData` herausgenommen → 8 Fälle rot,
//     darunter 10b, 12 und 14. Das ist die BINDUNG an die Unterschrift.
//   * `!ticket` aus dem Feld-Riegel herausgenommen → 0 rot. Absicht, kein Loch:
//     Fall 10 fällt schon an der Unterschrift, weil der leere Teil einen anderen
//     String ergibt als den unterschriebenen. Der Feld-Riegel ist der frühe,
//     ausgesprochene Ausstieg davor (**S10**) — dieser Prüflauf hält ihn nicht
//     fest, das tut die Absicht im Code.
//
// Und für die Schreibweise (1357j), ebenfalls jede Mutation einmal gefahren —
// die drei Teile des Fixes hängen NICHT aneinander, jeder wird einzeln rot:
//   * `withCanonicalStamp` entfernt  → 2 rot (ganz groß; Stempel ganz klein)
//   * `canonicalDeviceId` entfernt   → 2 rot (ganz groß; Bestands-`AC-…`)
//   * Einmal-Teil nicht kleingeschr. → 2 rot (ganz groß; nur der Teil groß)
//
// Und für die endgültigen Absagen (1357i), ebenfalls gemessen:
//   * `link_ticket_required` aus der Endgültig-Liste genommen → 1 rot (17)
//   * sein `case` aus `childLinkErrorMessage` genommen        → 1 rot (18)
//
// Läuft als:  npx tsx tests/child-link-request-gate.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
// `relayToInbox` (Absage-Weg) öffnet eine WebSocket — hier nur eine Attrappe,
// gemessen wird die PRÜFUNG, nicht das Senden.
globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };

const { subtle } = globalThis.crypto;
const enc = new TextEncoder();

/** Erzeugt eine selbst-zertifizierende Identität wie `src/app/auth/crypto.ts`. */
async function makeIdentity() {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", kp.publicKey);
  const raw = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  const hash = new Uint8Array(await subtle.digest("SHA-256", raw));
  const id = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return { id, jwk, priv: kp.privateKey };
}
async function sign(identity, data) {
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, identity.priv, enc.encode(data));
  return Buffer.from(sig).toString("base64");
}
const { acceptIncomingChildLinkRequest, loadIncomingChildLinkRequests, verifyChildLinkDecline } =
  await import("../src/app/lib/child-link-requests.ts");
const { issueChildLinkTicket } = await import("../src/app/lib/child-link-tickets.ts");

/**
 * Der unterschriebene String — hier BEWUSST ausgeschrieben statt aus
 * `childLinkSignedData` geholt. Nähme der Prüflauf denselben Helfer wie der
 * geprüfte Code, bewegten sich beide Seiten gemeinsam: Wer den Einmal-Teil aus
 * dem String wieder herausnimmt, bekäme einen grünen Lauf. So steht das
 * Wire-Format hier fest und eine Änderung daran wird rot.
 */
function signierterString(childId, parentId, timestamp, ticket) {
  return childId + "child_link" + parentId + timestamp + "." + ticket;
}

/**
 * Baut den Rahmen, den `child-link-pending.ts` über den Relay schickt.
 *
 * `ticket` per Vorgabe ein frisch ausgestellter Teil — dieser Prüflauf hat nur
 * EINEN localStorage, der ist also der des Verwalters, und Ausstellen heißt hier
 * „der Verwalter hat das Blatt geöffnet".
 */
async function bitte(child, parentId, {
  timestamp = new Date().toISOString(),
  signer = child,
  ticket = issueChildLinkTicket().ticket,
} = {}) {
  return {
    type: "child_link_request",
    parent_id: parentId,
    child_id: child.id,
    child_public_key_jwk: child.jwk,
    signature: await sign(signer, signierterString(child.id, parentId, timestamp, ticket)),
    timestamp,
    link_ticket: ticket,
  };
}

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const verwalter = await makeIdentity();
const kind = await makeIdentity();
const fremder = await makeIdentity();
const andererVerwalter = await makeIdentity();

// 1. Der Normalfall.
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id)),
  "1 echte Bitte des Kindes wird angenommen");
ok(loadIncomingChildLinkRequests().length === 1, "1 sie liegt danach genau einmal in der Inbox");

// 2. Der Kern des Gates: Ein Fremder gibt seinen EIGENEN Schlüssel bei und
//    unterschreibt auch damit — behauptet aber die Kennung des Kindes. Ohne die
//    Fingerabdruck-Prüfung ginge das glatt durch, denn die Unterschrift passt ja
//    zum mitgeschickten Schlüssel. Sie fällt nur auf, weil die Kennung DER
//    Fingerabdruck des Schlüssels ist.
const untergeschoben = await bitte(kind, verwalter.id, { signer: fremder });
untergeschoben.child_public_key_jwk = fremder.jwk;
ok(!await acceptIncomingChildLinkRequest(verwalter.id, untergeschoben),
  "2 fremder Schlüssel unter fremder Kennung → verworfen");

// 3. Ein Fremder unterschreibt im Namen des Kindes.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id, { signer: fremder })),
  "3 fremde Unterschrift → verworfen");

// 4. Mitgehört: die Bitte gilt einem anderen Verwalter.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, andererVerwalter.id)),
  "4 an einen anderen Verwalter gerichtet → verworfen");

// 5. Sich selbst zum Verwalter machen (spiegelt `self_link` am Server).
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(verwalter, verwalter.id)),
  "5 eigenes Konto als Kind → verworfen");

// 6. Älter als die Frist — der Server nähme sie ohnehin nicht mehr an, ein Knopf
//    dafür wäre einer ins Leere.
const alt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id, { timestamp: alt })),
  "6 abgelaufene Bitte → verworfen");

// 7. Halbe Rahmen.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, { type: "child_link_request", child_id: kind.id }),
  "7 Pflichtfelder fehlen → verworfen");
ok(!await acceptIncomingChildLinkRequest(verwalter.id, {}), "7 leerer Rahmen → verworfen");

// Nach allen Angriffen darf NUR die eine echte Bitte dastehen.
ok(loadIncomingChildLinkRequests().length === 1, "2-7 kein einziger Angriff hat einen Eintrag hinterlassen");

// 8. Der Sender wiederholt absichtlich, bis die Bitte ankommt — das darf die
//    Liste nicht vollschreiben.
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id)),
  "8 dieselbe Bitte noch einmal wird angenommen");
ok(loadIncomingChildLinkRequests().length === 1, "8 und liegt weiterhin genau einmal da");

// ── 1357: der Einmal-Teil ────────────────────────────────────────────────────

// 10. Ein Code aus der Zeit vor 1357 trägt gar keinen Teil. Er darf nicht mehr
//     durchkommen, sonst wäre der Teil eine Bitte statt einer Bedingung.
const ohneTeil = await bitte(kind, verwalter.id);
delete ohneTeil.link_ticket;
ok(!await acceptIncomingChildLinkRequest(verwalter.id, ohneTeil),
  "10 Bitte ohne Einmal-Teil → verworfen");

// 10b. Der Teil steckt IM unterschriebenen String, nicht als loses Feld daneben.
//      Ein Rahmen, der nach dem alten Muster (ohne Teil) unterschrieben wurde und
//      den echten Teil bloß danebenlegt, muss abprallen — sonst tauschte ihn der
//      blinde Relay unterwegs aus.
const teilFuerAlt = issueChildLinkTicket().ticket;
const tsAlt = new Date().toISOString();
ok(!await acceptIncomingChildLinkRequest(verwalter.id, {
    type: "child_link_request",
    parent_id: verwalter.id,
    child_id: kind.id,
    child_public_key_jwk: kind.jwk,
    signature: await sign(kind, kind.id + "child_link" + verwalter.id + tsAlt),
    timestamp: tsAlt,
    link_ticket: teilFuerAlt,
  }),
  "10b nach altem Muster unterschrieben, Teil nur danebengelegt → verworfen");

// 11. Ein Teil in richtiger Form, den dieses Gerät nie ausgestellt hat. Genau das
//     ist der Fremde, der die (öffentliche) Verwalter-Kennung kennt und es auf
//     gut Glück versucht.
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kind, verwalter.id, { ticket: "0123456789ab" })),
  "11 erfundener Einmal-Teil → verworfen");

// 12. Zwei Öffnungen hintereinander: der ältere Teil bleibt gültig. Sonst
//     verlöre ein Verwalter, der das Blatt fürs zweite Kind aufmacht, still die
//     noch unterwegs befindliche Bitte des ersten.
const teilErstesOeffnen = issueChildLinkTicket().ticket;
issueChildLinkTicket(); // zweites Öffnen
const kindZwei = await makeIdentity();
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kindZwei, verwalter.id, { ticket: teilErstesOeffnen })),
  "12 Teil aus einem früheren Öffnen trägt weiterhin");

// 13. Derselbe Teil, jetzt von einem ANDEREN Kind — der Fall „abfotografiert und
//     hinterhergeschickt". Genau eine Bitte pro Code.
const kindDrei = await makeIdentity();
ok(!await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kindDrei, verwalter.id, { ticket: teilErstesOeffnen })),
  "13 verbrauchter Teil bei einem anderen Kind → verworfen");

// 14. Reihenfolge: Unterschrift VOR Einlösen. Ein Fremder mit echtem Teil und
//     gefälschter Unterschrift darf ihn nicht verbrennen — sonst kommt das echte
//     Kind danach nicht mehr durch.
const teilFuerVier = issueChildLinkTicket().ticket;
const kindVier = await makeIdentity();
ok(!await acceptIncomingChildLinkRequest(verwalter.id,
    await bitte(kindVier, verwalter.id, { ticket: teilFuerVier, signer: fremder })),
  "14 echter Teil mit gefälschter Unterschrift → verworfen");
ok(await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kindVier, verwalter.id, { ticket: teilFuerVier })),
  "14 und der Teil ist danach noch da — das echte Kind kommt durch");

// 15. Der Code selbst: was der Verwalter zeigt, muss das Kind lesen können, und
//     ein Code ohne Einmal-Teil darf nichts ergeben. Ohne diese Runde bräche ein
//     abweichendes Trennzeichen zwischen Erzeugen und Lesen die App still —
//     beide Seiten liegen in `identity.ts` und niemand sonst schaut hin.
const { createChildLinkPayload, decodeChildLinkPayload } = await import("../src/app/auth/identity.ts");
const gezeigterTeil = issueChildLinkTicket().ticket;
const gezeigterCode = createChildLinkPayload({ deviceId: verwalter.id }, gezeigterTeil);
const gelesen = decodeChildLinkPayload(gezeigterCode);
ok(gelesen?.parentId === verwalter.id && gelesen?.ticket === gezeigterTeil,
  "15 gezeigter Code wird als Kennung + Einmal-Teil wieder gelesen");
ok(decodeChildLinkPayload(gezeigterCode.trim()) !== null && decodeChildLinkPayload(` ${gezeigterCode} `) !== null,
  "15 Leerzeichen ringsum (kopiert/getippt) stören nicht");
ok(decodeChildLinkPayload(`AG1k:${verwalter.id}`) === null,
  "15 Code aus der Zeit vor 1357 (ohne Einmal-Teil) → null");
ok(decodeChildLinkPayload(verwalter.id) === null,
  "15 bar getippte Kennung → null");
ok(decodeChildLinkPayload(`AG1k:${verwalter.id}.${gezeigterTeil}.${gezeigterTeil}`) === null,
  "15 zwei Trennzeichen → null");

// 16. Abgetippt mit Feststelltaste (1357j). Beide Hälften sind Hex — derselbe
//     Wert in Groß wie in Klein. Was herauskommt, muss die KANONISCHE Schreibweise
//     sein, nicht die getippte: die Kennung geht in den unterschriebenen String,
//     in den Verwalter-Anker und vor allem in den Raum `inbox:<parentId>`. Eine
//     groß stehengelassene Kennung landete in einem Raum, in dem niemand zuhört —
//     angenommen, abgeschickt, nie angekommen.
const gross = decodeChildLinkPayload(`AG1k:${verwalter.id}.${gezeigterTeil}`.toUpperCase());
ok(gross?.parentId === verwalter.id && gross?.ticket === gezeigterTeil,
  "16 ganz in Großbuchstaben getippt → kanonisch klein zurück");
const teilGross = decodeChildLinkPayload(`AG1k:${verwalter.id}.${gezeigterTeil.toUpperCase()}`);
ok(teilGross?.ticket === gezeigterTeil, "16 nur der Einmal-Teil groß → kanonisch klein zurück");
// Und die Bestands-Kennung `AC-…` geht den anderen Weg: ihr Kanon ist GROSS
// (der frühere `deriveAregoId` schrieb `.toUpperCase()`), also nicht pauschal
// kleinschreiben.
const bestand = decodeChildLinkPayload(`AG1k:ac-ef68-41c2-20fe-97f3-a8b6-f98f.${gezeigterTeil}`);
ok(bestand?.parentId === "AC-EF68-41C2-20FE-97F3-A8B6-F98F",
  "16 Bestands-Kennung klein getippt → kanonisch GROSS zurück");
const kleinerStempel = decodeChildLinkPayload(`ag1k:${verwalter.id}.${gezeigterTeil}`);
ok(kleinerStempel?.parentId === verwalter.id, "16 Stempel ganz klein getippt → erkannt");
// Gegenprobe, dass 16 wirklich etwas misst: eine groß getippte Kennung ist ein
// ANDERER String als die kanonische — ohne die Umschreibung liefe sie ins Leere.
ok(verwalter.id.toUpperCase() !== verwalter.id, "16 groß und klein sind wirklich verschiedene Strings");

// 17. Eine endgültige Absage des Servers räumt die Bitte weg (1357i). Sonst steht
//     beim Verwalter bis zu 24 h ein Knopf, der jedes Mal scheitert (**P14**) —
//     genau der Fall, den `link_ticket_required` im Übergangs-Fenster von 1357
//     erzeugt: Eine Bitte von VOR dem Umbau trägt keinen Einmal-Teil und bekommt
//     auch keinen mehr, denn unterschrieben hat das Kind einmal, beim Scannen.
const { confirmChildLinkRequest } = await import("../src/app/lib/child-link-requests.ts");
const { childLinkErrorMessage } = await import("../src/app/lib/child-link-error.ts");

/** Stellt EINE wartende Bitte her und lässt den Server sie mit `code` abweisen. */
async function absageVomServer(code, status) {
  const kindX = await makeIdentity();
  await acceptIncomingChildLinkRequest(verwalter.id, await bitte(kindX, verwalter.id));
  globalThis.fetch = async () => ({
    ok: false, status, json: async () => ({ error: code }),
  });
  const res = await confirmChildLinkRequest(
    { deviceId: verwalter.id, publicKeyJwk: verwalter.jwk, privateKeyJwk: verwalterPriv, keyType: "jwk" },
    loadIncomingChildLinkRequests().find((e) => e.childId === kindX.id),
  );
  const nochDa = loadIncomingChildLinkRequests().some((e) => e.childId === kindX.id);
  return { res, nochDa };
}

const verwalterPriv = await subtle.exportKey("jwk", verwalter.priv);
// 1406: `account_deleted` — das Kind hat sein Konto gelöscht, die Kennung kommt
// nie zurück.
for (const code of ["link_ticket_required", "link_request_spent", "timestamp_expired", "child_is_adult", "account_deleted"]) {
  const { res, nochDa } = await absageVomServer(code, 400);
  ok(res.errorCode === code && !nochDa, `17 ${code} → endgültig, Bitte weggeräumt`);
}
// Und die Gegenprobe: was NICHT endgültig ist, bleibt liegen und darf erneut.
const { nochDa: netzNochDa } = await absageVomServer("", 503);
ok(netzNochDa, "17 vorübergehende Absage → Bitte bleibt liegen");
// Und die falsch gehende Uhr des VERWALTERS ist ebenfalls nicht endgültig: nach
// dem Stellen der Uhr trägt dieselbe Bestätigung, also darf die Bitte nicht weg.
const { nochDa: uhrNochDa } = await absageVomServer("guardian_timestamp_expired", 400);
ok(uhrNochDa, "17 falsch gehende Uhr des Verwalters → Bitte bleibt liegen");

// 18. Und der Grund steht auch dran: `link_ticket_required` darf nicht in den
//     generischen Satz „Bitte versuche es noch einmal" fallen — der schickt den
//     Verwalter auf einen zweiten Anlauf, den es nicht gibt.
const uebersetzt = (k) => k;
ok(childLinkErrorMessage(uebersetzt, 400, "link_ticket_required") === "qrScreen.childLinkErrTicketRequired",
  "18 link_ticket_required bekommt seinen eigenen Text");
ok(childLinkErrorMessage(uebersetzt, 410, "account_deleted") === "qrScreen.childLinkErrAccountDeleted",
  "18 account_deleted bekommt seinen eigenen Text (1406)");
ok(childLinkErrorMessage(uebersetzt, 400, "irgendwas_neues") === "qrScreen.childLinkErrGeneric",
  "18 ein unbekannter Code fällt weiterhin auf den generischen Satz");
// 1357p: Die beiden Zeitstempel-Codes sehen sich ähnlich und meinen Verschiedenes
// — `timestamp_expired` das Alter der Bitte, `guardian_timestamp_expired` die Uhr
// DIESES Geräts. Ein gemeinsamer Text schickte den Verwalter mit falscher Uhr im
// Kreis (neuer Code, gleiche Uhr, gleiche Meldung).
ok(childLinkErrorMessage(uebersetzt, 400, "timestamp_expired") === "qrScreen.childLinkErrTimestamp",
  "18 timestamp_expired bleibt beim Text über das Alter der Bitte");
ok(childLinkErrorMessage(uebersetzt, 400, "guardian_timestamp_expired") === "qrScreen.childLinkErrGuardianClock",
  "18 guardian_timestamp_expired bekommt den Text über die Uhr");

// 9. Die Absage zurück ans Kind — gleiche Härte, sonst könnte jeder dem
//    wartenden Kind ein „abgelehnt" unterschieben.
async function absage(guardian, childId, { signer = guardian, timestamp = new Date().toISOString() } = {}) {
  return {
    type: "child_link_declined",
    parent_id: guardian.id,
    child_id: childId,
    guardian_public_key_jwk: guardian.jwk,
    signature: await sign(signer, guardian.id + "child_link_declined" + childId + timestamp),
    timestamp,
  };
}
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, kind.id)) === verwalter.id,
  "9 echte Absage des Verwalters wird erkannt");
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, kind.id, { signer: fremder })) === null,
  "9 fremd unterschriebene Absage → verworfen");
ok(await verifyChildLinkDecline(kind.id, await absage(verwalter, fremder.id)) === null,
  "9 Absage an ein anderes Kind → verworfen");

console.log(failed === 0 ? `\nOK: alle Prüfungen bestanden` : `\nROT: ${failed} gefallen`);
process.exit(failed === 0 ? 0 : 1);
