// Smoke-Test für die Kind-Geräte-Aliasse (src/app/lib/child-device-aliases.ts)
// und die kind-gebundenen Speicher, die darauf lesen.
//
// Der Fall dahinter (Deckblatt 1347, Aras 1336b/c): Ein Kind hat mehrere Geräte.
// Wird auf EINEM davon der Speicher geleert und das Gerät neu ans Konto gehängt,
// bekommt es eine neue Kennung; fällt ein Gerät weg, rückt beim Verwalter ein
// anderes zum Vertreter der Geräte-Gruppe nach. Alles, was der Verwalter über
// sein Kind hält, hing an genau EINER dieser Kennungen — Profil, Taschengeld und
// Familien-Punkte standen danach leer da, obwohl niemand sie angefasst hatte
// („Eigentlich das ganze Konto ist dann weg").
//
// Abgesichert:
//   • Aliasse über die Gruppen-Kennung (`groupId`) und über die konto-weite
//     AL-ID — und die Abgrenzung: ein FREMDES Kind kommt nie mit herein.
//   • Kind-Profil, Taschengeld (Einstellung, Kassenbuch, Stand, Anfragen) und
//     Familien-Punkte finden ihr Kind unter jeder seiner Kennungen.
//   • Keine Doppel-Gutschrift, wenn die Kennung zwischen zwei Läufen wechselt.
//   • Eigene Seite: ein Gerät findet seinen eigenen Stand über die
//     Konto-Geräte-Liste (Kind-Zweitgerät).
//   • Gedächtnis (1347h): fällt eine Geräte-Zeile aus der Server-Liste, bleibt
//     der Bestand darunter erreichbar — über die Gruppen-Geschichte UND über
//     die AL-ID, auch über zwei Wegfälle hinweg. Wird das Kind gelöst, fällt
//     sein ganzes Gedächtnis mit (R6).
//   • Reisen (1403): das Gedächtnis geht an die eigenen Geräte des Verwalters
//     — gemeldet wird nur NEU Gelerntes (auch was vor der Anmeldung des Topfes
//     gelernt wurde), hereingefaltet wird als VEREINIGUNG, nie zurückgemeldet,
//     eine fremde AL-ID nie übernommen. Ein neues Verwalter-Gerät findet das
//     Kassenbuch über den echten Verteiler (Voll-Stand → applySyncState), und
//     bis dahin sagt die Karte „liegt hier, ohne Zuordnung" statt „nichts da".
//   • Drift-Wächter: die im Modul gespiegelten Speicher-Schlüssel stehen so
//     auch bei ihren Eigentümer-Modulen.
//
// Läuft als:  npx tsx tests/child-device-aliases.smoke.mjs

import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

// ── Uhr: fest auf einem Mittwoch (2579) ──────────────────────────────────────
// Das Taschengeld hier ist wöchentlich zum Samstag; „heute" liest es aus der
// Uhr. Lief der Test an einem Samstag, stand eine Gutschrift mehr im Kassenbuch
// und die Stände stimmten nicht. Die Uhr läuft weiter (Stempel-Vergleiche),
// nur ihr Ausgangspunkt ist fest.
const RealDate = Date;
const clockShift = RealDate.parse("2026-09-23T12:00:00Z") - RealDate.now();
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now() + clockShift])); }
  static now() { return RealDate.now() + clockShift; }
};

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
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const {
  childDeviceAliases, childAliasSet, rememberChildAliases, readChildAliasMemory, mergeChildAliasMemory,
  onChildAliasMemoryChange,
} = await import("../src/app/lib/child-device-aliases.ts");
const {
  getChildProfile, writeChildProfileEntry, saveLinkedChildrenFromServer, loadLinkedChildren,
  removeLinkedChildFromCache,
} = await import("../src/app/lib/guardian-children.ts");
const {
  setPocketMoneyConfig, getPocketMoneyConfig, loadPocketMoneyLedger, pocketMoneyBalanceCents,
  addPocketMoneyExpense, addPocketMoneyRequest, loadPocketMoneyRequests, applyIncomingPocketMoneyEntry,
  hasUnassignedPocketMoney,
} = await import("../src/app/lib/pocket-money.ts");
const { familyRewardBalance } = await import("../src/app/lib/family-rewards.ts");

let failures = 0;
function check(name, cond) {
  console.log(`  ${cond ? "✓" : "✗"} ${name}`);
  if (!cond) failures++;
}

// Emmas drei Geräte: A ist das älteste (Vertreter), C das nach dem
// Speicher-Leeren neu gekoppelte. D gehört einem ANDEREN Kind.
const A = "AC-EMMA-ALT";
const B = "AC-EMMA-HANDY";
const C = "AC-EMMA-NEU";
const D = "AC-ANDERES-KIND";
const V = "AC-VERWALTER";

function setzeKinderliste(rows) {
  store.set("aregoland_linked_children", JSON.stringify(rows));
}

setzeKinderliste([
  { childId: A, displayName: "Emma", alId: "AL-64", groupId: A, fsk_stufe: 0 },
  { childId: B, displayName: "", alId: "AL-64", groupId: A, fsk_stufe: 0 },
  { childId: C, displayName: "", alId: "AL-64", groupId: A, fsk_stufe: 0 },
  { childId: D, displayName: "Kai", alId: "AL-3D", groupId: D, fsk_stufe: 6 },
]);

// ── 1) Aliasse ───────────────────────────────────────────────────────────────
console.log("Aliasse");
const vonA = childDeviceAliases(A);
check("gefragte Kennung steht vorn", vonA[0] === A);
check("alle drei Geräte des Kindes", new Set(vonA).size === 3 && [A, B, C].every((id) => vonA.includes(id)));
check("fremdes Kind bleibt draußen", !vonA.includes(D));
check("vom Zweitgerät aus dieselbe Gruppe", new Set(childDeviceAliases(C)).size === 3 && childDeviceAliases(C)[0] === C);
check("fremdes Kind sieht nur sich", JSON.stringify(childDeviceAliases(D)) === JSON.stringify([D]));
check("unbekannte Kennung bleibt allein", JSON.stringify(childDeviceAliases("AC-NIE-GESEHEN")) === JSON.stringify(["AC-NIE-GESEHEN"]));
check("leere Kennung → leer", childDeviceAliases("").length === 0);

// AL-ID hält die Gruppe auch, wenn die Gruppen-Kennung auseinanderläuft: genau
// der Fall „Gerät ersetzt, der Server rechnet einen neuen Vertreter aus".
setzeKinderliste([
  { childId: B, displayName: "Emma", alId: "AL-64", groupId: B },
  { childId: C, displayName: "", alId: "AL-64", groupId: C },
  { childId: D, displayName: "Kai", alId: "AL-3D", groupId: D },
]);
check("AL-ID hält zwei Geräte zusammen", new Set(childDeviceAliases(B)).size === 2 && childDeviceAliases(B).includes(C));
check("andere AL-ID trennt weiterhin", !childDeviceAliases(B).includes(D));
// Ohne AL-ID (Konto war nie online) darf NICHT gefaltet werden — sonst würden
// zwei namenlose Kinder zu einem.
setzeKinderliste([
  { childId: B, displayName: "", alId: null, groupId: B },
  { childId: D, displayName: "", alId: null, groupId: D },
]);
check("ohne AL-ID keine Faltung", JSON.stringify(childDeviceAliases(B)) === JSON.stringify([B]));

// Hinweis-Weg: das frisch gekoppelte Gerät steht noch in keiner Zeile, bringt
// seine Gruppen-Kennung aber schon mit.
setzeKinderliste([{ childId: A, displayName: "Emma", alId: "AL-64", groupId: A }]);
check("Hinweis findet die Geschwister vorab", childDeviceAliases(C, { groupId: A, alId: "AL-64" }).includes(A));

// ── 2) Kind-Profil ───────────────────────────────────────────────────────────
console.log("Kind-Profil");
setzeKinderliste([
  { childId: A, displayName: "Emma", alId: "AL-64", groupId: A },
  { childId: B, displayName: "", alId: "AL-64", groupId: A },
  { childId: C, displayName: "", alId: "AL-64", groupId: A },
  { childId: D, displayName: "Kai", alId: "AL-3D", groupId: D },
]);
writeChildProfileEntry(A, { firstName: "Emma", lastName: "Beispiel", updatedAt: "2026-08-01T00:00:00Z" });
check("Profil am Vertreter gefunden", getChildProfile(A)?.firstName === "Emma");
check("Profil auch vom neuen Gerät aus", getChildProfile(C)?.firstName === "Emma");
check("fremdes Kind bekommt es nicht", getChildProfile(D) === undefined);
writeChildProfileEntry(C, { firstName: "Emma", nickname: "Emmi", updatedAt: "2026-08-20T00:00:00Z" });
check("bei zwei Ständen gewinnt der jüngste", getChildProfile(B)?.nickname === "Emmi");

// Der Server meldet das neue Gerät zum ersten Mal: der Name muss sofort stehen.
store.delete("aregoland_linked_children");
saveLinkedChildrenFromServer([
  { child_id: A, al_id: "AL-64", group_id: A, fsk_stufe: 0 },
  { child_id: C, al_id: "AL-64", group_id: A, fsk_stufe: 0 },
]);
const nachSync = loadLinkedChildren();
check("frisches Gerät erbt den Namen aus dem Profil", nachSync.find((c) => c.childId === C)?.displayName === "Emmi");
check("und seine AL-ID", nachSync.find((c) => c.childId === C)?.alId === "AL-64");

// ── 3) Taschengeld ───────────────────────────────────────────────────────────
console.log("Taschengeld");
setzeKinderliste([
  { childId: A, displayName: "Emma", alId: "AL-64", groupId: A },
  { childId: B, displayName: "", alId: "AL-64", groupId: A },
  { childId: C, displayName: "", alId: "AL-64", groupId: A },
  { childId: D, displayName: "Kai", alId: "AL-3D", groupId: D },
]);
setPocketMoneyConfig({ childId: A, amountCents: 500, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
check("Einstellung am Vertreter", getPocketMoneyConfig(A)?.amountCents === 500);
check("Einstellung auch unter dem neuen Gerät", getPocketMoneyConfig(C)?.amountCents === 500);
check("fremdes Kind hat keine", getPocketMoneyConfig(D) === null);

addPocketMoneyExpense({ childId: A, amountCents: 200, note: "Eis", createdBy: V });
addPocketMoneyExpense({ childId: C, amountCents: 100, note: "Heft", createdBy: V });
check("Kassenbuch führt beide Kennungen zusammen", loadPocketMoneyLedger(B).length === 2);
check("Stand rechnet über beide", pocketMoneyBalanceCents(B) === -300);
check("fremdes Kind bleibt bei 0", pocketMoneyBalanceCents(D) === 0);

addPocketMoneyRequest({ childId: C, kind: "wish", text: "Springseil", createdBy: C });
check("Anfrage des Kind-Geräts erreicht den Verwalter", loadPocketMoneyRequests(A).length === 1);
check("fremdes Kind sieht sie nicht", loadPocketMoneyRequests(D).length === 0);

// Keine Doppel-Gutschrift, wenn die Kennung wechselt, unter der gelesen wird:
// die Id trägt die Kennung der EINSTELLUNG, also hat jeder Tag genau eine.
store.set("aregoland_pocket_money_ledger", "[]");
setPocketMoneyConfig({ childId: A, amountCents: 500, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
const cfg = JSON.parse(store.get("aregoland_pocket_money_config"));
cfg[A].startDate = "2026-06-01";
cfg[A].history = [];
cfg[A].carried = [];
store.set("aregoland_pocket_money_config", JSON.stringify(cfg));
const nachA = loadPocketMoneyLedger(A, "2026-06-15").filter((e) => e.kind === "credit").length;
check("unter der ersten Kennung: die fälligen Samstage", nachA === 2);
check("unter der neuen Kennung gelesen: nichts doppelt", loadPocketMoneyLedger(C, "2026-06-15").filter((e) => e.kind === "credit").length === nachA);
// Eine gespeicherte Alt-Gutschrift unter der ANDEREN Kennung für denselben Tag
// zählt neben der Einstellung nicht noch einmal.
applyIncomingPocketMoneyEntry({ id: `pm-${C}-2026-06-06`, childId: C, kind: "credit", amountCents: 500, date: "2026-06-06", createdBy: V, createdAt: "2026-06-06T00:00:00Z" });
check("und der Stand bleibt", pocketMoneyBalanceCents(A, "2026-06-15") === 2 * 500 && pocketMoneyBalanceCents(C, "2026-06-15") === 2 * 500);

// ── 4) Familien-Punkte ───────────────────────────────────────────────────────
console.log("Familien-Punkte");
store.set("aregoland_family_rewards", JSON.stringify([
  { id: `t1:${A}`, childDeviceId: A, points: 1, day: "2026-08-20", awardedBy: V, updatedAt: "2026-08-20T00:00:00Z" },
  { id: `t2:${C}`, childDeviceId: C, points: 1, day: "2026-08-21", awardedBy: V, updatedAt: "2026-08-21T00:00:00Z" },
  { id: `t3:${D}`, childDeviceId: D, points: 1, day: "2026-08-21", awardedBy: V, updatedAt: "2026-08-21T00:00:00Z" },
]));
check("Punkte beider Kennungen zählen", familyRewardBalance(B, "2026-08-21").points === 2);
check("fremdes Kind zählt nicht mit", familyRewardBalance(D, "2026-08-21").points === 1);

// ── 5) Eigene Seite (Kind-Zweitgerät) ────────────────────────────────────────
console.log("Eigene Seite");
// Kinder-Liste UND Gedächtnis leeren: hier soll ALLEIN die Konto-Geräte-Liste
// die Aliasse liefern. Ohne das Leeren rettet das Gedächtnis aus den Abschnitten
// davor die Kette — und die Gegenprobe „eigene Konto-Geräte weg" bliebe grün.
store.delete("aregoland_linked_children");
store.delete("aregoland_child_alias_memory");
store.set("aregoland_identity", JSON.stringify({ deviceId: C }));
store.set("aregoland_account_devices", JSON.stringify({
  [A]: { deviceId: A, isMain: true },
  [C]: { deviceId: C, isMain: false },
}));
const eigene = childDeviceAliases(C);
check("eigenes Gerät kennt seine Konto-Geschwister", eigene[0] === C && eigene.includes(A));
check("Taschengeld des Verwalters ist auf dem Zweitgerät sichtbar", getPocketMoneyConfig(C)?.amountCents === 500);
check("childAliasSet liefert dieselbe Menge", childAliasSet(C).size === eigene.length);

// ── 6) Gedächtnis: eine weggefallene Zeile kappt die Brücke NICHT (1347h) ────
console.log("Gedächtnis");
function frischerStand() {
  for (const k of [
    "aregoland_linked_children", "aregoland_child_alias_memory", "aregoland_child_profiles",
    "aregoland_pocket_money_config", "aregoland_pocket_money_ledger", "aregoland_pocket_money_requests",
    "aregoland_identity", "aregoland_account_devices",
  ]) store.delete(k);
}
const M_ALT = "AC-M-ALT", M_HANDY = "AC-M-HANDY", M_NEU = "AC-M-NEU", M_FREMD = "AC-M-FREMD";

// (a) Vertreter-Gerät wird entfernt — die Gruppen-Kennung wandert aufs nächste.
frischerStand();
saveLinkedChildrenFromServer([
  { child_id: M_ALT, al_id: "AL-64", group_id: M_ALT },
  { child_id: M_HANDY, al_id: "AL-64", group_id: M_ALT },
]);
writeChildProfileEntry(M_ALT, { firstName: "Emma", updatedAt: "2026-08-01T00:00:00Z" });
setPocketMoneyConfig({ childId: M_ALT, amountCents: 500, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
addPocketMoneyExpense({ childId: M_ALT, amountCents: 150, note: "Eis", createdBy: V });
check("Aufbau steht", pocketMoneyBalanceCents(M_ALT) === -150 && getChildProfile(M_ALT)?.firstName === "Emma");
// Server meldet das alte Gerät nicht mehr; der Vertreter ist jetzt das Handy.
saveLinkedChildrenFromServer([{ child_id: M_HANDY, al_id: "AL-64", group_id: M_HANDY }]);
check("alte Kennung bleibt erreichbar", childDeviceAliases(M_HANDY).includes(M_ALT));
check("Profil überlebt den Wegfall", getChildProfile(M_HANDY)?.firstName === "Emma");
check("Taschengeld-Einstellung überlebt", getPocketMoneyConfig(M_HANDY)?.amountCents === 500);
check("Stand überlebt (nicht still auf 0)", pocketMoneyBalanceCents(M_HANDY) === -150);
check("Name und Geld kommen GEMEINSAM durch", loadLinkedChildren()[0]?.displayName === "Emma" && pocketMoneyBalanceCents(M_HANDY) === -150);

// (b) Einziges Gerät geleert — es kommt unter NEUER Kennung zurück, nur die
//     AL-ID verbindet noch.
frischerStand();
saveLinkedChildrenFromServer([{ child_id: M_ALT, al_id: "AL-64", group_id: M_ALT }]);
setPocketMoneyConfig({ childId: M_ALT, amountCents: 300, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
addPocketMoneyExpense({ childId: M_ALT, amountCents: 100, note: "Heft", createdBy: V });
saveLinkedChildrenFromServer([{ child_id: M_NEU, al_id: "AL-64", group_id: M_NEU }]);
check("AL-ID trägt über den Kennungs-Wechsel", childDeviceAliases(M_NEU).includes(M_ALT));
check("Kassenbuch des einzigen Geräts überlebt", pocketMoneyBalanceCents(M_NEU) === -100);

// (c) R6: ist das Kind ganz gelöst, fällt sein Gedächtnis mit.
saveLinkedChildrenFromServer([{ child_id: M_FREMD, al_id: "AL-3D", group_id: M_FREMD }]);
check("gelöstes Kind: Gedächtnis geräumt", JSON.stringify(childDeviceAliases(M_NEU)) === JSON.stringify([M_NEU]));
check("nichts vom gelösten Kind bleibt liegen", !(store.get("aregoland_child_alias_memory") ?? "").includes(M_ALT));
check("das verbliebene Kind steht noch drin", (store.get("aregoland_child_alias_memory") ?? "").includes(M_FREMD));
check("fremdes Kind zieht nichts herein", JSON.stringify(childDeviceAliases(M_FREMD)) === JSON.stringify([M_FREMD]));

// (c2) ZWEI Wegfälle nacheinander, und KEINE AL-ID, die aushilft. Nur die
//      Gruppen-Geschichte trägt hier — der Fall, an dem sich zeigt, ob das
//      Weiterziehen beim Aufräumen wirklich läuft und ob mehr als die jüngste
//      Gruppe gemerkt wird.
frischerStand();
const K1 = "AC-K1", K2 = "AC-K2", K3 = "AC-K3";
saveLinkedChildrenFromServer([
  { child_id: K1, al_id: null, group_id: K1 },
  { child_id: K2, al_id: null, group_id: K1 },
]);
setPocketMoneyConfig({ childId: K1, amountCents: 800, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
addPocketMoneyExpense({ childId: K1, amountCents: 250, note: "Kino", createdBy: V });
// K1 fällt weg, K3 kommt dazu — Vertreter ist jetzt K2.
saveLinkedChildrenFromServer([
  { child_id: K2, al_id: null, group_id: K2 },
  { child_id: K3, al_id: null, group_id: K2 },
]);
check("erster Wegfall hält (ohne AL-ID)", pocketMoneyBalanceCents(K2) === -250);
// Jetzt fällt auch K2 weg — nur noch K3 steht in der Liste.
saveLinkedChildrenFromServer([{ child_id: K3, al_id: null, group_id: K3 }]);
check("zweiter Wegfall hält — zwei Glieder Kette", childDeviceAliases(K3).includes(K1) && childDeviceAliases(K3).includes(K2));
check("Kassenbuch über zwei Wegfälle hinweg", pocketMoneyBalanceCents(K3) === -250);
check("Einstellung über zwei Wegfälle hinweg", getPocketMoneyConfig(K3)?.amountCents === 800);
// Und auch diese Kette fällt vollständig, wenn das Kind gelöst wird.
saveLinkedChildrenFromServer([{ child_id: M_FREMD, al_id: "AL-3D", group_id: M_FREMD }]);
check("gelöste Kette wird vollständig geräumt",
  !(store.get("aregoland_child_alias_memory") ?? "").includes(K1)
  && !(store.get("aregoland_child_alias_memory") ?? "").includes(K2)
  && !(store.get("aregoland_child_alias_memory") ?? "").includes(K3));

// (d) Ein einzeln entferntes Kind räumt sein Gedächtnis ebenfalls.
frischerStand();
saveLinkedChildrenFromServer([
  { child_id: M_ALT, al_id: "AL-64", group_id: M_ALT },
  { child_id: M_FREMD, al_id: "AL-3D", group_id: M_FREMD },
]);
removeLinkedChildFromCache(M_ALT);
check("removeLinkedChildFromCache räumt mit", !(store.get("aregoland_child_alias_memory") ?? "").includes(M_ALT));
check("und lässt das andere Kind stehen", (store.get("aregoland_child_alias_memory") ?? "").includes(M_FREMD));
frischerStand();

// ── 7) Reisen: das Gedächtnis geht mit den Geräten des Verwalters (1403) ────
console.log("Reisen");
const itemOf = (id) => readChildAliasMemory().find((i) => i.childId === id) ?? { groups: [], alId: null, changedAt: "" };

// (a) Gelernt, BEVOR der Topf angemeldet ist (erstes Server-Paket beim Start):
//     es wartet und kommt beim Anmelden — sonst reiste es nur im Voll-Stand.
frischerStand();
rememberChildAliases([{ childId: M_ALT, groupId: M_ALT, alId: "AL-64" }]);
let gemeldet = [];
onChildAliasMemoryChange((items) => { gemeldet.push(...items); });
check("vor der Anmeldung Gelerntes kommt beim Anmelden", gemeldet.length === 1 && gemeldet[0].childId === M_ALT
  && gemeldet[0].alId === "AL-64" && gemeldet[0].groups.includes(M_ALT) && !!gemeldet[0].changedAt);

// (b) Gemeldet wird nur NEU Gelerntes — nicht jedes Server-Paket.
gemeldet = [];
const stempelVorher = itemOf(M_ALT).changedAt;
await new Promise((r) => setTimeout(r, 5));
rememberChildAliases([{ childId: M_ALT, groupId: M_ALT, alId: "AL-64" }]);
check("dasselbe Paket noch einmal meldet nichts", gemeldet.length === 0);
check("und rückt den Abgleich-Stempel nicht vor", itemOf(M_ALT).changedAt === stempelVorher);
rememberChildAliases([
  { childId: M_ALT, groupId: M_ALT, alId: "AL-64" },
  { childId: M_HANDY, groupId: M_ALT, alId: "AL-64" },
]);
check("ein neues Gerät wird gemeldet (nur dieses)", gemeldet.length === 1 && gemeldet[0].childId === M_HANDY);
gemeldet = [];
rememberChildAliases([{ childId: M_HANDY, groupId: M_HANDY, alId: "AL-64" }]);
check("eine neue Gruppe wird gemeldet, samt Geschichte", gemeldet.length === 1 && gemeldet[0].childId === M_HANDY
  && gemeldet[0].groups.includes(M_ALT) && gemeldet[0].groups.includes(M_HANDY));
check("und rückt den Stempel vor", itemOf(M_HANDY).changedAt > stempelVorher);

// (c) Hereinfalten: VEREINIGUNG, nicht „jüngster gewinnt"; nie zurückgemeldet.
frischerStand();
gemeldet = [];
rememberChildAliases([{ childId: K2, groupId: K2, alId: null }]);
gemeldet = [];
check("Fern-Eintrag mit anderer Geschichte wird übernommen",
  mergeChildAliasMemory({ childId: K2, groups: [K1], alId: null, changedAt: "2020-01-01T00:00:00Z" }) === true);
check("beide Gruppen stehen danach (älterer Stempel verdrängt nichts)",
  itemOf(K2).groups.includes(K1) && itemOf(K2).groups.includes(K2));
check("Hereingefaltetes geht nicht wieder hinaus", gemeldet.length === 0);
check("derselbe Eintrag noch einmal: nichts Neues",
  mergeChildAliasMemory({ childId: K2, groups: [K1], alId: null, changedAt: "2020-01-01T00:00:00Z" }) === false);
check("AL-ID wird nachgetragen",
  mergeChildAliasMemory({ childId: K2, groups: [K2], alId: "AL-64", changedAt: "2020-01-01T00:00:00Z" }) === true
  && itemOf(K2).alId === "AL-64");
check("eine ANDERE AL-ID wird nie übernommen (anderer Mensch)",
  mergeChildAliasMemory({ childId: K2, groups: [D], alId: "AL-3D", changedAt: "2030-01-01T00:00:00Z" }) === false
  && itemOf(K2).alId === "AL-64" && !itemOf(K2).groups.includes(D));
check("Kaputtes wird verworfen",
  mergeChildAliasMemory({ childId: "", groups: [K1] }) === false
  && mergeChildAliasMemory({ childId: K3, groups: [] }) === false
  && mergeChildAliasMemory(null) === false && !readChildAliasMemory().some((i) => i.childId === K3));

// (d) Das neue Verwalter-Gerät, über den ECHTEN Verteiler. Altes Gerät: das
//     Vertreter-Gerät des Kindes ist weggefallen, das Kassenbuch hängt an ihm.
const { initChildAliasMemorySync, CHILD_ALIAS_MEMORY_EVENT } = await import("../src/app/lib/child-alias-memory-sync.ts");
const { buildFullState, applySyncState, exportChangesSince } = await import("../src/app/lib/sync-engine.ts");
frischerStand();
store.set("aregoland_identity", JSON.stringify({ deviceId: V }));
saveLinkedChildrenFromServer([
  { child_id: M_ALT, al_id: null, group_id: M_ALT },
  { child_id: M_HANDY, al_id: null, group_id: M_ALT },
]);
// Der Merker-Stand VOR der Anmeldung: was danach in der Historie steht, reist
// auch im Delta an ein Gerät, das schon einmal abgeglichen hat.
exportChangesSince(null); // legt die Historie an, falls noch keine liegt
const seqVorher = exportChangesSince(null).maxSeq;
initChildAliasMemorySync();
setPocketMoneyConfig({ childId: M_ALT, amountCents: 500, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
addPocketMoneyExpense({ childId: M_ALT, amountCents: 150, note: "Eis", createdBy: V });
const seqNachAnmeldung = exportChangesSince(null).maxSeq;
await new Promise((r) => setTimeout(r, 5));
saveLinkedChildrenFromServer([{ child_id: M_HANDY, al_id: null, group_id: M_HANDY }]);
check("altes Gerät findet das Kassenbuch", pocketMoneyBalanceCents(M_HANDY) === -150);
const live = exportChangesSince(seqNachAnmeldung);
check("was NACH der Anmeldung gelernt wird, geht sofort hinaus", !live.full
  && live.changes.some((c) => c.pot === "child_alias_memory" && c.id === M_HANDY && c.item.groups.includes(M_HANDY)));
const verlauf = exportChangesSince(seqVorher);
check("gemerkte Zeilen stehen in der Änderungs-Historie (reisen auch im Delta)", !verlauf.full
  && [M_ALT, M_HANDY].every((id) => verlauf.changes.some((c) => c.pot === "child_alias_memory" && c.id === id)));
const vollStand = buildFullState();
check("der Voll-Stand trägt den Topf", (vollStand.pots.child_alias_memory ?? []).length === 2);
// Was ohnehin reist (Kassenbuch, Einstellung) kommt aufs neue Gerät; der
// Kinder-Stand kommt dort frisch vom Server — ohne die weggefallene Zeile.
const reist = ["aregoland_pocket_money_config", "aregoland_pocket_money_ledger"].map((k) => [k, store.get(k)]);
store.clear();
for (const [k, v] of reist) store.set(k, v);
store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-VERWALTER-NEU" }));
saveLinkedChildrenFromServer([{ child_id: M_HANDY, al_id: null, group_id: M_HANDY }]);
const karte = [M_HANDY, "AC-VERWALTER-NEU"];
check("neues Gerät, vor dem Abgleich: Kassenbuch liegt, Weg fehlt", getPocketMoneyConfig(M_HANDY) === null);
check("… und die Karte weiß, dass hier etwas ohne Zuordnung liegt", hasUnassignedPocketMoney(karte) === true);
let karteNeu = 0;
addEventListener(CHILD_ALIAS_MEMORY_EVENT, () => { karteNeu++; });
await applySyncState(vollStand, "AC-VERWALTER");
check("nach dem Abgleich: Einstellung gefunden", getPocketMoneyConfig(M_HANDY)?.amountCents === 500);
check("nach dem Abgleich: Stand gefunden (nicht still 0)", pocketMoneyBalanceCents(M_HANDY) === -150);
check("nichts mehr ohne Zuordnung", hasUnassignedPocketMoney(karte) === false);
check("die Karte wird zum Neulesen geweckt", karteNeu > 0);
saveLinkedChildrenFromServer([{ child_id: M_HANDY, al_id: null, group_id: M_HANDY }]);
check("das nächste Server-Paket räumt den angekommenen Weg nicht weg", pocketMoneyBalanceCents(M_HANDY) === -150);
// Angekommen, BEVOR die Kinder-Liste da ist: bleibt liegen, bis sie kommt.
store.delete("aregoland_child_alias_memory");
store.delete("aregoland_linked_children");
await applySyncState(vollStand, "AC-VERWALTER");
saveLinkedChildrenFromServer([{ child_id: M_HANDY, al_id: null, group_id: M_HANDY }]);
check("Weg vor der Kinder-Liste angekommen: hält trotzdem", pocketMoneyBalanceCents(M_HANDY) === -150);
// Taschengeld eines ANDEREN Kindes zählt nicht als „ohne Zuordnung".
check("zugeordnetes Taschengeld ist kein Fund", hasUnassignedPocketMoney([M_HANDY]) === false);
check("ohne das Kind auf der Karte: sehr wohl", hasUnassignedPocketMoney([M_FREMD]) === true);
// Jede der drei Ablagen zählt für sich: ein Kassenbuch ohne Einstellung
// (Taschengeld pausiert und entfernt) oder nur eine offene Anfrage ist
// genauso ein Fund.
store.delete("aregoland_pocket_money_config");
check("Kassenbuch allein ist ein Fund", hasUnassignedPocketMoney([M_FREMD]) === true);
store.delete("aregoland_pocket_money_ledger");
check("ohne alles: kein Fund", hasUnassignedPocketMoney([M_FREMD]) === false);
addPocketMoneyRequest({ childId: M_ALT, kind: "wish", text: "Ball", createdBy: M_ALT });
check("eine Anfrage allein ist ein Fund", hasUnassignedPocketMoney([M_FREMD]) === true);
frischerStand();

// ── 8) Drift-Wächter für die gespiegelten Speicher-Schlüssel ─────────────────
console.log("Drift-Wächter");
const aliasQuelle = readFileSync(new URL("../src/app/lib/child-device-aliases.ts", import.meta.url), "utf8");
const gespiegelt = [
  ["aregoland_linked_children", "../src/app/lib/guardian-children.ts"],
  ["aregoland_account_devices", "../src/app/lib/account-devices.ts"],
  ["aregoland_identity", "../src/app/auth/identity.ts"],
];
for (const [schluessel, datei] of gespiegelt) {
  const beimEigentuemer = readFileSync(new URL(datei, import.meta.url), "utf8").includes(`"${schluessel}"`)
    || readFileSync(new URL(datei, import.meta.url), "utf8").includes(`'${schluessel}'`);
  warnPoint(aliasQuelle.includes(`'${schluessel}'`) && beimEigentuemer,
    `${schluessel} steht so auch in ${datei.split("/").pop()}`);
}

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
