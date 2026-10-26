// Die Bibliothek — DAS REGAL DES KONTOS (Card 6.96, Aufgabe 1081c).
//
// „Lade ich meine App anderswo auf dem neuen Gerät, installiere ich es dort."
// Was ein Konto laden darf, gehört dem KONTO — nicht dem Gerät und nicht dem
// einen Haus, in dem es angeboten wird. Dieser Test hält die Zusagen fest, die
// daran hängen:
//
//   • Die Quelle ist die BERECHTIGUNG, nicht der Index. Der Index kommt als
//     Schnappschuss des ganzen Hauses und enthält auch Fremdes — im Regal steht
//     nur, was mir gehört.
//   • ÜBER ALLE HÄUSER hinweg, nicht je Haus.
//   • Ein Inhalt, dessen Angaben noch nicht da sind, steht TROTZDEM drin
//     (`entry: null`). Genau der Zustand kurz nach einem Geräte-Wechsel — ihn
//     wegzulassen sähe aus, als wäre der Inhalt verloren.
//   • Ein Eintrag, der inzwischen auf `open` steht, ist kein Bibliotheks-Inhalt.
//   • Eine abgelaufene Berechtigung wird als abgelaufen AUSGEWIESEN, nicht still
//     entfernt — sonst verschwände die Zeile genau dann, wenn jemand wissen
//     will, warum sein Inhalt nicht mehr aufgeht.
//   • Der Zähler für den Einstieg zählt alles Gehaltene (auch Abgelaufenes) —
//     sonst wäre der Weg ins Regal weg, bevor die Erklärung gelesen ist.
//   • Was auf DIESEM Gerät liegt, wird in EINEM Lauf über die Ablage bestimmt.
//
// Geprüft wird der ECHTE Modul-Code (`space-library.ts`,
// `space-download-entitlements.ts`, `space-cloud-index-sync.ts`,
// `space-download-vault.ts`).
//
// Läuft als:  npx tsx tests/space-library.smoke.mjs

// ── Browser-Globals + Speicher-Ersatz (vor den Imports) ─────────────────────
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
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// ── IndexedDB-Ersatz (nur was die Ablage nutzt) ─────────────────────────────
const rows = new Map();
let cursorRuns = 0;   // wie oft ueber die Ablage gelaufen wurde
function makeIndexedDB() {
  const cursorReq = (hits) => {
    cursorRuns++;
    const req = {};
    let i = 0;
    const step = () => queueMicrotask(() => {
      if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
      const row = hits[i++];
      req.result = { value: row, key: row.key, primaryKey: row.key, continue: step, delete: () => rows.delete(row.key) };
      req.onsuccess?.();
    });
    step();
    return req;
  };
  const objectStore = {
    put: (v) => { rows.set(v.key, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    // Cursor over the key itself (single key or range) - the vault deletes only
    // the rows of the own profile through it.
    openCursor: (range) => {
      const inRange = (key) => (range && typeof range === "object" && "lower" in range
        ? key >= range.lower && key <= range.upper
        : key === (range && typeof range === "object" && "only" in range ? range.only : range));
      return cursorReq([...rows.values()].filter((r) => inRange(r.key))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
    },
    indexNames: { contains: () => false },
    createIndex: () => {},
    index: (name) => {
      const openCursor = (range) => {
        const want = range.only;
        return cursorReq([...rows.values()].filter((r) => (name === "owner"
          ? r.ownerDeviceId === want
          : r.ownerDeviceId === want[0] && r.spaceId === want[1])));
      };
      return { openCursor, openKeyCursor: openCursor };
    },
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => objectStore,
          transaction: () => {
            const tx = { objectStore: () => objectStore };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
          close() {},
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}
globalThis.indexedDB = makeIndexedDB();
globalThis.IDBKeyRange = { only: (v) => ({ only: v }), bound: (lower, upper) => ({ lower, upper }) };

const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]")) return;
  realWarn(...args);
};

const { internalSaveSpaceRecord } = await import("../src/app/lib/space-cloud-index-sync.ts");
// 3835cq: the house index is the core"s (cards module); in the app the house
// cloud screen opens only once it stands.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { putVaultEntry } = await import("../src/app/lib/space-download-vault.ts");
const {
  listLibraryItems, countLibraryEntitlements, refreshLibrary, refreshLibraryThrottled,
} = await import("../src/app/lib/space-library.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

const ICH = "AL-ICH-0001";
const HAUS_A = "space-a";
const HAUS_B = "space-b";
const T = (s) => `2026-08-0${s}T10:00:00.000Z`;

/** Ein Index-Datensatz eines Download-Eintrags. */
function rec(spaceId, id, over = {}) {
  return {
    spaceId, id, updatedAt: T(1),
    roomId: "room-1", title: `Titel ${id}`, description: "", version: "1.0",
    fileName: `${id}.bin`, mimeType: "application/octet-stream",
    sizeBytes: 1234, contentHash: "a".repeat(64),
    storageProvider: "custom-s3", storageKey: `space-downloads/${spaceId}/${id}`,
    access: "bound", entryKeyId: "fk-1", publicListed: false,
    createdByDeviceId: "AL-GRUENDER-0001", createdAt: T(1),
    ...over,
  };
}

/** Eine gehaltene Berechtigung (nur die Felder, die das Regal liest). */
function held(spaceId, entryId, over = {}) {
  return {
    v: 1, space_id: spaceId, entry_id: entryId,
    account_id: "acct-ich", account_public_key_jwk: {},
    key_id: "fk-1", wrapped_key: "x",
    granted_at: T(2), expires_at: null,
    founder_id: "AL-GRUENDER-0001",
    ...over,
  };
}

function reset() {
  store.clear();
  rows.clear();
  cursorRuns = 0;
  store.set("aregoland_identity", JSON.stringify({
    deviceId: ICH, publicKeyJwk: {}, privateKeyJwk: {}, keyType: "jwk",
    displayName: "Ich", createdAt: T(1),
  }));
  store.set("aregoland_spaces", JSON.stringify([
    { id: HAUS_A, name: "Haus A", founderId: "AL-GRUENDER-0001", members: [], rooms: [] },
    { id: HAUS_B, name: "Haus B", founderId: "AL-GRUENDER-0001", members: [], rooms: [] },
  ]));
}

// ── 1) Die Quelle ist die Berechtigung, nicht der Index ─────────────────────
reset();
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-meins"));
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-fremd"));   // im Index, aber nicht meins
store.set("aregoland_space_download_entitlements", JSON.stringify([held(HAUS_A, "dl-meins")]));
{
  const items = await listLibraryItems();
  ok(items.length === 1, "im Regal steht nur, was mir gehört — nicht der ganze Index");
  ok(items[0].entryId === "dl-meins", "und zwar genau der berechtigte Eintrag");
  ok(items[0].entry?.title === "Titel dl-meins", "mit den Angaben aus dem Haus-Index");
  ok(items[0].spaceName === "Haus A", "und dem Namen seines Hauses");
}

// ── 2) Über alle Häuser hinweg ──────────────────────────────────────────────
reset();
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-a"));
internalSaveSpaceRecord("download", rec(HAUS_B, "dl-b"));
store.set("aregoland_space_download_entitlements", JSON.stringify([
  held(HAUS_A, "dl-a", { granted_at: T(2) }),
  held(HAUS_B, "dl-b", { granted_at: T(3) }),
]));
{
  const items = await listLibraryItems();
  ok(items.length === 2, "das Regal reicht über alle Häuser, nicht nur über eins");
  ok(items[0].entryId === "dl-b", "neuester Zugang zuerst");
  ok(countLibraryEntitlements() === 2, "der Zähler für den Einstieg sieht dasselbe");
  ok(cursorRuns === 1, "und die Ablage wird EINMAL durchlaufen, nicht je Eintrag");
}

// ── 3) Angaben fehlen noch — der Platz bleibt trotzdem stehen ──────────────
reset();
store.set("aregoland_space_download_entitlements", JSON.stringify([held(HAUS_A, "dl-unbekannt")]));
{
  const items = await listLibraryItems();
  ok(items.length === 1,
    "eine Berechtigung ohne Angaben verschwindet nicht — sonst sähe der Wechsel auf ein neues Gerät wie Verlust aus");
  ok(items[0].entry === null, "sie steht als Platzhalter da (Angaben kommen noch)");
  ok(items[0].spaceId === HAUS_A && items[0].entryId === "dl-unbekannt",
    "Haus und Eintrag sind trotzdem bekannt");
}

// ── 4) Ein offener Eintrag ist kein Bibliotheks-Inhalt ─────────────────────
reset();
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-offen", { access: "open", entryKeyId: null }));
store.set("aregoland_space_download_entitlements", JSON.stringify([held(HAUS_A, "dl-offen")]));
{
  const items = await listLibraryItems();
  ok(items.length === 1, "die alte Berechtigung bleibt sichtbar");
  ok(items[0].entry === null,
    "aber ein inzwischen OFFENER Eintrag wird nicht als Bibliotheks-Inhalt ausgegeben");
}

// ── 5) Abgelaufen wird ausgewiesen, nicht versteckt ────────────────────────
reset();
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-alt"));
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-frisch"));
store.set("aregoland_space_download_entitlements", JSON.stringify([
  held(HAUS_A, "dl-alt", { expires_at: "2026-01-01T00:00:00.000Z", granted_at: T(1) }),
  held(HAUS_A, "dl-frisch", { expires_at: "2027-01-01T00:00:00.000Z", granted_at: T(2) }),
]));
{
  const now = Date.parse("2026-08-13T00:00:00.000Z");
  const items = await listLibraryItems({ now });
  ok(items.length === 2, "eine abgelaufene Berechtigung fällt nicht aus dem Regal");
  const alt = items.find((i) => i.entryId === "dl-alt");
  const frisch = items.find((i) => i.entryId === "dl-frisch");
  ok(alt.expired === true, "sie ist als abgelaufen ausgewiesen");
  ok(frisch.expired === false, "eine laufende Frist gilt weiter");
  ok(countLibraryEntitlements() === 2,
    "und der Zähler hält den Einstieg offen — sonst wäre die Erklärung nicht erreichbar");
}

// ── 6) Unbefristet ist der Regelfall ───────────────────────────────────────
{
  reset();
  internalSaveSpaceRecord("download", rec(HAUS_A, "dl-a"));
  store.set("aregoland_space_download_entitlements", JSON.stringify([held(HAUS_A, "dl-a")]));
  const items = await listLibraryItems({ now: Date.parse("2099-01-01T00:00:00.000Z") });
  ok(items[0].expired === false, "ohne Frist läuft nichts ab — auch in ferner Zukunft nicht");
}

// ── 7) Was auf DIESEM Gerät liegt ──────────────────────────────────────────
reset();
internalSaveSpaceRecord("download", rec(HAUS_A, "dl-a"));
internalSaveSpaceRecord("download", rec(HAUS_B, "dl-b"));
store.set("aregoland_space_download_entitlements", JSON.stringify([
  held(HAUS_A, "dl-a"), held(HAUS_B, "dl-b"),
]));
await putVaultEntry({
  spaceId: HAUS_A, entryId: "dl-a", cipher: new Blob([new Uint8Array([1, 2, 3])]),
  keyId: "fk-1", contentHash: "a".repeat(64), fileName: "dl-a.bin",
  mimeType: "application/octet-stream", sizeBytes: 3,
});
{
  const items = await listLibraryItems();
  const a = items.find((i) => i.entryId === "dl-a");
  const b = items.find((i) => i.entryId === "dl-b");
  ok(a.onDevice === true, "was in der Ablage liegt, ist als auf diesem Gerät ausgewiesen");
  ok(b.onDevice === false, "was nicht dort liegt, nicht");
}

// ── 8) Ein fremdes Profil sieht die Ablage des anderen nicht ───────────────
{
  store.set("aregoland_identity", JSON.stringify({
    deviceId: "AL-ANDERES-0002", publicKeyJwk: {}, privateKeyJwk: {}, keyType: "jwk",
    displayName: "Anderer", createdAt: T(1),
  }));
  const items = await listLibraryItems();
  ok(items.every((i) => i.onDevice === false),
    "nach einem Profil-Wechsel gilt nichts mehr als auf diesem Gerät liegend");
}

// ── 9) Kein Haus, kein Regal ───────────────────────────────────────────────
{
  reset();
  ok((await listLibraryItems()).length === 0, "ohne Berechtigungen ist das Regal leer");
  ok(countLibraryEntitlements() === 0, "und der Einstieg steht gar nicht erst da");
}

// ── 10) Das Henne-und-Ei am frischen Gerät ─────────────────────────────────
//
// Der Weg ins Regal steht nur da, wenn schon eine Berechtigung hier liegt — und
// die kommt erst, wenn jemand danach fragt. Die Haus-Liste fragt darum von
// selbst, GEDROSSELT. Zwei Sachen zaehlen: dass ueberhaupt gefragt wird, und
// dass ein Einmal-Merker es nicht ist (auf einem frischen Geraet ist der
// Konto-Schluessel oft noch gar nicht da, und dann faellt die Anfrage still aus).
{
  reset();
  let t = 1_000_000;
  const realNow = Date.now;
  Date.now = () => t;
  try {
    ok(refreshLibrary() === 2, "gefragt wird bei ALLEN Häusern, nicht nur beim ersten");
    ok(refreshLibraryThrottled() === false, "gleich danach greift die Drossel");
    t += 60_000;
    ok(refreshLibraryThrottled() === false, "eine Minute später immer noch");
    t += 5 * 60_000;
    ok(refreshLibraryThrottled() === true,
      "nach der Wartezeit wird erneut gefragt — ein Einmal-Merker hätte den einen Versuch am frischen Gerät verbrannt (da ist der Konto-Schlüssel oft noch nicht da)");
  } finally {
    Date.now = realNow;
  }
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
