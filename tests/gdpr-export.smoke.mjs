// Aufgabe 832b — DSGVO-Export MIT Chat-Medien (End-to-End).
//
// Prüft den echten Weg: `analyzeGdprMedia` läuft die Medien-Verweise in den
// Chats ab und zählt Anzahl/Größe je Art; `buildGdprArchive` baut daraus das
// ZIP (daten.json + Ordner medien/ + fehlende-medien.txt). Der Test seedet
// Nachrichten (localStorage) und Medien-Bytes (IndexedDB-Ersatz), ruft die
// echten Funktionen und liest das Archiv mit einem unabhängigen Parser zurück.
//
// Kernpunkte, die NICHT kaputtgehen dürfen:
//   * Bytes kommen unverändert wieder heraus (CRC + Byte-Vergleich).
//   * Ein Verweis ohne Bytes landet sichtbar in fehlende-medien.txt, nicht still weg.
//   * Abgewählte Fotos fehlen im Archiv; Sprachnachrichten/Anhänge bleiben.
//   * Die Konto-Identität kommt NICHT zurück (1714n) — der Export entkernt sie,
//     zurückgeschrieben macht sie das Konto auf diesem Gerät unbrauchbar.
//
// Verlässlichkeit der 1714n-Halte, gemessen gegen 6b787720, je 5 Läufe:
//   heiler Baum 0/5 rot (davor und danach gemessen, beide 0/5).
//   Je Halt ein eigener Mutant, jeder stirbt an einem ANDEREN:
//     `aregoland_identity` wieder in GDPR_KEY_MAP     -> 5/5 rot, allein an
//       „die eigene Identität bleibt unangetastet" (der Kern-Halt).
//     Ausschluss-Eintrag entfernt                     -> rot an „Ausschluss mit
//       Grund" + am bestehenden `gdprUnhandledExportKeys`-Halt.
//     privateKeyJwk auf die Allowlist + isPrivateJwk
//       entschärft                                    -> rot allein am S3-Halt.
//     `profil`-Liste geleert                          -> rot an „der Rest des
//       Profils kommt zurück" (Gegenrichtung: Ausschluss nicht zu breit).
//     `aregoland_identity` aus EXPORT_KEYS            -> rot an der Vorbedingung;
//       sie ist also kein Zierrat, ohne sie prüften die Halte gegen eine leere
//       Datei und wären trivial wahr.
//   Und einer, der GRÜN bleiben muss: der Grund-Text komplett umformuliert
//     -> 0/5 rot. Der Lauf hängt an der FORM (Ausschluss vorhanden, Satz für
//     Menschen), nicht am Wortlaut — eine Umformulierung darf ihn nie rot machen.
//
// 1726 — dazu: was BEWUSST weggelassen wurde, steht als `nicht-im-export.txt`
// im Archiv. Die Entkernung selbst und der Abgleich der beiden Schlüssel-Listen
// lagen in einem Smoke nebenan (im Schnitt 2870a69d gelöscht); hier geht es nur um die
// andere Hälfte — dass der Mensch die Auslassung LESEN kann. Ein Ausschluss, den
// nur der Quelltext kennt, ist für ihn dasselbe wie ein stilles Weglassen.
//
// Verlässlichkeit dieser vier Halte, gemessen gegen faf777a9, je 5 Läufe, jeder
// Mutant vor dem Ablesen als im Baum stehend belegt:
//   heiler Baum (davor und danach)                 -> je 0/5 rot.
//   `zip.addText("nicht-im-export.txt", ...)` tot
//     geschaltet                                   -> 5/5 rot an allen vier
//     Halten des Blocks (der Zettel fehlt ganz).
//   Grund-Zeile durch „(kein Grund)" ersetzt       -> 5/5 rot, ALLEIN am Halt
//     „trägt den Grund im Wortlaut": der Zettel liegt da und nennt den
//     Schlüssel, er sagt nur nicht mehr warum.
//   Datei unbedingt geschrieben, auch mit leerer
//     Liste                                        -> 5/5 rot, allein an der
//     Gegenrichtung „Ohne Auslassung fehlt die Datei". Läge der Zettel in jedem
//     Archiv, läse ihn niemand mehr, wenn er einmal etwas sagt.
//
// Lauf:  npx tsx tests/gdpr-export.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (wie tests/chat-media-orphans.smoke.mjs) ─────────────────
function makeLocalStorage() {
  return new Proxy({}, {
    get(t, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => { t[key] = String(v); };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}
const rows = new Map();
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getAll: () => { const r = {}; queueMicrotask(() => { r.result = [...rows.values()]; r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
    index: () => ({
      openKeyCursor: (range) => {
        const origin = range.lower[0];
        const hits = [...rows.values()].filter((r) => r.origin === origin);
        const req = {};
        let i = 0;
        const step = () => queueMicrotask(() => {
          if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
          const r = hits[i++];
          req.result = { key: [r.origin, r.kind, r.storedAt], primaryKey: r.id, continue: step };
          req.onsuccess?.();
        });
        step();
        return req;
      },
    }),
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => store,
          transaction: () => { const tx = { objectStore: () => store }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
          onversionchange: null,
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}
globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
// Der Import-Graph von gdpr-export.ts zieht Browser-Module (Signal/Push) mit,
// die beim Laden `window`/`navigator` anfassen — hier nur so weit stubben, dass
// der Import durchläuft. Getestet werden analyze/build, nicht diese Module.
const loc = { protocol: "https:", host: "localhost", hostname: "localhost", origin: "https://localhost", href: "https://localhost/" };
globalThis.window = { location: loc, addEventListener: () => {}, removeEventListener: () => {}, navigator: globalThis.navigator };
globalThis.location = loc;

// The delivery door first, as the app reaches it: entered from `chat-media.ts`
// the circle receipt queues build their operations before `circle-receipts.ts`
// is evaluated (`__name is not a function` at load, 3403).
await import("../src/app/lib/delivery-pipeline.ts");
const { putChatMedia, getChatMedia } = await import("../src/app/lib/chat-media.ts");
const {
  analyzeGdprMedia, buildGdprArchive, importGdprData, ACTIVE_PART, snapshotPart,
  collectGdprExport, collectGdprExportFull, importGdprExport, gdprUnhandledExportKeys, GDPR_IMPORT_EXCLUDED,
  collectIdentityParts,
} = await import("../src/app/lib/gdpr-export.ts");

// ── Testdaten ────────────────────────────────────────────────────────────────
const bytesOf = (seed, n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * seed + 13) & 0xff; return b; };
const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

// P2 bewusst > 32 KB (Base64-Chunk-Grenze in bytesToBase64), damit der
// Mehr-Block-Pfad beim Rückspielen mit echten Daten läuft.
const P1 = bytesOf(3, 1000), P2 = bytesOf(5, 50000), V1 = bytesOf(7, 800), F1 = bytesOf(9, 400);

await putChatMedia({ id: "cm-p1", kind: "photo", origin: "direct", dataUrl: dataUrl("image/jpeg", P1), storedAt: "2026-03-10T10:00:00.000Z" });
await putChatMedia({ id: "cm-v1", kind: "voice", origin: "direct", dataUrl: dataUrl("audio/webm", V1), storedAt: "2026-03-10T10:01:00.000Z" });
await putChatMedia({ id: "cm-p2", kind: "photo", origin: "space", dataUrl: dataUrl("image/jpeg", P2), storedAt: "2026-03-11T09:00:00.000Z" });
await putChatMedia({ id: "cm-f1", kind: "file", origin: "space", dataUrl: dataUrl("application/pdf", F1), storedAt: "2026-03-11T09:05:00.000Z" });
// cm-missing wird von einer Nachricht referenziert, aber NICHT abgelegt.

localStorage.setItem("aregoland_msg_room-1", JSON.stringify([
  { id: "m1", type: "image", mediaId: "cm-p1", timestamp: "2026-03-10T10:00:00.000Z" },
  { id: "m2", type: "audio", mediaId: "cm-v1", timestamp: "2026-03-10T10:01:00.000Z" },
  { id: "m3", type: "image", mediaId: "cm-missing", timestamp: "2026-03-10T10:02:00.000Z" },
  { id: "m4", type: "text", text: "kein Medium" },
]));
localStorage.setItem("aregoland_space_chats", JSON.stringify({
  "chan-1": [
    { id: "s1", type: "image", mediaId: "cm-p2", timestamp: "2026-03-11T09:00:00.000Z" },
    { id: "s2", type: "file", mediaId: "cm-f1", fileName: "brief.pdf", timestamp: "2026-03-11T09:05:00.000Z" },
  ],
}));

// ── Analyse ──────────────────────────────────────────────────────────────────
const a = await analyzeGdprMedia();
ok("Fotos: 2 gezählt", a.photo.count === 2);
ok("Fotos-Bytes = P1+P2 (>32KB)", a.photo.bytes === P1.length + P2.length);
ok("Sprachnachrichten: 1", a.voice.count === 1 && a.voice.bytes === V1.length);
ok("Anhänge: 1", a.file.count === 1 && a.file.bytes === F1.length);
ok("fehlend: 1 (cm-missing)", a.missing === 1);
ok("Medien lesbar", a.mediaUnavailable === false);

// ── Unabhängiger ZIP-Parser (store-only, 32-Bit reicht für den Test) ─────────
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ b[i]) & 0xff]; return (c ^ 0xffffffff) >>> 0; };
function parseZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  for (let n = 0; n < count; n++) {
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 32, true);
    const commentLen = dv.getUint16(p + 34, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    const lNameLen = dv.getUint16(localOff + 26, true);
    const lExtraLen = dv.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    out[name] = { crc, data: buf.subarray(start, start + size) };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
const eq = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

// ── Vollständiges Archiv (Fotos + Sprache an) ────────────────────────────────
const exportData = { exportDate: "2026-07-17T00:00:00.000Z", appVersion: "test", categories: [] };
const full = parseZip(Buffer.from(await (await buildGdprArchive(exportData, a, { photos: true, voice: true })).arrayBuffer()));

ok("daten.json enthalten", !!full["daten.json"]);
ok("medien/cm-p1.jpg enthalten + Bytes/CRC ok", !!full["medien/cm-p1.jpg"] && eq(full["medien/cm-p1.jpg"].data, P1) && full["medien/cm-p1.jpg"].crc === crc32(P1));
ok("medien/cm-p2.jpg (Haus) enthalten", !!full["medien/cm-p2.jpg"] && eq(full["medien/cm-p2.jpg"].data, P2));
ok("medien/cm-v1.weba enthalten", !!full["medien/cm-v1.weba"] && eq(full["medien/cm-v1.weba"].data, V1));
ok("medien/cm-f1.pdf (Anhang) enthalten", !!full["medien/cm-f1.pdf"] && eq(full["medien/cm-f1.pdf"].data, F1));
const missTxt = full["fehlende-medien.txt"] ? new TextDecoder().decode(full["fehlende-medien.txt"].data) : "";
ok("fehlende-medien.txt enthalten", !!full["fehlende-medien.txt"]);
ok("fehlende-medien.txt nennt cm-missing", missTxt.includes("cm-missing"));
ok("fehlende-medien.txt in Alltagsdeutsch", missTxt.includes("nicht mehr abrufbar"));

// ── Auswahl: Fotos AUS, Sprache AN ───────────────────────────────────────────
const noPhotos = parseZip(Buffer.from(await (await buildGdprArchive(exportData, a, { photos: false, voice: true })).arrayBuffer()));
ok("Fotos abgewählt → cm-p1 NICHT im Archiv", !noPhotos["medien/cm-p1.jpg"]);
ok("Fotos abgewählt → cm-p2 NICHT im Archiv", !noPhotos["medien/cm-p2.jpg"]);
ok("Sprache bleibt → cm-v1 im Archiv", !!noPhotos["medien/cm-v1.weba"]);
ok("Anhang bleibt immer → cm-f1 im Archiv", !!noPhotos["medien/cm-f1.pdf"]);
ok("Fehl-Liste auch hier vorhanden", !!noPhotos["fehlende-medien.txt"]);

// ── Robustheit: ein Medium mit kaputtem Base64 reißt den Export NICHT ab ──────
// (Regressions-Test zum Prüf-Befund: atob wirft bei nicht-base64-DataURL.)
await putChatMedia({ id: "cm-bad", kind: "file", origin: "direct", dataUrl: "data:text/html,<b>hi</b>", storedAt: "2026-03-12T08:00:00.000Z" });
const room = JSON.parse(localStorage.getItem("aregoland_msg_room-1"));
room.push({ id: "m5", type: "file", mediaId: "cm-bad", fileName: "seite.html", timestamp: "2026-03-12T08:00:00.000Z" });
localStorage.setItem("aregoland_msg_room-1", JSON.stringify(room));

const a2 = await analyzeGdprMedia();
const robust = parseZip(Buffer.from(await (await buildGdprArchive(exportData, a2, { photos: true, voice: true })).arrayBuffer()));
ok("kaputtes Base64: Export bricht NICHT ab (daten.json da)", !!robust["daten.json"]);
ok("kaputtes Base64: gute Medien bleiben im Archiv", !!robust["medien/cm-p1.jpg"] && !!robust["medien/cm-v1.weba"]);
ok("kaputtes Base64: cm-bad NICHT im Archiv", !robust["medien/cm-bad.html"]);
const robustMiss = robust["fehlende-medien.txt"] ? new TextDecoder().decode(robust["fehlende-medien.txt"].data) : "";
ok("kaputtes Base64: cm-bad sichtbar in fehlende-medien.txt", robustMiss.includes("cm-bad"));

// ── 1726: Was bewusst weggelassen wurde, steht IM ARCHIV ─────────────────────
// Die Entkernung selbst prüfte ein Smoke, den der Schnitt 2870a69d gelöscht hat. Hier geht es um
// die andere Hälfte: dass der Mensch sie auch LESEN kann. Ein Ausschluss, den
// nur der Quelltext kennt, ist für ihn dasselbe wie ein stilles Weglassen —
// dieselbe Linie wie fehlende-daten.txt und fehlende-medien.txt.
const mitAusschluss = {
  exportDate: "2026-07-17T00:00:00.000Z", appVersion: "test", categories: [],
  omissions: [{
    key: "aregoland_cloud_index_providers", scope: "field",
    keepFields: ["id", "provider", "label"],
    reason: "Deine angebundenen Cloud-Konten stehen in der Auskunft, die Zugangsdaten dazu nicht.",
  }],
};
const mitZip = parseZip(Buffer.from(await (await buildGdprArchive(mitAusschluss, a2, { photos: true, voice: true })).arrayBuffer()));
const omTxt = mitZip["nicht-im-export.txt"] ? new TextDecoder().decode(mitZip["nicht-im-export.txt"].data) : "";
ok("nicht-im-export.txt liegt im Archiv", !!mitZip["nicht-im-export.txt"]);
ok("nicht-im-export.txt nennt den Schlüssel", omTxt.includes("aregoland_cloud_index_providers"));
ok("nicht-im-export.txt trägt den Grund im Wortlaut", omTxt.includes("Zugangsdaten dazu nicht"));
ok("nicht-im-export.txt sagt, dass ein zweiter Versuch nicht hilft", omTxt.includes("zweiter Versuch"));
// Gegenrichtung: ohne Auslassung keine Datei — sonst läge in jedem Archiv ein
// Zettel, der nichts sagt, und niemand läse ihn mehr, wenn er einmal etwas sagt.
ok("Ohne Auslassung fehlt die Datei", !full["nicht-im-export.txt"]);

// ── Rückspielen (832c): Export → neues Gerät → Import stellt Medien wieder her ─
const eqB64 = (dataUrl, bytes) => {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Buffer.compare(Buffer.from(b64, "base64"), Buffer.from(bytes)) === 0;
};
// daten.json muss die echten Nachrichten tragen, damit der Import Art/Herkunft je mediaId kennt.
const exportDataFull = {
  exportDate: "2026-07-17T00:00:00.000Z", appVersion: "test",
  categories: [
    { category: "spaces", data: { aregoland_space_chats: JSON.parse(localStorage.getItem("aregoland_space_chats")) } },
    { category: "chats", data: { "aregoland_msg_room-1": JSON.parse(localStorage.getItem("aregoland_msg_room-1")) } },
  ],
};
const a3 = await analyzeGdprMedia();
const rtBytes = new Uint8Array(await (await buildGdprArchive(exportDataFull, a3, { photos: true, voice: true })).arrayBuffer());

// Neues Gerät simulieren: Medien-DB leer, Nachrichten weg.
rows.clear();
localStorage.removeItem("aregoland_msg_room-1");
localStorage.removeItem("aregoland_space_chats");

const res = await importGdprData(rtBytes);
ok("Import: als Archiv erkannt", res.fromArchive === true);
ok("Import: 4 Medien zurückgeschrieben", res.restoredMedia === 4);
const backP1 = await getChatMedia("cm-p1");
ok("Import: cm-p1 wieder in der Medien-DB", !!backP1);
ok("Import: cm-p1 Bytes unverändert (Round-Trip)", !!backP1 && eqB64(backP1.dataUrl, P1));
ok("Import: cm-v1 (Sprache) wieder da", !!(await getChatMedia("cm-v1")));
ok("Import: cm-f1 (Anhang, Haus) wieder da", !!(await getChatMedia("cm-f1")));
ok("Import: Nachrichten zurückgeschrieben", !!localStorage.getItem("aregoland_msg_room-1") && !!localStorage.getItem("aregoland_space_chats"));
ok("Import: fehlende Bilder gezählt (cm-missing)", res.missingPhotos === 1);
ok("Import: fehlende Anhänge gezählt (cm-bad)", res.missingFiles === 1);
ok("Import: keine fehlende Sprache", res.missingVoice === 0);

// ── Alt-Format: reine JSON-Datei (ohne Medien) läuft weiter ──────────────────
rows.clear();
localStorage.removeItem("aregoland_msg_room-1");
const jsonRes = await importGdprData(new TextEncoder().encode(JSON.stringify(exportDataFull)));
ok("Alt-JSON: NICHT als Archiv erkannt", jsonRes.fromArchive === false);
ok("Alt-JSON: 0 Medien (Format hat keine)", jsonRes.restoredMedia === 0);
ok("Alt-JSON: Nachrichten trotzdem zurück", !!localStorage.getItem("aregoland_msg_room-1"));
ok("Alt-JSON: alle referenzierten Medien als fehlend gezählt", (jsonRes.missingPhotos + jsonRes.missingVoice + jsonRes.missingFiles) === 6);

// ── 1272: Der Weg ins Haus — in der Auskunft, aber nicht alles zurück ────────
//
// Zwei getrennte Zusagen, die verschieden brechen:
//   (1) EXPORT: Wer seine Auskunft zieht, sieht, an welchen Häusern er anfragt
//       und um welche ein Kind gebeten hat. Fällt ein Schlüssel aus der Liste,
//       sieht das Archiv weiter vollständig aus — die Auskunft ist dann nicht
//       unvollständig, sondern falsch.
//   (2) IMPORT: Zurück kommt nur die Anfrage-Marke. Die Bitte des Kindes würde
//       die Kachel dauerhaft auf „Verwalter gefragt" stellen (kein Beitreten-
//       Knopf mehr, und der 1220-Ausweg ist für dieselbe Kachel ausgeschlossen),
//       die gehaltene Zusage wäre wieder scharf. Beides muss mit GRUND
//       dastehen — ein absichtlicher Ausschluss und ein vergessener Eintrag
//       sehen sonst gleich aus.

for (const k of Object.keys(localStorage)) localStorage.removeItem(k);

const MARKE = [{ space_id: "haus-1", space_name: "Klasse 7b", gruender_id: "g-1", sent_at: "2026-08-01T10:00:00.000Z" }];
const WUNSCH = ["haus-2", "haus-3"];
const GEHALTEN = [{ space_id: "haus-2", held_at: Date.now(), msg: { type: "join_response", action: "approve", space_name: "Haus b" } }];

localStorage.setItem("aregoland_pending_join_requests", JSON.stringify(MARKE));
localStorage.setItem("aregoland_child_space_join_wish", JSON.stringify(WUNSCH));
localStorage.setItem("aregoland_held_join_responses", JSON.stringify(GEHALTEN));
localStorage.setItem("aregoland_child_guardian_audit", JSON.stringify([{ id: "ga-1", art: "fsk_geaendert" }]));

// 4457e: the export's rules are in the cards module — loaded before a synchronous call.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const beitrittsExport = collectGdprExport();
const beitritte = beitrittsExport.categories.find(c => c.category === "beitritte");

ok("Auskunft: Kategorie `beitritte` da", !!beitritte);
ok("Auskunft: die eigene Anfrage-Marke steht drin (samt Haus-Name)",
  JSON.stringify(beitritte?.data?.aregoland_pending_join_requests) === JSON.stringify(MARKE));
ok("Auskunft: die Bitten des Kindes an seine Verwalter stehen drin",
  JSON.stringify(beitritte?.data?.aregoland_child_space_join_wish) === JSON.stringify(WUNSCH));
ok("Auskunft: die zurückgehaltenen Zusagen stehen drin",
  JSON.stringify(beitritte?.data?.aregoland_held_join_responses) === JSON.stringify(GEHALTEN));

// Neues Gerät: alles weg, dann die Auskunft zurückspielen.
for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
const rueck = importGdprExport(beitrittsExport);

ok("Rückspielen: die Anfrage-Marke ist wieder da (1157-Beleg für eine eintreffende Zusage)",
  localStorage.getItem("aregoland_pending_join_requests") === JSON.stringify(MARKE));
ok("Rückspielen: die Bitte des Kindes wird NICHT wieder gesetzt",
  localStorage.getItem("aregoland_child_space_join_wish") === null);
ok("Rückspielen: die gehaltene Zusage wird NICHT wieder scharf",
  localStorage.getItem("aregoland_held_join_responses") === null);

const grundFuer = (k) => rueck.excludedKeys.find(e => e.key === k);
ok("Rückspielen: der Ausschluss der Bitte steht mit Grund da, nicht als Lücke",
  !!grundFuer("aregoland_child_space_join_wish")?.reason);
ok("Rückspielen: der Ausschluss der gehaltenen Zusage steht mit Grund da",
  !!grundFuer("aregoland_held_join_responses")?.reason);
ok("Rückspielen: der Grund nennt den Ausweg (neu anfragen), statt nur Nein zu sagen",
  /frag .*neu an/i.test(grundFuer("aregoland_child_space_join_wish")?.reason ?? ""));
ok("Rückspielen: nur diese zwei sind ausgeschlossen — die Marke ist NICHT dabei",
  rueck.excludedKeys.length === 2 && !grundFuer("aregoland_pending_join_requests"));

// 1375j hatte den Verwalter-Verlauf in den Export gelegt und die Import-Seite
// vergessen; er fiel danach still durch. Dass er zurückkommt, gehört zur selben
// Zusage wie oben und hing an keiner einzigen Prüfung.
ok("Rückspielen: der Verwalter-Verlauf kommt zurück (war seit 1375j still durchgefallen)",
  !!localStorage.getItem("aregoland_child_guardian_audit"));

// Der Riegel, der genau diese Sorte Vergessen künftig rot macht: zu JEDEM
// exportierten Schlüssel gibt es eine Antwort — zurück oder ausgeschlossen mit
// Grund. Ohne ihn ist eine neue Export-Zeile lautlos halb fertig.
ok("Zu jedem exportierten Schlüssel gibt es eine Antwort beim Rückspielen",
  gdprUnhandledExportKeys().length === 0);
ok("Jeder Ausschluss trägt einen Satz für Menschen",
  Object.values(GDPR_IMPORT_EXCLUDED).every(t => typeof t === "string" && t.length > 40));

// ── 1714n: Die Identität darf beim Rückspielen NICHT über die echte ─────────
// Der Export entkernt sie (S3: privater Schlüssel bleibt auf dem Gerät). Wird
// diese Hülle zurückgeschrieben, überbügelt sie die echte Identität des Geräts
// und die App kommt gar nicht mehr hoch (`software_identity_missing_private_key`,
// weißer Schirm). Gemessen als Gegenprobenpaar: mit Identität 0 Elemente im
// DOM, ohne Identität 6 Kacheln — Kontakte kamen in beiden Läufen zurück.
for (const k of Object.keys(localStorage)) localStorage.removeItem(k);

const ALTE_IDENTITAET = {
  deviceId: "dev-alt", displayName: "Alt", keyType: "software",
  publicKeyJwk: { kty: "EC", crv: "P-256", x: "AA", y: "BB" },
  privateKeyJwk: { kty: "EC", crv: "P-256", x: "AA", y: "BB", d: "GEHEIM" },
};
localStorage.setItem("aregoland_identity", JSON.stringify(ALTE_IDENTITAET));
localStorage.setItem("aregoland_profile", JSON.stringify({ name: "Alt", about: "hallo" }));

const identExport = collectGdprExport();
const profil = identExport.categories.find(c => c.category === "profil");
const identInDatei = profil?.data?.aregoland_identity;

// Vorbedingung: ohne sie prüfen die Halte darunter gegen eine leere Datei und
// wären trivial wahr. Muss also VOR jedem Ablesen stehen und selbst rot werden.
ok("Vorbedingung: die Identität steht überhaupt in der Auskunft",
  !!identInDatei && identInDatei.deviceId === "dev-alt");
ok("Auskunft: der private Schlüssel ist raus, die öffentliche Seite bleibt (S3)",
  !!identInDatei && !("privateKeyJwk" in identInDatei) && !!identInDatei.publicKeyJwk);

// Neues Gerät: es hat seine EIGENE, echte Identität. Genau die darf der Import
// nicht anfassen.
const EIGENE_IDENTITAET = {
  deviceId: "dev-neu", displayName: "Neu", keyType: "software",
  publicKeyJwk: { kty: "EC", crv: "P-256", x: "CC", y: "DD" },
  privateKeyJwk: { kty: "EC", crv: "P-256", x: "CC", y: "DD", d: "MEIN-GEHEIMNIS" },
};
for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
localStorage.setItem("aregoland_identity", JSON.stringify(EIGENE_IDENTITAET));
const identRueck = importGdprExport(identExport);

ok("Rückspielen: die eigene Identität des Geräts bleibt unangetastet",
  localStorage.getItem("aregoland_identity") === JSON.stringify(EIGENE_IDENTITAET));
ok("Rückspielen: der Ausschluss der Identität steht mit Grund da, nicht als Lücke",
  (identRueck.excludedKeys.find(e => e.key === "aregoland_identity")?.reason ?? "").length > 40);
// Gegenrichtung: nicht die ganze Kategorie wegwerfen — der Rest von `profil`
// muss weiter ankommen, sonst wäre der Ausschluss zu breit geraten.
ok("Rückspielen: der Rest des Profils kommt trotzdem zurück",
  !!localStorage.getItem("aregoland_profile"));

// Eine fremde Datei darf den Import nicht abreißen: `constructor` träfe beim
// nackten Zugriff die Prototyp-Kette, und die Schlüssel-Schleife liefe auf etwas
// los, das keine Liste ist.
let prototypOk = true;
try {
  importGdprExport({ exportDate: "x", appVersion: "t", categories: [{ category: "constructor", data: { a: 1 } }] });
} catch { prototypOk = false; }
ok("Import: eine Kategorie namens `constructor` reißt nichts ab", prototypOk);

// ── 2941at: ein schlafendes Profil im selben Archiv ───────────────────────────
// Das schlafende Profil liegt unter `__p_<id>__` (profiles.ts). Seine Quelle
// reicht die Schlüssel ohne Präfix heraus, sein Teil steht in einem eigenen
// Ordner, seine Medien liegen mit denen des aktiven Profils in `medien/`.
for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
await putChatMedia({ id: "cm-p1", kind: "photo", origin: "direct", dataUrl: dataUrl("image/jpeg", P1), storedAt: "2026-03-10T10:00:00.000Z" });
await putChatMedia({ id: "cm-sleep", kind: "photo", origin: "direct", dataUrl: dataUrl("image/jpeg", P1), storedAt: "2026-03-13T08:00:00.000Z" });
localStorage.setItem("aregoland_contacts", JSON.stringify([{ id: "aktiv-kontakt" }]));
localStorage.setItem("aregoland_msg_room-a", JSON.stringify([{ id: "a1", type: "image", mediaId: "cm-p1" }]));
const SP = "__p_prof-2__";
localStorage.setItem(SP + "aregoland_contacts", JSON.stringify([{ id: "schlaf-kontakt" }]));
localStorage.setItem(SP + "aregoland_msg_room-s", JSON.stringify([{ id: "s1", type: "image", mediaId: "cm-sleep" }]));
const sleepSrc = snapshotPart(SP);
const sleepExport = collectGdprExport(sleepSrc);
const activeExport = collectGdprExport(ACTIVE_PART);
const kontakteVon = (e) => JSON.stringify(e.categories.find((c) => c.category === "kontakte")?.data ?? {});
ok("Profil-Teil: das schlafende Profil liest seine eigenen Kontakte", kontakteVon(sleepExport).includes("schlaf-kontakt") && !kontakteVon(sleepExport).includes("aktiv-kontakt"));
ok("Profil-Teil: die Schlüssel stehen ohne Präfix darin", kontakteVon(sleepExport).includes("\"aregoland_contacts\"") && !JSON.stringify(sleepExport).includes(SP));
ok("Profil-Teil: das aktive Profil sieht den Schnappschuss nicht", !kontakteVon(activeExport).includes("schlaf-kontakt"));
const aBoth = await analyzeGdprMedia([ACTIVE_PART, sleepSrc]);
ok("Profil-Teil: die Medien beider Profile werden gezählt", aBoth.photo.count === 2);
const both = parseZip(Buffer.from(await (await buildGdprArchive(activeExport, aBoth, { photos: true, voice: true }, [{ folder: "profil-2-Arbeit/", exportData: sleepExport }])).arrayBuffer()));
ok("Profil-Teil: daten.json oben und im Ordner des Profils", !!both["daten.json"] && !!both["profil-2-Arbeit/daten.json"]);
ok("Profil-Teil: der Ordner trägt den Stand des schlafenden Profils", new TextDecoder().decode(both["profil-2-Arbeit/daten.json"].data).includes("schlaf-kontakt"));
ok("Profil-Teil: beide Medien liegen in medien/", !!both["medien/cm-p1.jpg"] && !!both["medien/cm-sleep.jpg"]);
const onlySleep = parseZip(Buffer.from(await (await buildGdprArchive(null, await analyzeGdprMedia([sleepSrc]), { photos: true, voice: true }, [{ folder: "profil-2/", exportData: sleepExport }])).arrayBuffer()));
ok("Profil-Teil: aktives Profil abgewählt → oben keine daten.json, nur dessen Medien fehlen", !onlySleep["daten.json"] && !!onlySleep["profil-2/daten.json"] && !onlySleep["medien/cm-p1.jpg"] && !!onlySleep["medien/cm-sleep.jpg"]);

// ── 3005: the moment archive is one per DEVICE — only the active profile's part ──
// The cold archive (moment-archive.ts) lies in one IndexedDB for every profile
// on the device. Until 3005 the export handed it out whole: the other
// profiles' moments in `kreis_archiv` and their photos in `medien/`.
// Mutant: `readAllArchivedMoments()` back in gdpr-export.ts → the four
// "fremd" checks and the fail-closed check go red (5 red).
for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
rows.clear();
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "dev-me", publicKeyJwk: { kty: "EC" } }));
const MP = dataUrl("image/jpeg", bytesOf(11, 300));
rows.set("mm-own", { id: "mm-own", dataUrl: MP, kind: "photo", storedAt: "2026-03-01T00:00:00.000Z" });
rows.set("mm-other", { id: "mm-other", dataUrl: MP, kind: "photo", storedAt: "2026-03-01T00:00:00.000Z" });
const moment = (id, author, recipients, extra = {}) => ({
  id, authorDeviceId: author, authorName: "x", text: id, createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z", recipients: recipients.map((deviceId) => ({ deviceId, name: "y" })), ...extra,
});
rows.set("mo-own", moment("mo-own", "dev-me", ["dev-friend"], { mediaId: "mm-own" }));
rows.set("mo-in", moment("mo-in", "dev-friend", ["dev-me", "dev-third"]));
rows.set("mo-other", moment("mo-other", "dev-profile-2", ["dev-stranger"], { mediaId: "mm-other" }));
const fullArch = await collectGdprExportFull(null);
const kreisArchiv = JSON.stringify(fullArch.categories.find((c) => c.category === "kreis_archiv")?.data ?? null);
ok("3005: kreis_archiv holds my own archived moment", kreisArchiv.includes("mo-own"));
ok("3005: kreis_archiv holds a moment addressed to me", kreisArchiv.includes("mo-in"));
ok("3005: kreis_archiv fremd — another profile's moment is not in it", !kreisArchiv.includes("mo-other"));
const archMedia = await analyzeGdprMedia();
const archIds = archMedia.present.map((p) => p.ref.mediaId);
ok("3005: my archived moment's photo goes into medien/", archIds.includes("mm-own"));
ok("3005: medien fremd — another profile's archived photo is not counted", !archIds.includes("mm-other") && !archMedia.missingRefs.some((r) => r.mediaId === "mm-other"));
const archZip = parseZip(Buffer.from(await (await buildGdprArchive(fullArch, archMedia, { photos: true, voice: true })).arrayBuffer()));
ok("3005: zip fremd — another profile's archived photo is not in medien/", !Object.keys(archZip).some((n) => n.includes("mm-other")) && Object.keys(archZip).some((n) => n.includes("mm-own")));
ok("3005: daten.json fremd — no trace of the other profile's moment", !new TextDecoder().decode(archZip["daten.json"].data).includes("mo-other"));
localStorage.removeItem("aregoland_identity");
const noIdent = await collectGdprExportFull(null);
ok("3005: no identity → no archived moment at all (fail-closed)", !JSON.stringify(noIdent).includes("mo-own"));

// ── 3403: the further identities (profiles, 2.7.3) each get their own part ──
// Since H5f a profile is never the active namespace, so only this path reaches
// what the server holds under it. Its request must be signed with ITS key.
{
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const rec = (id, nickname, hidden) => ({ id, deviceIds: [`dev-${id}`], alId: `AL-${id}`, nickname, avatar: null,
    createdAt: "2026-10-01T00:00:00.000Z", hidden, updatedAt: "2026-10-01T00:00:00.000Z" });
  localStorage.setItem("aregoland_identities", JSON.stringify([
    rec("idwork", "Arbeit", false), rec("idsecret", "Geheim", true), rec("idelsewhere", "Verein", false),
  ]));
  localStorage.setItem("aregoland_identity_bindings", JSON.stringify([{ identityId: "idwork", kind: "haus", ref: "space-9" }]));
  localStorage.setItem("aregoland_identity_keys_idwork", JSON.stringify({ identityId: "idwork", deviceId: "dev-idwork",
    publicKeyJwk: pub, privateKeyJwk: priv, eudiHash: "e".repeat(64), profileRoot: "dev-idwork", accountSecret: null }));
  localStorage.setItem("aregoland_identity_keys_idsecret", JSON.stringify({ identityId: "idsecret", deviceId: "dev-idsecret",
    publicKeyJwk: pub, privateKeyJwk: priv, eudiHash: "e".repeat(64), profileRoot: "dev-idsecret", accountSecret: null }));
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const h = init?.headers ?? {};
    const sig = Uint8Array.from(atob(h["x-aregoland-signature"]), (c) => c.charCodeAt(0));
    const dev = decodeURIComponent(String(url).split("/account/export/")[1].split("?")[0]);
    const signed = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, sig,
      new TextEncoder().encode(dev + "account_export" + h["x-aregoland-timestamp"]));
    asked.push({ dev, signed });
    return new Response(JSON.stringify({ export: { konto_geraete: [dev], daten: { al_id_profil: [{ al_id: "AL-idwork" }] } } }), { status: 200 });
  };
  const idParts = await collectIdentityParts(2);
  globalThis.fetch = realFetch;
  const byName = Object.fromEntries(idParts.map((p) => [p.folder, p.exportData]));
  ok("3403: one part per visible identity (hidden left out)", idParts.length === 2
    && "profil-2-Arbeit/" in byName && "profil-3-Verein/" in byName);
  ok("3403: hidden identity — no part, no request, no trace", !JSON.stringify(idParts).includes("idsecret") && !asked.some((a) => a.dev === "dev-idsecret"));
  ok("3403: the server part is asked for the identity's device, signed with its key",
    asked.length === 1 && asked[0].dev === "dev-idwork" && asked[0].signed);
  const work = byName["profil-2-Arbeit/"];
  ok("3403: the identity's server part stands in its folder",
    JSON.stringify(work.categories.find((c) => c.category === "server_konto")?.data ?? null).includes("al_id_profil"));
  const profil = work.categories.find((c) => c.category === "profil")?.data;
  ok("3403: its record and its places stand there", profil?.alId === "AL-idwork" && profil?.orte?.[0]?.ref === "space-9");
  ok("3403: no private key in a profile part", !JSON.stringify(idParts).includes(priv.d));
  const elsewhere = byName["profil-3-Verein/"];
  ok("3403: no key on this device → named gap, not silence",
    elsewhere.gaps?.[0]?.reason === "not_on_this_device" && !elsewhere.categories.some((c) => c.category === "server_konto"));
  const idZip = parseZip(Buffer.from(await (await buildGdprArchive(null, await analyzeGdprMedia([]), { photos: true, voice: true }, idParts)).arrayBuffer()));
  ok("3403: archive carries each profile folder, the gap as fehlende-daten.txt",
    "profil-2-Arbeit/daten.json" in idZip && "profil-3-Verein/fehlende-daten.txt" in idZip);
  for (const k of ["aregoland_identities", "aregoland_identity_bindings", "aregoland_identity_keys_idwork", "aregoland_identity_keys_idsecret"]) localStorage.removeItem(k);
}

console.log(failed === 0 ? "\nAlle Tests bestanden." : `\n${failed} Test(s) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
