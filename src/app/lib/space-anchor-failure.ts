/**
 * Der Gründer-Anker ist gescheitert — und das Gerät merkt es sich.
 *
 * **Was der Anker ist.** `POST /spaces/:id/subscription` (`initSpaceSubscription`)
 * ist der eine Aufruf, den JEDES eigene Haus geht, auch eins, das nie im
 * Verzeichnis steht. Er hält auf dem Server fest, wem das Haus gehört, und er
 * ist zugleich der Weg, über den das Haus seine AL-H-Adresse bekommt. Läuft er
 * nicht durch, existiert das Haus für den Server nicht als Haus dieses Menschen.
 *
 * **Warum es diesen Topf gibt.** Der Aufruf lief in
 * `initSpaceSubscription(...).catch(() => {})` — jeder Fehlschlag wurde
 * geschluckt, das Haus sah lokal fertig aus, und der Gründer erfuhr nie, dass
 * sein Haus auf dem Server keinem oder jemand anderem gehört (Befund aus 1273,
 * gemessen: 20 fremd besetzte Kennungen in 64 ms, keine abgelehnt). Nach **P16**
 * gilt, was nicht wirklich abgelegt wurde, als nicht geschehen: es bleibt liegen
 * und wird weiter versucht, statt still zu verschwinden. Nach **P14** braucht
 * ein „geht nicht" seinen Grund, an der Stelle, an der es nicht ging, und die
 * Auskunft, wer ihn auflösen kann.
 *
 * **Ein Zustand, keine Meldung.** Der Anker scheitert im Hintergrund, ohne dass
 * jemand gedrückt hat — eine Einblendung wäre weg, bevor jemand hinsieht. Der
 * Eintrag hier ist darum ein ZUSTAND, der anhält: er wird nicht weggetippt und
 * kennt keinen Gelesen-Merker (anders als die Tausch-Meldung in
 * `al-id-forced-notice.ts`, die eine einmalige Erklärung ist). Er geht weg,
 * wenn der Anker WIRKLICH durchgeht — oder wenn das Haus selbst weg ist
 * (`space-purge.ts`). Sonst nie: „bleibt stehen, bis er behoben ist" heißt auch,
 * dass niemand ihn wegklicken kann, solange er stimmt.
 *
 * **Je Haus ein Eintrag**, wie bei der Haus-Tausch-Meldung: ein Gründer kann
 * mehrere Häuser haben, und in einem Topf überschriebe eins das andere.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

/**
 * WARUM der Anker nicht durchging. Die Trennung folgt nicht dem HTTP-Status,
 * sondern der Frage aus **P14**: wer kann das auflösen — der Mensch oder wir?
 */
export type SpaceAnchorFailureReason =
  /**
   * Der Server führt einen ANDEREN Gründer für diese Kennung — entweder weil er
   * es ausdrücklich sagt (403), oder weil seine Antwort eine fremde
   * `gruender_id` trägt.
   *
   * **Das heißt ausdrücklich nicht „gestohlen".** Der häufige Fall: die
   * Haus-Kennung war `space-<Zeitstempel>` und damit im Voraus ausrechenbar,
   * ein Fremder hat sie besetzt. Da kann der Mensch gar nichts tun, nur wir.
   *
   * 1617: Daneben stand hier eine zweite Lage — der **Erbe**, dessen Übernahme
   * auf dem Gerät schon galt, während der Server noch die Stille-Frist des alten
   * Gründers abwartete. Die gibt es nicht mehr: die Erbfolge ist ausgebaut, und
   * den Anker schwenkt der Server selbst, sobald ein Mensch bei uns die
   * Übertragung freigibt. Ein Gerät kann dem Server also nicht mehr voraus sein.
   *
   * Darum trägt dieser Grund keinen Knopf (er hülfe nie) und der angezeigte Text
   * nennt den einen Weg, der wirklich hilft (Card 6.112).
   */
  | 'fremd'
  /** 403 `fsk_zu_niedrig` — ein Haus gründet nur, wer die Stufe hat (1130a). */
  | 'zu_jung'
  /** 401 `timestamp_skew` — die Uhr des Geräts weicht ab. Stellt der Mensch selbst. */
  | 'uhr_falsch'
  /** 401/400 — der Nachweis kam nicht an. Nichts, was der Mensch stellen könnte. */
  | 'abgelehnt'
  /** Netz weg, 5xx, unlesbare Antwort. Geht von selbst vorbei, sobald es wieder geht. */
  | 'nicht_erreichbar';

export type SpaceAnchorFailure = {
  /** Welches Haus — die `space_id`. Schlüssel im Topf. */
  spaceId: string;
  /**
   * Wie das Haus hieß, als es nicht ging. Für die Fehlersuche, NICHT für die
   * Anzeige: der Hinweis steht am Haus und in dessen Listen-Zeile, dort steht
   * der Name ohnehin daneben. Ein zweiter Name aus diesem Topf könnte nur
   * veralten.
   */
  spaceName?: string;
  reason: SpaceAnchorFailureReason;
  /** HTTP-Status und Fehler-Kürzel des Servers — für die Fehlersuche, nicht für die Anzeige. */
  status?: number;
  code?: string;
  /** ISO — wann es zum ERSTEN Mal nicht ging. Bleibt über alle weiteren Versuche stehen. */
  firstAt: string;
  /** ISO — der letzte Versuch. */
  lastAt: string;
  /** Wie oft schon versucht — für die Fehlersuche, nicht für die Anzeige. */
  attempts: number;
};

export const SPACE_ANCHOR_FAILURE_KEY = localKey("aregoland_space_anchor_failed", {
  stays: "transport",
  why: "Stand der Wiederholung, wenn der Gründer-Anker am Server scheitert.",
});

/** Feuert bei jeder Änderung am Topf — die Anzeige hängt daran. */
export const SPACE_ANCHOR_FAILURE_EVENT = "aregoland-space-anchor-failed";

type Topf = Record<string, SpaceAnchorFailure>;

/**
 * Gelesen wird über `readLocal`, NICHT direkt am `localStorage`.
 *
 * Auf einem vollen Gerät nimmt der Speicher den Eintrag nicht an; `writeLocal`
 * legt ihn dann aufs Nachhol-Brett und meldet `false`. Wer hier direkt am
 * `localStorage` läse, bekäme genau in diesem Fall „nichts offen" zurück — und
 * der Hinweis, der sagen soll, dass etwas nicht durchging, verschwände selbst
 * still, weil etwas nicht durchging. Das ist derselbe Bruch, den dieser Topf
 * überhaupt erst schließen soll (**P16**, gleicher Grund wie bei den
 * Raum-Warteschlangen in 1445).
 */
const read = (): Topf => {
  try {
    const raw = readLocal(SPACE_ANCHOR_FAILURE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Topf : {};
  } catch {
    return {};
  }
};

const write = (alle: Topf): void => {
  try { writeLocal(SPACE_ANCHOR_FAILURE_KEY, JSON.stringify(alle)); }
  catch { /* Speicher voll/gesperrt — dann eben nur diese Sitzung */ }
};

const melden = (): void => {
  try { window.dispatchEvent(new CustomEvent(SPACE_ANCHOR_FAILURE_EVENT)); } catch { /* SSR/Test */ }
};

/**
 * Ein Versuch ist gescheitert.
 *
 * `firstAt` bleibt beim ersten Fehlschlag stehen und ordnet die Liste,
 * `attempts` zählt weiter. Beide sind für die FEHLERSUCHE da, nicht für die
 * Anzeige: die Karte nennt den Grund und den Weg, keine Zahl — ein Zähler auf
 * dem Schirm wäre Druck ohne Nutzen (**P13**). Der Grund wird dagegen
 * ÜBERSCHRIEBEN: hat sich
 * die Lage geändert (erst Netz weg, jetzt „gehört einem anderen"), gilt der
 * neue — der alte wäre eine Auskunft, die nicht mehr stimmt.
 */
export const noteSpaceAnchorFailure = (
  spaceId: string,
  spaceName: string | undefined,
  reason: SpaceAnchorFailureReason,
  status?: number,
  code?: string,
): void => {
  if (!spaceId) return;
  const alle = read();
  const jetzt = new Date().toISOString();
  const vorher = alle[spaceId];
  alle[spaceId] = {
    spaceId,
    // Heute schicken ihn alle vier Wege durch `syncSpaceAnchor` mit; der
    // Parameter ist trotzdem optional. Kommt er einmal nicht mit, bleibt der
    // bekannte Name stehen statt zu verschwinden — ein Eintrag ohne Namen wäre
    // in der Fehlersuche wertlos.
    ...(spaceName ? { spaceName } : vorher?.spaceName ? { spaceName: vorher.spaceName } : {}),
    reason,
    ...(typeof status === "number" ? { status } : {}),
    ...(code ? { code } : {}),
    firstAt: vorher?.firstAt ?? jetzt,
    lastAt: jetzt,
    attempts: (vorher?.attempts ?? 0) + 1,
  };
  write(alle);
  melden();
};

/**
 * Der Anker steht — oder das Haus ist weg.
 *
 * EINE Funktion für beide Anlässe, mit Absicht: beide heißen dasselbe („für
 * dieses Haus ist nichts mehr offen"), und zwei Wege zu einem Zustand laufen
 * irgendwann auseinander. Aufgerufen wird sie bei JEDEM gelungenen Anker, nicht
 * nur nach einem Fehlschlag — sonst bliebe ein Eintrag stehen, dessen Ursache
 * längst weg ist (0.1.13: „bleibt, bis er WIRKLICH vorbei ist" heißt auch:
 * nicht länger).
 */
export const clearSpaceAnchorFailure = (spaceId: string): void => {
  if (!spaceId) return;
  const alle = read();
  if (!(spaceId in alle)) return;
  delete alle[spaceId];
  write(alle);
  melden();
};

/** Der offene Fehlschlag dieses Hauses — oder `null`. */
export const loadSpaceAnchorFailure = (spaceId: string): SpaceAnchorFailure | null => {
  if (!spaceId) return null;
  const eintrag = read()[spaceId];
  return eintrag && typeof eintrag.reason === "string" ? eintrag : null;
};

/** Alle offenen Fehlschläge, ältester zuerst. */
export const loadSpaceAnchorFailures = (): SpaceAnchorFailure[] => {
  const alle = read();
  return Object.keys(alle)
    .map(k => alle[k])
    .filter(e => e && typeof e.reason === "string" && typeof e.spaceId === "string")
    .sort((a, b) => String(a.firstAt).localeCompare(String(b.firstAt)));
};

/** Abo auf Änderungen — auch aus einem zweiten Tab (`storage`). */
export const subscribeSpaceAnchorFailures = (handler: () => void): (() => void) => {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === SPACE_ANCHOR_FAILURE_KEY || ev.key === null) handler();
  };
  window.addEventListener(SPACE_ANCHOR_FAILURE_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SPACE_ANCHOR_FAILURE_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
};
