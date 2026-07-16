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
 * Ergebnis samt Belegungs-Schätzung für die Technische-Infos (Support-Diagnose).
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
    void storage
      .estimate()
      .then((est) => {
        state = {
          ...state,
          usageBytes: typeof est.usage === "number" ? est.usage : null,
          quotaBytes: typeof est.quota === "number" ? est.quota : null,
        };
      })
      .catch(() => {
        /* Schätzung nicht verfügbar — Zustand bleibt „unbekannt". */
      });
  }
}

/** Letzter bekannter Zustand — synchron lesbar für die Technische-Infos. */
export function getStoragePersistState(): StoragePersistState {
  return state;
}
