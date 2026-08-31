// HAUSSTAND AN FREMDE (1274) — was ein Nicht-Mitglied aus einem Haus bekommt.
//
// DER BEFUND: Wer bei einem Haus anklopft, bekam eine Sync-Antwort zurück,
// versiegelt AN IHN — er konnte sie also lesen. Gefiltert war nur, was einen
// eigenen Filter hatte (Roster, Beiträge, Kanäle, Räume, Meldungen). Alles
// daneben fuhr ungeprüft mit: der STUNDENPLAN samt Klarnamen der Lehrkraft, die
// KIND-KONFIGS mit OGS-Zeiten und Bus-Ankunft, Ferien, die ganze Erbfolge,
// Rechte-Matrix, Rollen-Vollmachten, Aufgaben-Vorlagen, Zahlungslage — und
// `visibility`, also die Auskunft „ich bin privat". Das ist der Punkt, an dem es
// vom Datenschutz zum Kinderschutz reicht (R1/R2): wer eine Haus-Kennung erriet
// oder noch kannte, erfuhr, wann ein bestimmtes Kind am Bus steht.
//
// WARUM ES EIN NETZ BRAUCHT: Der Schutz ist eine POSITIVLISTE
// (`GUEST_SYNC_FIELDS` in spaces-domain.ts) — was nicht drinsteht, geht an einen
// Fremden nicht hinaus. Diese Eigenschaft sieht man dem Code nicht an und sie
// bricht leise: Es genügt, dass jemand ein Feld in die Liste schreibt, statt es
// zu begründen, oder dass ein neuer Sende-Weg an ihr vorbeibaut. Beides fällt
// niemandem auf, weil die Antwort verschlüsselt ist und beim Empfänger genau so
// aussieht wie vorher.
//
// Abgesichert (alles gegen die echten Funktionen gerechnet, kein Browser):
//   • Fremder → die Schul-, Erb-, Rollen-, Zahl- und Sichtbarkeits-Felder sind
//     im Payload GAR NICHT DA (nicht bloß leer, siehe unten), und keine der
//     konkreten Angaben (Lehrkraft-Klarname, Kind-Kennung, Bus-Zeit, Ferien-
//     Titel, Notiz) taucht irgendwo im serialisierten Payload auf.
//   • ABWESEND statt LEER ist die eigentliche Zusicherung: die Empfangsseite
//     ersetzt Stundenplan/Ferien/Kind-Zeiten/Vorlagen KOMPLETT, wenn das Feld da
//     ist. Käme die Gast-Antwort mit `[]` statt ohne Feld, räumte sie einem
//     Mitglied, bei dem sie fälschlich landet, den ganzen Stundenplan ab.
//   • Mitglied → bekommt weiterhin ALLES. Das ist der teurere Fehler: ein Sync,
//     der für Mitglieder zu schmal wird, verliert echte Daten.
//   • Geschwister-Gerät eines Mitglieds (1221, `memberDevices`) zählt als das
//     Mitglied und bekommt ebenfalls alles — sonst verschwände das Haus auf dem
//     eigenen Zweitgerät.
//   • Ohne `recipientId` gilt der Fremd-Fall (fail-closed), wie bei
//     `filterMembersForRecipient`.
//   • Die Positivlisten-Eigenschaft selbst: ein Feld, das die Liste NICHT kennt,
//     überlebt `guestSyncPayload` nicht — auch wenn es morgen erfunden wird.
//   • Der Gast-Sync bleibt benutzbar: Name, Beschreibung, Aussehen, öffentliche
//     Kanäle/Beiträge, FSK-Nachweis und Beitritts-Anforderung kommen an. Wer
//     über Einladung/Kurzcode beitritt, ist für jeden Antwortenden ein
//     Nicht-Mitglied — bekäme er nichts, säße er vor einem leeren Haus.
//   • `versionMeta` fährt mit (sonst fiele die LWW-Prüfung aus), aber ohne den
//     Namen des letzten Änderers.
//
// QUELL-GEPRÜFT (nicht gerechnet, weil die Stellen in einem React-Hook liegen,
// der sich nicht einzeln importieren lässt): dass der zweite, handgebaute
// Antwort-Pfad (`space_sync_request` in use-inbox-listener.ts) durch DIESELBE
// Funktion läuft, und dass die vier Voll-Ersetzungen auf der Empfangsseite nur
// noch bei anwesendem Feld greifen. Beides ist im Test als „Quelle" markiert.
//
// Läuft als:  npx tsx tests/space-sync-stranger.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const FOUNDER = "founder@aregoland";
const TEACHER = "lehrerin@aregoland";
const CHILD = "kind-lea@aregoland";
const CHILD_PC = "kind-lea-tablet@aregoland";   // Geschwister-Gerät von CHILD
const STRANGER = "fremder@aregoland";
const SPACE_ID = "space-1274-stranger";

// ── Seed: genau die Daten, um die es geht ───────────────────────────────────
// Vor dem Import gesetzt, damit die Module sie beim ersten Lesen sehen.
store.set("aregoland_timetable_entries", JSON.stringify([
  {
    id: "tt-1", spaceId: SPACE_ID, subject: "Mathematik",
    teacherId: TEACHER, teacherName: "Frau Meier-Hoffmann", room: "Raum 204",
    weekday: 1, startTime: "08:00", endTime: "08:45", status: "normal",
    updatedAt: "2026-02-01T00:00:00.000Z", createdBy: TEACHER,
  },
]));
store.set("aregoland_child_schedule_configs", JSON.stringify([
  {
    id: "cfg-1", childId: CHILD, spaceId: SPACE_ID,
    ogsStart: "13:00", ogsEnd: "16:00",
    busArrival: "07:42", busDeparture: "16:20",
    notes: "Wird montags von der Oma abgeholt",
    updatedBy: FOUNDER, updatedAt: "2026-02-01T00:00:00.000Z",
  },
]));
store.set("aregoland_school_holidays", JSON.stringify([
  { id: "hol-1", spaceId: SPACE_ID, title: "Osterferien Nordrhein", startDate: "2026-03-30", endDate: "2026-04-11", type: "holiday", createdBy: FOUNDER },
]));
store.set("aregoland_space_appearance", JSON.stringify({
  [SPACE_ID]: { icon: { type: "emoji", value: "🏫" }, banner: { type: "color", value: "sky" }, textColor: "dark" },
}));

const { buildSyncPayload, guestSyncPayload } = await import("../src/app/lib/spaces-domain.ts");
const { SpaceVersionStore } = await import("../src/app/lib/gossip.ts");
const { saveTemplates } = await import("../src/app/lib/room-task-templates.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Das Haus ────────────────────────────────────────────────────────────────
const members = [
  { deviceId: FOUNDER, displayName: "Frau Schmidt", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: TEACHER, displayName: "Frau Meier-Hoffmann", role: "admin", roles: ["admin"], joinedAt: "2026-01-02T00:00:00.000Z" },
  {
    deviceId: CHILD, displayName: "Lea Beispielkind", role: "guest", roles: ["schueler"], joinedAt: "2026-01-03T00:00:00.000Z",
    // 1221: Zweitgerät desselben Kindes — muss wie das Mitglied behandelt werden.
    memberDevices: { devices: [{ deviceId: CHILD }, { deviceId: CHILD_PC }] },
  },
];

const space = {
  id: SPACE_ID,
  name: "Klasse 3b",
  description: "Die Klasse von Frau Schmidt",
  template: "school",
  color: "from-purple-600 to-fuchsia-500",
  founderId: FOUNDER,
  members,
  removedMembers: [{ deviceId: "rausgeworfen@aregoland", removedAt: "2026-01-20T00:00:00.000Z" }],
  channels: [
    { id: "ch-pub", spaceId: SPACE_ID, name: "Vorraum", isGlobal: false, readRoles: [], writeRoles: [], public: true, createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "ch-int", spaceId: SPACE_ID, name: "Lehrerzimmer", isGlobal: false, readRoles: ["admin"], writeRoles: ["admin"], public: false, createdAt: "2026-01-01T00:00:00.000Z" },
  ],
  posts: [
    { id: "p-pub", title: "Sommerfest", public: true, createdAt: "2026-01-05T00:00:00.000Z" },
    { id: "p-int", title: "Elternsprechtag Lea", public: false, readRoles: ["admin"], createdAt: "2026-01-05T00:00:00.000Z" },
  ],
  // `rooms` steht in der Positivliste (der Raum-Filter kuerzt sie schon auf
  // Gast-Niveau) — genau darum gehoert hier ein Raum hinein: waere dieser Filter
  // je kaputt, floessen Raum- und Kanal-NAMEN durch die Positivliste hindurch an
  // jeden Fremden, und die Liste allein wuerde es nicht merken.
  rooms: [{
    id: "r-1", spaceId: SPACE_ID, name: "Betreuungsgruppe Lea", creatorId: FOUNDER,
    memberIds: [FOUNDER, CHILD], orgVisibility: "house_members",
    channels: [{ id: "c-r1", spaceId: SPACE_ID, name: "Elternkontakt", isGlobal: false, readRoles: [], writeRoles: [], public: true, createdAt: "2026-01-01T00:00:00.000Z" }],
    createdAt: "2026-01-01T00:00:00.000Z",
  }],
  reports: [{ id: "rep-1", targetRoleId: "admin", note: "Vorfall auf dem Schulhof" }],
  customRoles: [{ id: "schueler", name: "Schüler" }],
  roleMatrix: { updated_at: 1770000000000, signature: "sig-matrix", roles: ["schueler"] },
  alIdGrant: { al_id: "AL-H-KLASSE3B", issued_at: 1770000000000, signature: "sig-alid" },
  tags: ["schule", "klasse3b"],
  visibility: "private",
  paidUntil: "2026-12-31T00:00:00.000Z",
  autoRenew: true,
  payStatus: "active",
  fsk: 6,
  fskLevels: [6, 12],
  fskGrant: { levels: [6, 12], issued_at: 1770000000000, signature: "sig-fsk" },
  joinIdentityRequirement: "fullName",
  restrictReactions: true,
  founderLastSeen: "2026-02-20T09:00:00.000Z",
  heirOrder: [TEACHER],
  inactivitySuccessionDays: 90,
  founderGoneAction: "transfer",
  heirEligibility: "admins",
  founderTransfer: { from: FOUNDER, to: TEACHER, signature: "sig-transfer" },
  roleDelegations: [{ deviceId: TEACHER, role: "admin", signature: "sig-deleg" }],
};

// Aufgaben-Vorlagen liegen an ihrem eigenen Ort (`loadTemplatesForSpace`).
store.set("aregoland_spaces", JSON.stringify([space]));
saveTemplates(SPACE_ID, [{ id: "tpl-1", spaceId: SPACE_ID, name: "Wochendienst Lea", tasks: [] }]);

// Versions-Meta mit echtem Änderer — sonst wäre das Leeren von `lastChangedBy`
// unten nicht messbar (Default ist ohnehin "").
SpaceVersionStore.increment(SPACE_ID, FOUNDER, "founder");

// Die Felder, die ein Fremder NICHT bekommen darf. Bewusst als Liste: so ist
// „ein neues Feld ist offen" eine Zeile hier und nicht eine vergessene Prüfung.
const VERBOTEN = [
  "timetableEntries", "childScheduleConfigs", "schoolHolidays", "taskTemplates",
  "heirOrder", "founderLastSeen", "founderGoneAction", "inactivitySuccessionDays",
  "heirEligibility", "founderTransfer", "roleDelegations", "roleMatrix",
  "visibility", "paidUntil", "payStatus", "autoRenew",
];

// Die konkreten Angaben, die in keiner Fremd-Antwort auftauchen dürfen — das
// ist der eigentliche Schaden, nicht der Feldname.
const GEHEIM = [
  ["Frau Meier-Hoffmann", "Klarname der Lehrkraft"],
  ["Raum 204", "Raum aus dem Stundenplan"],
  ["07:42", "Bus-Ankunft des Kindes"],
  ["16:20", "Bus-Abfahrt des Kindes"],
  ["Wird montags von der Oma abgeholt", "Notiz zum Kind"],
  [CHILD, "Kind-Kennung aus der Konfig"],
  ["Osterferien Nordrhein", "Ferien-Eintrag"],
  ["Wochendienst Lea", "Aufgaben-Vorlage"],
  ["Lea Beispielkind", "Klarname des Kindes (Roster)"],
  ["Vorfall auf dem Schulhof", "Meldung"],
  ["Elternsprechtag Lea", "nicht-öffentlicher Beitrag"],
  ["Lehrerzimmer", "nicht-öffentlicher Kanal"],
  ["Betreuungsgruppe Lea", "Raum-Name"],
  ["Elternkontakt", "Kanal-Name im Raum"],
  ["sig-transfer", "Übergabe-Unterschrift"],
  ["sig-deleg", "Rollen-Vollmacht"],
  ["sig-matrix", "Rechte-Matrix"],
];

// ── 1) Mitglied bekommt weiter ALLES ────────────────────────────────────────
// Der teurere Fehler zuerst: ein zu schmaler Sync verliert echte Daten.
console.log("\n── Mitglied → voller Stand (der teurere Fehler) ──");
{
  const p = buildSyncPayload(space, TEACHER);
  ok(p.timetableEntries?.length === 1, "Mitglied: Stundenplan kommt an");
  ok(p.childScheduleConfigs?.length === 1, "Mitglied: Kind-Zeiten kommen an");
  ok(p.schoolHolidays?.length === 1, "Mitglied: Ferien kommen an");
  ok(p.taskTemplates?.length === 1, "Mitglied: Aufgaben-Vorlagen kommen an");
  ok(p.visibility === "private", "Mitglied: Sichtbarkeit kommt an");
  ok(p.heirOrder?.length === 1 && p.founderTransfer && p.roleDelegations?.length === 1,
    "Mitglied: Erbfolge, Übergabe und Vollmachten kommen an");
  ok(p.roleMatrix && p.customRoles?.length === 1, "Mitglied: Rechte-Matrix und Rollen kommen an");
  ok(p.paidUntil === space.paidUntil && p.payStatus === "active", "Mitglied: Zahlungslage kommt an");
  ok(p.members.length === 3 && p.removedMembers?.length === 1, "Mitglied: voller Roster samt Grabsteinen");
  ok(p.reports?.length === 1, "Mitglied mit Ziel-Rolle: Meldung kommt an");
  ok(p.channels.some((c) => c.id === "ch-int"), "Mitglied: nicht-öffentlicher Kanal kommt an");
  ok((p.rooms ?? []).some((r) => r.id === "r-1"), "Mitglied: Raum kommt an");
  ok(p.versionMeta?.lastChangedBy === FOUNDER, "Mitglied: Versions-Meta vollständig");
}

// ── 2) Geschwister-Gerät zählt als das Mitglied (1221) ──────────────────────
console.log("\n── Zweitgerät eines Mitglieds → voller Stand ──");
{
  const p = buildSyncPayload(space, CHILD_PC);
  ok(p.timetableEntries?.length === 1, "Zweitgerät: Stundenplan kommt an");
  ok(p.childScheduleConfigs?.length === 1, "Zweitgerät: Kind-Zeiten kommen an");
  ok(p.members.length === 3, "Zweitgerät: voller Roster");
  ok(p.visibility === "private", "Zweitgerät: Sichtbarkeit kommt an");
}

// ── 3) Fremder → die Felder sind GAR NICHT DA ───────────────────────────────
console.log("\n── Fremder → verbotene Felder abwesend ──");
const fremd = buildSyncPayload(space, STRANGER);
for (const feld of VERBOTEN) {
  ok(!(feld in fremd), `Fremder: \`${feld}\` ist im Payload nicht vorhanden`);
}

// ── 4) …und ABWESEND, nicht leer ────────────────────────────────────────────
// Das ist die Zusicherung, an der die Empfangsseite hängt: dort wird komplett
// ersetzt, sobald das Feld DA ist. Ein `[]` wäre also kein Schutz, sondern ein
// Löschbefehl an jedes Mitglied, bei dem so eine Antwort landet.
console.log("\n── Fremder → abwesend statt leer ──");
for (const feld of ["timetableEntries", "schoolHolidays", "childScheduleConfigs", "taskTemplates"]) {
  ok(fremd[feld] === undefined && !(feld in fremd),
    `\`${feld}\`: kein leeres Array — sonst löschte die Antwort den Stand des Empfängers`);
}

// ── 5) Der eigentliche Schaden: keine der Angaben taucht auf ────────────────
console.log("\n── Fremder → keine konkrete Angabe im ganzen Payload ──");
{
  const wire = JSON.stringify(fremd);
  for (const [nadel, was] of GEHEIM) {
    ok(!wire.includes(nadel), `Fremder sieht nicht: ${was}`);
  }
}

// ── 6) Der Gast-Sync bleibt benutzbar ───────────────────────────────────────
// Wer über Einladung/Kurzcode beitritt, ist für jeden Antwortenden ein
// Nicht-Mitglied. Bekäme er nichts, säße er vor einem leeren Haus.
console.log("\n── Fremder → Schaufenster kommt weiter an ──");
{
  ok(fremd.space_id === SPACE_ID && fremd.name === "Klasse 3b", "Name und Kennung kommen an");
  ok(fremd.description === "Die Klasse von Frau Schmidt", "Beschreibung kommt an");
  ok(Array.isArray(fremd.tags) && fremd.tags.includes("schule"), "Schlagworte kommen an");
  ok(fremd.appearance?.icon?.value === "🏫", "Aussehen kommt an");
  ok(fremd.channels.some((c) => c.id === "ch-pub"), "öffentlicher Kanal kommt an");
  ok((fremd.posts ?? []).some((p) => p.id === "p-pub"), "öffentlicher Beitrag kommt an");
  ok(Array.isArray(fremd.rooms) && fremd.rooms.length === 0,
    "…aber KEIN Raum: der Raum-Filter kuerzt sie schon auf Gast-Niveau (`orgVisibility`)");
  ok(fremd.fskGrant?.signature === "sig-fsk", "FSK-Nachweis kommt an (sonst bliebe der Gast auf Stufe 18)");
  ok(fremd.alIdGrant?.al_id === "AL-H-KLASSE3B", "Haus-Kennung kommt an (sonst könnte er das Haus nicht benennen)");
  ok(fremd.joinIdentityRequirement === "fullName", "Beitritts-Anforderung kommt an (sie ist für ihn gemacht)");
  ok(fremd.restrictReactions === true, "Reagier-Beschränkung kommt an");
  ok(Array.isArray(fremd.members) && fremd.members.length === 0, "Roster ist leer (Feld bleibt für die Wire-Form)");
  ok(Array.isArray(fremd.removedMembers) && fremd.removedMembers.length === 0,
    "Grabsteine leer, Feld aber da — die Feld-Anwesenheit sagt „dieser Sender spricht Tombstones\"");
  ok(Array.isArray(fremd.customRoles) && fremd.customRoles.length === 0,
    "customRoles leer (Pflichtfeld der Wire-Form; ohne Matrix-Nachweis ohnehin wirkungslos)");
}

// ── 7) Versions-Meta: da, aber ohne Namen ───────────────────────────────────
console.log("\n── Fremder → Versions-Meta ohne Namen ──");
{
  ok(fremd.versionMeta?.version === 1, "Versions-Meta fährt mit (sonst fiele die LWW-Prüfung aus)");
  ok(fremd.versionMeta?.lastChangedBy === "", "…aber ohne den Namen des letzten Änderers");
  ok(fremd.versionMeta?.lastChangedRole === "founder" && typeof fremd.versionMeta?.lastChangedAt === "string",
    "Rolle und Zeitstempel bleiben — nur sie entscheiden die Reihenfolge (`resolveConflict`)");
}

// ── 8) Ohne recipientId gilt der Fremd-Fall ─────────────────────────────────
console.log("\n── ohne Empfänger → fail-closed ──");
{
  const p = buildSyncPayload(space);
  for (const feld of VERBOTEN) {
    ok(!(feld in p), `ohne Empfänger: \`${feld}\` bleibt draußen`);
  }
  ok(p.members.length === 0, "ohne Empfänger: kein Roster");
  ok(p.name === "Klasse 3b", "ohne Empfänger: Schaufenster bleibt (der Gast-Sync ist nicht unterdrückt)");
}

// ── 9) Die Positivlisten-Eigenschaft selbst ─────────────────────────────────
// Der eigentliche Wert des Umbaus: ein Feld, das die Liste nicht kennt, geht
// nicht hinaus — auch wenn es morgen erfunden wird. Eine Sperrliste hätte diese
// Eigenschaft nicht, und genau daran ist dieser Befund entstanden.
console.log("\n── Positivliste: unbekanntes Feld überlebt nicht ──");
{
  const morgen = guestSyncPayload({
    ...buildSyncPayload(space, TEACHER),
    diagnoseDesKindes: "Asthma",
    elternTelefon: "+49 170 1234567",
  });
  ok(!("diagnoseDesKindes" in morgen), "ein morgen erfundenes Feld geht nicht an Fremde");
  ok(!("elternTelefon" in morgen), "…und auch das zweite nicht");
  ok(!JSON.stringify(morgen).includes("Asthma"), "…sein Inhalt taucht nirgends auf");
  ok(morgen.name === "Klasse 3b", "…das Schaufenster bleibt davon unberührt");
}

// ── 10) Quelle: der zweite Weg läuft durch DIESELBE Funktion ────────────────
// Der handgebaute Antwort-Pfad auf `space_sync_request` liegt in einem
// React-Hook und lässt sich nicht einzeln importieren — hier wird darum die
// Quelle geprüft. Er ist der Weg, der historisch vom Original wegdriftet: eine
// zweite, abgeschriebene Positivliste wäre die nächste Stelle, die beim nächsten
// Feld vergessen wird.
console.log("\n── Quelle: zweiter Antwort-Pfad ──");
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  ok(/guestSyncPayload/.test(inbox),
    "Quelle: der Inbox-Responder kennt die Gast-Positivliste");
  ok(/isSpaceMemberDevice\(\(space\.members \?\? \[\]\) as any\[\], msg\.requester_id\)\s*\n?\s*\?\s*payload\s*\n?\s*:\s*guestSyncPayload\(payload\)/.test(inbox),
    "Quelle: er stellt die Mitglieds-Frage und dampft sonst ein");
  ok(!/sendSpaceSync\(msg\.requester_id, payload\)/.test(inbox),
    "Quelle: der ungefilterte Direktversand ist weg");
}

// ── 11) Quelle: Empfangsseite ersetzt nur bei anwesendem Feld ───────────────
// Die Gegenprobe zur Zusicherung aus Abschnitt 4. Ohne diese vier Guards würde
// eine Gast-Antwort, die bei einem Mitglied landet, dessen Stundenplan, Ferien,
// Kind-Zeiten und Vorlagen abräumen.
console.log("\n── Quelle: Empfangsseite ──");
{
  const inbox = src("src/app/hooks/use-inbox-listener.ts");
  ok(/if \(Array\.isArray\(msg\.taskTemplates\)\) \{\s*\n\s*replaceTaskTemplates/.test(inbox),
    "Quelle: Vorlagen nur bei anwesendem Feld ersetzen");
  ok(!/replaceTaskTemplates\(msg\.space_id, \[\]\)/.test(inbox),
    "Quelle: das else-Leeren der Vorlagen ist weg");
  ok(/if \(Array\.isArray\(\(msg as any\)\.timetableEntries\)\)/.test(inbox),
    "Quelle: Stundenplan nur bei anwesendem Feld ersetzen");
  ok(/if \(Array\.isArray\(\(msg as any\)\.schoolHolidays\)\)/.test(inbox),
    "Quelle: Ferien nur bei anwesendem Feld ersetzen");
  ok(/if \(Array\.isArray\(\(msg as any\)\.childScheduleConfigs\)\)/.test(inbox),
    "Quelle: Kind-Zeiten nur bei anwesendem Feld ersetzen");
  ok(/visibility: msg\.visibility \?\? existing\[idx\]\?\.visibility \?\? 'private'/.test(inbox),
    "Quelle: fehlende Sichtbarkeit lässt den lokalen Wert stehen, statt auf privat zu fallen");
}

// ── Ergebnis ────────────────────────────────────────────────────────────────
console.log("");
if (failed > 0) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("Alle Prüfungen grün.");
