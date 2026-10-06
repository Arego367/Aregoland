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

import { loadFskLevel, isChildAccount, isAccountUnverified, SELF_DETERMINATION_FSK } from "@/app/lib/child-lock";
import { getVerwalter, hasConfirmedVerwalter } from "@/app/auth/identity";
import { placeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";

/** Haus-Speicher — muss zu `SPACES_KEY` in `spaces-domain.ts` passen (siehe Modul-Kopf). */
const SPACES_KEY = "aregoland_spaces";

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
  return spaceJoinGateAboveLevel();
}

/**
 * 2945ak — the gate for a house ABOVE this account's level. Aras (2943af): a
 * child may come into a higher house through its guardian („dann so ist
 * das"), at every age — also from 12 on, where it otherwise decides itself.
 * The server marks such a house at the code lookup (`needsGuardian`) and lifts
 * the level only for a request that came over the guardian path.
 */
export function spaceJoinGateAboveLevel(): SpaceJoinGate {
  return getVerwalter().length > 0 && hasConfirmedVerwalter() ? "guardian" : "blocked";
}

/**
 * 2956aq (CEO on 2956ap, after Aras 1714) — the age wall at the HOUSE JOIN.
 * The hard wall (`isAccountUnverified`, 441i) holds an account at level 0; but
 * a child at 0 WITH a confirmed guardian has gone through its verification
 * door — the guardian link — and every join of it goes to that guardian anyway
 * (`spaceJoinGateAboveLevel` → „guardian", 6.91). So it is past the wall here,
 * as onboarding promises („Haus, sobald ein Verwalter verknüpft ist"). An
 * unlinked 0 stays walled. Only the house join: everything else a 0 keeps shut
 * still asks `isAccountUnverified` itself.
 */
export function houseJoinWalled(): boolean {
  if (!isAccountUnverified()) return false;
  return !(isChildAccount() && spaceJoinGateAboveLevel() === "guardian");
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

/**
 * Eine Bitte, die dieses Kind an seine Verwalter gestellt hat.
 *
 * Bis 1515 stand hier nur die nackte Haus-Kennung, und das war zu wenig: eine
 * Bitte, die niemand beantwortet, blieb für IMMER stehen. An der Kachel stand
 * „Verwalter gefragt" ANSTELLE des Beitreten-Knopfes — ohne Grund, ohne Frist
 * und ohne Weg zurück (**P14**). Ein Kind kam an diesem Haus nicht mehr vorbei.
 *
 * Darum zwei Felder mehr. Beide leben rein auf diesem Gerät: die Bitte hat gar
 * keine Server-Seite (**S2**), sie reist als verschlossener Umschlag zwischen
 * Kind- und Verwalter-Gerät. Der ehrliche Grund muss also aus dem kommen, was
 * dieses Gerät selbst weiß — wann es zuletzt gefragt hat.
 */
export interface SpaceJoinWish {
  /** Das Haus, um das gebeten wurde. */
  spaceId: string;
  /**
   * Wann zuletzt gefragt wurde (ms). `null` heißt: Alt-Eintrag aus der Zeit vor
   * 1515, dessen Alter dieses Gerät nicht mehr kennt — der zählt als überfällig
   * (siehe {@link spaceJoinWishState}).
   */
  askedAt: number | null;
  /** Vom Kind selbst zurückgezogen. Der Eintrag BLEIBT trotzdem stehen, siehe
   *  {@link withdrawSpaceJoinWish}. */
  withdrawn?: boolean;
  /** 2945ak: the house lies above this account's level — the guardian is the
   *  way in at every age, so the wish survives the step to 12
   *  ({@link pruneSpaceJoinWishesIfSelfDetermined}). */
  aboveLevel?: boolean;
}

/** Haus-Speicher-Schlüssel der offenen Bitten dieses Kindes. */
export const SPACE_JOIN_WISH_KEY = localKey("aregoland_child_space_join_wish", {
  stays: "transport",
  why: "Offene Beitritts-Bitte des Kindes mit „wann zuletzt gefragt“.",
});

/** Feuert, wenn eine Bitte dazukommt, sich ändert oder wegfällt — die Haus-Liste hört darauf. */
export const SPACE_JOIN_WISH_EVENT = "aregoland-space-join-wish-changed";

/**
 * So lange gilt eine Bitte als „noch unterwegs". Danach steht an der Kachel der
 * Grund, und der Beitreten-Knopf ist wieder erreichbar.
 *
 * Dieselbe Spanne wie beim Zustell-Stau (`STALL_AFTER_MS` in
 * `outbox-stall-check.ts`, Aras dazu: „einige Tage"). Bewusst NICHT von dort
 * importiert — dieses Blatt-Modul zieht nichts aus dem Kontakt-Code herein
 * (Modul-Kopf); es steht als eigene Zahl da, mit dem Verweis als Bindeglied.
 *
 * Eine zu kurze Frist kostet hier nichts: Nach Ablauf wird NICHTS weggeräumt,
 * nichts abgesagt und nichts widerrufen. Es kommt nur etwas dazu — der Grund
 * und der Weg zurück. Antwortet der Verwalter danach doch noch, greift seine
 * Zustimmung unverändert ({@link removeSpaceJoinWish}).
 */
export const SPACE_JOIN_WISH_UNANSWERED_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Ein gespeicherter Eintrag → Bitte. Nimmt BEIDE Formen an: die alte nackte
 * Haus-Kennung von vor 1515 und die neue Form mit Uhr (**S15** — was einmal auf
 * einem Gerät liegt, bleibt lesbar; ein Umbau bringt den Weg für die alten
 * Daten mit).
 */
function parseWish(raw: unknown): SpaceJoinWish | null {
  if (typeof raw === "string") return raw ? { spaceId: raw, askedAt: null } : null;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.spaceId !== "string" || !o.spaceId) return null;
  const askedAt = typeof o.askedAt === "number" && Number.isFinite(o.askedAt) ? o.askedAt : null;
  return {
    spaceId: o.spaceId, askedAt,
    ...(o.withdrawn === true ? { withdrawn: true } : {}),
    ...(o.aboveLevel === true ? { aboveLevel: true } : {}),
  };
}

/**
 * 2158t — read THROUGH the door (`readLocal`). The wish records what the child
 * itself asked for; it unlocks nothing (see {@link hasSpaceJoinWish}), so the
 * 1409z reason for reading past the shelf does not apply. Under a full store
 * the wish lies on the shelf while its request waits in the relay queue —
 * read past the shelf, the row showed a plain „Beitreten" with no reason, and
 * the receive anchor refused the answer to a request that really went out
 * (measured at 2158r).
 */
export function loadSpaceJoinWishes(): SpaceJoinWish[] {
  try {
    const raw = readLocal(SPACE_JOIN_WISH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: SpaceJoinWish[] = [];
    for (const item of parsed) {
      const wish = parseWish(item);
      // Je Haus höchstens eine Bitte — sonst entschiede die Reihenfolge, welche
      // Uhr gilt, und ein Doppel-Eintrag hielte die Kachel wieder fest.
      if (wish && !out.some((w) => w.spaceId === wish.spaceId)) out.push(wish);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Ablegen und die Änderung weitermelden. Gibt zurück, ob das Gerät den Stand
 * WIRKLICH hält (**P16**) — seit 2158t auch dann, wenn nur das Nachhol-Brett
 * ihn aufgefangen hat: gelesen wird durch dieselbe Tür
 * ({@link loadSpaceJoinWishes}), also IST der aufgefangene Stand der, der
 * gilt. `false` heißt nur noch „nirgends", und dann steht unter dem Schlüssel
 * der alte Stand weiter da.
 *
 * Geräumt wird über `dropLocal`, nicht am Speicher vorbei: ein rohes
 * `removeItem` ließe einen aufgefangenen Stand auf dem Brett liegen, und der
 * käme beim nächsten freien Platz wieder zurück.
 *
 * Das Ereignis feuert in beiden Fällen. Die Haus-Liste liest daraufhin den
 * Speicher neu — der bei einer Ablehnung eben noch den ALTEN Stand trägt, also
 * genau das, was wirklich gilt.
 */
function saveSpaceJoinWishes(list: SpaceJoinWish[]): boolean {
  let ok = true;
  if (list.length) ok = placeLocal(SPACE_JOIN_WISH_KEY, JSON.stringify(list)) !== "nowhere";
  else dropLocal(SPACE_JOIN_WISH_KEY);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SPACE_JOIN_WISH_EVENT));
  }
  return ok;
}

/**
 * Merkt, dass für dieses Haus eine Bitte beim Verwalter liegt.
 *
 * Ein ZWEITES Fragen setzt die Uhr neu und hebt ein früheres Zurückziehen auf —
 * es ist wirklich eine neue Bitte, und beim Verwalter ersetzt sie den alten
 * Eintrag (`addPendingChildSpaceJoinRequest` filtert auf Kind + Haus), es
 * entsteht dort also kein Doppel. Bis 1515 kehrte diese Funktion bei bekanntem
 * Haus einfach um; damit liefe die Frist des ERSTEN Versuchs weiter und das
 * erneute Fragen wäre im selben Augenblick wieder überfällig.
 */
export function addSpaceJoinWish(spaceId: string, opts?: { aboveLevel?: boolean }): boolean {
  if (!spaceId) return false;
  const list = loadSpaceJoinWishes().filter((w) => w.spaceId !== spaceId);
  return saveSpaceJoinWishes([...list, { spaceId, askedAt: Date.now(), ...(opts?.aboveLevel ? { aboveLevel: true } : {}) }]);
}

/**
 * 2158t — Takes back a wish the caller just wrote, because its request to the
 * guardians did not get out: the entry goes back to exactly what stood there
 * before ({@link addSpaceJoinWish} replaces it). A withdrawn entry that stood
 * there is restored rather than removed — it is the receive anchor
 * ({@link withdrawSpaceJoinWish}), and removing it would drop a real yes that
 * still arrives. `false` = the store did not take it back, the new wish stands.
 */
export function restoreSpaceJoinWish(spaceId: string, previous: SpaceJoinWish | undefined): boolean {
  const rest = loadSpaceJoinWishes().filter((w) => w.spaceId !== spaceId);
  return saveSpaceJoinWishes(previous ? [...rest, previous] : rest);
}

/**
 * Nimmt die Bitte ganz weg — wenn der Verwalter zugestimmt hat (dann steht die
 * Beitrittsanfrage) oder wenn das Haus lokal geräumt wird.
 *
 * Eine ABLEHNUNG räumt hier weiterhin nichts weg: sie läuft rein lokal auf dem
 * Verwalter-Gerät (wie bei Kontakt und Kalender), schickt nichts zurück, und
 * das Kind soll nicht vorgeführt bekommen, dass „nein" gesagt wurde. Sie ist
 * seit 1515 aber keine Falle mehr: die Bitte läuft nach
 * {@link SPACE_JOIN_WISH_UNANSWERED_MS} von selbst in einen Grund an der
 * Kachel, und das Kind kann sie jederzeit selbst zurückziehen
 * ({@link withdrawSpaceJoinWish}).
 */
export function removeSpaceJoinWish(spaceId: string): void {
  const list = loadSpaceJoinWishes();
  const next = list.filter((w) => w.spaceId !== spaceId);
  if (next.length !== list.length) saveSpaceJoinWishes(next);
}

/**
 * Das Kind nimmt seine eigene Bitte zurück (1515) — der Weg, den der Kommentar
 * an dieser Stelle schon vorher behauptete, den es im Code aber nie gab.
 *
 * Der Eintrag wird dabei NICHT gelöscht, sondern als zurückgezogen markiert. Er
 * ist zugleich der Beleg „von diesem Gerät ging für dieses Haus einmal eine
 * Bitte raus", an dem der Empfangs-Riegel für eine vorauseilende Zusage hängt
 * ({@link hasSpaceJoinWish}, `use-inbox-listener.ts`). Löschte das Zurückziehen
 * ihn, fiele eine ECHTE Zusage, die im selben Fenster eintrifft, endgültig
 * unter den Tisch — der Server puffert sie nicht (379a). Der Beleg schaltet
 * nichts frei, er begrenzt nur, was liegen bleibt; ihn stehen zu lassen öffnet
 * also nichts.
 *
 * Gibt `false`, wenn der Speicher es nicht angenommen hat: dann ist die Bitte
 * NICHT zurückgezogen, und genau das muss der Aufrufer sagen (**P16**).
 */
export function withdrawSpaceJoinWish(spaceId: string): boolean {
  const list = loadSpaceJoinWishes();
  const wish = list.find((w) => w.spaceId === spaceId);
  if (!wish) return true;
  if (wish.withdrawn) return true;
  return saveSpaceJoinWishes(list.map((w) => (w.spaceId === spaceId ? { ...w, withdrawn: true } : w)));
}

/**
 * Ging von diesem Gerät je eine Bitte für dieses Haus raus? Eine
 * zurückgezogene zählt mit — die Frage des Empfangs-Riegels lautet „war das je
 * meine Bitte", nicht „warte ich noch darauf".
 */
export function hasSpaceJoinWish(spaceId: string): boolean {
  return loadSpaceJoinWishes().some((w) => w.spaceId === spaceId);
}

/**
 * Was die Kachel dieses Hauses zeigt:
 *  - `waiting`    — die Bitte ist unterwegs, die Frist läuft: Abzeichen
 *                   „Verwalter gefragt", daneben der Weg zurück.
 *  - `unanswered` — die Frist ist um und nichts kam zurück: der Grund steht an
 *                   der Kachel, der Beitreten-Knopf ist wieder erreichbar.
 *  - `none`       — keine Bitte oder zurückgezogen: ganz normale Kachel.
 *
 * Zwei Fälle zählen bewusst als `unanswered`, obwohl die Frist nicht gemessen
 * werden kann:
 *  - **Alt-Eintrag ohne Uhr** (vor 1515). Gäben wir ihm eine frische Frist,
 *    säßen genau die Bitten, wegen denen 1515 aufgemacht wurde, noch einmal
 *    drei Tage fest.
 *  - **Uhr in der Zukunft** (Gerätezeit zurückgestellt) — sonst liefe sie nie
 *    ab; dieselbe Vorsicht wie beim Zustell-Stau (`outbox-stall-check.ts`).
 *
 * Beides irrt zugunsten des Auswegs, nie zugunsten der Falle, und der Satz an
 * der Kachel bleibt in beiden Fällen wahr: zurückgekommen ist wirklich nichts.
 */
export type SpaceJoinWishState = "none" | "waiting" | "unanswered";

export function spaceJoinWishState(
  wishes: readonly SpaceJoinWish[],
  spaceId: string,
): SpaceJoinWishState {
  const wish = wishes.find((w) => w.spaceId === spaceId);
  if (!wish || wish.withdrawn) return "none";
  if (wish.askedAt === null) return "unanswered";
  const now = Date.now();
  if (wish.askedAt > now) return "unanswered";
  return now - wish.askedAt >= SPACE_JOIN_WISH_UNANSWERED_MS ? "unanswered" : "waiting";
}

/**
 * Ab FSK 12 gibt es keine Verwalter-Zustimmung mehr — alte Bitten wären dann
 * eine Anzeige, die nie mehr aufgelöst wird („warte auf Verwalter", obwohl
 * niemand mehr zuständig ist). Gerufen beim Öffnen der Haus-Liste; billig, weil
 * es im Regelfall nichts zu tun gibt.
 *
 * Nur auf `free`, NICHT auf `blocked`. Ein `blocked` entsteht auch, bevor
 * Stufe und Verwalter dieses Geräts gelesen sind — es als Anlass zum Räumen zu
 * nehmen, löschte die Bitten eines ordentlich betreuten Kindes beim Start. Der
 * verlorene Verwalter braucht das auch nicht mehr: dort läuft die Frist ab und
 * der Grund steht an der Kachel, sobald sie wieder erreichbar ist.
 */
export function pruneSpaceJoinWishesIfSelfDetermined(): void {
  if (spaceJoinGate() !== "free") return;
  const list = loadSpaceJoinWishes();
  // 2945ak: a wish for a house above the own level stays — there the guardian
  // is still the way in, and its yes needs this anchor.
  const keep = list.filter((w) => w.aboveLevel);
  if (keep.length === list.length) return;
  saveSpaceJoinWishes(keep);
}

/** 2945ak: did this device ask its guardian for this house as an above-level house? */
export function hasAboveLevelSpaceJoinWish(spaceId: string): boolean {
  return loadSpaceJoinWishes().some((w) => w.spaceId === spaceId && w.aboveLevel === true);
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
