// Smoke 1349e — Der Anwesenheits-Nachweis des Kontakt-QR, Client-Seite.
//
// Worum es geht: Bis 1349e trug der Kontakt-QR nur den 6-Zeichen-Kurzcode. Damit
// riefen „vor Ort gescannt" und „am Telefon durchgesagt" denselben Server-Aufruf
// exakt gleich auf — der Server konnte sie nicht unterscheiden und legte auf
// beide FSK 16. Ein Konto zwischen 6 und 16 hatte danach GAR KEINEN Weg mehr zu
// einem Kontakt (Befund des Testers, 1349d), obwohl drei Stellen ihm den Scan
// zusagen, darunter der Satz, den das Kind liest.
//
// Der Nachweis ist das, was der Kurzcode nicht ist: nicht durchsagbar. Er reist
// NEBEN dem Code im QR (`AG1c:<code>.<nachweis>`) und ersetzt ihn nicht (1356b:
// „Derselbe Code zum Vorlesen am Telefon").
//
// Geprüft wird das ECHTE Modul (`src/app/auth/share.ts`) und die echte
// Verwalter-Warteschlange (`src/app/lib/guardian-relay-outbox.ts`):
//
//   1) Der QR trägt Code UND Nachweis, und beides kommt heil zurück
//   2) Ein verstümmelter Nachweis gilt als keiner (fail-closed, S10)
//   3) Beim Einlösen geht der Nachweis wirklich als Kopfzeile raus —
//      und NICHT in der Adresse (die landet in jedem Zugriffs-Protokoll)
//   4) Ohne Nachweis geht auch keine Kopfzeile raus (der getippte Weg)
//   5) Jede Absage bekommt ihren eigenen Grund statt „unbekannt" (**P14**)
//   6) Die Bitte eines Kindes an seinen Verwalter wartet lokal (Weg B)
//   7) Zwei gescannte Menschen ergeben ZWEI Bitten, nicht eine
//   8) Ohne Verwalter wartet die Bitte trotzdem — die Praemisse des Riegels,
//      der im Schirm davor sitzt
//
// Warum 7 einzeln dasteht: Die Warteschlange fasst gleichartige Meldungen
// zusammen, und der Vorgabe-Schlüssel ist der blosse Meldungs-Typ. Ohne einen
// eigenen Fall in `relayKey` scannt ein Kind zwei Freunde hintereinander — und
// der Verwalter sieht nur den zweiten. Das ist genau die Sorte Ausfall, die
// niemandem auffällt, weil nichts kaputt aussieht.
//
// Gegenproben vor dem Eintragen, gemessen (jeder Mutant vorher im Baum
// nachgewiesen, sonst waere „gruen" nur ein nicht angekommener Mutant):
//   Nachweis wandert in die Adresse statt in die Kopfzeile  -> 2 von 36 rot
//   Nachweis wird gar nicht mitgeschickt                    -> 1 rot
//   Alle Absagen wieder auf einen Grund                     -> 2 rot
//   `relayKey` ohne eigenen Fall (Scan 2 loescht Scan 1)    -> 3 rot
//   Bitte verfaellt statt lokal zu warten                   -> 5 rot
//   Verstuemmelter Nachweis wird durchgewinkt               -> 4 rot
// Gegen den heilen Stand 6 Laeufe hintereinander: 216 von 216 gruen, kein
// Flaky. ~3,7 s. Deterministisch: kein Netz, kein Server, kein Browser —
// `fetch` ist eine Attrappe, der Speicher eine Map.
//
// Lauf: npx tsx tests/contact-presence-proof.smoke.mjs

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
globalThis.WebSocket = { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { contactQrBody, splitContactQrBody, redeemShortCode } = await import("../src/app/auth/share.ts");
const { requestContactApproval } = await import("../src/app/lib/parent-inbox.ts");
const { loadGuardianRelays, relayKey } = await import("../src/app/lib/guardian-relay-outbox.ts");

let fehler = 0;
function pruefe(label, bedingung, zusatz = "") {
  if (bedingung) { console.log(`  ok: ${label}`); return; }
  console.error(`  ✗ ${label}${zusatz ? ` — ${zusatz}` : ""}`);
  fehler++;
}
function gleich(label, ist, soll) {
  pruefe(label, ist === soll, `erwartet ${JSON.stringify(soll)}, bekommen ${JSON.stringify(ist)}`);
}

const CODE = "AB2CD3";
const NACHWEIS = "QWERTZUP34567ABCDEFGHJKLMN89";   // 28 Zeichen aus dem Alphabet

// ── 1) QR trägt beides ───────────────────────────────────────────────────────
console.log("1) Der QR trägt Code UND Nachweis");
gleich("zusammengesetzt", contactQrBody(CODE, NACHWEIS), `${CODE}.${NACHWEIS}`);
{
  const g = splitContactQrBody(contactQrBody(CODE, NACHWEIS));
  gleich("Code kommt heil zurück", g.code, CODE);
  gleich("Nachweis kommt heil zurück", g.presence, NACHWEIS);
}
// Der Kurzcode bleibt allein stehfähig — ein QR aus der Zeit davor.
gleich("ohne Nachweis bleibt der nackte Code", contactQrBody(CODE, null), CODE);
gleich("alter QR: kein Nachweis", splitContactQrBody(CODE).presence, null);
gleich("alter QR: Code trotzdem da", splitContactQrBody(CODE).code, CODE);

// ── 2) Verstümmelter Nachweis gilt als keiner ────────────────────────────────
console.log("2) Ein verstümmelter Nachweis gilt als keiner (fail-closed)");
for (const kaputt of [
  "ZUKURZ",                          // zu kurz
  `${NACHWEIS}X`,                    // zu lang
  "qwertzup34567abcdefghjklmn89",    // klein geschrieben kommt als Groß an
  `${NACHWEIS.slice(0, 27)}0`,       // 0 und 1 sind im Alphabet nicht vorgesehen
  `${NACHWEIS.slice(0, 27)}-`,       // Fremdzeichen
]) {
  const g = splitContactQrBody(`${CODE}.${kaputt}`);
  const erwartet = kaputt.toUpperCase() === NACHWEIS ? NACHWEIS : null;
  pruefe(`„${kaputt.slice(0, 12)}…“ → ${erwartet ? "gilt" : "gilt nicht"}`, g.presence === erwartet,
    `bekommen ${JSON.stringify(g.presence)}`);
  // Und der Code bleibt in JEDEM Fall lesbar — ein kaputter Nachweis darf den
  // Scan nicht ganz verschlucken, er macht ihn nur zum getippten Weg.
  gleich("  …Code bleibt trotzdem lesbar", g.code, CODE);
}

// ── 3/4) Was wirklich auf die Leitung geht ───────────────────────────────────
console.log("3/4) Der Nachweis geht als Kopfzeile raus, nie in der Adresse");
const nutzlast = Buffer.from(JSON.stringify({
  v: 1, deviceId: "AC-1111-2222-3333-4444-5555-6666", displayName: "Testperson",
  publicKeyJwk: { kty: "EC", crv: "P-256", x: "a", y: "b" },
  exp: Date.now() + 300_000, n: "nonce1",
})).toString("base64");

let letzterAufruf = null;
function stubFetch(status, body) {
  globalThis.fetch = async (url, init) => {
    letzterAufruf = { url: String(url), headers: { ...(init?.headers ?? {}) } };
    return {
      status, ok: status >= 200 && status < 300,
      json: async () => body,
    };
  };
}

stubFetch(200, { payload: nutzlast });
{
  const res = await redeemShortCode(CODE, NACHWEIS);
  pruefe("gescannt: Einlösen gelingt", res.ok === true, `bekommen ${JSON.stringify(res)}`);
  pruefe("gescannt: als „vor Ort“ markiert", res.ok && res.inPerson === true);
  gleich("gescannt: Nachweis steht in der Kopfzeile", letzterAufruf.headers["x-arego-presence"], NACHWEIS);
  pruefe("gescannt: Nachweis steht NICHT in der Adresse", !letzterAufruf.url.includes(NACHWEIS),
    `Adresse war ${letzterAufruf.url}`);
  gleich("gescannt: Adresse trägt nur den Code", letzterAufruf.url, `/code/${CODE}`);
}

stubFetch(200, { payload: nutzlast });
{
  letzterAufruf = null;
  const res = await redeemShortCode(CODE);
  pruefe("getippt: Einlösen gelingt", res.ok === true);
  pruefe("getippt: NICHT als „vor Ort“ markiert", res.ok && res.inPerson === false);
  pruefe("getippt: gar keine Nachweis-Kopfzeile",
    !("x-arego-presence" in letzterAufruf.headers),
    `Kopfzeilen: ${JSON.stringify(letzterAufruf.headers)}`);
}

// ── 5) Jede Absage hat ihren eigenen Grund ───────────────────────────────────
//
// Vorher wurde aus JEDEM Nein dasselbe: `null` oder eine geworfene Ausnahme,
// und der Scanner machte daraus „Gescannter Inhalt" plus Roh-Text `AG1c:AB2CD3`
// — als hätte man etwas Fremdes gescannt. Ein „geht nicht" ohne Grund (**P14**).
console.log("5) Jede Absage bekommt ihren eigenen Grund");
const absagen = [
  ["abgelaufen / schon benutzt / für den Tipp-Weg nie da", 404, {}, "not-found"],
  ["der getippte Weg steht diesem Konto nicht offen", 403, { error: "fsk_zu_niedrig", feature: "contact:code-redeem", required: 16 }, "in-person-only"],
  ["eine Absage, die der Mensch nicht auflösen kann", 403, { error: "fsk_zu_niedrig", feature: "contact:qr-scan" }, "blocked"],
  // 2941i: the server answered, it just did not take it — not „offline"
  // („Prüfe deine Verbindung"), the connection stood.
  ["Server kaputt", 500, {}, "retry-later"],
  ["gebremst", 429, {}, "retry-later"],
  ["ohne Sitzung", 401, {}, "retry-later"],
];
for (const [was, status, body, grund] of absagen) {
  stubFetch(status, body);
  const res = await redeemShortCode(CODE);
  pruefe(`${was} → „${grund}“`, res.ok === false && res.reason === grund,
    `bekommen ${JSON.stringify(res)}`);
}
// Server nicht erreichbar: `fetch` wirft, statt zu antworten.
globalThis.fetch = async () => { throw new Error("kein Netz"); };
{
  const res = await redeemShortCode(CODE);
  pruefe("kein Netz → „offline“ (statt einer durchgeworfenen Ausnahme)",
    res.ok === false && res.reason === "offline", `bekommen ${JSON.stringify(res)}`);
}

// ── 6/7) Die Bitte des Kindes an seinen Verwalter ────────────────────────────
console.log("6/7) Die Bitte eines Kindes wartet lokal — und zwar je Mensch eine");
store.clear();
// Ein Kind-Konto mit Verwalter. Ohne Verwalter meldet die Bridge gar nichts,
// und der Test wäre grün, ohne je etwas gemessen zu haben.
localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: "AC-KIND-0001", publicKeyJwk: { kty: "EC", crv: "P-256", x: "k", y: "k" },
  is_child: true, guardians: ["AC-VERWALTER-1"],
}));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, verified: true, method: "parent" }));

requestContactApproval({
  fromDeviceId: "AC-FREUND-A",
  fromDisplayName: "Freund A",
  fromPublicKeyJwk: { kty: "EC", crv: "P-256", x: "a", y: "a" },
});
{
  const wartend = loadGuardianRelays();
  pruefe("die Bitte wartet lokal (Weg B), statt zu verfallen", wartend.length === 1,
    `bekommen ${wartend.length} Einträge`);
  gleich("und sie trägt den richtigen Typ", wartend[0]?.payload?.t, "contact_scan_request");
  gleich("mit dem gescannten Menschen darin", wartend[0]?.payload?.from_device_id, "AC-FREUND-A");
}

requestContactApproval({
  fromDeviceId: "AC-FREUND-B",
  fromDisplayName: "Freund B",
  fromPublicKeyJwk: { kty: "EC", crv: "P-256", x: "b", y: "b" },
});
{
  const wartend = loadGuardianRelays();
  pruefe("zwei gescannte Menschen ergeben ZWEI Bitten", wartend.length === 2,
    `bekommen ${wartend.length} — der zweite Scan hat den ersten überschrieben`);
}
// Derselbe Mensch zweimal gescannt bleibt EINE Bitte — sonst stapelt sich die
// Warteschlange bei jedem Fehlversuch.
requestContactApproval({ fromDeviceId: "AC-FREUND-A", fromDisplayName: "Freund A" });
gleich("derselbe Mensch zweimal bleibt eine Bitte", loadGuardianRelays().length, 2);

// Der Schlüssel direkt gemessen — er ist die Ursache der beiden Fälle darüber.
pruefe("der Dedupe-Schlüssel hängt am Menschen, nicht nur am Typ",
  relayKey({ t: "contact_scan_request", from_device_id: "AC-X" })
    !== relayKey({ t: "contact_scan_request", from_device_id: "AC-Y" }));

// ── 8) Ohne Verwalter reiht sich die Bitte trotzdem ein ─────────────────────
//
// Das ist KEIN Wunsch, sondern die Prämisse eines Riegels weiter vorn. Die
// Warteschlange fragt nicht, ob es überhaupt einen Verwalter gibt — sie legt die
// Meldung hin und wartet, für immer. Erreichbar ist dieser Zustand: löst der
// letzte Verwalter die Verknüpfung, fällt das Konto auf Stufe 0 ohne Nachweis
// zurück (`relockAfterGuardianLoss`), das Kind-Merkmal in der Identität bleibt
// aber stehen — `isChildLocked()` ist dann weiter wahr, `getVerwalter()` leer.
//
// Darum fragt `QRCodeScreen.handleAddContact` VOR dem Absenden nach einem
// Verwalter und zeigt sonst den Mauer-Satz. Ohne diese Frage stünde dort „Bitte
// ist raus" — eine Zusage, die niemand einlösen kann (**P16**). Fällt die
// Prämisse hier je weg (weil die Warteschlange selbst zu prüfen beginnt), wird
// dieser Fall rot und der Riegel dort ist zu überdenken.
console.log("8) Ohne Verwalter wartet die Bitte für immer — darum fragt der Schirm vorher");
store.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: "AC-KIND-0002", publicKeyJwk: { kty: "EC", crv: "P-256", x: "k", y: "k" },
  is_child: true, guardians: [],
}));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 0, verified: false, method: null }));
requestContactApproval({ fromDeviceId: "AC-FREUND-C", fromDisplayName: "Freund C" });
pruefe("die Warteschlange nimmt sie an, obwohl niemand sie je bekommt",
  loadGuardianRelays().length === 1,
  `bekommen ${loadGuardianRelays().length} — die Praemisse des Riegels stimmt nicht mehr`);

console.log(fehler === 0 ? "\nPASS: Anwesenheits-Nachweis, Gründe und Verwalter-Bitte." : `\nFAIL: ${fehler} Prüfung(en) gefallen.`);
process.exit(fehler === 0 ? 0 : 1);
