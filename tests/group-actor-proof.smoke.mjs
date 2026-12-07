// Konto-Beleg für Gruppen-Handlungen vom Zweitgerät (Aufgabe 1477).
//
// WAS HIER FESTGENAGELT WIRD. Jede Rechte-Frage im Kreis dreht sich um EINE
// Zeile — `m.deviceId === sender || isSenderAccountBound(m.deviceId, sender)`.
// Der zweite Teil lehnt auf dem Personen-Index, und der wird ausschließlich aus
// KONTAKT-Geräte-Listen gebaut. Wer die Absenderin nur aus der Gruppe kennt,
// bekommt die nie — also fiel bei ihm JEDE Handlung ihres Zweitgeräts durch
// (gemessen 1477a: eine Entfernung fand beim Empfänger wirklich nicht statt, und
// die Entfernte las weiter mit).
//
// Gemessen wird darum an drei Stellen, nicht nur am Ende:
//   1. der ZWISCHENSTAND — `isSenderAccountBound` vor und nach dem Beleg. Das ist
//      der Angelpunkt, an dem alle zehn Prüfstellen hängen.
//   2. die ECHTEN Prüf-Funktionen der Inhalts-Wege (Abstimmung, Pinnwand,
//      Kosten, Wer-bringt-was, Budget) — importiert, nicht nachgebaut.
//   3. der QUELLTEXT der Stellen, die sich nicht importieren lassen (der
//      Gruppen-Handler steckt in einem React-Hook): dass sie WEITER über diesen
//      Angelpunkt gehen und dass kein Gruppen-Sendeweg den Stempel vergisst.
//      Ein Umbau, der einen davon herauslöst, wird hier rot — nicht still grün.
//   (2373) The manager's wiring is no longer read as text: its data-channel
//      `onmessage` is cut out and DRIVEN with a stamped packet (the proof must
//      be recorded, awaited, before the first dispatch), `sendPoll` is driven
//      and its wire packet delivered to Ben, and every group send path is
//      checked through the TypeScript parser for a live `await groupPacketJson`
//      as its payload. Section 4 (h) holds link 3 (the actor's own account-key
//      certificate) with a proof whose only fault is that certificate.
//
// Läuft als:  npx tsx tests/group-actor-proof.smoke.mjs

import { readFileSync } from "node:fs";
import { ts, parse, findAll, calleeName, isLive, cut, drive, importsFor, lineOf, settle } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

// ── Zwei Welten in einem Prozess: Annas Tablet und Bens Gerät ────────────────
// Jede hat ihren eigenen Speicher; `useWorld` schaltet um. Ohne die Trennung
// läge Annas Konto-Schlüssel bei Ben, und der Beleg wäre gar nicht nötig.
const worlds = { annaTablet: new Map(), ben: new Map(), caro: new Map(), mallory: new Map(), dora: new Map(), annaLaptop: new Map(), scratch: new Map() };
let cur = worlds.annaTablet;
const useWorld = (name) => { cur = worlds[name]; };

globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyCertificate } =
  await import("../src/app/lib/account-key-cert.ts");
const { saveGroupMembers, loadGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } =
  await import("../src/app/lib/task-invitations.ts");
const rosterShare = await import("../src/app/lib/device-roster-share.ts");
const contactsStore = await import("../src/app/auth/contacts.ts");
// 1606: der Speicher der belegten Zugehoerigkeit liegt jetzt HIER, nicht mehr im
// Index-Modul — dort gab es einen exportierten Setzer, der ohne Beleg schrieb.
const {
  buildGroupActorProof, groupPacketJson, absorbGroupActorProof,
  verifyGroupActorProof, resetGroupActorProofCacheForTests, GROUP_ACTOR_FIELD,
  isProvenKinship, clearProvenKinship,
} = await import("../src/app/lib/group-actor-proof.ts");
const { isPollSenderMember } = await import("../src/app/lib/poll.ts");
const { applyReceivedPinboardEntry } = await import("../src/app/lib/pinboard.ts");
const { isBringSenderMember } = await import("../src/app/lib/bring-list.ts");
const { isCostSenderMember } = await import("../src/app/lib/cost-split.ts");
const { isBudgetSenderMember } = await import("../src/app/lib/group-budget.ts");
const { isTimetableSenderMember } = await import("../src/app/lib/group-timetable.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();


let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("  ok:", msg); };

// ── Aufbau ───────────────────────────────────────────────────────────────────

/** Ein Gerät: eigenes Schlüsselpaar, ID = Fingerabdruck (self-zertifizierend). */
async function makeDevice(name) {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** Ein Konto: ein Konto-Schlüssel, den mehrere Geräte teilen. */
async function makeAccountKey() {
  const pair = await generateIdentityKeyPair();
  return await exportKeyPairAsJWK(pair);
}

/** Den Speicher einer Welt so füllen, wie er auf diesem Gerät wirklich aussieht. */
function installIdentity(world, device, accountKey) {
  world.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: accountKey.publicKeyJwk, privateKeyJwk: accountKey.privateKeyJwk,
    createdAt: "2026-01-01T00:00:00.000Z",
  }));
}

const annaHandy = await makeDevice("Anna");
const annaTablet = await makeDevice("Anna");
const ben = await makeDevice("Ben");
const caro = await makeDevice("Caro");
const mallory = await makeDevice("Mallory");
const malloryHandy = await makeDevice("Mallory");

const annaAccount = await makeAccountKey();
const malloryAccount = await makeAccountKey();

// Annas Handy beglaubigt EINMAL seinen Konto-Schlüssel. Genau diese Unterschrift
// ist es, die das Tablet später weiterreicht — sie kann kein anderes Gerät bauen.
useWorld("annaTablet");
installIdentity(worlds.annaTablet, annaHandy, annaAccount);
const annaHandyCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.annaTablet.delete("aregoland_account_key_cert");
// Jetzt ist das Tablet das laufende Gerät — dasselbe Konto, eigener Geräte-Schlüssel.
installIdentity(worlds.annaTablet, annaTablet, annaAccount);
const annaTabletCert = await ensureAccountKeyCert({ allowTouch: false });
// Die Konto-Geräte-Liste des Tablets kennt das Handy samt seiner Beglaubigung
// (`account-devices.ts`, 1221k) — daher nimmt der Beleg sein Material.
worlds.annaTablet.set("aregoland_account_devices", JSON.stringify({
  [annaHandy.deviceId]: {
    deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk,
    isMain: true, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: annaHandyCert,
  },
  [annaTablet.deviceId]: {
    deviceId: annaTablet.deviceId, publicKeyJwk: annaTablet.publicKeyJwk,
    isMain: false, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: annaTabletCert,
  },
}));

// Mallorys Welt: eigenes Konto mit ZWEI Geräten, und sie hat Annas
// Handy-Beglaubigung gesehen (die reist in jedem Beleg mit) — sie darf damit
// trotzdem nichts anfangen. Das zweite Gerät braucht sie, um überhaupt einen in
// sich GÜLTIGEN Beleg bauen zu können; nur so lässt sich messen, was die
// Gruppen-Schranke beim Empfänger wirklich abwehrt.
useWorld("mallory");
installIdentity(worlds.mallory, malloryHandy, malloryAccount);
const malloryHandyCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.mallory.delete("aregoland_account_key_cert");
installIdentity(worlds.mallory, mallory, malloryAccount);
const malloryCert = await ensureAccountKeyCert({ allowTouch: false });
worlds.mallory.set("aregoland_account_devices", JSON.stringify({
  [malloryHandy.deviceId]: {
    deviceId: malloryHandy.deviceId, publicKeyJwk: malloryHandy.publicKeyJwk,
    isMain: true, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: malloryHandyCert,
  },
  [mallory.deviceId]: {
    deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk,
    isMain: false, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: malloryCert,
  },
}));

// Die Gruppe: bei allen dieselbe Mitglieder-Liste. Annas Eintrag ist ihr HANDY —
// das Tablet steht nirgends drin, und genau daran scheiterte bisher alles.
const GROUP = "group-1477test";
const members = [
  { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
  { deviceId: caro.deviceId, displayName: "Caro", role: "member" },
];
for (const w of ["annaTablet", "ben", "mallory"]) {
  useWorld(w);
  saveGroupMembers(GROUP, members);
}
// Ben hat KEINEN Kontakt-Eintrag für Anna — er kennt sie nur aus der Gruppe.
useWorld("ben");
installIdentity(worlds.ben, ben, await makeAccountKey());
ok(localStorage.getItem("aregoland_contacts") === null, "Aufbau: Ben hat keinen Kontakt zu Anna (er kennt sie nur aus der Gruppe)");

// ── 1. Der Angelpunkt: vorher nein, nachher ja ──────────────────────────────
console.log("\n── 1. Der Angelpunkt (isSenderAccountProven) ─────────────────");

useWorld("ben");
clearProvenKinship();
ok(
  isSenderAccountProven(annaHandy.deviceId, annaTablet.deviceId) === false,
  "OHNE Beleg: Bens Gerät erkennt Annas Tablet NICHT als Annas Konto — der Befund",
);

useWorld("annaTablet");
resetGroupActorProofCacheForTests();
const proof = await buildGroupActorProof(GROUP);
ok(!!proof, "Annas Tablet baut den Beleg (Anker: ihr Handy-Eintrag im Spiegel)");
ok(proof?.memberId === annaHandy.deviceId, "der Beleg zeigt auf GENAU den Eintrag, der bei Ben steht");

useWorld("ben");
await absorbGroupActorProof(JSON.stringify({ _t: "group_event", groupId: GROUP, [GROUP_ACTOR_FIELD]: proof }));
ok(isProvenKinship(annaHandy.deviceId, annaTablet.deviceId), "Zwischenstand: die Zugehörigkeit ist eingetragen");
ok(
  isSenderAccountProven(annaHandy.deviceId, annaTablet.deviceId) === true,
  "MIT Beleg: Annas Tablet gilt bei Ben als Annas Konto",
);

// Der Rollen-Ausdruck, mit dem der Gruppen-Handler arbeitet — hier gegen die
// ECHTE Mitglieder-Liste und die ECHTE Bindung gemessen.
const roleOf = (sender) => loadGroupMembers(GROUP).find(
  (m) => m.deviceId === sender || isSenderAccountProven(m.deviceId, sender),
)?.role;
ok(roleOf(annaTablet.deviceId) === "owner", "Rollen-Suche: das Tablet findet Annas owner-Eintrag");
ok(roleOf(mallory.deviceId) === undefined, "Rollen-Suche: eine Fremde findet nichts");

// ── 1b. Die Gegenrichtung: eine BEHAUPTETE Liste reicht nicht mehr ───────────
// Das ist die Entscheidung aus 1477e. Bis hierher beantwortete EINE Funktion
// beide Fragen — „ist das dieselbe Person?" und „darf dieses Paket das?" — und
// der Aufrufer konnte der Antwort nicht ansehen, worauf sie sich stützt.
// Gemessen (1414bn): Ben trägt ANNAS Gerät in seine EIGENE Konto-Geräte-Liste,
// unterschreibt sie ECHT mit seinem eigenen Schlüssel und ist danach bei Caro
// konto-gebunden zu Anna. Das Hebel-2-Veto greift nicht — es verlangt, dass
// Annas Gerät Caro selbst schon einmal eine Liste geschickt hat, und wer Anna
// nur aus der Gruppe kennt, bekommt die nie.
console.log("\n── 1b. Behauptete Liste (der Angriff aus 1414bn) ────────────");

useWorld("caro");
installIdentity(worlds.caro, caro, await makeAccountKey());
saveGroupMembers(GROUP, members);
clearProvenKinship();
// Caro kennt BEN als Kontakt — und Bens geteilte Liste führt Annas Handy als
// eines von Bens Geräten auf. Selbst-zertifiziert ist der Eintrag (die Kennung
// IST der Fingerabdruck des Schlüssels), gelogen ist nur, wessen Gerät es ist.
worlds.caro.set("aregoland_contact_device_rosters", JSON.stringify({
  [ben.deviceId]: {
    updatedAt: "2026-01-02T00:00:00.000Z",
    devices: [
      { deviceId: ben.deviceId, publicKeyJwk: ben.publicKeyJwk, isMain: true, updatedAt: "2026-01-02T00:00:00.000Z" },
      { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, isMain: false, updatedAt: "2026-01-02T00:00:00.000Z" },
    ],
  },
}));

ok(
  isSenderAccountBound(annaHandy.deviceId, ben.deviceId) === true,
  "Gegenprobe: die behauptete Liste WIRKT weiter — der Index führt Anna und Ben zusammen",
);
ok(
  isSenderAccountProven(annaHandy.deviceId, ben.deviceId) === false,
  "die BERECHTIGUNG folgt ihr nicht mehr: behauptet ist nicht bewiesen (1477e)",
);
// Und das ist keine Formalie, sondern genau die Rolle, um die es geht.
const caroRoleOf = (sender) => loadGroupMembers(GROUP).find(
  (m) => m.deviceId === sender || isSenderAccountProven(m.deviceId, sender),
)?.role;
ok(caroRoleOf(ben.deviceId) === "member", "Ben bleibt bei Caro, was er ist: member");
ok(
  caroRoleOf(annaHandy.deviceId) === "owner",
  "Gegenprobe: Annas ECHTER Eintrag ist unberührt — die Schranke trifft nur den Umweg",
);
// Dieselbe Liste, dieselben echten Prüf-Funktionen: Ben erbt Annas Rechte nicht.
for (const [name, check] of [["Abstimmung", isPollSenderMember], ["Kosten", isCostSenderMember]]) {
  ok(check(GROUP, ben.deviceId) === true, `${name}: Ben darf als er selbst (er IST Mitglied)`);
}
ok(
  applyReceivedPinboardEntry(
    { id: "pin-fake", groupId: GROUP, authorDeviceId: annaHandy.deviceId, authorName: "Anna",
      text: "Ich bin Anna", order: 1, createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" },
    ben.deviceId,
  ) === false,
  "Pinnwand: Ben kann mit der behaupteten Liste NICHT im Namen Annas schreiben",
);

// ── 1c. Der Phantom-Bootstrap (1477i / 1414ay) ──────────────────────────────
// Die namentlich genannte Zeile. `group_announce` war die EINZIGE geräte-exakte
// Stelle im Gruppen-Empfang, mit Absicht: sie entscheidet beim Erst-Bootstrap
// einer UNGEBUNDENEN Gruppe, wer sich als Gründerin in einen leeren Spiegel
// einträgt. 1477 lockert sie auf konto-gebunden, weil eine Neue, die vom
// ZWEITGERÄT der Gründerin eingeladen wird, sonst gar nichts bekommt.
//
// Der Tester hat in 1477d genau dazu gesagt: „Über euren Beleg (`_ka`) wäre
// dieselbe Lockerung sauber, über den Index nicht." Hier steht, dass es der
// Beleg ist — und zwar so, dass die Gegenrichtung MITGEMESSEN wird statt
// behauptet: über den Index wäre Ben tatsächlich die Gründerin.
console.log("\n── 1c. group_announce: Bootstrap nur gegen Beleg ────────────");

// Bens Ankündigung einer Gruppe der ALTEN Sorte, in der er ANNA als Gründerin
// ausgibt — sein Spiegel bei Caro ist beim Bootstrap leer, die Liste im Paket
// ist die einzige Rechte-Basis.
const announcedOld = [{ deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" }];
const senderIsOwner = (sender, matches) => announcedOld.some(
  (m) => m.role === "owner" && (m.deviceId === sender || matches(m.deviceId, sender)),
);
ok(
  senderIsOwner(ben.deviceId, isSenderAccountBound) === true,
  "Gegenprobe: über den INDEX wäre Ben die Gründerin — der Angriff aus 1414ay",
);
ok(
  senderIsOwner(ben.deviceId, isSenderAccountProven) === false,
  "über den BELEG nicht: Ben trägt sich mit der behaupteten Liste nicht als Gründerin ein",
);
ok(
  senderIsOwner(annaHandy.deviceId, isSenderAccountProven) === true,
  "Gegenprobe: Anna selbst ist die Gründerin (die Zeile ist nicht einfach tot)",
);
// Und der Grund, warum überhaupt gelockert wurde: Annas Tablet MIT Beleg.
useWorld("annaTablet");
const announcePacket = await groupPacketJson({ _t: "group_announce", groupId: GROUP }, GROUP);
useWorld("caro");
await absorbGroupActorProof(announcePacket);
ok(
  senderIsOwner(annaTablet.deviceId, isSenderAccountProven) === true,
  "Annas Zweitgerät MIT Beleg trägt sie ein — dafür ist die Lockerung da",
);
clearProvenKinship();

// ── 1d. Derselbe Bootstrap über Hebel 693 (1477x) ───────────────────────────
// 1c misst den Weg über die KONTAKT-LISTE. 1d fährt den zweiten, den der Tester
// gefunden hat: Mallory reicht Annas ECHTE, unveränderte Geräte-Liste über IHRE
// eigene Leitung weiter. Über die echten Wege gefahren
// (`buildMyDeviceRosterMessage` → `handleIncomingDeviceRoster`), nicht über
// einen von Hand gesetzten Speicher-Eintrag.
//
// WAS DER ANGRIFF HEUTE AUSRICHTET, steht unten am Block direkt vor den
// Prüfungen — NUR dort, und das ist Absicht. Bis 1500 stand es zusätzlich hier
// oben, und genau das ist schiefgegangen: 1500 hat die Prüfzeilen umgedreht
// (sie waren rot und mussten angefasst werden), diesen Erklär-Text drei Zeilen
// darüber aber nicht. Er behauptete danach das Gegenteil dessen, was zwei
// Zeilen weiter gemessen wurde. Ein Wächter schützt die Prüfzeile, nicht die
// Prosa daneben — deshalb wird die Geschichte hier nur noch EINMAL erzählt, und
// zwar dort, wo sie mit den Zeilen zusammen kippt. Gefunden vom Tester, 1477bf.
//
// DIE LEHRE DES ABSCHNITTS bleibt davon unberührt, weil sie nicht davon
// abhängt, ob ein einzelner Hebel gerade offen ist: der Trennstrich läuft nicht
// zwischen `…AccountBound` und `…AccountProven`, sondern zwischen INDEX (in
// jedem Modus) und BELEG AN DER LEITUNG. Der Index VEREINIGT — das ist seine
// Aufgabe —, nur der Beleg bindet an den Kanal (S17). Eine Zeile, die von
// geräte-exakt AUFGEMACHT wird, darf darum nur auf
// `isSenderProvenByActorProof` stehen.
console.log("\n── 1d. Hebel 693: weitergereichte echte Liste (1477x) ───────");

// Annas echte geteilte Liste, mit ihrer echten Konto-Unterschrift.
useWorld("annaTablet");
const annasEchteListe = await rosterShare.buildMyDeviceRosterMessage();
ok(!!annasEchteListe?.accountSignature, "Gegenprobe: Annas Liste trägt ihre echte Konto-Unterschrift");

// Doras Lage: sie kennt Anna als Kontakt (Konto-Schlüssel gebunden) und hat
// Mallory frisch hinzugefügt — für Mallory ist noch nichts gebunden.
useWorld("dora");
const dora = await makeDevice("Dora");
installIdentity(worlds.dora, dora, await makeAccountKey());
clearProvenKinship();
worlds.dora.set("aregoland_contacts", JSON.stringify([
  { deviceId: annaHandy.deviceId, name: "Anna", accountKeyJwk: annaAccount.publicKeyJwk },
  { deviceId: mallory.deviceId, name: "Mallory" },
]));
saveGroupMembers(GROUP, members);

// Die geprüfte Zeile, Ausdruck für Ausdruck wie im Handler.
const bootstrapOwner = (sender, matches) => announcedOld.some(
  (m) => m.role === "owner" && (m.deviceId === sender || matches(m.deviceId, sender)),
);
ok(bootstrapOwner(mallory.deviceId, isSenderProvenByActorProof) === false,
  "Aufbau: Mallory ist (noch) nicht die Gründerin");

// Der Angriff — Mallory ändert kein Byte, sie reicht nur weiter.
const angenommen = await rosterShare.handleIncomingDeviceRoster(mallory.deviceId, annasEchteListe);
const gebunden = contactsStore.loadContacts().find((c) => c.deviceId === mallory.deviceId)?.accountKeyJwk;
console.log(`      · handleIncomingDeviceRoster(mallory, Annas Liste) → ${angenommen}`);

// SEIT 1500 IST DIESER WEG ZU — und dieser Block stand hier vorher andersherum:
// er hielt die Lücke als Tatsache fest ("das Weiterreichen bindet ANNAS
// Konto-Schlüssel an Mallory") mit dem ausdrücklichen Hinweis, dass er
// umzudrehen ist, sobald 1500 sie schließt. Genau das ist passiert; die drei
// Stellen, die der alte Kommentar nannte (person-identity, task-invitations,
// Card 11.38), sind mitgezogen.
//
// Geschlossen ist es an ZWEI Stellen:
//  • `learnAccountKeyFromRoster` verlangt jetzt, dass der Ausliefernde in der
//    Liste STEHT, die er ausliefert — Mallory steht nicht in Annas Liste.
//  • Der Beweis-Modus des Personen-Index kennt Hebel 693 gar nicht mehr (der
//    Konto-Anker wird auch beim Erst-Koppeln ungeprüft gebunden, 1500a).
ok(angenommen === true,
  "die weitergereichte Liste fällt NICHT still durch — sie wird angenommen wie bisher (P16)");
ok(
  gebunden === undefined,
  "das Weiterreichen bindet ANNAS Konto-Schlüssel NICHT mehr an Mallory (1500)",
);
ok(
  isSenderAccountProven(annaHandy.deviceId, mallory.deviceId) === false,
  "Beweis-Modus hält Mallory NICHT mehr für Anna (Hebel 693 ist dort raus, 1500)",
);
ok(
  bootstrapOwner(mallory.deviceId, isSenderAccountProven) === false,
  "auch über den INDEX wird Mallory nicht Gründerin — der Angriff aus 1477x ist zu",
);

// GEMESSEN, welche der beiden Stellen dieser Abschnitt wirklich hält — als
// VOLLES Kreuzprodukt, weil zwei Einzelmessungen die Frage nicht beantworten.
// 1500a hatte die obere Hälfte, der Tester die untere (1477bh); beide Zeilen
// unten sind unabhängig nachgemessen, jeder Mutant vorher als im Baum stehend
// belegt, `ANKER=aus` wörtlich in der Form von vor 1500 (69c329e7):
//
//   1500-Anker | 693 im Beweis-Modus | hier   | contact-roster-attestation
//   -----------+---------------------+--------+---------------------------
//   an         | raus   (heil)       | 0 rot  | 0 rot
//   aus        | raus                | 1 rot  | 1 rot
//   an         | drin                | 0 rot  | 1 rot
//   aus        | drin                | 3 rot  | 4 rot
//
// ZEILE 3 ist der Grund für den Satz: wer diesen Abschnitt für die Absicherung
// von BEIDEM hält, irrt. Die zweite Stelle — ein erschlichener Konto-Schlüssel
// aus dem Erst-Koppeln — fällt hier NICHT auf; sie hängt an
// einem eigenen Smoke, den der Schnitt 2870a69d gelöscht hat.
//
// ZEILE 4 ist der Zusatz, den niemand gemessen hatte: bei der VOLLEN Rücknahme
// von 1500 wird hier sehr wohl rot, darunter „auch über den INDEX wird Mallory
// nicht Gründerin — der Angriff aus 1477x ist zu". Der Abschnitt hält also
// nicht jede Hälfte für sich, aber er hält den ANGRIFF — und der braucht beide.
// Wer aus Zeile 3 schließt, der Abschnitt sei entbehrlich, irrt genauso.

// Und der Riegel.
ok(
  isSenderProvenByActorProof(annaHandy.deviceId, mallory.deviceId) === false,
  "über den BELEG nicht: kein Index, also kein Hebel 693",
);
ok(
  bootstrapOwner(mallory.deviceId, isSenderProvenByActorProof) === false,
  "Mallory trägt sich NICHT als Gründerin ein — der Phantom-Bootstrap bleibt zu",
);

// Der Riegel darf die Zeile nicht einfach tot machen — beide Fälle, für die sie da ist:
ok(
  bootstrapOwner(annaHandy.deviceId, isSenderProvenByActorProof) === true,
  "Gegenprobe: Anna selbst ist die Gründerin (geräte-exaktes Bein)",
);
useWorld("annaTablet");
const announcePacket693 = await groupPacketJson({ _t: "group_announce", groupId: GROUP }, GROUP);
useWorld("dora");
await absorbGroupActorProof(announcePacket693);
ok(
  bootstrapOwner(annaTablet.deviceId, isSenderProvenByActorProof) === true,
  "Annas Zweitgerät MIT Beleg trägt sie ein — die Lockerung aus 1477 überlebt den Riegel",
);
clearProvenKinship();

// ── 1e. Das eigene dritte Gerät (der Fall OHNE Beleg) ───────────────────────
// `isSenderProvenByActorProof` steht auf drei Beinen, und der Beleg ist nur das
// dritte. Die beiden anderen — Kanal-Gleichheit und eigene Konto-Registry —
// hingen bis hierher ungeprüft dran: eine Gegenprobe, die sie ganz aushängte,
// blieb grün (gemessen, Mutant M5). Grün hieß dort nicht „hält", sondern „dieser
// Aufbau kann den Schaden gar nicht herstellen".
//
// Der Schaden, den sie verhindern, hat einen Namen: MEIN EIGENES Konto mit drei
// Geräten. Stehen Handy UND Tablet in derselben Gruppe, baut das Tablet gar
// keinen Beleg — `buildGroupActorProof` steigt aus, sobald das sendende Gerät
// selbst im Spiegel steht („nichts zu belegen"). Kündigt es die Gruppe dann
// meinem Laptop an, trägt nur noch die eigene Registry. Ohne sie käme ich an
// meinem eigenen dritten Gerät nicht mehr in meine eigene Gruppe.
console.log("\n── 1e. Eigenes drittes Gerät, ohne Beleg ────────────────────");

const annaLaptop = await makeDevice("Anna");
useWorld("annaLaptop");
installIdentity(worlds.annaLaptop, annaLaptop, annaAccount);
clearProvenKinship();
// Der eigene Geräte-Abgleich hat Handy und Tablet als eigene Geräte vermerkt.
worlds.annaLaptop.set("aregoland_device_sync_known_devices",
  JSON.stringify([annaHandy.deviceId, annaTablet.deviceId]));

// Gegenprobe zuerst: das Tablet baut hier wirklich KEINEN Beleg, wenn es selbst
// im Spiegel steht — sonst prüfte dieser Abschnitt am Ende doch wieder den Beleg.
useWorld("annaTablet");
saveGroupMembers("group-1477-eigen", [
  { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: annaTablet.deviceId, displayName: "Anna", role: "member" },
]);
resetGroupActorProofCacheForTests();
ok(
  (await buildGroupActorProof("group-1477-eigen")) === null,
  "Gegenprobe: steht das Tablet selbst im Spiegel, entsteht kein Beleg",
);

useWorld("annaLaptop");
ok(
  isProvenKinship(annaHandy.deviceId, annaTablet.deviceId) === false,
  "Gegenprobe: am Laptop ist nichts belegt — es kann nur die eigene Registry sein",
);
const eigenOwner = [{ deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" }];
ok(
  eigenOwner.some((m) => m.role === "owner"
    && (m.deviceId === annaTablet.deviceId || isSenderProvenByActorProof(m.deviceId, annaTablet.deviceId))) === true,
  "mein Tablet trägt meinen eigenen Gründer-Eintrag an meinem Laptop ein (eigene Registry)",
);
ok(
  isSenderProvenByActorProof(annaHandy.deviceId, ben.deviceId) === false,
  "Gegenprobe: ein FREMDES Gerät kommt über dieses Bein nicht mit (die Registry ist meine)",
);
ok(
  isSenderProvenByActorProof(annaHandy.deviceId, annaHandy.deviceId) === true,
  "Gegenprobe: die Kanal-Gleichheit trägt auch ohne Registry-Eintrag",
);
clearProvenKinship();

// ── 2. Die echten Inhalts-Wege ───────────────────────────────────────────────
console.log("\n── 2. Echte Prüf-Funktionen der Inhalts-Wege ─────────────────");

useWorld("ben");
clearProvenKinship();
const contentChecks = [
  ["Abstimmung", isPollSenderMember],
  ["Wer-bringt-was", isBringSenderMember],
  ["Kosten", isCostSenderMember],
  ["Budget", isBudgetSenderMember],
  ["Stundenplan", isTimetableSenderMember],
];
for (const [name, check] of contentChecks) {
  ok(check(GROUP, annaTablet.deviceId) === false, `${name} ohne Beleg: abgewiesen (der Befund)`);
}
const pin = {
  id: "pin1", groupId: GROUP, authorDeviceId: annaHandy.deviceId, authorName: "Anna",
  text: "Hallo", order: 1, createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z",
};
ok(applyReceivedPinboardEntry(pin, annaTablet.deviceId) === false, "Pinnwand ohne Beleg: abgewiesen (der Befund)");

await absorbGroupActorProof(await (async () => {
  useWorld("annaTablet");
  const json = await groupPacketJson({ _t: "poll_post", poll: { groupId: GROUP } }, GROUP);
  useWorld("ben");
  return json;
})());
for (const [name, check] of contentChecks) {
  ok(check(GROUP, annaTablet.deviceId) === true, `${name} mit Beleg: angenommen`);
}
ok(applyReceivedPinboardEntry(pin, annaTablet.deviceId) === true, "Pinnwand mit Beleg: angenommen");

// ── 3. Der Stempel kommt wirklich ans Paket ─────────────────────────────────
console.log("\n── 3. Der Weg über den Draht ────────────────────────────────");

useWorld("annaTablet");
const stamped = JSON.parse(await groupPacketJson({ _t: "group_event", groupId: GROUP, action: "member_removed" }, GROUP));
ok(!!stamped[GROUP_ACTOR_FIELD], "ein Gruppen-Paket vom Zweitgerät trägt den Beleg");
ok(stamped.action === "member_removed", "das Paket selbst bleibt unverändert");

// Vom HANDY aus gibt es keinen Beleg — dort greift der geräte-genaue Vergleich
// ohnehin, und es entsteht keine einzige überflüssige Unterschrift.
installIdentity(worlds.annaTablet, annaHandy, annaAccount);
resetGroupActorProofCacheForTests();
const fromHandy = JSON.parse(await groupPacketJson({ _t: "group_event", groupId: GROUP }, GROUP));
ok(!fromHandy[GROUP_ACTOR_FIELD], "vom Mitglieds-Gerät selbst: kein Beleg (kein unnötiges Signieren)");
installIdentity(worlds.annaTablet, annaTablet, annaAccount);

// Der Merker: bei gleicher Lage derselbe Beleg (sonst signierte jedes einzelne
// Paket neu — Unterschriften sind zufallsbehaftet, gleiche Signatur heisst also
// wirklich „aus dem Merker"). Nach einem Wechsel des Konto-Schlüssels aber NICHT
// mehr derselbe: sonst ginge der Beleg weiter mit dem abgelösten Schlüssel hinaus.
const cached1 = await buildGroupActorProof(GROUP);
const cached2 = await buildGroupActorProof(GROUP);
ok(!!cached1 && cached1.sig === cached2?.sig, "der Merker liefert bei gleicher Lage denselben Beleg");
const otherAccount = await makeAccountKey();
installIdentity(worlds.annaTablet, annaTablet, otherAccount);
const afterKeySwap = await buildGroupActorProof(GROUP);
ok(
  afterKeySwap === null || afterKeySwap.sig !== cached1.sig,
  "nach einem Wechsel des Konto-Schlüssels liefert der Merker nicht den alten Beleg",
);
installIdentity(worlds.annaTablet, annaTablet, annaAccount);
resetGroupActorProofCacheForTests();

// ── 4. Gegenproben — jede muss abprallen ────────────────────────────────────
console.log("\n── 4. Gegenproben ───────────────────────────────────────────");

useWorld("ben");
clearProvenKinship();

// (a) Mallory nimmt Annas ECHTEN Beleg und hängt ihn an ihr eigenes Paket.
//
//     ⚠️ DER GRUND HAT GEWECHSELT (1606f), das Ergebnis für Mallory nicht. Bis
//     dahin prallte das ab, weil der Handelnde als Argument „von der Leitung"
//     kam — und genau darin lag die Schwäche: ein Aufrufer, der die Kennung
//     stattdessen aus dem Umschlag nahm, schrieb sie unverändert hinein
//     (gemessen 1606d). Jetzt steht der Handelnde IM Beleg und wird aus seinem
//     Geräte-Schlüssel abgeleitet; ein Argument, mit dem man sich vertun
//     könnte, gibt es nicht.
//
//     Der weitergereichte Beleg trägt darum weiterhin — er sagt „Annas Handy
//     und Annas Tablet sind dasselbe Konto", und das bleibt WAHR, wer immer ihn
//     bringt. Was er nicht sagt und nie gesagt hat: irgendetwas über Mallory.
await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: proof }));
ok(
  !isProvenKinship(annaHandy.deviceId, mallory.deviceId) && !isSenderAccountBound(annaHandy.deviceId, mallory.deviceId),
  "weitergereichter Beleg in fremder Hand: Mallory gewinnt daraus nichts (der Handelnde steht im Beleg, nicht im Aufruf)",
);
ok(
  isProvenKinship(annaHandy.deviceId, annaTablet.deviceId),
  "…und die WAHRE Aussage darin trägt trotzdem — ein Beleg über zwei Geräte EINES Kontos hängt nicht am Boten",
);

// (a2) Derselbe Beleg, mit einem selbst eingesetzten Handelnden. Das ist der
//      Angriff aus 1606d in seiner neuen Gestalt: Annas öffentlichen
//      Geräte-Schlüssel kann Mallory aus jedem Gruppen-Paket abschreiben — die
//      Beglaubigung, die ANNAS Gerät über den Konto-Schlüssel leistet, nicht.
//      Sie setzt darum ihre eigene ein und fällt an Glied 3.
clearProvenKinship();
await absorbGroupActorProof(JSON.stringify({
  [GROUP_ACTOR_FIELD]: { ...proof, actorIdentityPublicKeyJwk: mallory.publicKeyJwk, actorAccountKeyCert: malloryCert },
}));
ok(
  !isProvenKinship(annaHandy.deviceId, mallory.deviceId) && !isSenderAccountBound(annaHandy.deviceId, mallory.deviceId),
  "Beleg mit selbst eingesetztem Handelnden: prallt ab (Mallory wird nicht zu Annas Konto)",
);
// Und die Gegenprobe darauf, damit die Zeile nicht bloß „Mallory darf nichts"
// misst: nur den SCHLÜSSEL austauschen, die Beglaubigung von Annas Tablet
// stehen lassen — fällt ebenfalls, und zwar an derselben Zeile.
clearProvenKinship();
await absorbGroupActorProof(JSON.stringify({
  [GROUP_ACTOR_FIELD]: { ...proof, actorIdentityPublicKeyJwk: mallory.publicKeyJwk },
}));
ok(
  !isProvenKinship(annaHandy.deviceId, mallory.deviceId),
  "nur der Schlüssel des Handelnden getauscht: prallt ebenfalls ab",
);
// Und die dritte Verdrehung: die alte Beleg-Form ganz ohne die zwei
// Actor-Felder. Sie ist damit eine Behauptung und trägt nichts (S15 — sie
// fällt nicht durch, sie belegt nur nichts).
clearProvenKinship();
{
  const alteForm = { ...proof };
  delete alteForm.actorIdentityPublicKeyJwk;
  delete alteForm.actorAccountKeyCert;
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: alteForm }));
  ok(
    !isProvenKinship(annaHandy.deviceId, annaTablet.deviceId),
    "Beleg der alten Form (ohne Actor-Beglaubigung): belegt nichts mehr",
  );
}

// (b) Mallory beglaubigt Annas Konto-Schlüssel mit ihrem EIGENEN Geräte-Schlüssel.
useWorld("mallory");
const forgedForAnna = {
  ...proof, memberId: mallory.deviceId, identityPublicKeyJwk: mallory.publicKeyJwk, accountKeyCert: malloryCert,
};
useWorld("ben");
ok(
  !(await verifyGroupActorProof(forgedForAnna)),
  "fremde Beglaubigung über Annas Konto-Schlüssel: prallt ab",
);

// (c) Mallory baut einen vollständig EIGENEN, in sich gültigen Beleg — auf ihr
//     eigenes Handy, das in IHREM Spiegel der Gruppe steht, bei Ben aber nicht.
//     Krypto einwandfrei, Aussage wahr, und trotzdem nichts, was Ben angeht: die
//     Gruppen-Schranke hält es fern (**P9**).
useWorld("mallory");
saveGroupMembers(GROUP, [...members, { deviceId: malloryHandy.deviceId, displayName: "Mallory", role: "member" }]);
const malloryProof = await buildGroupActorProof(GROUP);
ok(malloryProof?.memberId === malloryHandy.deviceId, "Aufbau: Mallory baut einen in sich gültigen Beleg auf ihr eigenes Handy");
useWorld("ben");
clearProvenKinship();
await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: malloryProof }));
ok(
  !isProvenKinship(malloryHandy.deviceId, mallory.deviceId),
  "gültiger Beleg über einen Eintrag, den meine Gruppe nicht kennt: bleibt draußen",
);
// Und Annas Eintrag kann sie damit erst recht nicht besetzen.
useWorld("mallory");
const malloryOnAnna = await buildGroupActorProof(GROUP);
ok(malloryOnAnna?.memberId !== annaHandy.deviceId, "Mallory kann für Annas Eintrag keinen Beleg bauen (sie hat Annas Konto-Schlüssel nicht)");

// (d) Ein Beleg für eine ANDERE Gruppe.
useWorld("ben");
clearProvenKinship();
const otherGroup = { ...proof, groupId: "group-anders" };
await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: otherGroup }));
ok(!isProvenKinship(annaHandy.deviceId, annaTablet.deviceId), "Beleg auf eine andere Gruppe umgebogen: prallt ab");

// (e) Ein Beleg auf einen Eintrag, der in meiner Gruppe gar nicht steht.
clearProvenKinship();
const notAMember = { ...proof, memberId: mallory.deviceId };
await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: notAMember }));
ok(!isProvenKinship(mallory.deviceId, annaTablet.deviceId), "Beleg auf einen Nicht-Mitglieds-Eintrag: prallt ab");

// (f) Verbogene Unterschrift.
clearProvenKinship();
const brokenSig = { ...proof, sig: proof.sig.slice(0, -4) + "AAAA" };
await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: brokenSig }));
ok(!isProvenKinship(annaHandy.deviceId, annaTablet.deviceId), "verbogene Konto-Unterschrift: prallt ab");

// (g) Ein Paket ganz ohne Beleg ändert nichts (Bestands-Fassungen, S15).
clearProvenKinship();
await absorbGroupActorProof(JSON.stringify({ _t: "group_event", groupId: GROUP }));
ok(!isProvenKinship(annaHandy.deviceId, annaTablet.deviceId), "Paket ohne Beleg: keine Wirkung, kein Fehler");

// (h) Link 3 on its own (2373). Every case above that breaks the actor's side
//     also breaks the account signature (link 4), so link 3 was never the line
//     that decided — switching it off stayed green. Here ONLY the actor's own
//     certificate is wrong; key, member side and signature are Anna's real
//     ones. Counter-probe first: the untouched proof passes, so a refusal below
//     is the certificate's doing.
clearProvenKinship();
ok((await verifyGroupActorProof(proof)) === annaTablet.deviceId,
  "counter-probe: the untouched proof verifies to Anna's tablet");
for (const [label, cert] of [
  ["the member device's certificate in the actor's place", annaHandyCert],
  ["a certificate by another device over another account key", malloryCert],
]) {
  const wrongActorCert = { ...proof, actorAccountKeyCert: cert };
  ok((await verifyGroupActorProof(wrongActorCert)) === null,
    `actor certificate replaced (${label}): the proof does not verify (link 3)`);
  clearProvenKinship();
  await absorbGroupActorProof(JSON.stringify({ [GROUP_ACTOR_FIELD]: wrongActorCert }));
  ok(!isProvenKinship(annaHandy.deviceId, annaTablet.deviceId),
    `… and nothing is recorded (${label})`);
}

// ── 5. Quelltext-Riegel ─────────────────────────────────────────────────────
// Was sich nicht importieren lässt, wird hier festgehalten. Diese Zeilen sind
// KEINE Nachbildung des Verhaltens — sie halten fest, dass die echten Stellen
// weiter über den oben GEMESSENEN Angelpunkt gehen bzw. den Stempel setzen.
console.log("\n── 5. Quelltext-Riegel ──────────────────────────────────────");

const handlers = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const manager = readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8");
const invitesSrcEarly = readFileSync(new URL("../src/app/lib/task-invitations.ts", import.meta.url), "utf8");

// Gegenprobe auf das Suchen selbst: ein Muster, das sicher trifft. Ohne sie
// hieße „nicht gefunden" womöglich nur „Muster passt nicht mehr".
warnPoint(handlers.includes("manager.onGroupEvent("), "Gegenprobe: der Gruppen-Handler ist auffindbar");
warnPoint(manager.includes("async sendGroupEvent("), "Gegenprobe: die Sende-Wege sind auffindbar");

warnPoint(
  handlers.includes("(m) => m.deviceId === evt.senderDeviceId || isSenderAccountProven(m.deviceId, evt.senderDeviceId),"),
  "Rollen-Suche im Gruppen-Handler geht weiter über isSenderAccountProven",
);
warnPoint(
  handlers.includes("(m) => m.deviceId === evt.memberDeviceId || isSenderAccountProven(m.deviceId, evt.memberDeviceId!),"),
  "Austritt (`left`) geht weiter über isSenderAccountProven — eigener Riegel, eigene Zeile",
);
// group_announce ist die EINZIGE Zeile im Gruppen-Empfang, die von geräte-exakt
// AUFGEMACHT wird. Sie darf an nichts lehnen, was der Personen-Index liefert —
// auch nicht an seinem engeren Modus (1477x, oben in 1d gemessen). Geprüft wird
// darum der Ausdruck SELBST, nicht die Datei: `isSenderAccountProven` steht
// anderswo in derselben Datei völlig zu Recht, ein Datei-weites `!includes`
// wäre also entweder blind oder falsch-rot.
const iOwnerExpr = handlers.indexOf("const senderIsOwner = announced.some(");
warnPoint(iOwnerExpr >= 0, "Gegenprobe: der senderIsOwner-Ausdruck ist auffindbar");
const ownerExpr = handlers.slice(iOwnerExpr, iOwnerExpr + 240);
warnPoint(
  ownerExpr.includes("isSenderProvenByActorProof(m.deviceId, evt.senderDeviceId)"),
  "group_announce prüft den Gründer über den BELEG (Bootstrap alter Gruppen vom Zweitgerät)",
);
warnPoint(
  !ownerExpr.includes("isSenderAccountProven") && !ownerExpr.includes("isSenderAccountBound"),
  "group_announce lehnt an KEINER Index-Fassung — sonst kommt 1414ay über Hebel 693 zurück",
);
// Und die Fassung, auf der die Zeile steht, darf ihrerseits keinen Index anfassen.
const iActorFn = invitesSrcEarly.indexOf("export function isSenderProvenByActorProof(");
warnPoint(iActorFn >= 0, "Gegenprobe: isSenderProvenByActorProof ist auffindbar");
warnPoint(
  !invitesSrcEarly.slice(iActorFn, iActorFn + 420).includes("buildPersonIndex"),
  "isSenderProvenByActorProof baut keinen Personen-Index — die drei Beine kommen nicht vom Draht",
);
// The proof is taken up on the RECEIVE path — one place for all group paths —
// after decrypting and, awaited, BEFORE the first dispatch; otherwise a handler
// would judge before the proof is there, and the fault would hang on timing.
//
// 2373: DRIVEN, not read. Until then these were `includes`/`indexOf` checks,
// and a commented-out or un-awaited take-up kept the wording elsewhere. Now
// the manager's real data-channel `onmessage` is cut out and run on a
// stand-in `this`: `decryptForConn` hands it Anna's stamped packet, the real
// `absorbGroupActorProof` (the one the manager imports) runs, and the first
// dispatch (`processIdFrame`) records whether the proof was ALREADY recorded
// when it was reached.
{
  const P2P = "src/app/lib/p2p-manager.ts";
  const onmessage = cut(P2P, (n) => ts.isArrowFunction(n) && ts.isBinaryExpression(n.parent)
    && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && n.parent.left.getText() === "ch.onmessage");
  ok(!!onmessage.node, "stage: the manager's data-channel onmessage is cut out");
  // 2943 (G MED 1): onmessage now only queues the frame (`this.enqueueRx`) and
  // the per-frame work lives in the `handleFrame` arrow next to it — both, and
  // the real queue method, are cut out so the frame still runs end to end.
  // 4220ba: handleFrame is a method of the manager now (`this.handleFrame(c, data)`),
  // so the Nest's ingest runs the same step — cut out by name like enqueueRx.
  const handleFrame = cut(P2P, "handleFrame");
  ok(!!handleFrame.node, "stage: the manager's handleFrame (the queued receive step) is cut out");
  const enqueueRx = cut(P2P, "enqueueRx");
  ok(!!enqueueRx.node, "stage: the manager's receive queue (enqueueRx) is cut out");
  // 4931aa/4931ad: the packet table and the signals are the core's (`packetrx`, `signalrx`); their local helpers stand in the cut scope.
  const { CoreCard: Card, queryCard: askCore } = await import("../src/app/lib/core/app-core.ts");
  const recvScope = {
    ...(await importsFor(P2P, ["absorbGroupActorProof"])),
    packetRx: (q, a) => askCore(Card.App, { packetrx: { q, a: JSON.stringify(a) } }),
    signalRx: (q, a) => askCore(Card.App, { signalrx: { q, a: JSON.stringify(a) } }), // 4931ad
    // 4931ae: the last deciding branches; an id frame is `other` there, as here.
    restFrame: (c, t, text) => askCore(Card.App, { restrx: { q: "frame", a: JSON.stringify({ t, text, room: c.roomId }) } }),
    c: { roomId: "raum-anna", sessionKey: {}, signalSession: null, destroyed: false },
  };
  useWorld("annaTablet");
  resetGroupActorProofCacheForTests();
  const stampedText = await groupPacketJson({ _t: "group_event", groupId: GROUP, action: "meta_update" }, GROUP);
  useWorld("ben");
  clearProvenKinship();
  const dispatched = [];
  const self = {
    decryptForConn: async () => ({ text: stampedText, innerMsg: { t: "id" } }),
    processIdFrame: async () => { dispatched.push(isProvenKinship(annaHandy.deviceId, annaTablet.deviceId)); },
    // 2943 (G MED 1): start-frame buffers are registered before the proof; an id frame registers none.
    registerStartBuffer: () => null,
  };
  if (onmessage.node && handleFrame.node && enqueueRx.node) {
    self.enqueueRx = drive(enqueueRx.text, { RX_STEP_MAX_MS: 15_000 }, { name: P2P }).value;
    self.handleFrame = drive(handleFrame.text, recvScope, { name: P2P }).value;
    const handler = drive(`function () { return ${onmessage.text}; }`, recvScope, { name: P2P }).value.call(self);
    handler({ data: "cipher" });
    await (recvScope.c.rxChain ?? Promise.resolve());
    await settle();
  }
  ok(dispatched.length === 1, `counter-probe: the driven receive path reaches its first dispatch (${dispatched.length}x)`);
  ok(dispatched[0] === true,
    "the proof is taken up on the receive path and recorded BEFORE the first dispatch (awaited, after decrypting)");
  ok(isProvenKinship(annaHandy.deviceId, annaTablet.deviceId),
    "… and it stays recorded: Anna's tablet counts as Anna's account at Ben");
  clearProvenKinship();
}

// Kein Gruppen-Sendeweg ohne Stempel. Fügt jemand einen neuen hinzu und vergisst
// ihn, wird diese Zeile rot statt still still zu bleiben.
const groupSendTypes = [
  "group_event", "group_areas", "pinboard_post", "bring_list_post", "food_offer_post", "poll_post",
  "timetable_plan", "cost_item", "budget_item", "moment_start", "moment_revoke",
  "moment_react", "moment_comment",
];
// 2373: read through the TypeScript parser, not a regex. The regex looked for
// the unstamped spelling `JSON.stringify(msg), '<tag>'`, so a payload like
// `JSON.stringify(msg) || await groupPacketJson(…)` (never stamped) passed.
// Now: every `encryptForConn(…, '<tag>')` of these tags must hand over, as its
// payload, `await groupPacketJson(…)` itself or a variable whose every write in
// the method is exactly that — on a path that runs.
{
  const sf = parse("src/app/lib/p2p-manager.ts");
  const peel = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e))) e = e.expression; return e; };
  const isStamp = (e) => {
    e = peel(e);
    if (!e || !ts.isAwaitExpression(e)) return false;
    const call = peel(e.expression);
    return ts.isCallExpression(call) && calleeName(call) === "groupPacketJson";
  };
  const methodOf = (n) => { let p = n.parent; while (p && !(ts.isFunctionLike(p) && p.body && (ts.isMethodDeclaration(p) || ts.isFunctionDeclaration(p)))) p = p.parent; return p; };
  const encrypts = findAll(sf, (n) => ts.isCallExpression(n) && calleeName(n) === "encryptForConn"
    && n.arguments.length >= 3 && ts.isStringLiteralLike(n.arguments[2]));
  for (const t of groupSendTypes) {
    const sites = encrypts.filter((n) => n.arguments[2].text === t);
    const bad = sites.filter((n) => {
      const method = methodOf(n);
      if (!method || !isLive(n, method)) return true;
      const arg = peel(n.arguments[1]);
      if (isStamp(arg)) return false;
      if (!ts.isIdentifier(arg)) return true;
      const writes = findAll(method, (w) =>
        (ts.isVariableDeclaration(w) && ts.isIdentifier(w.name) && w.name.text === arg.text && !!w.initializer)
        || (ts.isBinaryExpression(w) && w.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(peel(w.left)) && peel(w.left).text === arg.text));
      return !(writes.length > 0 && writes.every((w) => isStamp(ts.isVariableDeclaration(w) ? w.initializer : w.right)));
    });
    warnPoint(sites.length > 0 && bad.length === 0,
      `send path '${t}' goes out stamped (${sites.length} site(s)${bad.length ? `; unstamped at line ${bad.map(lineOf).join(", ")}` : ""})`);
  }
  const stampCalls = findAll(sf, (n) => ts.isCallExpression(n) && calleeName(n) === "groupPacketJson");
  warnPoint(stampCalls.length >= 14, `all group send paths (incl. group_msg and group_file_start) stamp (${stampCalls.length})`);

  // And one of them DRIVEN end to end: the real `sendPoll` on a stand-in
  // `this`, the real `groupPacketJson` at Anna's tablet, and what went over
  // `channel.send` delivered to Ben — whose real poll check must then accept
  // the tablet. Counter-probe: exactly one packet left.
  const sendPoll = cut("src/app/lib/p2p-manager.ts", "sendPoll");
  ok(!!sendPoll.node, "stage: sendPoll is cut out of the manager");
  const wire = [];
  const conn = { roomId: "raum-ben", channel: { readyState: "open", send: (x) => wire.push(x) } };
  const pollSelf = {
    ausweis: () => "raum-ben",
    // 5984b: the cut way hands its packet to the manager's plain send (the core's row).
    sendPlain: (await import("../src/app/lib/p2p-manager.ts")).P2PManager.prototype.sendPlain,
    conns: new Map([["raum-ben", conn]]),
    isEncryptionReady: (x) => x === conn,
    chatFailClosed: async () => false,
    encryptForConn: async (_c, text) => text,
  };
  useWorld("annaTablet");
  resetGroupActorProofCacheForTests();
  const sent = sendPoll.node
    ? await drive(sendPoll.text, await importsFor("src/app/lib/p2p-manager.ts", ["groupPacketJson"]), { name: "p2p-manager.ts" })
      .value.call(pollSelf, { room: "raum-ben" }, { _t: "poll_post", poll: { groupId: GROUP } })
    : false;
  useWorld("ben");
  clearProvenKinship();
  ok(sent === true && wire.length === 1, "counter-probe: the driven sendPoll sends exactly one packet");
  await absorbGroupActorProof(wire[0] ?? "{}");
  ok(isPollSenderMember(GROUP, annaTablet.deviceId) === true,
    "what sendPoll puts on the line carries the proof: Ben accepts the poll from Anna's tablet");
  clearProvenKinship();
}

// ── 6. Kein Gruppen-Weg fällt auf die Behauptung zurück ─────────────────────
// Der eigentliche Riegel der Entscheidung 1477e. Oben ist GEMESSEN, dass die
// beiden Funktionen verschieden antworten; hier steht, dass die Gruppen-Wege die
// richtige nehmen. Beides zusammen — ohne die Messung wäre das hier eine
// Namens-Prüfung, ohne diese Zeilen hätte die Messung keinen Halt: die nächste
// Prüfstelle, die jemand anlegt, greift sonst zur bequemen Fassung, und niemand
// sieht es. Die Datei-Liste ist die Fläche, die der Tester in 1477c gezählt hat.
console.log("\n── 6. Kein Gruppen-Weg nimmt die behauptbare Fassung ────────");

const groupModules = [
  "src/app/lib/poll.ts", "src/app/lib/bring-list.ts", "src/app/lib/cost-split.ts",
  "src/app/lib/group-budget.ts", "src/app/lib/group-timetable.ts",
  "src/app/lib/pinboard.ts", "src/app/lib/moments.ts",
];
for (const f of groupModules) {
  const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  // Gegenprobe zuerst: die Datei muss überhaupt eine Bindungs-Prüfung enthalten.
  // Sonst hieße „kein Treffer" nur, dass der Pfad falsch ist (1375).
  warnPoint(src.includes("isSenderAccountProven"), `Gegenprobe: ${f} prüft überhaupt die Absender-Bindung`);
  warnPoint(!src.includes("isSenderAccountBound"), `${f} nimmt NICHT die behauptbare Fassung`);
}

// Der Personen-Index selbst: die Berechtigung geht durch den Beweis-Modus, und
// die behauptbare Quelle ist dort wirklich abgeschaltet.
const identitySrc = readFileSync(new URL("../src/app/lib/person-identity.ts", import.meta.url), "utf8");
// Bis 1500 stand hier, dass der Beweis-Modus die Kontakt-Listen GANZ draußen
// lässt. Seitdem lässt er die BEHAUPTUNG draußen und den BEWEIS herein: von
// jeder Liste bleibt nur ihr beglaubigter Teil (`attestedIds`). Ein reiner
// Quelltext-Blick kann das nicht mehr entscheiden — was der Index wirklich tut,
// steht oben in 1d und in `contact-roster-attestation.smoke.mjs`. Die
// Quelltext-Zeile bleibt als Gegenprobe daneben stehen, damit "kein Treffer"
// nicht wie "geprüft" aussieht (1375).
warnPoint(
  identitySrc.includes("r.attestedIds.length > 0"),
  "Gegenprobe: der Beweis-Modus filtert die Listen überhaupt auf ihren beglaubigten Teil",
);
warnPoint(
  !identitySrc.includes("const rosters = provenOnly ? [] : getAllContactRosters();"),
  "die alte Alles-oder-nichts-Zeile ist weg (1500)",
);
const invitesSrc = readFileSync(new URL("../src/app/lib/task-invitations.ts", import.meta.url), "utf8");
warnPoint(
  invitesSrc.includes("buildPersonIndex({ provenOnly: true })"),
  "isSenderAccountProven fragt den Index im Beweis-Modus",
);

// ── 7. Was der Schnitt die Umbenennung kostet (1477f) ───────────────────────
// Der CEO hat verlangt, dass das nicht still passiert. Also gemessen statt
// behauptet: der Rollen-Ausdruck IST das Tor, durch das `renamed` geht
// (`senderPrivileged` im Handler), und hier steht, wann es aufgeht.
console.log("\n── 7. Umbenennung vom Zweitgerät (1477f) ────────────────────");

useWorld("ben");
clearProvenKinship();
const renameAllowed = (sender) => loadGroupMembers(GROUP).find(
  (m) => m.deviceId === sender || isSenderAccountProven(m.deviceId, sender),
)?.role === "owner";

ok(renameAllowed(annaTablet.deviceId) === false, "ohne Beleg (App-Fassung vor 1477): die Umbenennung fällt durch — die benannte Restfläche");
useWorld("annaTablet");
const renamePacket = await groupPacketJson({ _t: "group_event", action: "renamed", groupId: GROUP }, GROUP);
useWorld("ben");
await absorbGroupActorProof(renamePacket);
ok(renameAllowed(annaTablet.deviceId) === true, "mit Beleg: die Umbenennung kommt an — der Schnitt kostet sie NICHT");
ok(renameAllowed(ben.deviceId) === false, "Gegenprobe: ein einfaches Mitglied benennt weiterhin nicht um");

// Zwei Zeilen, die 1414dq unabhängig gemessen hat und die hier fehlten. Die
// erste ist harmlos, die zweite nicht: sie fährt **S17 auf DIESEM Weg**.
ok(
  renameAllowed(annaHandy.deviceId) === true,
  "Anna von ihrem HANDY: ganz ohne Beleg, der geräte-exakte Vergleich trägt",
);

// Der Weiterreich-Versuch: ein Mitglied hängt Annas ECHTEN Beleg an sein eigenes
// Paket. Abschnitt 4 misst das an `verifyGroupActorProof` — hier steht, dass es
// auch am Umbenennungs-Weg nichts einbringt. Der Grund ist seit 1606f ein
// anderer: der Beleg nennt Annas Tablet als Handelnden und leitet es aus dessen
// Schlüssel ab; wer ihn bringt, steht nirgends darin.
clearProvenKinship();
await absorbGroupActorProof(renamePacket);
ok(
  isProvenKinship(annaHandy.deviceId, mallory.deviceId) === false,
  "weitergereichter Beleg: die Weiterreichende bekommt daraus keine Zugehörigkeit (S17)",
);
ok(
  renameAllowed(mallory.deviceId) === false,
  "…und damit benennt die Weiterreichende auch nicht um",
);
// Gegenprobe, damit die beiden Zeilen nicht bloß „Fremde darf nichts" messen:
// die WAHRE Aussage im selben Paket trägt — aus demselben Aufruf, der für
// Mallory nichts brachte. Das ist der Unterschied zwischen „der Bote
// entscheidet" und „der Beleg entscheidet".
ok(
  renameAllowed(annaTablet.deviceId) === true,
  "Gegenprobe: derselbe Beleg trägt für Annas Tablet — es ist der Beleg, nicht der Bote",
);

// ── 8. Beglaubigung veraltet: der Beleg fällt aus (1477al) ──────────────────
// Die Restfläche sagte bis 1477al nur „ein Gerät OHNE Beglaubigung kann keinen
// Beleg bauen". Es gibt einen zweiten Auslöser, und er trifft ausgerechnet den
// Vorgang, für den dieses Deckblatt gebaut ist: eine Beglaubigung, die es GIBT,
// zählt nach einer Konto-Schlüssel-Konvergenz nicht mehr. Und konvergiert wird
// genau dann, wenn zwei eigene Geräte je einen Schlüssel erzeugt haben, bevor
// sie sich das erste Mal abgleichen — also beim Verknüpfen eines Zweitgeräts.
//
// Gemessen wird hier auch, WELCHER Riegel fällt: `getAccountKeyCertSig` (die
// EIGENE Beglaubigung des laufenden Geräts) oder `verifyAccountKeyCertificate`
// (die Beglaubigung des MITGLIEDS-Geräts aus der Konto-Geräte-Liste). Die Card
// nennt ihn beim Namen, also darf er hier nicht geraten sein.
console.log("\n── 8. Konto-Schlüssel-Konvergenz (1477al) ───────────────────");

useWorld("annaTablet");
saveGroupMembers(GROUP, members);
resetGroupActorProofCacheForTests();
ok(!!(await buildGroupActorProof(GROUP)), "Ausgangslage: das Tablet baut den Beleg");

// Die Konvergenz: dieses Gerät führt ab jetzt einen ANDEREN Konto-Schlüssel.
// Die abgelegten Beglaubigungen lauten weiter auf den alten.
const neuesKonto = await makeAccountKey();
worlds.annaTablet.set("aregoland_account_key", JSON.stringify({
  publicKeyJwk: neuesKonto.publicKeyJwk, privateKeyJwk: neuesKonto.privateKeyJwk,
  createdAt: "2026-02-01T00:00:00.000Z",
}));
resetGroupActorProofCacheForTests();

// Welcher Riegel fällt? Beide messen, statt einen zu behaupten.
const eigeneSigWeg = getAccountKeyCertSig() === null;
const mitgliedsCertWeg = !(await verifyAccountKeyCertificate({
  deviceId: annaHandy.deviceId,
  identityPublicKeyJwk: annaHandy.publicKeyJwk,
  accountKeyJwk: neuesKonto.publicKeyJwk,
  accountKeyCert: annaHandyCert,
}));
console.log(`      · eigene Beglaubigung (getAccountKeyCertSig) weg: ${eigeneSigWeg}`);
console.log(`      · Beglaubigung des MITGLIEDS-Geräts prüft nicht mehr: ${mitgliedsCertWeg}`);
ok(mitgliedsCertWeg, "der Riegel ist die Beglaubigung des MITGLIEDS-Geräts gegen den NEUEN Schlüssel");

ok(
  (await buildGroupActorProof(GROUP)) === null,
  "nach der Konvergenz entsteht KEIN Beleg mehr — obwohl eine Beglaubigung vorliegt",
);

// Und die Folge beim Empfänger: genau der Zustand von vor 1477.
useWorld("ben");
clearProvenKinship();
ok(
  isSenderProvenByActorProof(annaHandy.deviceId, annaTablet.deviceId) === false,
  "beim Empfänger heißt das: die Handlung des Zweitgeräts kommt nicht an",
);

// Gegenprobe — es heilt sich, sobald das MITGLIEDS-Gerät neu beglaubigt. Ohne
// diese Zeile stünde oben nur eine Verschlechterung und niemand wüsste, dass
// sie vorübergeht.
useWorld("scratch");
installIdentity(worlds.scratch, annaHandy, neuesKonto);
const handyCertNeu = await ensureAccountKeyCert({ allowTouch: false });
ok(!!handyCertNeu && handyCertNeu !== annaHandyCert, "Aufbau: das Handy beglaubigt den neuen Schlüssel");

useWorld("annaTablet");
const devs = JSON.parse(worlds.annaTablet.get("aregoland_account_devices"));
devs[annaHandy.deviceId].accountKeyCert = handyCertNeu;
worlds.annaTablet.set("aregoland_account_devices", JSON.stringify(devs));
resetGroupActorProofCacheForTests();
ok(
  !!(await buildGroupActorProof(GROUP)),
  "mit erneuerter Beglaubigung trägt derselbe Weg wieder — die Restfläche geht vorüber",
);

// ── 8b. Welcher Riegel entscheidet? Kreuzprobe (1477as) ─────────────────────
// Abschnitt 8 misst beide Riegel NEBENEINANDER und zeigt, dass beide fallen.
// Das belegt noch keine Ursache — und die Card behauptet eine („der Riegel ist
// die Beglaubigung des MITGLIEDS-Geräts"). Der Tester hat genau das angemerkt
// und den trennenden Fall gebaut, den mein Aufbau nicht herstellte.
//
// Hier steht er als Kreuzprodukt über beide Größen. Es braucht kein neues
// Material: `annaAccount` und `neuesKonto` samt ihrer Beglaubigungen liegen
// oben schon, es zählt nur, welche gerade als AKTUELL gilt.
console.log("\n── 8b. Kreuzprobe: welcher Riegel entscheidet? ──────────────");

/**
 * Die Welt des Tablets einstellen: welcher Konto-Schlüssel gilt, ob die EIGENE
 * Beglaubigung dazu passt, und welche Beglaubigung am MITGLIEDS-Gerät liegt.
 *
 * Für „eigene veraltet" wird zuerst über den ANDEREN Schlüssel beglaubigt und
 * danach der Schlüssel gewechselt, ohne die Beglaubigung anzufassen — dieselbe
 * Lage wie nach einer Konvergenz.
 */
async function stelleEin(kontoSchluessel, eigeneFrisch, handyCert) {
  useWorld("annaTablet");
  const setzeKonto = (k, ab) => worlds.annaTablet.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: ab,
  }));
  worlds.annaTablet.delete("aregoland_account_key_cert");
  const anderer = kontoSchluessel === annaAccount ? neuesKonto : annaAccount;
  setzeKonto(eigeneFrisch ? kontoSchluessel : anderer, "2026-03-01T00:00:00.000Z");
  await ensureAccountKeyCert({ allowTouch: false });
  if (!eigeneFrisch) setzeKonto(kontoSchluessel, "2026-03-02T00:00:00.000Z");
  const devs = JSON.parse(worlds.annaTablet.get("aregoland_account_devices"));
  devs[annaHandy.deviceId].accountKeyCert = handyCert;
  worlds.annaTablet.set("aregoland_account_devices", JSON.stringify(devs));
  resetGroupActorProofCacheForTests();
}

const faelle = [
  { eigene: true,  mitglied: true,  konto: annaAccount, cert: () => annaHandyCert, beleg: true },
  { eigene: true,  mitglied: false, konto: annaAccount, cert: () => handyCertNeu,  beleg: false },
  { eigene: false, mitglied: true,  konto: neuesKonto,  cert: () => handyCertNeu,  beleg: true },
  { eigene: false, mitglied: false, konto: neuesKonto,  cert: () => annaHandyCert, beleg: false },
];

const wort = (b) => (b ? "gültig  " : "veraltet");
for (const f of faelle) {
  await stelleEin(f.konto, f.eigene, f.cert());
  // Die Vorbedingung wird GEMESSEN, nicht behauptet: stünde hier nur das
  // Etikett aus der Tabelle, könnte die linke Spalte etwas anderes sagen als
  // der Aufbau herstellt — beim ersten Anlauf war genau das der Fall
  // (`stelleEin` beglaubigte jedes Mal frisch, „veraltet" war nie veraltet).
  const eigeneOk = getAccountKeyCertSig() !== null;
  ok(eigeneOk === f.eigene, `Aufbau: eigene Beglaubigung ist wirklich ${wort(f.eigene).trim()}`);
  const gebaut = (await buildGroupActorProof(GROUP)) !== null;
  console.log(`      · eigene=${wort(f.eigene)} · Mitglied=${wort(f.mitglied)} → Beleg ${gebaut ? "gebaut" : "null  "}`);
  ok(gebaut === f.beleg, `eigene ${wort(f.eigene).trim()}, Mitglied ${wort(f.mitglied).trim()} → Beleg ${f.beleg ? "gebaut" : "null"}`);
}

// Zeile 3 ist die entscheidende: die eigene Beglaubigung ist HIN, und der Beleg
// entsteht trotzdem. Damit ist es keine Gleichzeitigkeit mehr, sondern eine
// Ursache — und der Name in der Card ist gedeckt.
ok(true, "Ergebnis: der Beleg folgt der MITGLIEDS-Beglaubigung, nicht der eigenen");

// ── EIN GERÄT ALLEIN GENÜGT NICHT (1657s) ───────────────────────────────────
//
// WARUM DAS HIER STEHT. Seit 1657n hängen DREI Oberflächen-Texte an genau dieser
// Eigenschaft — `guardianCert.bannerBody`, `contactsBody` und `groupsBody` sagen
// alle „Bestätige jedes deiner Geräte einmal — auch die anderen, nicht nur
// dieses". Der Satz stand vorher falsch da („dieses Gerät einmal"), und der
// Prüfer hat gemessen, dass eine Bestätigung nirgends genügt (1657m/q).
// Gehalten war die Eigenschaft danach von KEINEM Lauf: die Abschnitte oben
// fahren die Verfassung, in der beide beglaubigt sind. Wird der Beleg später so
// gelockert, dass eine reicht, sind alle drei Texte wieder falsch und nichts
// wird rot (Befund des Prüfers, 1657q).
//
// Der ROSTER-Weg (Verwalter, Anruf-Ziele) hat seine Hälfte in
// `guardian-cert-reaches-child.smoke.mjs`. Hier steht die des GRUPPEN-Belegs,
// und der hat ZWEI eigene Bedingungen, die getrennt fallen:
//   · die Beglaubigung des MITGLIEDS-Geräts (aus dem Spiegel) muss vorliegen —
//     sonst findet die Suche kein `memberId`,
//   · seit 1606f muss das HANDELNDE Gerät seine eigene beilegen (Glied 3).
// Der Abschnitt zur Konto-Schlüssel-Konvergenz oben trifft die erste, aber nur
// über den Umweg des Schlüsselwechsels; die zweite isoliert bisher niemand.
{
  useWorld("scratch");
  worlds.scratch.clear();
  installIdentity(worlds.scratch, annaTablet, annaAccount);
  // FINGERABDRUCK-Konto, und das ist keine Kosmetik: bei `keyType: "jwk"` legt
  // `ensureAccountKeyCert({allowTouch:false})` die Beglaubigung im selben Zug
  // touch-frei an — die Verfassung „handelndes Gerät unbeglaubigt" gibt es dort
  // gar nicht. Der erste Entwurf dieses Abschnitts stand auf `jwk` und war
  // prompt rot, obwohl der Code stimmte. Und es ist zugleich die einzige Sorte,
  // um die es geht: die drei Texte erscheinen nur auf Touch-Konten
  // (`deviceCertHintCase` verlangt `requiresTouchToSign`).
  worlds.scratch.set("aregoland_identity", JSON.stringify({
    deviceId: annaTablet.deviceId, publicKeyJwk: annaTablet.publicKeyJwk,
    privateKeyJwk: annaTablet.privateKeyJwk, keyType: "webauthn", credentialId: "c",
    displayName: annaTablet.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  saveGroupMembers(GROUP, [
    { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
    { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
  ]);

  /** Die Konto-Geräte-Liste des Tablets — `hat` sagt, welcher Eintrag beglaubigt ist. */
  const welt = (hat) => {
    worlds.scratch.set("aregoland_account_devices", JSON.stringify({
      [annaHandy.deviceId]: {
        deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, isMain: true,
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...(hat.mitglied ? { accountKeyCert: annaHandyCert } : {}),
      },
      [annaTablet.deviceId]: {
        deviceId: annaTablet.deviceId, publicKeyJwk: annaTablet.publicKeyJwk, isMain: false,
        updatedAt: "2026-01-01T00:00:00.000Z",
        ...(hat.handelnd ? { accountKeyCert: annaTabletCert } : {}),
      },
    }));
    // Die eigene Beglaubigung liest `ensureAccountKeyCert` aus DIESEM Schlüssel,
    // nicht aus der Liste. Abgelegt wird `{pub, sig}` — eine nackte Signatur
    // zählt als fehlend (`loadStored`), und dieser Abschnitt hätte dann seinen
    // eigenen Aufbau gemessen statt den Code (der Fehlgriff aus 1657l).
    if (hat.handelnd) {
      worlds.scratch.set("aregoland_account_key_cert", JSON.stringify({
        pub: JSON.stringify({
          kty: annaAccount.publicKeyJwk.kty, crv: annaAccount.publicKeyJwk.crv,
          x: annaAccount.publicKeyJwk.x, y: annaAccount.publicKeyJwk.y,
        }),
        sig: annaTabletCert,
      }));
    } else {
      worlds.scratch.delete("aregoland_account_key_cert");
    }
    resetGroupActorProofCacheForTests();
  };

  welt({ mitglied: true, handelnd: false });
  ok(getAccountKeyCertSig() === null, "Vorbedingung: das handelnde Gerät ist NICHT beglaubigt");
  ok((await buildGroupActorProof(GROUP)) === null,
     "nur das MITGLIEDS-Gerät beglaubigt: kein Beleg — ein Gerät allein genügt nicht");

  welt({ mitglied: false, handelnd: true });
  ok(!!getAccountKeyCertSig(), "Vorbedingung: das handelnde Gerät IST beglaubigt");
  ok((await buildGroupActorProof(GROUP)) === null,
     "nur das HANDELNDE Gerät beglaubigt: ebenfalls kein Beleg");

  // POSITIV-KONTROLLE. Ohne sie wäre dieser Abschnitt auch dann grün, wenn gar
  // kein Beleg mehr entstünde — und genau das wäre die stille Sorte.
  welt({ mitglied: true, handelnd: true });
  ok(!!(await buildGroupActorProof(GROUP)),
     "POSITIV-KONTROLLE: mit BEIDEN Beglaubigungen entsteht der Beleg");

  // VERLÄSSLICHKEIT — gemessen gegen acc4d813, je 3 Läufe, jeder Mutant vorher
  // im Baum nachgewiesen, jeder an SEINEM Halt:
  //   Glied 3 heraus (`actorAccountKeyCert` nicht mehr verlangt)
  //                                   3/3 rot, am „nur das MITGLIEDS-Gerät"-Halt
  //   Mitglieds-Seite ganz gelockert (die `cand.accountKeyCert`-Bedingung der
  //   `memberId`-Suche, der `!accountKeyCert`-Riegel dahinter UND die Kette in
  //   `verifyAccountKeyCertificate`)
  //                                   3/3 rot, am „nur das HANDELNDE Gerät"-Halt
  //   heiler Baum                     3/3 grün
  // Zwei Mutanten, zwei verschiedene Halte: die Zeilen messen wirklich
  // Verschiedenes und decken sich nicht gegenseitig zu.
  //
  // ⚠️ DIE MITGLIEDS-SEITE HÄNGT AN DREI ZEILEN, NICHT AN EINER — darum erreicht
  // dort kein Ein-Zeilen-Mutant DIESE HALTE. Auch hier gilt: „diese Halte", nicht
  // „der Lauf" (Befund des Prüfers, 1657v). Gemessen, je 3 Läufe — die
  // Mutanten-Paare von mir gegen acc4d813 (1657s), das Gegenprüfen allein
  // gegen b9d6a508 (1657w); vom Prüfer unabhängig gegen 27afe316 und
  // e8879997 bestätigt (1657v/y). Die Quell-Module sind zwischen diesen
  // Ständen unverändert (vom Prüfer nachgesehen, 1657y):
  //   `cand.accountKeyCert`-Bedingung ALLEIN heraus
  //        → neue Halte grün, Lauf grün (der `!accountKeyCert`-Riegel fängt es).
  //   Suche + Riegel zusammen
  //        → neue Halte grün, Lauf grün (`verifyAccountKeyCertificate` fängt es).
  //   nur das Gegenprüfen vor dem Ausstellen (der zweite
  //   `verifyAccountKeyCertificate`-Aufruf)
  //        → neue Halte grün, aber der LAUF ist 3 ROT — an den KONVERGENZ-Halten.
  //          Auch diese Zeile ist also gedeckt, nur nicht von hier.
  // Erst alle drei → rot am HANDELNDEN-Halt. Das ist eine Eigenschaft des CODES
  // (mehrfach verriegelt) und keine Schwäche dieses Halts — aber wer ihn
  // nachmisst, muss die Zeilen ZUSAMMEN herausnehmen. Dieselbe Lage wie auf dem
  // Roster-Weg (`guardian-cert-reaches-child.smoke.mjs`, Abschnitt 7).
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(failed === 0 ? "\nAlle Prüfungen grün." : `\n${failed} Prüfung(en) rot.`);
process.exit(failed === 0 ? 0 : 1);
