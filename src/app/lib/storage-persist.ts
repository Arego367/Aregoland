/**
 * Aregoland — dauerhafter Browser-Speicher (Aufgabe 799).
 *
 * Ohne `navigator.storage.persist()` ist der gesamte Origin-Speicher (localStorage
 * + alle IndexedDB-Töpfe) für den Browser nur „best effort": bei Platznot darf er
 * ihn räumen. Für eine normale Web-App ist das ein Cache-Verlust — bei uns liegt
 * dort der EINZIGE Stand (Identität, Kontakte, Verläufe; der Server speichert
 * nichts, eiserne Regel), ein Räumen wäre also Datenverlust ohne Rückweg.
 *
 * Dieses Modul bittet beim Boot einmal um die Dauerhaft-Zusage und merkt sich das
 * Ergebnis samt Belegungs-Schätzung für die Speicher-Grenzen (`storage-limit.ts`).
 * Die Zusage ist eine Bitte, kein Befehl: Chrome gewährt sie nach Engagement-
 * Heuristik (installierte PWA, erteilte Benachrichtigung), die Android-Hülle
 * antwortet je nach WebView-Stand auch gar nicht — deshalb Feature-Detection und
 * Fire-and-forget, der Boot wartet nie darauf. Der echte Schutz (nativer Datei-
 * Speicher) ist der große Bruder dieses Moduls; das hier nimmt nur das billige
 * Teil-Risiko sofort raus.
 */

export interface StoragePersistState {
  /** Zusage erteilt? `null` = unbekannt (API fehlt oder Antwort steht noch aus). */
  persisted: boolean | null;
  /** Belegte Bytes laut `estimate()`, `null` = unbekannt. */
  usageBytes: number | null;
  /** Zugeteilte Quota-Bytes laut `estimate()`, `null` = unbekannt. */
  quotaBytes: number | null;
}

let state: StoragePersistState = { persisted: null, usageBytes: null, quotaBytes: null };

/**
 * Einmal beim App-Boot rufen (App-Domains, siehe main.tsx). Fragt zuerst den
 * Ist-Zustand ab (`persisted()`), bittet nur bei Bedarf (`persist()`) und zieht
 * die Belegungs-Schätzung nach. Alles fire-and-forget; Fehler bleiben still —
 * eine fehlende Storage-API darf den Boot niemals stören.
 */
export function initStoragePersist(): void {
  const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!storage) return;

  if (typeof storage.persisted === "function" && typeof storage.persist === "function") {
    void storage
      .persisted()
      .then((already) => (already ? true : storage.persist()))
      .then((granted) => {
        state = { ...state, persisted: granted };
      })
      .catch(() => {
        /* API vorhanden, aber Antwort verweigert — Zustand bleibt „unbekannt". */
      });
  }

  if (typeof storage.estimate === "function") {
    void refreshStorageEstimate();
  }
}

/**
 * Zieht die Belegungs-Schätzung (`estimate()`) erneut und aktualisiert den
 * gemerkten Stand. Für Verbraucher, die einen frischen Wert brauchen: die
 * Speicher-Limit-Karte in den Einstellungen (Aufgabe 851) und die Entscheidung
 * „neue große Medien noch lokal doppeln?" vor einem Cache-Schreiben. Awaitbar
 * oder fire-and-forget; Fehler bleiben still und lassen den letzten Stand
 * unangetastet. Fehlt die API (Browser ohne StorageManager): No-Op.
 */
export async function refreshStorageEstimate(): Promise<StoragePersistState> {
  const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!storage || typeof storage.estimate !== "function") return state;
  try {
    const est = await storage.estimate();
    state = {
      ...state,
      usageBytes: typeof est.usage === "number" ? est.usage : state.usageBytes,
      quotaBytes: typeof est.quota === "number" ? est.quota : state.quotaBytes,
    };
  } catch {
    /* Schätzung nicht verfügbar — letzter Stand bleibt. */
  }
  return state;
}

/** Letzter bekannter Zustand — synchron lesbar für die Technische-Infos. */
export function getStoragePersistState(): StoragePersistState {
  return state;
}

/**
 * Öfter als so wird nicht nachgefragt. Die Zusage hängt an einer
 * Engagement-Heuristik des Browsers; sie im Sekundentakt zu erbitten ändert
 * nichts und kostet nur.
 */
const PERSIST_RETRY_MS = 60 * 60 * 1000;
let lastPersistTry = 0;

/**
 * Die Dauerhaft-Zusage ERNEUT erbitten — an der Stelle, an der sie wirklich
 * zählt (1215c).
 *
 * Warum nicht nur beim Boot: Chrome vergibt sie nach Engagement (installierte
 * App, erteilte Benachrichtigung, Nutzung über die Zeit). Beim allerersten Start
 * ist davon nichts da, und die Bitte wird abgelehnt — gemessen. Später, wenn
 * jemand einen Inhalt bewusst auf sein Gerät legt, steht die Sache anders. Also
 * wird hier noch einmal gefragt, statt es bei einem „nein" von Minute eins zu
 * belassen. Höchstens einmal je Stunde.
 *
 * Liefert den bekannten Stand: `true` = zugesagt, `false` = abgelehnt,
 * `null` = die Frage lässt sich hier nicht stellen (keine API). Das ist genau
 * die Unterscheidung, die die Oberfläche braucht — sie soll nichts behaupten,
 * was sie nicht weiß (**S7**).
 */
export async function ensureStoragePersisted(): Promise<boolean | null> {
  const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!storage || typeof storage.persisted !== "function" || typeof storage.persist !== "function") {
    return state.persisted;
  }
  if (state.persisted === true) return true;
  const now = Date.now();
  if (now - lastPersistTry < PERSIST_RETRY_MS) return state.persisted;
  lastPersistTry = now;
  try {
    const already = await storage.persisted();
    const granted = already ? true : await storage.persist();
    state = { ...state, persisted: granted };
    return granted;
  } catch {
    return state.persisted;
  }
}

/**
 * Darf das System diesen Speicher jederzeit räumen? `true` heißt: ja, und dann
 * ist „Auf diesem Gerät" eine Zusage, die wir nicht halten können — die
 * Oberfläche schreibt das dazu (**S7**, **S15**). `false` bei zugesagter
 * Dauerhaftigkeit; bei unbekanntem Stand ebenfalls `false`, denn Ungewissheit
 * ist kein Grund, jemanden zu beunruhigen.
 */
export function storageMayBeEvicted(): boolean {
  return state.persisted === false;
}
