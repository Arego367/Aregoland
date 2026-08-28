/**
 * Die Zwölfer-Grenze beim Haus-Beitritt auf dem Kind-Gerät (1129a/b).
 *
 * Aras (1104t): „Generell sollte jeder ein Haus finden der gleich oder kleiner
 * als seine FSK ist. FSK 0/6 dürfen nur nicht eigenständig beitreten, das muss
 * dann Verwalter/Elternteil entscheiden. […] Ab FSK 12 nicht mehr, der kann
 * alles selber."
 *
 * **Der Riegel liegt am Server** (`spaceJoinGuardianDenial` in server.js) — was
 * hier steht, ist die Oberfläche davor: ein Weg, der sowieso abgewiesen würde,
 * soll nicht erst zu einer Fehlermeldung führen. Wer diese Datei umschreibt,
 * hebt keine Sperre auf, sondern nur ihre Anzeige (Katalog-Regel 3, S12).
 *
 * Reines Blatt-Modul: liest nur den eigenen Speicher, importiert nichts aus dem
 * Haus-Code. Darum liegt der Haus-Speicher hier als Schlüssel-Literal (statt
 * `loadSpaces` aus `spaces-domain.ts`) — die Startseite fragt beim Rendern jeder
 * Kachel, und ein Import in die Haus-Domäne zöge dort den ganzen Modul-Rumpf mit
 * hinein. Bei Umbenennung von `SPACES_KEY` muss diese Stelle mitziehen.
 */

import { loadFskLevel, isChildAccount, SELF_DETERMINATION_FSK } from "@/app/lib/child-lock";
import { getVerwalter, hasConfirmedVerwalter } from "@/app/auth/identity";
import { writeLocal } from "@/app/lib/local-store";

/** Haus-Speicher — muss zu `SPACES_KEY` in `spaces-domain.ts` passen (siehe Modul-Kopf). */
const SPACES_KEY = "aregoland_spaces";

/** Offene Beitritts-Bitten dieses Kindes an seine Verwalter (Liste von Haus-IDs). */
export const SPACE_JOIN_WISH_KEY = "aregoland_child_space_join_wish";

/** Feuert, wenn eine Bitte dazukommt oder wegfällt — die Haus-Liste hört darauf. */
export const SPACE_JOIN_WISH_EVENT = "aregoland-space-join-wish-changed";

/**
 * Wie kommt dieses Konto in ein Haus?
 *  - `free`     — selbst (ab FSK 12, und jeder Erwachsene).
 *  - `guardian` — nur mit Zustimmung eines Verwalters (unter 12, mit Verwalter).
 *  - `blocked`  — gar nicht (unter 12, ohne Verwalter): es gibt niemanden, der
 *                 zustimmen könnte.
 */
export type SpaceJoinGate = "free" | "guardian" | "blocked";

/**
 * 1346: „mit Verwalter" heißt mit einem BESTÄTIGTEN Verwalter. Ein unbestätigter
 * bleibt eingetragen, kann aber nicht zustimmen — der Server weist seine Freigabe
 * ab (`denyIfGuardianUnconfirmed`) und zählt ihn beim Beitritt wie keinen
 * (`spaceJoinGuardianDenial` → `join_no_guardian`). Stünde hier „guardian",
 * wartete das Kind auf eine Zustimmung, die nicht kommen kann.
 */
export function spaceJoinGate(): SpaceJoinGate {
  if (loadFskLevel() >= SELF_DETERMINATION_FSK) return "free";
  return getVerwalter().length > 0 && hasConfirmedVerwalter() ? "guardian" : "blocked";
}

/**
 * Liegt für dieses Konto überhaupt ein Haus vor? Entscheidet mit, ob die Kachel
 * verschwindet — was schon da ist, wird nicht weggenommen (**P5**).
 *
 * Bewusst nur „gibt es Einträge", nicht „bin ich Mitglied": ein Haus liegt nur
 * dann im lokalen Speicher, wenn das Konto drin ist oder war. Ein unlesbarer
 * Speicher zählt als „ja" — im Zweifel bleibt die Kachel stehen, statt einem
 * Kind seine Häuser wegen eines Speicher-Fehlers zu verstecken.
 */
function hasAnySpace(): boolean {
  try {
    const raw = localStorage.getItem(SPACES_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return true;
  }
}

/**
 * 1129b (Aras: „am besten Haus verstecken komplett") — Ein Konto, das nirgends
 * beitreten kann UND in keinem Haus ist, sieht die Haus-Kachel gar nicht. Die
 * Kachel führte für dieses Konto nie zu etwas; ein Weg, der nirgendwo hingeht,
 * ist keine Höflichkeit, sondern eine Enttäuschung.
 *
 * Ausnahme, die dazugehört: Ist das Konto **bereits** in einem Haus, bleibt die
 * Kachel — nur Suche und Beitritt sind zu (**P5**: es wird nichts weggenommen,
 * was schon da war).
 *
 * Gilt genauso für jedes noch unbestätigte Konto (FSK 0, kein Verwalter): das
 * kommt heute schon in kein Haus (harte Mauer 441i), und sobald es sich
 * ausweist — Erwachsener über EUDI, Kind über seinen Verwalter — ist die Kachel
 * wieder da. Eine zweite Regel dafür wäre eine zweite Wahrheit.
 */
export function isSpacesTileHidden(): boolean {
  return spaceJoinGate() === "blocked" && !hasAnySpace();
}

/**
 * Darf dieses Konto die Haus-Suche sehen? Zwei Gründe dagegen, beide aus 1129:
 * der Verwalter-Schalter „Häuser finden" (Kind unter 12) und das Konto, das
 * ohnehin nirgends beitreten kann.
 *
 * Die AUSWAHL der Häuser ändert das nicht — die macht allein der Stufenfilter am
 * Server (1057c), „Inhalt bleibt wie überall gleich" (Aras).
 */
export function isSpaceSearchHidden(spaceSearchOff: boolean): boolean {
  return spaceSearchOff || spaceJoinGate() === "blocked";
}

// ── Offene Bitten ans Verwalter-Gerät ────────────────────────────────────────

export function loadSpaceJoinWishes(): string[] {
  try {
    const raw = localStorage.getItem(SPACE_JOIN_WISH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveSpaceJoinWishes(list: string[]): void {
  try {
    if (list.length) writeLocal(SPACE_JOIN_WISH_KEY, JSON.stringify(list));
    else localStorage.removeItem(SPACE_JOIN_WISH_KEY);
  } catch {
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SPACE_JOIN_WISH_EVENT));
  }
}

/** Merkt, dass für dieses Haus eine Bitte beim Verwalter liegt. Idempotent. */
export function addSpaceJoinWish(spaceId: string): void {
  if (!spaceId) return;
  const list = loadSpaceJoinWishes();
  if (list.includes(spaceId)) return;
  saveSpaceJoinWishes([...list, spaceId]);
}

/**
 * Nimmt die Bitte wieder weg — wenn der Verwalter zugestimmt hat (dann steht die
 * Beitrittsanfrage) oder wenn das Konto in dem Haus gelandet ist.
 *
 * Eine ABLEHNUNG räumt hier bewusst nichts weg: sie läuft rein lokal auf dem
 * Verwalter-Gerät (wie bei Kontakt und Kalender), das Kind erfährt davon nichts
 * und soll auch nicht vorgeführt bekommen, dass „nein" gesagt wurde. Die Bitte
 * bleibt also stehen, bis sie zum Ziel führt oder das Kind sie selbst zurückzieht.
 */
export function removeSpaceJoinWish(spaceId: string): void {
  const list = loadSpaceJoinWishes();
  const next = list.filter((id) => id !== spaceId);
  if (next.length !== list.length) saveSpaceJoinWishes(next);
}

/** Liegt für dieses Haus schon eine Bitte beim Verwalter? */
export function hasSpaceJoinWish(spaceId: string): boolean {
  return loadSpaceJoinWishes().includes(spaceId);
}

/**
 * Ab FSK 12 gibt es keine Verwalter-Zustimmung mehr — alte Bitten wären dann
 * eine Anzeige, die nie mehr aufgelöst wird („warte auf Verwalter", obwohl
 * niemand mehr zuständig ist). Gerufen beim Öffnen der Haus-Liste; billig, weil
 * es im Regelfall nichts zu tun gibt.
 */
export function pruneSpaceJoinWishesIfSelfDetermined(): void {
  if (spaceJoinGate() !== "free") return;
  if (loadSpaceJoinWishes().length === 0) return;
  saveSpaceJoinWishes([]);
}

/** Ist dieses Konto ein Kind, dessen Verwalterschaft trägt (1346)? */
export function isGuardedChild(): boolean {
  return isChildAccount() && spaceJoinGate() === "guardian";
}

/**
 * 1346 — Welcher Satz erklärt ein `blocked`, ohne zu lügen?
 *
 * `blocked` hat seit 1346 zwei Ursachen, und „ohne einen Verwalter kannst du
 * keinem Haus beitreten" stimmt nur für die eine. Für ein Kind, das sehr wohl
 * einen Verwalter hat, dessen Konto aber nicht bestätigt ist, wäre der Satz
 * schlicht falsch — und ein falscher Grund ist schlimmer als keiner (**P14**).
 *
 * Gesagt wird beide Male, WER es auflösen kann, und beide Male ohne ein Wort
 * über Alter oder Stufe (Katalog: keine Alters-Begründung nach außen).
 */
export function spaceJoinBlockedKey(): string {
  return getVerwalter().length > 0 ? "spaces.joinGuardianCannot" : "spaces.joinNoGuardian";
}
