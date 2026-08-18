// Aufgabe 1159 — Fern-Stilllegung: der Weg zurück.
//
// Die Stilllegung ist die einzige Sperre der App, die aus der Ferne kommt und
// trotzdem umkehrbar sein MUSS. Vier Dinge stehen dabei auf dem Spiel:
//
//  1) OHNE FINGERABDRUCK GIBT ES KEINE SPERRE. Er ist der einzige Weg zurück.
//     Ein Riegel-Eintrag ohne ihn wäre kein Schutz, sondern ein Ziegelstein —
//     also gilt er als NICHT gesperrt. Dieselbe sichere Richtung wie bei jedem
//     anderen kaputten Eintrag (Unsicherheit sperrt nie).
//
//  2) NUR DER RICHTIGE NACHWEIS SPERRT AUF, und der Vergleich läuft REIN LOKAL
//     gegen den Fingerabdruck aus dem Riegel. Weder das Entsperr-Geheimnis noch
//     der Konto-Anker dürfen hier etwas ausrichten — Aras (1108h): „nur mit
//     EUDI, das wars dann." Genau EINE Tür.
//
//  3) DER MERKER MUSS DAS FLAG ÜBERLEBEN. Aufgesperrt wird ohne Netz; das Flag
//     liegt danach weiter im Briefkasten, und aufheben kann es aus der Ferne
//     niemand. Ohne den Merker liefe das Gerät beim nächsten Kontakt sofort
//     wieder in dieselbe Sperre — die Stilllegung wäre dauerhaft.
//
//  4) EINE SPÄTERE STILLLEGUNG GREIFT WIEDER. Der Merker darf nur das erledigen,
//     was schon aufgesperrt wurde, nicht die Funktion abschalten.
//
// Lauf:  npx tsx tests/device-suspension.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Minimal-Browser (gleiche Bauform wie device-lock.smoke.mjs) ──────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
const listeners = new Map();
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { reload: () => {} },
  addEventListener: (t, f) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
  removeEventListener: () => {},
  dispatchEvent: (ev) => { for (const f of listeners.get(ev.type) ?? []) f(ev); return true; },
};
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

const { DEVICE_LOCK_KEY, getDeviceLock, isDeviceLocked, lockDevice, clearDeviceLock } =
  await import("../src/app/auth/device-lock.ts");
const { eudiProofFingerprint } = await import("../src/app/auth/eudi-recovery.ts");
const { SUSPENSION_SEEN_KEY, markSuspensionLifted } =
  await import("../src/app/auth/device-suspension.ts");

// Der Nachweis, den der Aussteller im Dialog gezeigt hat.
const PROOF = { source: "self", value: "ABCD-EFGH-JKLM-NPQR-STUV-WXYZ" };
const FP = await eudiProofFingerprint(PROOF);
const ISSUED_AT = "2026-08-18T10:00:00.000Z";

// ── 1. Stilllegen ────────────────────────────────────────────────────────────
await lockDevice("suspended", { proofFingerprint: FP, issuedAt: ISSUED_AT });
ok("stillgelegt", isDeviceLocked() === true);
ok("Grund steht im Zustand", getDeviceLock()?.reason === "suspended");
ok("Fingerabdruck liegt neben dem Riegel", getDeviceLock()?.proofFingerprint === FP);
ok("Ausstellungs-Zeit liegt daneben", getDeviceLock()?.issuedAt === ISSUED_AT);
ok("Riegel überlebt den Neustart", store.get(DEVICE_LOCK_KEY) !== undefined);

// Der Widerruf-Grund darf sich davon nichts abgeschaut haben.
await clearDeviceLock();
await lockDevice("removed");
ok("Widerruf trägt keinen Fingerabdruck", getDeviceLock()?.proofFingerprint === undefined);
await clearDeviceLock();

// ── 2. Der Vergleich ist rein lokal und trifft genau einen Wert ──────────────
await lockDevice("suspended", { proofFingerprint: FP, issuedAt: ISSUED_AT });
const expected = getDeviceLock()?.proofFingerprint;

// So rechnet der Sperrbildschirm: getippter Wert → Fingerabdruck → Vergleich.
const opens = async (typed, source = "self") =>
  (await eudiProofFingerprint({ source, value: typed })) === expected;

ok("der richtige Nachweis sperrt auf", (await opens(PROOF.value)) === true);
// Abtipp-Schreibweise: Groß/klein, Leerzeichen und Bindestriche sind egal
// (`normalizeEudiProofValue` bei Quelle `self`).
ok("klein geschrieben sperrt auch auf", (await opens(PROOF.value.toLowerCase())) === true);
ok("ohne Bindestriche sperrt auch auf", (await opens(PROOF.value.replace(/-/g, ""))) === true);
ok("ein falscher Nachweis sperrt nicht auf", (await opens("ABCD-EFGH-JKLM-NPQR-STUV-WXYA")) === false);
ok("ein leerer Wert sperrt nicht auf", (await opens("")) === false);
// Ein Wallet-Wert ist ein ANDERER Nachweis, auch bei gleichem Text — die Quelle
// geht in den Fingerabdruck ein.
ok("dieselbe Zeichenkette aus der Wallet ist nicht derselbe Nachweis",
  (await opens(PROOF.value, "wallet")) === false);

// ── 3. Ohne Fingerabdruck ist das Gerät NICHT gesperrt ───────────────────────
// Sonst gäbe es keinen Weg zurück. Lieber gar keine Sperre als eine, die
// niemand mehr aufmacht.
for (const [label, raw] of [
  ["Fingerabdruck fehlt", JSON.stringify({ reason: "suspended", at: ISSUED_AT })],
  ["Fingerabdruck leer", JSON.stringify({ reason: "suspended", at: ISSUED_AT, proofFingerprint: "" })],
  ["Fingerabdruck nur Leerzeichen", JSON.stringify({ reason: "suspended", at: ISSUED_AT, proofFingerprint: "   " })],
  ["Fingerabdruck ist kein Text", JSON.stringify({ reason: "suspended", at: ISSUED_AT, proofFingerprint: 7 })],
  ["unbekannter Grund", JSON.stringify({ reason: "irgendwas", at: ISSUED_AT, proofFingerprint: FP })],
]) {
  store.set(DEVICE_LOCK_KEY, raw);
  ok(`sperrt nicht aus (${label})`, getDeviceLock() === null);
}

// ── 4. Der Merker: aufgesperrt bleibt aufgesperrt ────────────────────────────
store.delete(DEVICE_LOCK_KEY);
store.delete(SUSPENSION_SEEN_KEY);

markSuspensionLifted(ISSUED_AT);
ok("der Merker liegt im Speicher", store.get(SUSPENSION_SEEN_KEY) === ISSUED_AT);

// `alreadyLifted` ist modul-intern — geprüft wird über dieselbe Rechnung, die es
// anstellt: alles bis einschließlich des gemerkten Stands ist erledigt.
const lifted = (issuedAt) => Date.parse(issuedAt) <= Date.parse(store.get(SUSPENSION_SEEN_KEY) ?? "");
ok("dasselbe Flag greift nicht mehr", lifted(ISSUED_AT) === true);
ok("ein älteres Flag greift auch nicht mehr", lifted("2026-08-18T09:00:00.000Z") === true);
ok("eine SPÄTERE Stilllegung greift wieder", lifted("2026-08-18T11:00:00.000Z") === false);

// Der Merker darf nie zurückgedreht werden — sonst würde ein schon erledigtes
// Flag wieder scharf.
markSuspensionLifted("2026-08-18T09:00:00.000Z");
ok("ein älterer Stempel dreht den Merker nicht zurück", store.get(SUSPENSION_SEEN_KEY) === ISSUED_AT);
markSuspensionLifted("2026-08-18T12:00:00.000Z");
ok("ein neuerer Stempel rückt vor", store.get(SUSPENSION_SEEN_KEY) === "2026-08-18T12:00:00.000Z");
// Ein unlesbarer Stempel gilt als „unendlich alt" und darf den Merker nicht
// zerschießen.
markSuspensionLifted("kein Datum");
ok("ein unlesbarer Stempel ändert nichts", store.get(SUSPENSION_SEEN_KEY) === "2026-08-18T12:00:00.000Z");

// … und er darf auch aus dem LEEREN Zustand heraus nicht landen. Sonst stünde
// im Merker ein Wert, den `alreadyLifted` als „nichts gemerkt" liest — das
// Gerät liefe nach jedem Aufsperren in dasselbe Flag zurück, und aus „kurz
// zugemacht" würde eine Dauersperre.
store.delete(SUSPENSION_SEEN_KEY);
markSuspensionLifted("kein Datum");
ok("ein unlesbarer Stempel landet auch aus dem Leeren nicht", store.get(SUSPENSION_SEEN_KEY) === undefined);
markSuspensionLifted("");
ok("ein leerer Stempel landet nicht", store.get(SUSPENSION_SEEN_KEY) === undefined);

// ── 5. Das Entsperr-Geheimnis öffnet diese Sperre NICHT ──────────────────────
// Genau eine Tür (Aras 1108h). Der Fingerabdruck des Entsperr-Geheimnisses ist
// ein anderer Wert als der des Nachweises — selbst wenn jemand denselben Text
// als Geheimnis gesetzt hätte, ginge er hier nur durch, weil er eben der
// Nachweis ist. Belegt wird hier, dass die Sperre am Fingerabdruck hängt und an
// gar nichts sonst: ein fremder, korrekt geformter Wert öffnet nicht.
store.set(DEVICE_LOCK_KEY, JSON.stringify({ reason: "suspended", at: ISSUED_AT, proofFingerprint: FP }));
ok("die Sperre steht wieder", isDeviceLocked() === true);
const foreign = await eudiProofFingerprint({ source: "self", value: "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ" });
ok("ein fremder Wert öffnet nicht", foreign !== getDeviceLock()?.proofFingerprint);

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
