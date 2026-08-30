// UMGEBUNG, nicht das Geprüfte: ein winziger IndexedDB-Ersatz für Node.
//
// Manche App-Module legen ihren Bestand in IndexedDB ab (Ordner-Schlüssel der
// Haus-Wolke, Chat-Medien, Sicherungs-Stücke). Node hat kein IndexedDB, und ohne
// eines fallen diese Module in ihren „gibt es hier nicht"-Zweig — der Test liefe
// dann grün an dem vorbei, was er prüfen soll.
//
// Nachgebaut ist AUSSCHLIESSLICH der Speicher: open/upgrade, ein Object-Store mit
// `keyPath`, Indizes über ein flaches Feld, und put/get/delete/getAll/getAllKeys
// über eine Transaktion. Keine Versions-Migrationen, keine Cursor, keine
// zusammengesetzten Schlüssel — wer davon etwas braucht, erweitert hier, statt
// im Test die Modul-Logik nachzubauen.
//
// Aufruf:  installIndexedDbShim();  // vor dem Import des zu prüfenden Moduls
// Zurücksetzen zwischen zwei Fällen:  resetIndexedDbShim();

const datenbanken = new Map();

const spaeter = (fn) => { queueMicrotask(fn); };

/** Ein Ergebnis-Objekt, das sich wie ein IDBRequest verhält. */
function anfrage(rechne) {
  const req = { onsuccess: null, onerror: null, result: undefined, error: null };
  spaeter(() => {
    try {
      req.result = rechne();
      req.onsuccess?.({ target: req });
    } catch (err) {
      req.error = err;
      req.onerror?.({ target: req });
    }
  });
  return req;
}

function machStore(name, keyPath) {
  return { name, keyPath, zeilen: new Map(), indizes: new Map() };
}

function wertVonPfad(zeile, pfad) {
  return pfad.split('.').reduce((o, k) => (o == null ? undefined : o[k]), zeile);
}

function storeHuelle(store, tx) {
  const treffer = (indexPfad, wert) =>
    [...store.zeilen.entries()].filter(([, z]) => wertVonPfad(z, indexPfad) === wert);
  return {
    put(zeile) { return anfrage(() => { store.zeilen.set(wertVonPfad(zeile, store.keyPath), zeile); tx._beruehrt(); return undefined; }); },
    get(schluessel) { return anfrage(() => store.zeilen.get(schluessel)); },
    delete(schluessel) { return anfrage(() => { store.zeilen.delete(schluessel); tx._beruehrt(); return undefined; }); },
    getAll() { return anfrage(() => [...store.zeilen.values()]); },
    getAllKeys() { return anfrage(() => [...store.zeilen.keys()]); },
    clear() { return anfrage(() => { store.zeilen.clear(); tx._beruehrt(); return undefined; }); },
    index(name) {
      const pfad = store.indizes.get(name);
      if (pfad === undefined) throw new Error(`unbekannter Index: ${name}`);
      return {
        getAll(wert) { return anfrage(() => treffer(pfad, wert).map(([, z]) => z)); },
        getAllKeys(wert) { return anfrage(() => treffer(pfad, wert).map(([k]) => k)); },
      };
    },
    createIndex(name, pfad) { store.indizes.set(name, pfad); },
  };
}

function machDb(name) {
  const stores = new Map();
  const db = {
    name,
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore(n, opts) {
      const s = machStore(n, opts?.keyPath ?? 'id');
      stores.set(n, s);
      return storeHuelle(s, { _beruehrt() {} });
    },
    transaction(n) {
      const s = stores.get(n);
      if (!s) throw new Error(`unbekannter Store: ${n}`);
      const tx = { oncomplete: null, onerror: null, error: null, _offen: 0 };
      tx._beruehrt = () => {
        tx._offen++;
        spaeter(() => { if (--tx._offen === 0) tx.oncomplete?.({ target: tx }); });
      };
      // Auch eine reine Lese-Transaktion meldet irgendwann „fertig".
      spaeter(() => { if (tx._offen === 0) tx.oncomplete?.({ target: tx }); });
      return { objectStore: () => storeHuelle(s, tx), get oncomplete() { return tx.oncomplete; }, set oncomplete(v) { tx.oncomplete = v; }, get onerror() { return tx.onerror; }, set onerror(v) { tx.onerror = v; }, get error() { return tx.error; } };
    },
    close() {},
  };
  return db;
}

export function installIndexedDbShim() {
  globalThis.indexedDB = {
    open(name) {
      const req = { onsuccess: null, onerror: null, onupgradeneeded: null, result: null, error: null };
      spaeter(() => {
        let db = datenbanken.get(name);
        const neu = !db;
        if (neu) { db = machDb(name); datenbanken.set(name, db); }
        req.result = db;
        if (neu) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    deleteDatabase(name) { return anfrage(() => { datenbanken.delete(name); return undefined; }); },
  };
}

/** Leert alle Datenbanken (zwischen zwei Fällen). */
export function resetIndexedDbShim() {
  datenbanken.clear();
}
