/**
 * Der Zustand „das Haus hat keinen Gründer mehr und wird an einem Tag gelöscht".
 *
 * 1617 Schritt AJ. Der Server ruft das einmal aus (`space_founder_gone`,
 * `broadcastToSpaceInsiders`) — an die, die in dem Augenblick angemeldet sind.
 * Das genügt nicht: **ein Rundruf ist eine Benachrichtigung, kein Zustand.**
 * Wer gerade offline war, erführe sonst nie, dass sein Haus einen Endpunkt hat,
 * und stünde nach 60 Tagen vor dem Nichts — genau der Befund aus 1617n. Der
 * Zustand liegt darum hier auf dem Gerät und wird aus ZWEI Quellen gefüllt:
 * dem Rundruf und der Abfrage (`GET /spaces/:id/subscription` liefert seit
 * diesem Schritt `founder_gone_at` und `grace_ends_at`).
 *
 * Das Datum kommt IMMER vom Server und wird nie hier gerechnet. Eine Rechnung
 * „Anfang plus 60 Tage" auf dem Gerät käme bei falsch gestellter Uhr — oder
 * wenn wir die Frist einmal ändern — auf einen anderen Tag als den, an dem der
 * Tick wirklich abbaut, und die App verspräche etwas, das nicht stimmt
 * (**P16**). Fehlt das Datum, sagt die Anzeige das (0.1.65) und erfindet keins.
 *
 * NICHT zu verwechseln mit `space-founder-gone.ts` daneben: die hält die
 * WAHL des Gründers (`FounderGoneAction` — stehen lassen oder auflösen) und die
 * Frist-Konstante. Hier steht, was daraus geworden ist: dass sie für dieses
 * Haus gerade greift und bis wann. Eine Wahl gilt vorher, ein Zustand nachher —
 * in einer Datei würden beim nächsten Umbau die zwei Bedeutungen von
 * „founder gone" verwechselt.
 *
 * Aufbau übernommen von {@link space-anchor-failure} (**A13**) — derselbe
 * Topf-je-Haus, derselbe Ereignis-Anstoß, dasselbe `readLocal`/`writeLocal`
 * statt `localStorage` direkt: auf einem vollen Gerät nimmt der Speicher den
 * Eintrag nicht an, und wer direkt am `localStorage` läse, bekäme dann „nichts
 * offen" zurück — der Hinweis verschwände still, weil etwas nicht durchging.
 */
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

export type SpaceFounderGone = {
  /** ISO — wann das Gründer-Konto wegfiel. Vom Server. */
  founderGoneAt: string;
  /**
   * ISO — der Tag, an dem das Haus gelöscht wird. Vom Server gerechnet.
   * `null`, wenn der Server ihn nicht mitgeschickt hat: dann sagt die Anzeige
   * „wann, ist auf diesem Gerät nicht bekannt" statt eines erfundenen Datums.
   */
  graceEndsAt: string | null;
};

export const SPACE_FOUNDER_GONE_KEY = localKey("aregoland_space_founder_gone", {
  travels: "server",
  how: "Zustand und Frist „Haus ohne Gründer“ kommen vom Server; jedes Gerät holt sie selbst.",
});

/** Feuert bei jeder Änderung am Topf — die Anzeige hängt daran. */
export const SPACE_FOUNDER_GONE_EVENT = "aregoland-space-founder-gone";

type Topf = Record<string, SpaceFounderGone>;

const read = (): Topf => {
  try {
    const raw = readLocal(SPACE_FOUNDER_GONE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Topf : {};
  } catch {
    return {};
  }
};

const write = (alle: Topf): void => {
  try { writeLocal(SPACE_FOUNDER_GONE_KEY, JSON.stringify(alle)); }
  catch { /* Speicher voll/gesperrt — dann eben nur diese Sitzung */ }
};

const melden = (): void => {
  try { window.dispatchEvent(new CustomEvent(SPACE_FOUNDER_GONE_EVENT)); } catch { /* SSR/Test */ }
};

/**
 * Der Server sagt: dieses Haus steht in der Standzeit.
 *
 * Idempotent — derselbe Stand ändert nichts und meldet nichts. Das ist nicht
 * bloß sparsam: der Abruf läuft bei jedem Öffnen des Hauses, und ein Ereignis
 * je Öffnen würde die Anzeige ohne Anlass neu zeichnen.
 */
export function markFounderGone(spaceId: string, founderGoneAt: string, graceEndsAt: string | null): void {
  if (!spaceId || !founderGoneAt) return;
  const alle = read();
  const bisher = alle[spaceId];
  if (bisher && bisher.founderGoneAt === founderGoneAt && (bisher.graceEndsAt ?? null) === (graceEndsAt ?? null)) return;
  alle[spaceId] = { founderGoneAt, graceEndsAt: graceEndsAt ?? null };
  write(alle);
  melden();
}

/**
 * Der Server sagt: dieses Haus steht NICHT (mehr) in der Standzeit.
 *
 * Gebraucht wird das, weil die Abfrage bei jedem Öffnen läuft: bliebe ein
 * einmal gesetzter Eintrag für immer stehen, trüge die App den Hinweis auch
 * dann noch, wenn er nicht mehr gilt. Heute kann die Frist nur enden, indem das
 * Haus fällt — aber ein Zustand, der sich nicht zurücknehmen lässt, ist die
 * Sorte, die beim nächsten Umbau still falsch wird.
 */
export function clearFounderGone(spaceId: string): void {
  if (!spaceId) return;
  const alle = read();
  if (!(spaceId in alle)) return;
  delete alle[spaceId];
  write(alle);
  melden();
}

/** Was für dieses Haus bekannt ist — `null`, wenn seine Frist nicht läuft. */
export function founderGoneFor(spaceId: string): SpaceFounderGone | null {
  if (!spaceId) return null;
  return read()[spaceId] ?? null;
}

/** Alle Häuser in Standzeit — für die Liste, die je Kachel fragt. */
export function allFounderGone(): Record<string, SpaceFounderGone> {
  return read();
}
