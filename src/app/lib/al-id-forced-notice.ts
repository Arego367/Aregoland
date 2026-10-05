/**
 * 1094b — Zwangstausch der AL-ID: was davon auf dem Gerät liegt (Card 2.1.19).
 *
 * Landet eine schon vergebene AL-ID auf einer der beiden Sperrlisten (2.1.14),
 * tauscht der Server sie von sich aus gegen eine frische — weil ein Schimpfwort
 * darin steckt (`blocked`) oder weil der Name geschützt ist (`reserved`, 1094d).
 * Der Mensch hat sich seine ID nicht ausgesucht — sie kam aus einem Zähler —,
 * darum wird er nicht still umgestellt: der Grund reist in der nachgewiesenen `/whoami`-Antwort mit (2941h) und wird
 * ihm einmal ausführlich gezeigt.
 *
 * Warum überhaupt etwas lokal liegt: Der Server wiederholt die Meldung bei JEDEM
 * Anmelden, bis seine Frist abläuft (90 Tage) — er weiß nicht, ob sie angekommen
 * ist, und darf sie nicht nach dem ersten Versuch wegwerfen (ein verlorenes Paket
 * wäre sonst eine für immer verlorene Erklärung). Dass sie gezeigt und gelesen
 * wurde, merkt sich deshalb das GERÄT. Nebeneffekt, der so gewollt ist: ein
 * zweites Gerät desselben Menschen zeigt sie ebenfalls einmal.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
export type ForcedAlIdNotice = {
  /** Das getroffene Wort, lesbar (`FUCK`, `AREGO`). Fehlt bei `assigned` — dort wurde nichts getroffen. */
  word?: string;
  /**
   * Warum sich die Adresse geändert hat — drei sehr verschiedene Nachrichten:
   * `blocked` = ein Schimpfwort steckte darin (Liste 1),
   * `reserved` = der Name ist geschützt (Liste 2, z.B. ein Künstlername),
   * `assigned` = WIR haben sie gesetzt, weil der Gründer sie nachgewiesen hat
   *   (1100m, nur bei Häusern). Der einzige Fall, in dem nichts weggenommen,
   *   sondern etwas gegeben wurde — kein Wort, kein Grund, kein Widerspruch.
   * Fehlt das Feld (Meldung von vor 1094d), gilt `blocked`.
   */
  kind?: 'blocked' | 'reserved' | 'assigned';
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

export const AL_ID_FORCED_KEY = localKey("aregoland_al_id_forced", {
  stays: "device",
  why: "Der Server wiederholt die Meldung bei jeder Anmeldung; gezeigt-Stand merkt sich jedes Gerät selbst.",
});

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
    if (notice) writeLocal(AL_ID_FORCED_KEY, JSON.stringify(notice));
    else localStorage.removeItem(AL_ID_FORCED_KEY);
  } catch { /* Speicher voll/gesperrt — dann eben nur diese Sitzung */ }
};

/**
 * Nimmt entgegen, was an Zwangstausch-Meldung mitkam (oder nichts) — seit 2941h
 * aus der nachgewiesenen `/whoami`-Antwort, nicht mehr aus dem relayfähigen `auth_ok`.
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

// ── Dasselbe für ein HAUS (1099d) ──────────────────────────────────────────
//
// Seit 1099d tauscht der Nachlauf auch eine gesperrte AL-H-ID (Aras 1099b:
// „AL-H-ID behandeln wir genauso wie AL-ID"). Erfahren muss es der GRÜNDER, und
// zwar über den einzigen Kanal, den er für sein Haus ohnehin regelmäßig anfragt:
// die Antwort auf `POST /spaces` (Heartbeat), die er selbst signiert hat.
//
// Warum ein eigener Topf und nicht derselbe: Es sind zwei verschiedene Sachen.
// Die Konto-Meldung heißt „deine AL-ID wurde getauscht", die Haus-Meldung „die
// Adresse deines Hauses X wurde getauscht" — und ein Gründer kann mehrere Häuser
// haben, also auch mehrere offene Meldungen nebeneinander. In einem Topf würde
// eine die andere überschreiben.

export type ForcedSpaceAlIdNotice = ForcedAlIdNotice & {
  /** Welches Haus — die `space_id`. Schlüssel im Topf. */
  spaceId: string;
  /** Wie das Haus heißt, damit der Gründer weiß, um welches es geht. */
  spaceName?: string;
};

export const SPACE_AL_ID_FORCED_KEY = localKey("aregoland_space_al_id_forced", {
  stays: "device",
  why: "Der Haus-Adress-Tausch kommt je Lebenszeichen vom Server; der gesehen-Stand gilt je Gerät.",
});

/** Feuert, sobald für ein Haus eine NEUE Meldung eingetroffen ist. */
export const SPACE_AL_ID_FORCED_EVENT = "aregoland-space-al-id-forced";

const readSpaces = (): Record<string, ForcedSpaceAlIdNotice> => {
  try {
    const raw = localStorage.getItem(SPACE_AL_ID_FORCED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const writeSpaces = (alle: Record<string, ForcedSpaceAlIdNotice>): void => {
  try { writeLocal(SPACE_AL_ID_FORCED_KEY, JSON.stringify(alle)); }
  catch { /* Speicher voll/gesperrt — dann eben nur diese Sitzung */ }
};

/**
 * Nimmt entgegen, was in der `POST /spaces`-Antwort an Zwangstausch-Meldung
 * mitkam (oder nichts). Gleiche Regel wie beim Konto: dieselbe Meldung (gleiches
 * Wort, gleicher Zeitpunkt) lässt den Gelesen-Zustand stehen, sonst schreckte der
 * Dialog bei jedem Heartbeat wieder auf.
 */
export const noteForcedSpaceAlIdNotice = (
  spaceId: string,
  spaceName: string | undefined,
  raw: unknown,
  alId?: string | null,
): void => {
  if (!spaceId) return;
  if (!raw || typeof raw !== "object") return;
  const incoming = raw as Partial<ForcedAlIdNotice>;
  if (typeof incoming.at !== "string" || !incoming.at) return;
  // 1100m: `assigned` kommt OHNE Wort — dort wurde nichts getroffen, sondern die
  // Adresse gesetzt. Alle übrigen Arten hängen an einem Wort; ohne das gäbe es
  // nichts zu erzählen, und eine Meldung ohne Inhalt wäre nur ein Schreck.
  const zugeteilt = incoming.kind === "assigned";
  if (!zugeteilt && (typeof incoming.word !== "string" || !incoming.word)) return;

  const next: ForcedSpaceAlIdNotice = {
    spaceId,
    ...(spaceName ? { spaceName } : {}),
    ...(typeof incoming.word === "string" && incoming.word ? { word: incoming.word } : {}),
    at: incoming.at,
    kind: zugeteilt ? "assigned" : (incoming.kind === "reserved" ? "reserved" : "blocked"),
    ...(typeof incoming.lang === "string" && incoming.lang ? { lang: incoming.lang } : {}),
    ...(typeof incoming.meaning === "string" && incoming.meaning ? { meaning: incoming.meaning } : {}),
    ...(typeof incoming.note === "string" && incoming.note ? { note: incoming.note } : {}),
    ...(alId ? { alId } : {}),
  };

  const alle = readSpaces();
  const stored = alle[spaceId];
  const dieselbe = stored && stored.word === next.word && stored.at === next.at;
  alle[spaceId] = { ...next, seen: dieselbe ? stored.seen === true : false };
  writeSpaces(alle);
  if (dieselbe && stored.seen === true) return; // schon abgehakt — kein Aufschrecken
  try { window.dispatchEvent(new CustomEvent(SPACE_AL_ID_FORCED_EVENT)); } catch { /* SSR/Test */ }
};

/**
 * Die erste Haus-Meldung, die noch gezeigt werden muss — oder `null`.
 *
 * Eine nach der anderen: hat ein Gründer zwei getauschte Häuser, sieht er die
 * zweite, nachdem er die erste abgehakt hat. Zwei Erklärungen übereinander wären
 * keine.
 */
export const loadPendingForcedSpaceAlIdNotice = (): ForcedSpaceAlIdNotice | null => {
  const alle = readSpaces();
  for (const key of Object.keys(alle)) {
    const n = alle[key];
    // 1100m: `assigned` trägt kein Wort — geprüft wird darum nur, was jede
    // Meldung hat: den Zeitpunkt.
    if (n && n.seen !== true && typeof n.at === "string") return n;
  }
  return null;
};

/** Abgehakt — gleiche Begründung wie beim Konto: bleibt mit `seen` liegen. */
export const dismissForcedSpaceAlIdNotice = (spaceId: string): void => {
  const alle = readSpaces();
  const stored = alle[spaceId];
  if (!stored) return;
  alle[spaceId] = { ...stored, seen: true };
  writeSpaces(alle);
};

/**
 * 1153: Das Haus ist weg — seine Meldung auch.
 *
 * Ein Abgehakt-Merker bleibt liegen, weil der Server die Meldung bis zu seiner
 * Frist weiterschickt (siehe oben). Ist das HAUS selbst weggeräumt, kommt nichts
 * mehr nach: es gibt keinen Heartbeat mehr, der sie wiederbrächte. Was bliebe,
 * wäre der Name eines toten Hauses und ein Stück seiner alten Adresse — ohne
 * jeden Zweck (R6).
 *
 * Der Unterschied zum Konto-Merker: der ist ein einzelner Schlüssel, der beim
 * nächsten Tausch überschrieben wird; dieser hier ist eine Sammlung je
 * `space_id` und wüchse sonst mit jedem geschlossenen Haus weiter.
 */
export const forgetForcedSpaceAlIdNotice = (spaceId: string): void => {
  if (!spaceId) return;
  const alle = readSpaces();
  if (!(spaceId in alle)) return;
  delete alle[spaceId];
  writeSpaces(alle);
};
