// Smoke 1349g — Der EINE Leser für gescannte Codes.
//
// Worum es geht: Bis 1349g lag die Klassifizierung IN `QRCodeScreen.tsx` und
// gehörte damit einem einzigen Bildschirm. Vier weitere Stellen scannten daneben
// mit eigener, viel schmalerer Logik — „ist das mein Typ? nein → nichts tun".
// Zwei davon (Gerät, Verwalter-Code) verwarfen einen fremden Code STUMM und
// scannten weiter; wer den richtigen Code vor den falschen Scanner hielt, bekam
// nichts und erfuhr nicht warum (**P14** in seiner schärfsten Form). Die anderen
// zwei sagten „ungültig" — was auch nicht stimmte: der Code war gültig, nur eben
// woanders zuhause.
//
// Geprüft wird das ECHTE Modul (`src/app/lib/scan-classify.ts`) plus der
// Überweisungs-Leser (`src/app/lib/epc-code.ts`):
//
//   1) Jeder eigene Code wird als das erkannt, was er ist
//   2) Der Design-Code ist kein „Link" mehr — die Reihenfolge trägt das
//   3) …und eine FREMDE Adresse mit `AT1…` darin reisst keinen Design-Dialog auf
//   4) Der Überweisungs-Code wird gelesen, unserer und ein fremder
//   5) `AG1c` hat eine Bedeutung — der Kurzcode; die alte Gestalt ist Bestand
//   6) Was wirklich fremd ist, bleibt fremd (kein Fehlalarm nach unten)
//
// **Warum 2 und 3 zusammen dastehen.** Der Design-Code ist eine Web-Adresse, und
// die Adressen-Regel steht am Ende der Kette — stünde der Design-Zweig nicht
// DAVOR, bliebe er für immer ein „Link öffnen", und bei ausgeschaltetem „Links
// erlauben" gäbe es gar keinen Weg zu ihm. Zieht man ihn nach vorn, ohne genau
// hinzusehen, kippt es ins Gegenteil: `decodeThemeShare` sucht `AT1` plus zehn
// Ziffern IRGENDWO im Text, also risse eine beliebige fremde Adresse mit
// `AT1234567890` darin einen Design-Dialog auf. Beide Fälle zusammen halten die
// Zange; einer allein lässt die jeweils andere Seite offen.
//
// Gegenproben vor dem Eintragen, gemessen (jeder Mutant vorher im Baum
// nachgewiesen, sonst waere „gruen" nur ein nicht angekommener Mutant):
//   Design-Zweig hinter die Adressen-Regel (der alte Zustand) -> 3 von 46 rot
//   Traeger-Pruefung weg (jedes AT1 im Text gilt)             -> 2 rot
//   Ueberweisungs-Zweig ganz weg                              -> 7 rot
//   EPC-Leser ohne Kopf-Pruefung                              -> 1 rot
//
// **Der zweite Mutant hat einen Fehler in DIESER Datei aufgedeckt, nicht im
// Code.** Er blieb zuerst bei 0 rot — die beiden Fremd-Adressen trugen `AT1`
// plus NEUN Ziffern, und die Suche verlangt zehn. Der Fall sah aus, als
// pruefe er die Blanko-Erkennung, und pruefte in Wahrheit nichts. Darum steht
// jetzt eine Vorprobe daneben, die die Proben selbst misst.
//
// Gegen den heilen Stand 6 Laeufe hintereinander: 276 von 276 gruen, kein
// Flaky. ~3,5 s. Deterministisch: kein Netz, kein Server, kein Browser.
//
// Lauf: npx tsx tests/scan-classify.smoke.mjs

// ── Browser-Globals (vor dem Import setzen) ─────────────────────────────────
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
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// `atob` gibt es in Node 22 global; sicherheitshalber nachreichen.
if (typeof globalThis.atob !== "function") {
  globalThis.atob = (b64) => Buffer.from(b64, "base64").toString("binary");
}

const { classifyScanAsync, scanKindLabelKey } = await import("../src/app/lib/scan-classify.ts");
const { buildEpcPayload, parseEpcPayload } = await import("../src/app/lib/epc-code.ts");
const { DONATION_IBAN, DONATION_RECIPIENT } = await import("../src/app/lib/donation.ts");
const { encodeThemeShare, buildThemeShareUrl, loadTheme } = await import("../src/app/lib/theme.ts");
const { stampAregoCode } = await import("../src/app/lib/arego-code.ts");

let fehler = 0;
function pruefe(label, bedingung, zusatz = "") {
  if (bedingung) { console.log(`  ok: ${label}`); return; }
  console.error(`  ✗ ${label}${zusatz ? ` — ${zusatz}` : ""}`);
  fehler++;
}
async function istTyp(label, roh, erwartet) {
  const r = await classifyScanAsync(roh);
  pruefe(label, r.type === erwartet, `erwartet "${erwartet}", bekommen "${r.type}"`);
  return r;
}

// Kein Server in diesem Lauf: ein Kurzcode-Einlösen soll nicht ins Netz greifen.
globalThis.fetch = async () => { throw new Error("kein Netz im Smoke"); };

// ── 1) Jeder eigene Code wird als das erkannt, was er ist ───────────────────
console.log("1) Jeder eigene Code wird als das erkannt, was er ist");

// Haus-Einladung, gestempelt (AG1s) und als Alt-Payload.
await istTyp("Haus-Einladung, gestempelt", stampAregoCode("space", "HX7K2M"), "space-invite");
const hausAlt = Buffer.from(JSON.stringify({ type: "space-invite", spaceId: "s1", spaceName: "Turnhalle" })).toString("base64");
{
  const r = await istTyp("Haus-Einladung, Alt-Payload", hausAlt, "space-invite");
  pruefe("  …mit Haus-Namen", r.type === "space-invite" && r.spaceName === "Turnhalle", JSON.stringify(r));
}

// Verwalter-Code (AG1k) — seit 1357 mit Einmal-Teil (12 Hex-Zeichen).
await istTyp("Verwalter-Code", stampAregoCode("child", "aabbccddeeff00112233aabb.7f3a9c1e2b4d"), "child-link");
// Die Schreibweise ist egal (1357j) — ein Kind mit Feststelltaste muss durchkommen.
await istTyp("Verwalter-Code in Großschreibung", stampAregoCode("child", "AABBCCDDEEFF00112233AABB.7F3A9C1E2B4D"), "child-link");
// 2942d: a 48-bit guardian ID is no code any more — the server certifies only 96 bit.
await istTyp("Verwalter-Code mit kurzer 12-Hex-Kennung", stampAregoCode("child", "aabbccddeeff.7f3a9c1e2b4d"), "unknown");
// Ohne Einmal-Teil ist es seit 1357 KEINER mehr (S10, kein Rückfall).
await istTyp("bare Kennung ohne Einmal-Teil ist kein Verwalter-Code", stampAregoCode("child", "aabbccddeeff"), "unknown");

// Wiederherstellungs-Schlüssel — wird abgefangen, nie eingelöst.
const recovery = Buffer.from(JSON.stringify({ privateKeyJwk: { kty: "EC", d: "geheim" } })).toString("base64");
await istTyp("Wiederherstellungs-Schlüssel", recovery, "recovery");

// Kontakt als voll ausgeschriebenes Payload (Teilen-Link / alter QR).
const kontaktPayload = Buffer.from(JSON.stringify({
  v: 1, deviceId: "AC-1111-2222-3333-4444-5555-6666", displayName: "Testperson",
  publicKeyJwk: { kty: "EC", crv: "P-256", x: "a", y: "b" },
  exp: Date.now() + 300_000, n: "nonce1",
})).toString("base64");
{
  const r = await istTyp("Kontakt als volles Payload", kontaktPayload, "contact");
  // Ein selbst-enthaltendes Payload trägt keinen Anwesenheits-Nachweis — es ist
  // genau das Weiterreichbare, das der Nachweis aus 1349e ausschließen soll.
  pruefe("  …und gilt NICHT als „vor Ort“", r.type === "contact" && r.inPerson === false);
}

// ── 2) Der Design-Code ist kein „Link" mehr ─────────────────────────────────
console.log("2) Der Design-Code wird erkannt, nicht als Web-Adresse abgetan");
const themeCfg = loadTheme();
const themeCode = encodeThemeShare(themeCfg);
const themeUrl = buildThemeShareUrl(themeCfg);
pruefe("Vorprobe: der Code hat die erwartete Form", /^AT1\d{10}$/.test(themeCode), themeCode);
// 3337: the root of aregoland.de shows the house and drops the query — the
// link has to name the app host itself.
pruefe("Der Link zeigt auf die App, nicht auf die Wurzel (3337)", themeUrl === `https://app.aregoland.eu/?theme=${themeCode}`, themeUrl);
await istTyp("Design-Code als Web-Adresse (so steht er im QR)", themeUrl, "theme");
await istTyp("Design-Code nackt (so fügt man ihn ein)", themeCode, "theme");
{
  const r = await classifyScanAsync(themeUrl);
  pruefe("  …und die Einstellungen kommen mit", r.type === "theme" && !!r.config && ["system", "light", "dark"].includes(r.config.mode),
    JSON.stringify(r).slice(0, 120));
}

// ── 3) …aber keine Blanko-Erkennung ─────────────────────────────────────────
console.log("3) Eine FREMDE Adresse mit AT1… darin ist kein Design-Code");
// ACHTUNG bei diesen Proben: `AT1` PLUS ZEHN Ziffern. Mit neun greift die
// Suche gar nicht, und der Fall wäre grün, ohne je etwas geprüft zu haben —
// genau so stand er hier zuerst, und die Gegenprobe hat es aufgedeckt (der
// Mutant „Träger-Prüfung weg" blieb bei 0 rot). Die Vorprobe darunter hält das
// fest, damit es beim nächsten Anfassen nicht wieder passiert.
const fremdMitAt1 = "https://beispiel.invalid/x/AT11234567890/y";
const fremdMitAt1Param = "https://beispiel.invalid/?ref=AT10000000000";
pruefe("Vorprobe: die Proben enthalten wirklich AT1 + 10 Ziffern",
  /AT1\d{10}/.test(fremdMitAt1) && /AT1\d{10}/.test(fremdMitAt1Param));
await istTyp("fremde Adresse mit AT1+10 Ziffern im Pfad", fremdMitAt1, "link");
await istTyp("fremde Adresse mit theme-artigem Parameter", fremdMitAt1Param, "link");
// Und die Gegenrichtung, sonst wäre auch ein Leser grün, der NIE ein Design erkennt:
await istTyp("unsere eigene Adresse dagegen schon", themeUrl, "theme");

// ── 4) Der Überweisungs-Code ────────────────────────────────────────────────
console.log("4) Der Überweisungs-Code wird gelesen — unserer und ein fremder");
const spendenCode = buildEpcPayload(DONATION_RECIPIENT, DONATION_IBAN, "Spende");
{
  const r = await istTyp("unser eigener Spenden-Code", spendenCode, "payment");
  pruefe("  …mit unserer IBAN", r.type === "payment" && r.transfer.iban === DONATION_IBAN.replace(/\s+/g, ""),
    JSON.stringify(r.transfer ?? {}));
  pruefe("  …und dem Empfänger", r.type === "payment" && r.transfer.recipient === DONATION_RECIPIENT);
}
// Ein fremder GiroCode mit Betrag und BIC — Felder, die unserer nie trägt.
const fremdEpc = ["BCD", "002", "1", "SCT", "GENODEF1M04", "Musterverein e.V.",
  "DE02120300000000202051", "EUR12.34", "", "RF18539007547034", "Mitgliedsbeitrag"].join("\n");
{
  const r = await istTyp("fremder GiroCode mit Betrag", fremdEpc, "payment");
  pruefe("  …Betrag kommt roh durch", r.type === "payment" && r.transfer.amount === "EUR12.34", JSON.stringify(r.transfer ?? {}));
  pruefe("  …Zweck kommt durch", r.type === "payment" && r.transfer.purpose === "Mitgliedsbeitrag");
  pruefe("  …BIC kommt durch", r.type === "payment" && r.transfer.bic === "GENODEF1M04");
}
// 2948b: SEPA-Echtzeit (`INST` statt `SCT`) ist derselbe Standard.
{
  const r = await istTyp("fremder GiroCode als Echtzeit-Überweisung (INST)",
    fremdEpc.replace("\nSCT\n", "\nINST\n"), "payment");
  pruefe("  …IBAN kommt durch", r.type === "payment" && r.transfer.iban === "DE02120300000000202051");
}
// Zeilenenden: ein fremder Erzeuger darf CRLF schicken.
pruefe("CRLF wird vertragen", parseEpcPayload(fremdEpc.replace(/\n/g, "\r\n"))?.iban === "DE02120300000000202051");
// Eine zwölfte Zeile ist im Standard erlaubt.
pruefe("eine zwölfte Zeile stört nicht", parseEpcPayload(fremdEpc + "\nAnmerkung")?.purpose === "Mitgliedsbeitrag");
// Und was KEIN Überweisungs-Code ist, wird auch keiner.
for (const kein of [
  ["ohne BCD-Kopf", ["XXX", "002", "1", "SCT", "", "N", "DE02120300000000202051", "", "", "", "Z"].join("\n")],
  ["ohne SCT/INST", ["BCD", "002", "1", "XXX", "", "N", "DE02120300000000202051", "", "", "", "Z"].join("\n")],
  ["ohne IBAN-Form", ["BCD", "002", "1", "SCT", "", "N", "keine-iban", "", "", "", "Z"].join("\n")],
  ["zu wenig Zeilen", ["BCD", "002", "1", "SCT"].join("\n")],
]) {
  pruefe(`kein Überweisungs-Code: ${kein[0]}`, parseEpcPayload(kein[1]) === null);
}

// ── 5) `AG1c` hat eine Bedeutung ────────────────────────────────────────────
console.log("5) Ein Stempel, eine Bedeutung — AG1c ist der Kurzcode");
{
  // Kurzcode + Nachweis: geht an den Server. Ohne Netz ist das „offline" —
  // wichtig ist, dass es als KONTAKT-Weg erkannt wird und nicht als „unbekannt".
  const r = await classifyScanAsync(stampAregoCode("contact", "AB2CD3." + "Q".repeat(28)));
  pruefe("Kurzcode wird als Kontakt-Weg erkannt (hier ohne Netz)",
    r.type === "contact-failed" && r.reason === "offline", JSON.stringify(r));
}
{
  // Die ALTE Gestalt unter demselben Stempel — Bestand, kein zweiter Sinn.
  const r = await istTyp("alte Gestalt (volles Payload unter AG1c) bleibt lesbar", stampAregoCode("contact", kontaktPayload), "contact");
  pruefe("  …ebenfalls nicht „vor Ort“", r.type === "contact" && r.inPerson === false);
}

// ── 6) Was fremd ist, bleibt fremd ──────────────────────────────────────────
console.log("6) Kein Fehlalarm nach unten");
await istTyp("gewöhnliche Web-Adresse", "https://example.org/", "link");
// 597: 2FA-Codes — beide Schemata, auch großgeschrieben; eine Web-Adresse mit
// „otpauth" im Pfad bleibt eine Web-Adresse.
await istTyp("2FA-Code eines Dienstes", "otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub", "otp");
await istTyp("Google-Umzug", "otpauth-migration://offline?data=CgA%3D", "otp");
await istTyp("2FA-Code großgeschrieben", "OTPAUTH://TOTP/X?SECRET=JBSWY3DPEHPK3PXP", "otp");
await istTyp("Web-Adresse mit otpauth im Pfad", "https://example.org/otpauth://x", "link");
// 597am: der Code einer Browser-Erweiterung ist NIE ein Geräte-Code.
await istTyp("Tresor-Erweiterung", "AG1v:abc:def:Q2hyb21l", "vault-device");
await istTyp("blanker Text", "Hallo Welt", "unknown");
await istTyp("leerer Scan", "   ", "unknown");
await istTyp("fremdes base64 ohne bekannte Form", Buffer.from(JSON.stringify({ irgendwas: 1 })).toString("base64"), "unknown");
// 2941i: Text, dessen Anfang nur zufällig sechs Code-Zeichen hat, geht nicht
// als Einlöse-Versuch an den Server (ohne Netz hieße das sonst „offline").
await istTyp("Domain mit sechs Code-Zeichen vor dem Punkt", "Panama.de", "unknown");
await istTyp("kleingeschriebenes Wort aus Code-Zeichen", "garden", "unknown");
{
  const r = await classifyScanAsync("AB2CD3");
  pruefe("blanker großgeschriebener Kurzcode (ältere App) bleibt Kontakt-Weg",
    r.type === "contact-failed" && r.reason === "offline", JSON.stringify(r));
}

// ── Jede Sorte hat einen Namen ──────────────────────────────────────────────
console.log("7) Jeder Typ hat einen Namen, den eine fremde Stelle aussprechen kann");
for (const typ of ["device", "contact", "child-link", "space-invite", "theme", "payment", "recovery", "link", "otp", "vault-device", "unknown"]) {
  const key = scanKindLabelKey(typ);
  pruefe(`  ${typ} → ${key}`, typeof key === "string" && key.startsWith("scan.kind") && (typ === "unknown" || key !== "scan.kindUnknown"));
}

console.log(fehler === 0 ? "\nPASS: ein Leser, alle Sorten." : `\nFAIL: ${fehler} Prüfung(en) gefallen.`);
process.exit(fehler === 0 ? 0 : 1);
