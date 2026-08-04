// Aufgabe 851, Stufe 2 „Behalten je Gerät" — Chat-Spiegelbild-Reduktion.
//
// Prüft die heikelsten Eigenschaften der Reduktion aufs Spiegelbild:
//  1) Ein reduziertes Medium (dataUrl "") gibt aus der Binär-Quelle `null`
//     zurück — NICHT ein leeres Blob. Sonst lüde der Sicherungs-Motor die leere
//     Hülle hoch und überschriebe beim Zurückholen womöglich das echte Original.
//  2) Reduziert wird NUR, wenn ein Spiegelbild vorliegt/erzeugbar ist — sonst
//     bleibt das Vollbild liegen (eiserne Regel: nie das einzige Exemplar
//     wegwerfen). Ohne Canvas (Node) ist keins erzeugbar → Original unangetastet.
//  3) `getChatMediaView` trennt Vollbild und Spiegelbild sauber.
//
// Browser-Ersatz als Eigenbau (keine fake-indexeddb-Abhängigkeit — braucht Aras'
// Freigabe und lohnt dafür nicht), gleiches Muster wie chat-media-orphans.
//
// Lauf:  npx tsx tests/chat-media-mirror.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (localStorage + IndexedDB) ────────────────────────────────
function makeLocalStorage() {
  const t = {};
  return {
    getItem: (k) => (k in t ? t[k] : null),
    setItem: (k, v) => { t[k] = String(v); },
    removeItem: (k) => { delete t[k]; },
  };
}

const rows = new Map();
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
    index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => store,
          transaction: () => {
            const tx = { objectStore: () => store };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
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
// 940: Reduzieren braucht die ausdrückliche Erlaubnis DIESES Geräts. Sie hängt
// an der Geräte-Kennung aus dem Identitäts-Eintrag — beides hier setzen, sonst
// ist der Riegel zu und keiner der Reduktions-Fälle unten käme überhaupt an.
const TEST_DEVICE = "test-device-1";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: TEST_DEVICE }));
const CONSENT_KEY = "aregoland.media.reduce.consent.v1." + TEST_DEVICE;
const allowReduce = (on) => {
  if (on) localStorage.setItem(CONSENT_KEY, "1");
  else localStorage.removeItem(CONSENT_KEY);
};
allowReduce(true);
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
// Bewusst KEIN document/createImageBitmap: dann ist im Node-Lauf kein Spiegelbild
// erzeugbar — genau die Bedingung für Fall 2 (Original darf nicht fallen).

const {
  putChatMedia,
  getChatMedia,
  getChatMediaView,
  reduceChatMediaToPreview,
  chatMediaBinarySource,
} = await import("../src/app/lib/chat-media.ts");

// Ein Vollbild, groß genug fürs Spiegelbild (≥ 512 KB entpackt). "A" ist gültiges
// Base64 (Null-Bytes); 700 000 Zeichen → ~525 000 Bytes.
const bigDataUrl = "data:image/jpeg;base64," + "A".repeat(700_000);
const smallDataUrl = "data:image/jpeg;base64,AAAA"; // 3 Bytes — zu klein
const seededPreview = "data:image/jpeg;base64,/9j/PREVIEW";
const src = chatMediaBinarySource("direct");

// ── 1) Vollbild: read liefert die Bytes, view zeigt full ─────────────────────
await putChatMedia({ id: "full-1", kind: "photo", origin: "direct", dataUrl: bigDataUrl, storedAt: "2020-01-01T00:00:00.000Z" });
{
  const view = await getChatMediaView("full-1");
  ok("Vollbild: view.full ist da, view.preview leer", view?.full === bigDataUrl && view?.preview === null);
  const blob = await src.read("full-1");
  ok("Vollbild: read liefert ein Blob mit Inhalt", blob !== null && blob.size > 0);
}

// ── 2) Reduziert (mit vorhandenem Spiegelbild): dataUrl leer, read NULL ───────
await putChatMedia({ id: "red-1", kind: "photo", origin: "direct", dataUrl: bigDataUrl, preview: seededPreview, storedAt: "2020-01-01T00:00:00.000Z" });
{
  const did = await reduceChatMediaToPreview("red-1");
  ok("Reduktion mit vorhandenem Spiegelbild greift (freigemachte Bytes > 0)", did > 0);
  ok("… freigemachte Bytes ~ Originalgröße (851s-Kopplung zählt sie)", did > 600_000);
  const media = await getChatMedia("red-1");
  ok("… das Vollbild ist lokal geleert (dataUrl \"\")", media?.dataUrl === "");
  ok("… das Spiegelbild bleibt erhalten", media?.preview === seededPreview);

  const blob = await src.read("red-1");
  ok("KERN: read eines reduzierten Mediums ist null (nicht ein leeres Blob!)", blob === null);
  ok("… has bleibt aber true (Element ist noch da, nur klein)", (await src.has("red-1")) === true);

  const view = await getChatMediaView("red-1");
  ok("… view.full leer, view.preview gesetzt", view?.full === null && view?.preview === seededPreview);
}

// ── 2b) 940: OHNE Erlaubnis wird gar nichts ersetzt ──────────────────────────
// Aras: „nicht eigenständig aufräumen". Der Riegel sitzt am Ersetzer selbst, also
// hilft es einem künftigen Aufrufer nichts, die Prüfung oben zu übergehen.
await putChatMedia({ id: "no-consent-1", kind: "photo", origin: "direct", dataUrl: bigDataUrl, preview: seededPreview, storedAt: "2020-01-01T00:00:00.000Z" });
{
  allowReduce(false);
  const did = await reduceChatMediaToPreview("no-consent-1");
  ok("940: ohne Erlaubnis wird NICHT reduziert (0 Bytes frei)", did === 0);
  const media = await getChatMedia("no-consent-1");
  ok("… das Vollbild bleibt unangetastet, obwohl ein Spiegelbild bereitläge", media?.dataUrl === bigDataUrl);
  // Mit Erlaubnis greift dasselbe Medium sofort — der Schalter ist der einzige
  // Unterschied, es lag nicht an Größe/Art/Spiegelbild.
  allowReduce(true);
  const did2 = await reduceChatMediaToPreview("no-consent-1");
  ok("… mit Erlaubnis greift dasselbe Medium sofort (Riegel war die einzige Ursache)", did2 > 0);
  ok("… und erst jetzt ist das Vollbild geleert", (await getChatMedia("no-consent-1"))?.dataUrl === "");
}

// ── 3) Eiserne Regel: ohne erzeugbares Spiegelbild NICHT reduzieren ──────────
await putChatMedia({ id: "keep-1", kind: "photo", origin: "direct", dataUrl: bigDataUrl, storedAt: "2020-01-01T00:00:00.000Z" });
{
  const did = await reduceChatMediaToPreview("keep-1");
  ok("groß, aber kein Spiegelbild erzeugbar (kein Canvas) → NICHT reduziert (0 Bytes frei)", did === 0);
  const media = await getChatMedia("keep-1");
  ok("… das Vollbild bleibt unangetastet (nie das einzige Exemplar wegwerfen)", media?.dataUrl === bigDataUrl);
}

// ── 4) Zu kleines Medium: keine Reduktion ────────────────────────────────────
await putChatMedia({ id: "small-1", kind: "photo", origin: "direct", dataUrl: smallDataUrl, storedAt: "2020-01-01T00:00:00.000Z" });
{
  const did = await reduceChatMediaToPreview("small-1");
  ok("zu kleines Medium wird gar nicht erst reduziert", did === 0);
  const media = await getChatMedia("small-1");
  ok("… es bleibt als Vollbild liegen", media?.dataUrl === smallDataUrl);
}

// ── 4b) Video MIT Poster-Spiegelbild: reduzieren (851ai — Video als Poster in der Datei-Zeile)
const bigVideoUrl = "data:video/mp4;base64," + "A".repeat(700_000);
await putChatMedia({ id: "vid-1", kind: "photo", origin: "direct", dataUrl: bigVideoUrl, preview: seededPreview, storedAt: "2020-01-01T00:00:00.000Z" });
{
  const did = await reduceChatMediaToPreview("vid-1");
  ok("großes Video mit Poster-Spiegelbild WIRD reduziert (851ai, Bytes frei)", did > 0);
  const media = await getChatMedia("vid-1");
  ok("… das Vollvideo ist lokal geleert (dataUrl \"\")", media?.dataUrl === "");
  ok("… der Poster (preview) bleibt erhalten", media?.preview === seededPreview);
  ok("… read eines reduzierten Videos ist null (nicht leeres Blob)", (await src.read("vid-1")) === null);
}

// ── 5) Fehlt das Medium ganz: read/view robust ───────────────────────────────
{
  ok("read auf ein fehlendes Medium ist null", (await src.read("gibt-es-nicht")) === null);
  ok("view auf ein fehlendes Medium ist null", (await getChatMediaView("gibt-es-nicht")) === null);
}

console.log(failed === 0 ? "\nALLE TESTS GRÜN" : `\n${failed} FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
