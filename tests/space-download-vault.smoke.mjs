// Gebundene Ablage auf dem Gerät — GEBUNDENE INHALTE (Card 6.95, Aufgabe 1081b).
//
// Was ein Haus GEBUNDEN bereitstellt, liegt auf dem Gerät verschlüsselt und ist
// nur über die App nutzbar — nicht über den Dateimanager (**S16**). Dieser Test
// hält genau die Zusagen fest, die daran hängen, und nur die:
//
//   • Was abgelegt wird, ist der SFv1-GEHEIMTEXT — der Klartext steht nirgends
//     im Speicher. Wer die Datenbank kopiert, hat nichts.
//   • Der Schlüssel hängt an der BERECHTIGUNG (Konto), nicht am Gerät: ohne sie
//     macht der Blob niemanden schlauer, und es wird auch nichts geholt.
//   • Ohne ENTSPERREN gibt es nichts — und was offen war, fällt beim Zugehen.
//   • Die Ablage ist an das PROFIL gebunden und an die Schlüssel-Generation:
//     ein fremdes Profil und eine ersetzte Datei bekommen sie nicht.
//   • Falsche Bytes fallen auf (SHA-256) und bleiben nicht liegen.
//   • Was die App nicht selbst anzeigen kann, wird nicht an eine fremde App
//     weitergereicht — der Weg aus dem Schutz heraus ist zu (`viewerShapeFor`).
//   • Ein entferntes Angebot lässt keinen Geheimtext zurück (**R6**).
//   • IN STÜCKEN (1215a): Ein großer Eintrag liegt als Reihe von Stücken hier.
//     Dieselben Zusagen gelten Stück für Stück — und zusätzlich: was angefangen,
//     aber nicht fertig ist, gilt als NICHT vorhanden, und ein Räumen lässt kein
//     einziges Stück zurück. Was VOR dem Umbau am Stück abgelegt wurde, wird
//     weiter gelesen (**S15**) — das prüfen die Abschnitte 1–11, die
//     unverändert die alte Form fahren.
//   • GRENZEN UND WAHRHEIT (1215c): Was das Gerät nicht trägt, steht VOR dem
//     Versuch da (statt dass die Anzeige-Einheit stirbt). Konnte ein Inhalt
//     nicht liegen bleiben, wird der Grund gesagt. Und war er vom System
//     geräumt, heißt es „geräumt" und nicht „nicht erreichbar".
//
// Geprüft wird der ECHTE Modul-Code (`space-download-vault.ts`,
// `space-download-open.ts`, `space-downloads.ts`,
// `space-download-entitlements.ts`) mit echter Krypto — die Berechtigung wird
// wie im Betrieb ausgestellt und ausgepackt, nichts nachgestellt.
//
// Läuft als:  npx tsx tests/space-download-vault.smoke.mjs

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

// Die Sperr-Kopplung hängt an einem echten Ereignis-Verteiler: `space-download-open`
// hört auf `APP_LOCK_STATE_EVENT` und lässt dann alles Offene fallen. Ein
// stummer Ersatz („dispatchEvent gibt true zurück") ließe genau diese Zusage
// ungeprüft durchgehen — darum hier ein kleiner, echter Verteiler.
const listeners = new Map();
globalThis.addEventListener = (type, fn) => {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
};
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (ev) => {
  for (const fn of listeners.get(ev?.type) ?? []) fn(ev);
  return true;
};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Objekt-Adressen gibt es in Node nicht. Der Ersatz führt Buch: so lässt sich
// prüfen, dass eine ausgegebene Adresse beim Zugehen wirklich zurückgenommen
// wird und nicht nur „irgendwann vom Sammler" verschwindet.
let urlSeq = 0;
const liveObjectUrls = new Map();
URL.createObjectURL = (blob) => {
  const url = `blob:aregoland-test/${++urlSeq}`;
  liveObjectUrls.set(url, blob);
  return url;
};
URL.revokeObjectURL = (url) => { liveObjectUrls.delete(url); };

// ── IndexedDB-Ersatz ────────────────────────────────────────────────────────
// Nur so viel, wie die Ablage wirklich nutzt: `put`/`get`/`delete` am
// Objekt-Speicher und zwei Zeiger-Läufe über die Indizes `owner` und
// `ownerSpace`. Der Zeiger liefert ganze Datensätze — läse die Liste je die
// Blobs mit, fiele es hier auf (sie zieht sie bewusst nicht heran).
const rows = new Map();
/** Wie oft eine STÜCK-Zeile gelesen wurde — zeigt doppelte Durchläufe (1215n). */
let stueckLesungen = 0;
function makeIndexedDB() {
  const cursorReq = (hits) => {
    const req = {};
    let i = 0;
    const step = () => queueMicrotask(() => {
      if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
      const row = hits[i++];
      req.result = {
        value: row,
        key: row.key,
        primaryKey: row.key,
        continue: step,
        delete: () => rows.delete(row.key),
      };
      req.onsuccess?.();
    });
    step();
    return req;
  };
  const objectStore = {
    put: (v) => { rows.set(v.key, v); return {}; },
    get: (k) => {
      if (typeof k === "string" && k.includes("#")) stueckLesungen++;
      const r = {};
      queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); });
      return r;
    },
    // Löschen per Schlüssel ODER per Bereich — die Ablage nimmt einen Eintrag
    // samt seiner Stück-Zeilen in EINEM Griff weg (1215a). Zeichenketten
    // vergleicht IndexedDB Code-Einheit für Code-Einheit, genau wie JS.
    delete: (k) => {
      if (k && typeof k === "object" && "lower" in k) {
        for (const key of [...rows.keys()]) {
          if (key >= k.lower && key <= k.upper) rows.delete(key);
        }
      } else {
        rows.delete(k);
      }
      return {};
    },
    // Zeiger über den Schlüssel selbst (einzeln oder Bereich) — die Ablage
    // löscht damit nur die Zeilen, die dem eigenen Profil gehören.
    openCursor: (range) => {
      const inRange = (key) => (range && typeof range === "object" && "lower" in range
        ? key >= range.lower && key <= range.upper
        : key === (range && typeof range === "object" && "only" in range ? range.only : range));
      const hits = [...rows.values()].filter((r) => inRange(r.key))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      return cursorReq(hits);
    },
    indexNames: { contains: () => false },
    createIndex: () => {},
    index: (name) => {
      const openCursor = (range) => {
        const want = range.only;
        const hits = [...rows.values()].filter((r) => (name === "owner"
          ? r.ownerDeviceId === want
          : r.ownerDeviceId === want[0] && r.spaceId === want[1]));
        return cursorReq(hits);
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
            // Fertig wird die Transaktion erst, wenn alle Anfragen darin durch
            // sind — die laufen hier als Microtasks, also danach (setTimeout).
            // `abort()` beendet sie stattdessen mit `onabort`.
            let aborted = false;
            const tx = {
              objectStore: () => objectStore,
              abort: () => { aborted = true; queueMicrotask(() => tx.onabort?.()); },
            };
            setTimeout(() => { if (!aborted) tx.oncomplete?.(); }, 0);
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
globalThis.IDBKeyRange = {
  only: (v) => ({ only: v }),
  bound: (lower, upper) => ({ lower, upper }),
};

// Der echte Schreibweg sendet auch — libsignal gibt es in Node nicht, das Modul
// steigt sauber aus und schreibt eine Warnung samt Stacktrace. Erwartet, aber
// unlesbar im Gate-Log: nur diese eine Meldung wegfiltern.
const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]")) return;
  realWarn(...args);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { setAppLockedNow } = await import("../src/app/auth/app-lock.ts");
const { accountIdFromAccountKey, createSpaceDownloadEntitlement } =
  await import("../src/app/lib/space-download-signature.ts");
const { generateFolderKey, encryptFileWithFolderKey, wrapFolderKeyForRecipient } =
  await import("../src/app/lib/space-cloud-folder-key.ts");
const { sha256Hex, removeSpaceDownload } = await import("../src/app/lib/space-downloads.ts");
const { internalSaveSpaceRecord } = await import("../src/app/lib/space-cloud-index-sync.ts");
const {
  putVaultEntry, getVaultCipher, hasVaultEntry, listVaultEntries,
  dropVaultEntry, clearOwnVault, dropVaultEntriesForSpace, vaultKey,
  beginVaultChunks, putVaultChunk, finishVaultChunks, getVaultChunk, vaultChunkKey,
  listVaultChunkIndexes, wasKeptOnDevice,
} = await import("../src/app/lib/space-download-vault.ts");
const { buildChunkFrame } = await import("../src/app/lib/space-download-chunks.ts");
const {
  openBoundDownload, releaseAllOpenBoundContent, viewerShapeFor,
  AppLockedError, NoEntitlementError, BoundContentUnreachableError,
  ContentTooLargeError, BLOB_VIEW_MAX_BYTES, blobViewLimitBytes, DOWNLOAD_STORE_ISSUE_EVENT,
} = await import("../src/app/lib/space-download-open.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten + Haus ──────────────────────────────────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

async function signAs(id, accountOf) {
  const acct = accountOf ?? id;
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: acct.acctPub, privateKeyJwk: acct.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false });
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const reader = await makeIdentity();     // bekommt die Berechtigung
const stranger = await makeIdentity();   // bekommt keine

const SPACE = "space-6-95";
const RAUM = "room-a";
const ENTRY = "dl-bound-1";
const T0 = "2026-08-01T10:00:00.000Z";

const KLARTEXT = new TextEncoder().encode("Ein Spiel, das dem Konto gehört.");
const HASH = await sha256Hex(KLARTEXT);
const entryKey = generateFolderKey();
const CIPHER = await encryptFileWithFolderKey(entryKey, KLARTEXT.slice().buffer);

/** Der Index-Datensatz des gebundenen Eintrags (wie ihn die Haus-Sync bringt). */
function boundEntry(over = {}) {
  return {
    spaceId: SPACE, id: ENTRY, updatedAt: T0,
    roomId: RAUM, title: "Aregoland-Spiel", description: "", version: "1.0",
    fileName: "spiel.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength, contentHash: HASH,
    storageProvider: "custom-s3", storageKey: `space-downloads/${SPACE}/${ENTRY}`,
    access: "bound", entryKeyId: entryKey.keyId, publicListed: false,
    createdByDeviceId: founder.deviceId, createdAt: T0,
    ...over,
  };
}

function resetSpace() {
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Testhaus", founderId: founder.deviceId,
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      { deviceId: reader.deviceId, displayName: "L", role: "member", roles: ["member"] },
      { deviceId: stranger.deviceId, displayName: "F", role: "member", roles: ["member"] },
    ],
    rooms: [{ id: RAUM, name: "Downloads", memberIds: [reader.deviceId, stranger.deviceId], channels: [], createdAt: T0 }],
    roleDelegations: [],
  }]));
}

/** Eine echte, vom Gründer unterschriebene Berechtigung auf `accountJwk`. */
async function mintEntitlementFor(target, entryId = ENTRY) {
  await signAs(founder);
  const accountId = await accountIdFromAccountKey(target.acctPub);
  const wrapped = await wrapFolderKeyForRecipient(entryKey, accountId, target.acctPub);
  const ent = await createSpaceDownloadEntitlement({
    spaceId: SPACE, entryId, accountId,
    accountPublicKeyJwk: target.acctPub,
    keyId: entryKey.keyId, wrappedKey: wrapped,
    expiresAt: null, founderId: founder.deviceId, delegation: null,
    allowTouch: false,
  });
  if (!ent) throw new Error("entitlement-setup-failed");
  return ent;
}

const readerEntitlement = await mintEntitlementFor(reader);
/** Weitere Berechtigungen, die ein Abschnitt zusätzlich braucht (1215a). */
const zusatzBerechtigungen = [];

/** Ausgangszustand: Haus + Datensatz da, Ablage leer, App offen, `who` am Gerät. */
async function reset(who, { withEntitlement = false } = {}) {
  store.clear();
  rows.clear();
  liveObjectUrls.clear();
  setAppLockedNow(false);
  resetSpace();
  await signAs(who);
  internalSaveSpaceRecord("download", boundEntry());
  if (withEntitlement) {
    store.set("aregoland_space_download_entitlements",
      JSON.stringify([readerEntitlement, ...zusatzBerechtigungen]));
  }
}

// ── 1) Abgelegt wird Geheimtext, nie Klartext ───────────────────────────────
await reset(reader);
await putVaultEntry({
  spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
  contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
  sizeBytes: KLARTEXT.byteLength,
});
{
  const row = rows.get(vaultKey(SPACE, ENTRY));
  const stored = new Uint8Array(await row.blob.arrayBuffer());
  const magic = String.fromCharCode(...stored.slice(0, 4));
  const haystack = Buffer.from(stored).toString("latin1");
  const needle = Buffer.from(KLARTEXT).toString("latin1");
  ok(magic === "SFv1", "was abgelegt wird, trägt das SFv1-Magic — es ist der Geheimtext");
  ok(!haystack.includes(needle), "der Klartext steht NICHT im Gerätespeicher");
  ok(await hasVaultEntry(SPACE, ENTRY), "der Eintrag liegt in der Ablage");
}

// ── 2) Die Ablage gehört dem Profil ─────────────────────────────────────────
{
  await signAs(stranger);
  ok(await getVaultCipher(SPACE, ENTRY) === null, "ein anderes Profil bekommt den Geheimtext nicht");
  ok((await listVaultEntries(SPACE)).length === 0, "und sieht ihn auch nicht in der Liste");
  await signAs(reader);
  ok(await getVaultCipher(SPACE, ENTRY) !== null, "das eigene Profil bekommt ihn");
}

// ── 3) Eine ersetzte Datei entwertet die Ablage ─────────────────────────────
{
  ok(await getVaultCipher(SPACE, ENTRY, { keyId: "fk-anders" }) === null,
    "andere Schlüssel-Generation → die alten Bytes gelten nicht als Treffer");
  ok(await getVaultCipher(SPACE, ENTRY, { contentHash: "0".repeat(64) }) === null,
    "anderer Inhalt-Hash → ebenso");
  ok(await getVaultCipher(SPACE, ENTRY, { keyId: entryKey.keyId, contentHash: HASH }) !== null,
    "die passende Fassung dagegen schon");
}

// ── 4) Ohne Berechtigung: kein Klartext, und nichts wird geholt ─────────────
await reset(stranger);
await putVaultEntry({
  spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
  contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
  sizeBytes: KLARTEXT.byteLength,
});
{
  let err = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { err = e; }
  ok(err instanceof NoEntitlementError,
    "ohne Berechtigung des Hauses bleibt der Eintrag zu — der Blob auf dem Gerät nützt nichts");
  ok(liveObjectUrls.size === 0, "und es entsteht keine Adresse auf den Inhalt");
}

// ── 5) Mit Berechtigung: aufmachen, ablegen, beim zweiten Mal von hier ──────
await reset(reader, { withEntitlement: true });
await putVaultEntry({
  spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
  contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
  sizeBytes: KLARTEXT.byteLength,
});
let opened = null;
{
  opened = await openBoundDownload(boundEntry());
  const shown = new Uint8Array(await liveObjectUrls.get(opened.url).arrayBuffer());
  ok(Buffer.from(shown).equals(Buffer.from(KLARTEXT)),
    "mit Berechtigung kommt der Klartext heraus — im Arbeitsspeicher, nicht als Datei");
  ok(opened.fromDevice === true, "und zwar aus der Ablage, ohne den Haus-Speicher zu fragen");
  ok(liveObjectUrls.size === 1, "genau eine Adresse ist offen");
}

// ── 6) Zugehen nimmt alles Offene zurück ───────────────────────────────────
{
  setAppLockedNow(true);
  ok(!liveObjectUrls.has(opened.url), "geht die App zu, ist die Adresse auf den Inhalt weg (**S16**)");

  let err = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { err = e; }
  ok(err instanceof AppLockedError, "und solange sie zu ist, macht sie auch nichts Neues auf");

  setAppLockedNow(false);
  const again = await openBoundDownload(boundEntry());
  ok(liveObjectUrls.has(again.url), "nach dem Entsperren geht es wieder");
  again.release();
  ok(!liveObjectUrls.has(again.url), "Loslassen nimmt die Adresse ebenfalls zurück");
  releaseAllOpenBoundContent();
  ok(liveObjectUrls.size === 0, "und der Sammel-Griff räumt den Rest");

  // Der enge Fall: die Auto-Sperre schnappt WÄHREND des Öffnens zu. Bei einer
  // großen Datei liegt dazwischen ein ganzer Download. Das Fallenlassen kennt
  // die Adresse dann noch nicht — sie stünde hinter dem Sperr-Schirm offen.
  const realCreate = URL.createObjectURL;
  URL.createObjectURL = (blob) => { setAppLockedNow(true); return realCreate(blob); };
  let raceErr = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { raceErr = e; }
  URL.createObjectURL = realCreate;
  ok(raceErr instanceof AppLockedError,
    "geht die Sperre mitten im Öffnen zu, kommt kein Inhalt heraus");
  ok(liveObjectUrls.size === 0, "und es bleibt keine Adresse hinter dem Sperr-Schirm stehen");
  setAppLockedNow(false);
}

// ── 7) Falsche Bytes fallen auf und bleiben nicht liegen ───────────────────
await reset(reader, { withEntitlement: true });
{
  const fremd = generateFolderKey();
  const fremderCipher = await encryptFileWithFolderKey(fremd, new TextEncoder().encode("etwas anderes").slice().buffer);
  await putVaultEntry({
    spaceId: SPACE, entryId: ENTRY, cipher: fremderCipher, keyId: entryKey.keyId,
    contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength,
  });
  let err = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { err = e; }
  ok(err !== null, "Bytes, die nicht zum Schlüssel des Eintrags passen, gehen nicht durch");
  ok(liveObjectUrls.size === 0, "und es entsteht keine Adresse darauf");

  // Der heiklere Fall: die Bytes gehen SAUBER auf (richtiger Schlüssel), tragen
  // aber einen anderen Inhalt als der Datensatz verspricht. Ein vertauschter
  // Speicher fällt dann nur noch über den SHA-256 auf — sonst nirgends.
  rows.clear();
  const vertauscht = await encryptFileWithFolderKey(
    entryKey, new TextEncoder().encode("untergeschoben").slice().buffer);
  await putVaultEntry({
    spaceId: SPACE, entryId: ENTRY, cipher: vertauscht, keyId: entryKey.keyId,
    contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength,
  });
  let err2 = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { err2 = e; }
  // Der SHA-256 fängt die Kopie — und weil sie trotz passender Generation und
  // passendem Hash im Kopf nicht aufgeht, ist sie beschädigt: sie wird
  // weggeräumt und aus dem Haus neu geholt (hier ist keine Brücke da), statt
  // jedes weitere Öffnen an derselben Kopie scheitern zu lassen.
  ok(err2 instanceof BoundContentUnreachableError,
    "richtig verschlüsselt, aber anderer Inhalt als versprochen → die Kopie zählt nicht, es wird neu geholt");
  ok(!(await hasVaultEntry(SPACE, ENTRY)),
    "die beschädigte Kopie bleibt nicht liegen (heilt sich beim nächsten Abruf)");
  ok(liveObjectUrls.size === 0, "auch dafür entsteht keine Adresse");
}

// ── 8) Kein Weg zu den Bytes → ehrliche Meldung, keine leere Anzeige ───────
await reset(reader, { withEntitlement: true });
{
  let err = null;
  try { await openBoundDownload(boundEntry()); } catch (e) { err = e; }
  ok(err instanceof BoundContentUnreachableError,
    "liegt nichts auf dem Gerät und ist keine Brücke da, sagt es das — statt leer zu bleiben");
  ok(!(await hasVaultEntry(SPACE, ENTRY)), "und es bleibt nichts Halbes liegen");
}

// ── 9) Was wir nicht zeigen können, geben wir nicht weiter ─────────────────
{
  ok(viewerShapeFor("image/png") === "image", "Bild wird als Bild gezeigt");
  ok(viewerShapeFor("video/mp4") === "video", "Film als Film");
  ok(viewerShapeFor("audio/mpeg") === "audio", "Ton als Ton");
  ok(viewerShapeFor("text/plain; charset=utf-8") === "text", "Text als Text, auch mit Zusatz am Typ");
  ok(viewerShapeFor("image/svg+xml") === "text",
    "SVG läuft NICHT durch ein Bild-Element — es darf Skripte tragen, und die liefen in unserer App");
  ok(viewerShapeFor("application/pdf") === "none",
    "PDF wird nicht an den Betrachter des Systems gegeben — das wäre der Weg aus dem Schutz heraus");
  ok(viewerShapeFor("application/octet-stream") === "none", "und ein Installer erst recht nicht");
}

// ── 10) Ein entferntes Angebot lässt keinen Geheimtext zurück ─────────────
await reset(reader, { withEntitlement: true });
await putVaultEntry({
  spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
  contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
  sizeBytes: KLARTEXT.byteLength,
});
{
  ok(await hasVaultEntry(SPACE, ENTRY), "vorher liegt er da");
  await removeSpaceDownload(ENTRY);
  ok(!(await hasVaultEntry(SPACE, ENTRY)),
    "wird das Angebot entfernt, geht die lokale Kopie mit (**R6**)");
}

// ── 11) Von Hand hergeben und alles räumen ────────────────────────────────
await reset(reader);
{
  await putVaultEntry({
    spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
    contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength,
  });
  await putVaultEntry({
    spaceId: SPACE, entryId: "dl-bound-2", cipher: CIPHER, keyId: entryKey.keyId,
    contentHash: HASH, fileName: "zweites.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength,
  });
  const list = await listVaultEntries(SPACE);
  ok(list.length === 2, "die Liste zeigt beide Einträge dieses Hauses");
  ok(list.every((e) => !("blob" in e)), "und zieht dabei keine Bytes in den Speicher");
  await dropVaultEntry(SPACE, ENTRY);
  ok((await listVaultEntries(SPACE)).length === 1, "Vom-Gerät-nehmen räumt genau einen");
  ok((await clearOwnVault()) === 1, "und der Profil-Griff den Rest");
  ok((await listVaultEntries()).length === 0, "danach liegt nichts mehr da");
}

// ── 12) In Stücken: ablegen, öffnen, räumen (1215a) ────────────────────────
// Eine Datei, die am Stück nicht mehr ginge. Hier klein nachgestellt: 3 volle
// Stücke plus Rest. Geprüft wird dasselbe wie oben, nur Stück für Stück.
{
  console.log("\n── In Stücken (1215a) ──");
  const STUECK = 1000;
  const GROSS = new Uint8Array(3 * STUECK + 77);
  for (let i = 0; i < GROSS.length; i++) GROSS[i] = (i * 53 + 19) & 0xff;
  const GROSS_HASH = await sha256Hex(GROSS);
  const ANZAHL = Math.ceil(GROSS.length / STUECK);
  const ENTRY_G = "dl-bound-gross";

  const rahmen = [];
  for (let i = 0; i < ANZAHL; i++) {
    rahmen.push(await buildChunkFrame({
      index: i, count: ANZAHL,
      plain: GROSS.subarray(i * STUECK, Math.min((i + 1) * STUECK, GROSS.length)),
      entryKey,
    }));
  }
  const grossEntry = (over = {}) => boundEntry({
    id: ENTRY_G, sizeBytes: GROSS.length, contentHash: GROSS_HASH,
    storageKey: `space-downloads/${SPACE}/${ENTRY_G}`, chunkBytes: STUECK, ...over,
  });

  /** Alle Stücke ablegen — wie der Lese-Weg es beim Holen tut. */
  async function ablegen({ bisStueck = ANZAHL, fertig = true } = {}) {
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_G, chunkBytes: STUECK, chunkCount: ANZAHL,
      cipherBytes: GROSS.length, keyId: entryKey.keyId, contentHash: GROSS_HASH,
      fileName: "gross.bin", mimeType: "application/octet-stream", sizeBytes: GROSS.length,
    });
    for (let i = 0; i < bisStueck; i++) await putVaultChunk(SPACE, ENTRY_G, i, rahmen[i]);
    if (fertig) await finishVaultChunks(SPACE, ENTRY_G);
  }

  // Die Berechtigung hängt am EINTRAG — für den großen braucht es eine eigene.
  zusatzBerechtigungen.push(await mintEntitlementFor(reader, ENTRY_G));

  // (a) Angefangen, nicht fertig → gilt als nicht vorhanden.
  await reset(reader, { withEntitlement: true });
  internalSaveSpaceRecord("download", grossEntry());
  await ablegen({ bisStueck: 2, fertig: false });
  ok(!(await hasVaultEntry(SPACE, ENTRY_G)),
    "ein angefangener Eintrag gilt als NICHT abgelegt — kein Abzeichen für eine halbe Datei");
  ok((await listVaultEntries(SPACE)).every((e) => e.entryId !== ENTRY_G),
    "und er steht auch nicht in der Liste");

  // (b) Fertig abgelegt → er öffnet von hier, Stück für Stück.
  await ablegen();
  ok(await hasVaultEntry(SPACE, ENTRY_G), "fertig abgelegt liegt er da");
  {
    const liste = await listVaultEntries(SPACE);
    ok(liste.length === 1 && liste[0].entryId === ENTRY_G,
      "die Liste zählt den Eintrag EINMAL, nicht je Stück");
    // Bewusst abgefangen: geht hier etwas schief (z.B. weil die Ablage doch neu
    // angefangen statt fortgesetzt würde), soll eine rote Zeile dastehen und
    // nicht der ganze Lauf abbrechen.
    let geoeffnet = null;
    try { geoeffnet = await openBoundDownload(grossEntry()); } catch { /* bleibt null */ }
    ok(geoeffnet !== null, "der abgelegte Eintrag geht auf");
    const gezeigt = geoeffnet ? new Uint8Array(await liveObjectUrls.get(geoeffnet.url).arrayBuffer()) : new Uint8Array(0);
    ok(Buffer.from(gezeigt).equals(Buffer.from(GROSS)),
      "aus den Stücken kommt Byte für Byte dieselbe Datei heraus");
    ok(geoeffnet?.fromDevice === true, "und zwar von hier, ohne den Haus-Speicher zu fragen");
    geoeffnet?.release();
  }

  // (c) Der Klartext steht in keiner einzigen Zeile.
  {
    const heu = [];
    for (const row of rows.values()) {
      if (row.blob) heu.push(Buffer.from(await row.blob.arrayBuffer()).toString("latin1"));
    }
    const nadel = Buffer.from(GROSS.subarray(0, 200)).toString("latin1");
    ok(!heu.join("").includes(nadel), "kein Stück im Gerätespeicher trägt den Klartext");
    ok(rows.has(vaultChunkKey(SPACE, ENTRY_G, 0)) && rows.has(vaultChunkKey(SPACE, ENTRY_G, ANZAHL - 1)),
      "jedes Stück hat seine eigene Zeile — kein Paket, das ab 2 GB unlesbar wäre");
    ok((await getVaultCipher(SPACE, ENTRY_G)) === null,
      "am Stück gibt es ihn nicht heraus — wer so fragt, bekommt nichts Halbes");
  }

  // (d) Ein fehlendes Stück: ehrliche Meldung statt halber Anzeige.
  {
    rows.delete(vaultChunkKey(SPACE, ENTRY_G, 1));
    let err = null;
    try { await openBoundDownload(grossEntry()); } catch (e) { err = e; }
    ok(err instanceof BoundContentUnreachableError,
      "fehlt ein Stück und ist keine Brücke da, sagt es das — statt die halbe Datei zu zeigen");
    ok(liveObjectUrls.size === 0, "und es entsteht keine Adresse darauf");
    ok(!(await hasVaultEntry(SPACE, ENTRY_G)),
      "die kaputte Ablage bleibt nicht als Abzeichen „Auf diesem Gerät“ stehen");
  }

  // (d2) Alle Stücke heil, ergeben zusammen aber eine ANDERE Datei: das fängt
  //      nur noch der Hash über das Ganze — die Prüfsumme je Stück stimmt ja.
  {
    const ANDERS = new Uint8Array(GROSS.length);
    for (let i = 0; i < ANDERS.length; i++) ANDERS[i] = (i * 91 + 5) & 0xff;
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_G, chunkBytes: STUECK, chunkCount: ANZAHL,
      cipherBytes: GROSS.length, keyId: entryKey.keyId, contentHash: GROSS_HASH,
      fileName: "gross.bin", mimeType: "application/octet-stream", sizeBytes: GROSS.length,
    });
    for (let i = 0; i < ANZAHL; i++) {
      await putVaultChunk(SPACE, ENTRY_G, i, await buildChunkFrame({
        index: i, count: ANZAHL,
        plain: ANDERS.subarray(i * STUECK, Math.min((i + 1) * STUECK, ANDERS.length)),
        entryKey,
      }));
    }
    await finishVaultChunks(SPACE, ENTRY_G);
    let err = null;
    try { await openBoundDownload(grossEntry()); } catch (e) { err = e; }
    ok(err !== null, "untergeschobene Stücke gehen nicht durch — der Hash über das Ganze fängt sie");
    ok(liveObjectUrls.size === 0, "und es entsteht keine Adresse darauf");
    ok(!(await hasVaultEntry(SPACE, ENTRY_G)), "und sie bleiben auch nicht liegen");
  }

  // (e) Räumen lässt kein Stück zurück (**R6**).
  {
    await ablegen();
    const stueckZeilen = (praefix) =>
      [...rows.keys()].filter((k) => typeof k === "string" && k.startsWith(praefix));
    ok(stueckZeilen(`${vaultKey(SPACE, ENTRY_G)}#`).length === ANZAHL,
      "vorher liegen alle Stücke da");
    await dropVaultEntry(SPACE, ENTRY_G);
    ok(stueckZeilen(vaultKey(SPACE, ENTRY_G)).length === 0,
      "Vom-Gerät-nehmen räumt Kopf UND jedes Stück");
  }

  // (f) Ein Eintrag, dessen Stücke zu einer ANDEREN Fassung gehören, zählt nicht.
  {
    await ablegen();
    let err = null;
    try { await openBoundDownload(grossEntry({ contentHash: "0".repeat(64) })); } catch (e) { err = e; }
    ok(err instanceof BoundContentUnreachableError,
      "hat das Haus die Datei ersetzt, gelten die alten Stücke nicht als Treffer");
    await dropVaultEntry(SPACE, ENTRY_G);
  }

  // (f2) Ein ABGEBROCHENER Abruf lässt liegen, was schon da ist (1215b).
  //      Genau daraus besteht das Weitermachen: der nächste Versuch holt nur den
  //      Rest. Würde hier geräumt, finge jeder Abbruch wieder bei null an.
  {
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_G, chunkBytes: STUECK, chunkCount: ANZAHL,
      cipherBytes: GROSS.length, keyId: entryKey.keyId, contentHash: GROSS_HASH,
      fileName: "gross.bin", mimeType: "application/octet-stream", sizeBytes: GROSS.length,
    });
    for (let i = 0; i < ANZAHL - 1; i++) await putVaultChunk(SPACE, ENTRY_G, i, rahmen[i]);
    ok(!(await hasVaultEntry(SPACE, ENTRY_G)),
      "solange ein Stück fehlt, gilt der Eintrag als NICHT abgelegt");

    let err = null;
    try { await openBoundDownload(grossEntry()); } catch (e) { err = e; }
    ok(err instanceof BoundContentUnreachableError,
      "ist keine Brücke da, sagt der Abruf das ehrlich");
    const nachAbbruch = await listVaultChunkIndexes(SPACE, ENTRY_G);
    ok(nachAbbruch.size === ANZAHL - 1,
      "und die schon geholten Stücke bleiben liegen — der nächste Versuch macht weiter");

    // Ein zweiter Anlauf auf DIESELBE Fassung wirft sie nicht weg …
    const fortgesetzt = await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_G, chunkBytes: STUECK, chunkCount: ANZAHL,
      cipherBytes: GROSS.length, keyId: entryKey.keyId, contentHash: GROSS_HASH,
      fileName: "gross.bin", mimeType: "application/octet-stream", sizeBytes: GROSS.length,
    });
    ok(fortgesetzt === true && (await listVaultChunkIndexes(SPACE, ENTRY_G)).size === ANZAHL - 1,
      "derselbe Eintrag wird fortgesetzt, nicht neu angefangen");

    // … eine ANDERE Fassung schon: dann sind die alten Stücke Müll, kein Anfang.
    const neuAngefangen = await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_G, chunkBytes: STUECK, chunkCount: ANZAHL,
      cipherBytes: GROSS.length, keyId: entryKey.keyId, contentHash: "0".repeat(64),
      fileName: "gross.bin", mimeType: "application/octet-stream", sizeBytes: GROSS.length,
    });
    ok(neuAngefangen === false && (await listVaultChunkIndexes(SPACE, ENTRY_G)).size === 0,
      "hat das Haus die Datei ersetzt, wird bei null angefangen statt auf altem Müll aufgebaut");
    await dropVaultEntry(SPACE, ENTRY_G);
  }

  // (f3) Fehlt ein Stück, fällt das Abzeichen sofort weg — auch wenn die
  //      Kopf-Zeile noch „fertig" sagt (geräumtes Stück, **S7**).
  {
    await ablegen();
    ok(await hasVaultEntry(SPACE, ENTRY_G), "vorher gilt er als abgelegt");
    rows.delete(vaultChunkKey(SPACE, ENTRY_G, 2));
    let err = null;
    try { await openBoundDownload(grossEntry()); } catch (e) { err = e; }
    ok(err instanceof BoundContentUnreachableError, "das fehlende Stück fällt beim Öffnen auf");
    ok(!(await hasVaultEntry(SPACE, ENTRY_G)),
      "und „Auf diesem Gerät“ steht nicht mehr da — die Auskunft wäre falsch");
    ok((await listVaultChunkIndexes(SPACE, ENTRY_G)).size === ANZAHL - 1,
      "die übrigen Stücke bleiben trotzdem liegen");
    await dropVaultEntry(SPACE, ENTRY_G);
  }

  // (g) Der Bestand bleibt lesbar (**S15**): derselbe Eintrag, am Stück abgelegt,
  //     ohne `chunkBytes` — genau wie vor dem Umbau.
  {
    await reset(reader, { withEntitlement: true });
    await putVaultEntry({
      spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
      contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
      sizeBytes: KLARTEXT.byteLength,
    });
    const alt = await openBoundDownload(boundEntry());
    const gezeigt = new Uint8Array(await liveObjectUrls.get(alt.url).arrayBuffer());
    ok(Buffer.from(gezeigt).equals(Buffer.from(KLARTEXT)),
      "was VOR dem Umbau am Stück abgelegt wurde, geht danach weiter auf (**S15**)");
    alt.release();
    await clearOwnVault();
  }
}

// ── 13) Grenzen und Wahrheit (1215c) ──────────────────────────────────────
{
  console.log("\n── Grenzen und Wahrheit (1215c) ──");
  const STUECK = 1000;
  const ENTRY_R = "dl-bound-riesig";

  // (a0) Die Grenze fragt das GERÄT, nicht eine feste Zahl (1215n). Gemessen
  //      starb der Blob-Weg schon ab ~1,7 GB in einer 2-GB-Schranke — die alte
  //      feste 2-GiB-Warnung lief daran vorbei, und dazwischen starb die App
  //      weiter still.
  {
    const setzeSpeicher = (gb) => {
      Object.defineProperty(globalThis.navigator, "deviceMemory", {
        value: gb, configurable: true,
      });
    };
    setzeSpeicher(undefined);
    ok(blobViewLimitBytes() === 1024 * 1024 * 1024,
      "sagt das Gerät nichts über seinen Speicher, gilt eine vorsichtige Grenze statt einer erfundenen");
    setzeSpeicher(4);
    const vier = blobViewLimitBytes();
    ok(vier > 1_800_000_000 && vier < 1_900_000_000,
      `ein 4-GB-Gerät bekommt rund 1,75 GB — genau dort lag die Messung (war: ${Math.round(vier / 1024 / 1024)} MB)`);
    setzeSpeicher(2);
    ok(blobViewLimitBytes() < vier,
      "ein kleineres Gerät bekommt eine kleinere Grenze — die Zahl hängt am Gerät");
    setzeSpeicher(32);
    ok(blobViewLimitBytes() === BLOB_VIEW_MAX_BYTES,
      "und über der festen Browser-Wand geht es auch auf einem großen Gerät nicht weiter");
    setzeSpeicher(4);
  }

  // (a) Zu groß für den Blob-Weg → das steht VORHER da, statt dass es die
  //     Anzeige-Einheit zerlegt. Und es wird dafür nichts geholt.
  await reset(reader, { withEntitlement: true });
  zusatzBerechtigungen.push(await mintEntitlementFor(reader, ENTRY_R));
  await reset(reader, { withEntitlement: true });
  {
    // 1,9 GB: unter der festen Browser-Wand (2 GiB), aber über dem, was ein
    // 4-GB-Gerät trägt (rund 1,83 GB). Genau die Lücke, in der die App still starb.
    const GRENZE = blobViewLimitBytes();
    const riesig = boundEntry({
      id: ENTRY_R, sizeBytes: 1_900_000_000, chunkBytes: STUECK,
      contentHash: "a".repeat(64), storageKey: `space-downloads/${SPACE}/${ENTRY_R}`,
    });
    ok(riesig.sizeBytes < BLOB_VIEW_MAX_BYTES && riesig.sizeBytes > GRENZE,
      "der Fall liegt UNTER der festen Browser-Wand und trotzdem über dem, was das Gerät trägt");
    internalSaveSpaceRecord("download", riesig);
    let err = null;
    try { await openBoundDownload(riesig); } catch (e) { err = e; }
    ok(err instanceof ContentTooLargeError,
      "was das Gerät nicht am Stück anzeigen kann, sagt es VOR dem Versuch (**P14**)");
    ok(err?.limitBytes === GRENZE && err?.sizeBytes === riesig.sizeBytes,
      "und nennt beide Zahlen — die Größe und die Grenze DIESES Geräts");
    ok(rows.size === 0, "es wird dafür nichts geholt und nichts abgelegt");
  }

  // (b) Kein Platz → der Grund wird gesagt, statt still zu verschlucken.
  {
    await reset(reader, { withEntitlement: true });
    const GROSS2 = new Uint8Array(3 * STUECK);
    const HASH2 = await sha256Hex(GROSS2);
    const eintrag = boundEntry({
      id: ENTRY_R, sizeBytes: GROSS2.length, contentHash: HASH2, chunkBytes: STUECK,
      storageKey: `space-downloads/${SPACE}/${ENTRY_R}`,
    });
    internalSaveSpaceRecord("download", eintrag);
    // Ein selbst gesetztes Limit, das kleiner ist als die Datei: „passt hier nie".
    store.set(`aregoland.storage.limit.v1.${reader.deviceId}`, "100");
    const gemeldet = [];
    const horcher = (ev) => gemeldet.push(ev.detail);
    globalThis.addEventListener(DOWNLOAD_STORE_ISSUE_EVENT, horcher);
    try { await openBoundDownload(eintrag); } catch { /* ohne Brücke nicht erreichbar */ }
    globalThis.removeEventListener(DOWNLOAD_STORE_ISSUE_EVENT, horcher);
    store.delete(`aregoland.storage.limit.v1.${reader.deviceId}`);
    ok(gemeldet.length === 1 && gemeldet[0].reason === "limit" && gemeldet[0].capacityBytes === 100,
      "passt der Inhalt nicht auf das Gerät, wird der Grund gemeldet — statt „geht nicht“ ohne Grund");
    ok(gemeldet[0]?.entryId === ENTRY_R, "und zwar für genau diesen Eintrag");
  }

  // (c) Vom System geräumt → das heißt „geräumt", nicht „nicht erreichbar".
  {
    await reset(reader, { withEntitlement: true });
    const GROSS3 = new Uint8Array(2 * STUECK);
    const HASH3 = await sha256Hex(GROSS3);
    const ANZ3 = 2;
    const eintrag = boundEntry({
      id: ENTRY_R, sizeBytes: GROSS3.length, contentHash: HASH3, chunkBytes: STUECK,
      storageKey: `space-downloads/${SPACE}/${ENTRY_R}`,
    });
    internalSaveSpaceRecord("download", eintrag);
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_R, chunkBytes: STUECK, chunkCount: ANZ3,
      cipherBytes: GROSS3.length, keyId: entryKey.keyId, contentHash: HASH3,
      fileName: "r.bin", mimeType: "application/octet-stream", sizeBytes: GROSS3.length,
    });
    for (let i = 0; i < ANZ3; i++) {
      await putVaultChunk(SPACE, ENTRY_R, i, await buildChunkFrame({
        index: i, count: ANZ3,
        plain: GROSS3.subarray(i * STUECK, (i + 1) * STUECK), entryKey,
      }));
    }
    await finishVaultChunks(SPACE, ENTRY_R);
    ok(wasKeptOnDevice(SPACE, ENTRY_R), "was hier vollständig lag, ist als solches gemerkt");

    // Das System räumt die Datenbank — der Merker in localStorage bleibt.
    rows.clear();
    let err = null;
    try { await openBoundDownload(eintrag); } catch (e) { err = e; }
    ok(err instanceof BoundContentUnreachableError && err.wasEvicted === true,
      "war der Inhalt hier und ist weg, heißt es „geräumt“ — nicht bloß „nicht erreichbar“");
  }

  // (c2) Ein fertig abgelegter Eintrag wird beim Öffnen NICHT noch einmal ganz
  //      durchgerechnet (1215n). Der Hash über das Ganze steht schon fest —
  //      `finishVaultChunks` setzt die Kopf-Zeile erst danach. Gemessen kostete
  //      der zweite Durchlauf 12,5 s je GB, bei JEDEM Öffnen.
  {
    await reset(reader, { withEntitlement: true });
    const GROSS4 = new Uint8Array(4 * STUECK);
    const HASH4 = await sha256Hex(GROSS4);
    const ANZ4 = 4;
    const eintrag = boundEntry({
      id: ENTRY_R, sizeBytes: GROSS4.length, contentHash: HASH4, chunkBytes: STUECK,
      storageKey: `space-downloads/${SPACE}/${ENTRY_R}`,
    });
    internalSaveSpaceRecord("download", eintrag);
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY_R, chunkBytes: STUECK, chunkCount: ANZ4,
      cipherBytes: GROSS4.length, keyId: entryKey.keyId, contentHash: HASH4,
      fileName: "r.bin", mimeType: "application/octet-stream", sizeBytes: GROSS4.length,
    });
    for (let i = 0; i < ANZ4; i++) {
      await putVaultChunk(SPACE, ENTRY_R, i, await buildChunkFrame({
        index: i, count: ANZ4,
        plain: GROSS4.subarray(i * STUECK, (i + 1) * STUECK), entryKey,
      }));
    }
    await finishVaultChunks(SPACE, ENTRY_R);

    stueckLesungen = 0;
    const geoeffnet = await openBoundDownload(eintrag);
    // Dem Hintergrund-Durchlauf Zeit geben, falls es ihn (fälschlich) gibt.
    // Fixed wait on purpose: absence check — no background pass may read in this window.
    await new Promise((r) => setTimeout(r, 60));
    ok(stueckLesungen === ANZ4,
      `auf dem Blob-Weg wird ein fertiger Eintrag genau EINMAL gelesen (waren: ${stueckLesungen})`);
    geoeffnet.release();

    // Und auf dem STROM-Weg, wo der doppelte Durchlauf gemessen wurde: dort
    // wird beim Öffnen noch gar nichts gebraucht — der Abspieler fragt später.
    // Ein Prüf-Durchlauf über die ganze Datei hätte hier nichts zu suchen.
    const echterSw = globalThis.navigator.serviceWorker;
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      value: { controller: {}, addEventListener: () => {}, removeEventListener: () => {} },
      configurable: true,
    });
    stueckLesungen = 0;
    const gestroemt = await openBoundDownload(eintrag);
    // Fixed wait on purpose: absence check — no chunk may be read in this window.
    await new Promise((r) => setTimeout(r, 60));
    ok(gestroemt.streamed === true, "mit Leitung kommt der Inhalt als Strom, nicht als Blob");
    ok(stueckLesungen === 0,
      `beim Öffnen wird dafür kein einziges Stück gelesen (waren: ${stueckLesungen})`);
    gestroemt.release();
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      value: echterSw, configurable: true,
    });
  }

  // (d) Selbst hergegeben ist NICHT geräumt — sonst stünde beim nächsten Mal
  //     eine falsche Erklärung da.
  {
    await reset(reader, { withEntitlement: true });
    await putVaultEntry({
      spaceId: SPACE, entryId: ENTRY, cipher: CIPHER, keyId: entryKey.keyId,
      contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
      sizeBytes: KLARTEXT.byteLength,
    });
    ok(wasKeptOnDevice(SPACE, ENTRY), "auch der Eintrag am Stück wird gemerkt");
    await dropVaultEntry(SPACE, ENTRY);
    ok(!wasKeptOnDevice(SPACE, ENTRY),
      "gibt jemand den Inhalt selbst her, ist das erledigt — kein „geräumt“ beim nächsten Öffnen");
  }
}

// ── 14) Die Dauerhaft-Zusage: erbitten, und sonst die Wahrheit sagen (1215c) ─
// „Auf diesem Gerät" ist eine Zusage. Gibt der Browser die Dauerhaftigkeit nicht,
// darf er den Speicher jederzeit räumen — dann muss die Oberfläche das sagen
// dürfen (**S7**, **S15**). Beides hängt an diesen zwei Funktionen.
{
  console.log("\n── Dauerhaft-Zusage (1215c) ──");
  const { ensureStoragePersisted, storageMayBeEvicted, getStoragePersistState } =
    await import("../src/app/lib/storage-persist.ts");

  ok(storageMayBeEvicted() === false && getStoragePersistState().persisted === null,
    "ohne Antwort wird nichts behauptet — Ungewissheit ist kein Grund zu beunruhigen");
  ok((await ensureStoragePersisted()) === null,
    "gibt es die Frage auf dieser Plattform nicht, kommt „weiß nicht“ zurück");

  let gefragt = 0;
  const setStorage = (persisted, grant) => {
    Object.defineProperty(globalThis.navigator, "storage", {
      value: {
        persisted: async () => persisted,
        persist: async () => { gefragt++; return grant; },
      },
      configurable: true,
    });
  };

  setStorage(false, false);
  ok((await ensureStoragePersisted()) === false && gefragt === 1,
    "ist sie noch nicht erteilt, wird gefragt");
  ok(storageMayBeEvicted() === true,
    "und ein Nein heißt: das System darf räumen — das gehört an die Oberfläche");

  ok((await ensureStoragePersisted()) === false && gefragt === 1,
    "gleich noch einmal fragen bringt nichts und passiert darum auch nicht");

  setStorage(true, true);
  // Der Drossel-Zähler steht noch — erst nach der Wartezeit wird wieder gefragt.
  ok((await ensureStoragePersisted()) === false, "die Drossel gilt auch für die gute Nachricht");
}

// ── 1197t: Das Haus-weise Räumen (nach einem Rauswurf) ──────────────────────
// Der Geheimtext wäre ohne Schlüssel zwar zu — aber `fileName`, `mimeType` und
// `sizeBytes` stehen im Klartext daneben, und ein Dateiname ist Inhalt. Nach dem
// Rauswurf muss beides weg (Card 6.98).
{
  console.log("\n── Haus-weise räumen (1197t) ──");
  const ZWEITES_HAUS = "space-zweites";
  for (const [space, entry, name] of [
    [SPACE, "dl-a1", "geheim-a1.bin"],
    [SPACE, "dl-a2", "geheim-a2.bin"],
    [ZWEITES_HAUS, "dl-b1", "bleibt-b1.bin"],
  ]) {
    await putVaultEntry({
      spaceId: space, entryId: entry, cipher: CIPHER, keyId: entryKey.keyId,
      contentHash: HASH, fileName: name, mimeType: "application/octet-stream",
      sizeBytes: KLARTEXT.byteLength,
    });
  }
  ok((await dropVaultEntriesForSpace(SPACE)) === 2, "räumt genau die Einträge DIESES Hauses");
  ok((await listVaultEntries(SPACE)).length === 0, "danach liegt vom Haus nichts mehr da");
  const rest = await listVaultEntries(ZWEITES_HAUS);
  ok(rest.length === 1 && rest[0].fileName === "bleibt-b1.bin",
    "das andere Haus ist unangetastet — samt seinem Dateinamen");
  ok((await dropVaultEntriesForSpace(SPACE)) === 0, "ein zweiter Lauf räumt nichts mehr");
  ok((await dropVaultEntriesForSpace("")) === 0, "ohne Haus-ID passiert nichts");
  await clearOwnVault();
}

// ── 2945: geteiltes Gerät, Waisen-Stücke, Nachräumen, alte Generation ─────
{
  console.log("\n── Besitzer, Waisen, Nachräumen, Generation (2945) ──");
  const { VaultForeignOwnerError } = await import("../src/app/lib/space-download-vault.ts");
  const { internalRemoveSpaceRecord } = await import("../src/app/lib/space-cloud-index-sync.ts");
  const { storeDownloadEntryKey, loadDownloadEntryKey } =
    await import("../src/app/lib/space-download-entitlements.ts");
  const { sweepRemovedDownloads } = await import("../src/app/lib/space-downloads.ts");
  const whole = (entryId = ENTRY) => ({
    spaceId: SPACE, entryId, cipher: CIPHER, keyId: entryKey.keyId,
    contentHash: HASH, fileName: "spiel.bin", mimeType: "application/octet-stream",
    sizeBytes: KLARTEXT.byteLength,
  });

  // A) Zwei Profile, ein Schlüssel: fremdes Eigentum wird weder überschrieben
  //    noch gelöscht.
  await reset(reader);
  await putVaultEntry(whole());
  await signAs(stranger);
  let foreign = null;
  try { await putVaultEntry(whole()); } catch (e) { foreign = e; }
  ok(foreign instanceof VaultForeignOwnerError,
    "ein zweites Profil überschreibt die Kopie des ersten nicht (es legt dann nichts ab)");
  let foreignChunks = null;
  try {
    await beginVaultChunks({
      spaceId: SPACE, entryId: ENTRY, chunkBytes: 4, chunkCount: 2, cipherBytes: 10,
      keyId: entryKey.keyId, contentHash: HASH, fileName: "spiel.bin",
      mimeType: "application/octet-stream", sizeBytes: 8,
    });
  } catch (e) { foreignChunks = e; }
  ok(foreignChunks instanceof VaultForeignOwnerError, "auch nicht über den Stück-Weg");
  await dropVaultEntry(SPACE, ENTRY);
  await signAs(reader);
  ok(await hasVaultEntry(SPACE, ENTRY), "und sein Hergeben räumt die Kopie des ersten nicht weg");

  // B) Erst gestückelt, dann am Stück: keine Stück-Zeile bleibt als Waise.
  rows.clear();
  await beginVaultChunks({
    spaceId: SPACE, entryId: ENTRY, chunkBytes: 4, chunkCount: 2, cipherBytes: 10,
    keyId: entryKey.keyId, contentHash: HASH, fileName: "spiel.bin",
    mimeType: "application/octet-stream", sizeBytes: 8,
  });
  await putVaultChunk(SPACE, ENTRY, 0, new Blob(["a"]));
  await putVaultChunk(SPACE, ENTRY, 1, new Blob(["b"]));
  await putVaultEntry(whole());
  ok(![...rows.keys()].some((k) => k.startsWith(`${vaultKey(SPACE, ENTRY)}#`)),
    "eine Ablage am Stück nimmt die Stück-Zeilen der Vorgänger-Fassung mit");
  ok(await hasVaultEntry(SPACE, ENTRY), "und liegt selbst vollständig da");

  // C) Ein anderes Gerät löscht den Eintrag: Schlüssel und Ablage hier gehen
  //    beim Nachräumen mit — aber nur bei BELEGTER Löschung (Lösch-Notiz).
  await reset(reader);
  internalSaveSpaceRecord("download", boundEntry({ id: "dl-weg" }));
  await putVaultEntry(whole("dl-weg"));
  storeDownloadEntryKey(SPACE, "dl-weg", entryKey);
  await putVaultEntry(whole("dl-im-entstehen"));
  storeDownloadEntryKey(SPACE, "dl-im-entstehen", entryKey);
  ok((await sweepRemovedDownloads(SPACE)) === 0, "ohne Lösch-Notiz wird nichts geräumt");
  internalRemoveSpaceRecord("download", SPACE, "dl-weg");
  ok((await sweepRemovedDownloads(SPACE)) === 1, "nach der Löschung durch ein anderes Gerät wird nachgeräumt");
  ok(!(await hasVaultEntry(SPACE, "dl-weg")) && loadDownloadEntryKey(SPACE, "dl-weg") === null,
    "Ablage und Schlüssel des gelöschten Eintrags sind weg");
  ok(await hasVaultEntry(SPACE, "dl-im-entstehen") && loadDownloadEntryKey(SPACE, "dl-im-entstehen") !== null,
    "ein Eintrag ohne Lösch-Notiz (Upload im Entstehen) bleibt unberührt");

  // D) Die Berechtigung lautet auf eine ALTE Schlüssel-Generation: kein
  //    Schlüssel — und die heile Ablage wird nicht als „falsche Bytes" verworfen.
  await reset(reader, { withEntitlement: true });
  internalSaveSpaceRecord("download", boundEntry({ entryKeyId: "fk-neu", updatedAt: "2026-08-02T10:00:00.000Z" }));
  await putVaultEntry(whole());
  let stale = null;
  try { await openBoundDownload(boundEntry({ entryKeyId: "fk-neu" })); } catch (e) { stale = e; }
  ok(stale instanceof NoEntitlementError,
    "eine Berechtigung auf eine ältere Schlüssel-Generation öffnet die neue Fassung nicht");
  ok(await hasVaultEntry(SPACE, ENTRY), "und die Ablage bleibt dabei liegen");
  await clearOwnVault();
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
