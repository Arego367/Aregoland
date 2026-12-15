// Eigenbau-IndexedDB für die Node-Smokes — genau so viel, wie unsere
// Medien-Speicher nutzen (`moment-media.ts`, `chat-media.ts`).
//
// BEWUSST KEIN `fake-indexeddb`: eine Fremd-Abhängigkeit braucht nach **P2**
// Aras' fallbezogene Freigabe, und für put/get/getKey/delete plus einen
// Schlüssel-Cursor lohnt sie nicht. Dieselbe Entscheidung wie bei 781, wo der
// Chat denselben Nachbau in seine Testdateien schrieb — hier steht er einmal,
// weil ihn seit 1461 mehrere Momente-Smokes brauchen.
//
// Was er kann, und warum genau das:
//   • ZWEI Ablagen mit verschiedener Schlüssel-Art — `media` trägt den Schlüssel
//     im Wert (`keyPath: "id"`), die Merker-Ablage `state` bekommt ihn beim
//     Schreiben mitgegeben (`put(wert, schluessel)`). Ein Nachbau, der nur die
//     erste Art kennt, legt Merker unter `undefined` ab und meldet den Umzug
//     beim zweiten Lauf als schon erledigt.
//   • Einen Schlüssel-Cursor über einen Index (`openKeyCursor`) — darauf stützt
//     sich das Aufzählen OHNE die DataURLs (`listMomentMediaMeta`) und ebenso
//     der kalte Momente-Bestand (`listArchivedMomentMeta`,
//     `archivedMomentMediaIds`). Einträge ohne den Index-Schlüssel bleiben dabei
//     draußen, genau wie in der echten Datenbank.
//   • `getAll()` für die seltenen Wege, die wirklich jeden Eintrag brauchen
//     (Gruppen-Austritt und Gruppen-Umzug im kalten Bestand).
//   • Asynchron über `queueMicrotask`, nie synchron: die echte Datenbank
//     antwortet später, und eine Reihenfolge, die nur synchron aufgeht, ist im
//     Browser eine andere.
//
// `fail` schaltet die Ablage HART ab (jeder `open` scheitert). Damit lässt sich
// der Zweig prüfen, den ein Nutzer mit einem zweiten Tab auf altem Stand trifft:
// dann bleiben die Bytes am Eintrag, statt dass ein Verweis ins Leere zeigt.

/** The catch-up shelf's database — refused, see `open` (4617). */
export const LOCAL_SHELF_DB = "aregoland-local-shelf";

/**
 * @param {{ fail?: () => boolean }} [opts]
 * @returns {{ indexedDB: object, stores: Map<string, Map<string, unknown>>, reset: () => void }}
 */
export function makeIndexedDB(opts = {}) {
  const failing = opts.fail ?? (() => false);
  /** Ablage-Name → (Schlüssel → Wert). */
  const stores = new Map();

  const rowsOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };

  /** Eine Ablage. `keyPath` gesetzt = Schlüssel steckt im Wert. */
  const makeStore = (name, keyPath) => {
    const rows = () => rowsOf(name);
    const indexNames = new Set();
    return {
      name,
      keyPath,
      indexNames: { contains: (n) => indexNames.has(n) },
      createIndex: (n) => { indexNames.add(n); },
      put(value, key) {
        // Eine abbrechende Transaktion darf NICHTS hinterlassen — `put` schreibt
        // sonst synchron durch, während die Transaktion danach abbricht, und der
        // Test sähe Bytes, die es in Wirklichkeit nie gäbe.
        if (failing()) return {};
        // Der Schlüssel kommt aus dem Wert ODER als zweites Argument — nie
        // beides, genau wie in der echten Datenbank.
        const k = keyPath ? value?.[keyPath] : key;
        rows().set(String(k), value);
        return {};
      },
      get(key) {
        const req = {};
        queueMicrotask(() => { req.result = rows().get(String(key)); req.onsuccess?.(); });
        return req;
      },
      getKey(key) {
        const req = {};
        queueMicrotask(() => {
          req.result = rows().has(String(key)) ? String(key) : undefined;
          req.onsuccess?.();
        });
        return req;
      },
      delete(key) { if (!failing()) rows().delete(String(key)); return {}; },
      // Der ganze Inhalt einer Ablage. Nur fuer die seltenen, ausdruecklichen
      // Handlungen, die jeden Eintrag ansehen muessen (Gruppen-Austritt,
      // Gruppen-Umzug im kalten Momente-Bestand) — der warme Weg ruft das nie.
      getAll() {
        const req = {};
        const snapshot = [...rows().values()];
        queueMicrotask(() => { req.result = snapshot; req.onsuccess?.(); });
        return req;
      },
      // Ein Werte-Cursor über die ganze Ablage (2950d, Waisen-Lauf der
      // Kreis-Anhänge: deren Werte tragen ihre Kennung nicht, der Schlüssel
      // kommt vom Cursor). Momentaufnahme wie `openKeyCursor`.
      openCursor() {
        const req = {};
        const snapshot = [...rows().entries()];
        let i = 0;
        const step = () => queueMicrotask(() => {
          if (i >= snapshot.length) { req.result = null; req.onsuccess?.(); return; }
          const [key, value] = snapshot[i++];
          req.result = { key, primaryKey: key, value, continue: step };
          req.onsuccess?.();
        });
        step();
        return req;
      },
      index(indexKey) {
        return {
          openKeyCursor() {
            const req = {};
            // Momentaufnahme wie ein echter Cursor: er läuft über den Stand von
            // damals, nicht über spätere Einfügungen.
            const snapshot = [...rows().entries()]
              .map(([primaryKey, value]) => ({ primaryKey, key: value?.[indexKey] }))
              // Wie die echte Datenbank: ein Eintrag OHNE den Index-Schluessel
              // steht in keinem Index. Ohne diese Zeile lieferte der Nachbau ihn
              // mit `key: undefined` mit — und ein Lauf, der ueber
              // `mediaId` zaehlt, saehe Momente ohne Medium als solche mit.
              .filter((row) => row.key !== undefined && row.key !== null)
              .sort((a, b) => String(a.key).localeCompare(String(b.key)));
            let i = 0;
            const step = () => queueMicrotask(() => {
              if (i >= snapshot.length) { req.result = null; req.onsuccess?.(); return; }
              const row = snapshot[i++];
              req.result = { primaryKey: row.primaryKey, key: row.key, continue: step };
              req.onsuccess?.();
            });
            step();
            return req;
          },
        };
      },
    };
  };

  const openStores = new Map();
  const storeFor = (name) => {
    if (!openStores.has(name)) openStores.set(name, makeStore(name, name === "state" ? null : "id"));
    return openStores.get(name);
  };

  const db = {
    objectStoreNames: { contains: (n) => openStores.has(n) },
    createObjectStore: (n, o) => {
      openStores.set(n, makeStore(n, o?.keyPath ?? null));
      return openStores.get(n);
    },
    transaction: () => {
      const tx = { objectStore: (n) => storeFor(n), error: null };
      queueMicrotask(() => {
        // `fail` schlägt AUCH auf offene Verbindungen durch, nicht nur auf
        // `open`. Muss es: die Datei hält ihre Verbindung zwischengespeichert,
        // eine Ablage, die erst beim nächsten `open` scheiterte, wäre in
        // derselben Sitzung nie zu treffen — und genau der Zweig, der die Bytes
        // am Eintrag lässt, bliebe ungeprüft.
        if (failing()) { tx.error = new Error("aborted"); tx.onabort?.(); return; }
        tx.oncomplete?.();
      });
      return tx;
    },
    onversionchange: null,
    close: () => {},
  };

  return {
    stores,
    /** Eine Ablage — legt sie an, falls es sie noch nicht gibt. */
    rows: rowsOf,
    reset: () => stores.clear(),
    indexedDB: {
      open: (name) => {
        const req = {};
        queueMicrotask(() => {
          // 4617: the catch-up shelf's disk copy (`local-store.ts`) is not
          // stood in for. It seals each value with a fresh IV, and those draws
          // would land in the random stream the core's vectors replay; no
          // smoke and no vector reads that copy (the browser run
          // `tests/shelf-restart.spec.ts` holds it). Refused, the shelf stays
          // in memory — the path a device without IndexedDB takes.
          if (failing() || name === LOCAL_SHELF_DB) { req.error = new Error("blocked"); req.onerror?.(); return; }
          req.result = db;
          req.transaction = { objectStore: (n) => storeFor(n) };
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    },
  };
}
