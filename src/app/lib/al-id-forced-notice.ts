/**
 * 1094b — Zwangstausch der AL-ID: was davon auf dem Gerät liegt (Card 2.1.19).
 *
 * Landet eine schon vergebene AL-ID auf einer der beiden Sperrlisten (2.1.14),
 * tauscht der Server sie von sich aus gegen eine frische — weil ein Schimpfwort
 * darin steckt (`blocked`) oder weil der Name geschützt ist (`reserved`, 1094d).
 * Der Mensch hat sich seine ID nicht ausgesucht — sie kam aus einem Zähler —,
 * darum wird er nicht still umgestellt: der Grund reist im `auth_ok` mit und wird
 * ihm einmal ausführlich gezeigt.
 *
 * Warum überhaupt etwas lokal liegt: Der Server wiederholt die Meldung bei JEDEM
 * Anmelden, bis seine Frist abläuft (90 Tage) — er weiß nicht, ob sie angekommen
 * ist, und darf sie nicht nach dem ersten Versuch wegwerfen (ein verlorenes Paket
 * wäre sonst eine für immer verlorene Erklärung). Dass sie gezeigt und gelesen
 * wurde, merkt sich deshalb das GERÄT. Nebeneffekt, der so gewollt ist: ein
 * zweites Gerät desselben Menschen zeigt sie ebenfalls einmal.
 */

export type ForcedAlIdNotice = {
  /** Das getroffene Wort, lesbar (`FUCK`, `AREGO`). */
  word: string;
  /**
   * Warum getauscht wurde — zwei sehr verschiedene Nachrichten:
   * `blocked` = ein Schimpfwort steckte darin (Liste 1),
   * `reserved` = der Name ist geschützt (Liste 2, z.B. ein Künstlername).
   * Fehlt das Feld (Meldung von vor 1094d), gilt `blocked`.
   */
  kind?: 'blocked' | 'reserved';
  /** Nur bei `blocked`: Sprachkürzel nach ISO 639-1 (`en`). Fehlt, wenn das Wort nicht mehr auf der Liste steht. */
  lang?: string;
  /** Nur bei `blocked`: was das Wort dort heißt — deutscher Halbsatz vom Server. */
  meaning?: string;
  /** Nur bei `reserved`: warum dieser Name geschützt ist — deutscher Halbsatz vom Server. */
  note?: string;
  /** ISO — wann getauscht wurde. Mit `word` zusammen die Kennung der Meldung. */
  at: string;
  /** Die AL-ID, die das Konto seitdem trägt. */
  alId?: string;
  /** Wurde sie dem Menschen schon gezeigt UND von ihm weggeklickt? */
  seen?: boolean;
};

export const AL_ID_FORCED_KEY = "aregoland_al_id_forced";

/** Feuert, sobald eine NEUE Meldung eingetroffen ist (der Dialog hängt daran). */
export const AL_ID_FORCED_EVENT = "aregoland-al-id-forced";

const read = (): ForcedAlIdNotice | null => {
  try {
    const raw = localStorage.getItem(AL_ID_FORCED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ForcedAlIdNotice;
    if (!parsed || typeof parsed.word !== "string" || typeof parsed.at !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
};

const write = (notice: ForcedAlIdNotice | null): void => {
  try {
    if (notice) localStorage.setItem(AL_ID_FORCED_KEY, JSON.stringify(notice));
    else localStorage.removeItem(AL_ID_FORCED_KEY);
  } catch { /* Speicher voll/gesperrt — dann eben nur diese Sitzung */ }
};

/**
 * Nimmt entgegen, was im `auth_ok` an Zwangstausch-Meldung mitkam (oder nichts).
 *
 * Dieselbe Meldung wie die gespeicherte (gleiches Wort, gleicher Zeitpunkt) ändert
 * nichts an ihrem Gelesen-Zustand — sonst käme der Dialog bei jedem Anmelden
 * wieder, obwohl der Mensch ihn längst weggeklickt hat. Nur die AL-ID wird
 * nachgezogen: hat er inzwischen selbst gewechselt (2.1.12), soll dort nicht die
 * überholte stehen.
 */
export const noteForcedAlIdNotice = (raw: unknown, alId?: string | null): void => {
  if (!raw || typeof raw !== "object") return;
  const incoming = raw as Partial<ForcedAlIdNotice>;
  if (typeof incoming.word !== "string" || !incoming.word) return;
  if (typeof incoming.at !== "string" || !incoming.at) return;

  const next: ForcedAlIdNotice = {
    word: incoming.word,
    at: incoming.at,
    kind: incoming.kind === "reserved" ? "reserved" : "blocked",
    ...(typeof incoming.lang === "string" && incoming.lang ? { lang: incoming.lang } : {}),
    ...(typeof incoming.meaning === "string" && incoming.meaning ? { meaning: incoming.meaning } : {}),
    ...(typeof incoming.note === "string" && incoming.note ? { note: incoming.note } : {}),
    ...(alId ? { alId } : {}),
  };

  const stored = read();
  const dieselbe = stored && stored.word === next.word && stored.at === next.at;
  write({ ...next, seen: dieselbe ? stored.seen === true : false });
  if (dieselbe && stored.seen === true) return; // schon abgehakt — kein Aufschrecken
  try { window.dispatchEvent(new CustomEvent(AL_ID_FORCED_EVENT)); } catch { /* SSR/Test */ }
};

/** Die Meldung, die noch gezeigt werden muss — oder `null`. */
export const loadPendingForcedAlIdNotice = (): ForcedAlIdNotice | null => {
  const stored = read();
  return stored && stored.seen !== true ? stored : null;
};

/**
 * Abgehakt: der Mensch hat sie gelesen und weggeklickt.
 *
 * Die Meldung bleibt mit `seen` liegen und wird nicht gelöscht — der Server
 * schickt sie bis zu seiner Frist weiter, und ohne diesen Merker stünde sie beim
 * nächsten Anmelden wieder da.
 */
export const dismissForcedAlIdNotice = (): void => {
  const stored = read();
  if (!stored) return;
  write({ ...stored, seen: true });
};
