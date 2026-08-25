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
//   • Drift-Wächter: die im Modul gespiegelten Speicher-Schlüssel stehen so
//     auch bei ihren Eigentümer-Modulen.
//
// Läuft als:  npx tsx tests/child-device-aliases.smoke.mjs

import { readFileSync } from "node:fs";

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
globalThis.CustomEvent = class CustomEvent extends Event {
  constructor(type, init) { super(type); this.detail = init?.detail; }
};

const { childDeviceAliases, childAliasSet } = await import("../src/app/lib/child-device-aliases.ts");
const {
  getChildProfile, writeChildProfileEntry, saveLinkedChildrenFromServer, loadLinkedChildren,
} = await import("../src/app/lib/guardian-children.ts");
const {
  setPocketMoneyConfig, getPocketMoneyConfig, loadPocketMoneyLedger, pocketMoneyBalanceCents,
  addPocketMoneyExpense, addPocketMoneyRequest, loadPocketMoneyRequests, ensurePocketMoneyCredits,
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

// Keine Doppel-Gutschrift, wenn zwischen zwei Läufen die Kennung wechselt.
store.set("aregoland_pocket_money_ledger", "[]");
setPocketMoneyConfig({ childId: A, amountCents: 500, rhythm: "weekly", weekday: 6, active: true, configuredBy: V });
const cfg = JSON.parse(store.get("aregoland_pocket_money_config"));
cfg[A].startDate = "2026-06-01";
store.set("aregoland_pocket_money_config", JSON.stringify(cfg));
ensurePocketMoneyCredits(A, "2026-06-15");
const nachA = loadPocketMoneyLedger(A).filter((e) => e.kind === "credit").length;
check("erster Lauf schreibt die fälligen Samstage", nachA === 2);
ensurePocketMoneyCredits(C, "2026-06-15"); // Vertreter gewechselt
check("Lauf unter der neuen Kennung bucht nichts doppelt", loadPocketMoneyLedger(C).filter((e) => e.kind === "credit").length === nachA);
check("und der Stand bleibt", pocketMoneyBalanceCents(A) === 2 * 500);

// ── 4) Familien-Punkte ───────────────────────────────────────────────────────
console.log("Familien-Punkte");
store.set("aregoland_family_rewards", JSON.stringify([
  { id: "t1", childDeviceId: A, points: 1, day: "2026-08-20", awardedBy: V, updatedAt: "2026-08-20T00:00:00Z" },
  { id: "t2", childDeviceId: C, points: 1, day: "2026-08-21", awardedBy: V, updatedAt: "2026-08-21T00:00:00Z" },
  { id: "t3", childDeviceId: D, points: 1, day: "2026-08-21", awardedBy: V, updatedAt: "2026-08-21T00:00:00Z" },
]));
check("Punkte beider Kennungen zählen", familyRewardBalance(B, "2026-08-21").points === 2);
check("fremdes Kind zählt nicht mit", familyRewardBalance(D, "2026-08-21").points === 1);

// ── 5) Eigene Seite (Kind-Zweitgerät) ────────────────────────────────────────
console.log("Eigene Seite");
store.delete("aregoland_linked_children");
store.set("aregoland_identity", JSON.stringify({ deviceId: C }));
store.set("aregoland_account_devices", JSON.stringify({
  [A]: { deviceId: A, isMain: true },
  [C]: { deviceId: C, isMain: false },
}));
const eigene = childDeviceAliases(C);
check("eigenes Gerät kennt seine Konto-Geschwister", eigene[0] === C && eigene.includes(A));
check("Taschengeld des Verwalters ist auf dem Zweitgerät sichtbar", getPocketMoneyConfig(C)?.amountCents === 500);
check("childAliasSet liefert dieselbe Menge", childAliasSet(C).size === eigene.length);

// ── 6) Drift-Wächter für die gespiegelten Speicher-Schlüssel ─────────────────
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
  check(`${schluessel} steht so auch in ${datei.split("/").pop()}`,
    aliasQuelle.includes(`'${schluessel}'`) && beimEigentuemer);
}

console.log(failures === 0 ? "\n✓ alle Checks bestanden" : `\n✗ ${failures} Checks fehlgeschlagen`);
process.exit(failures === 0 ? 0 : 1);
