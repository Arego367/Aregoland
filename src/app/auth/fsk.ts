/**
 * Arego Chat — FSK-Schutzsystem
 *
 * Jedes Konto (Erwachsen wie Kind) startet mit FSK 0, nicht verifiziert — die
 * App ist von Anfang an dicht. Ohne Verifizierung sind soziale Features (Chats,
 * Spaces, Kontakte, World) gesperrt.
 *
 * Hochstufung (Aufgabe 369, neu gefasst mit 1056b):
 *  - FSK 0 / 6: Der Verwalter wählt für sein Kind ({@link GUARDIAN_FSK_LEVELS},
 *    ausgelöst im FamilyTab). 0 → 6 ist ein kleiner, ungefährlicher Schritt.
 *    12 und darüber schaltet das Kind selbst frei (2990).
 *  - FSK 16 / 18: setzen WIR, nach geprüftem Nachweis. Der Mensch zeigt ihn
 *    uns, er gibt ihn nicht ab — gespeichert wird nur die Stufe (S2, R6). Der
 *    Server trägt sie beim nächsten WS-Login des Kontos ein.
 *
 * SOLANGE ENTWICKLUNGSPHASE IST, WÄHLT JEDER SEINE STUFE SELBST (1714/1715) —
 * beim Anlegen und danach jederzeit, hoch wie runter. Ausnahme: ein Konto mit
 * Verwalter unter Stufe 12 wählt 0 und 6 nicht — die setzt der Verwalter; 12,
 * 16 und 18 wählt es selbst, an der Stelle des EUDI-Nachweises (2990). Hier stand bis 1714 das Gegenteil („KEIN
 * Konto stuft sich selbst ein"); wer den Satz noch im Kopf hat, meldet etwas,
 * das jetzt gewollt ist.
 *
 * **Ausgesetzt ist allein, WOHER die Stufe kommt — nie, was sie bewirkt.** Und
 * auch die Herkunft ist nicht freigegeben, sondern verlegt: der Server nimmt
 * weiterhin keine vom Gerät im Vorbeigehen gemeldete Stufe entgegen (das war
 * 1056, unser eigener gemessener Fehler — damals hob jeder Fremde ein fremdes
 * Konto auf 18). Sie kommt aus einem eigenen, unterschriebenen Aufruf
 * (`POST /fsk/self-set`), und wer unterschrieben hat, liest der Server am Anker.
 * Genau VIER Wege bringen sie herein:
 *  - der Boot-`/whoami` in `App.tsx` (`saveFsk`) — der Abgleich beim Start, und
 *    der einzige, der auch SENKT,
 *  - das `auth_ok` des WS-Handshakes (`applyAccountFsk`, 1079) — der Weg für das
 *    Gerät, dessen eigene Anmeldung die Stufe gerade gehoben hat,
 *  - der Push `account_fsk_synced` (`applyAccountFsk`) — der Weg für die ANDEREN
 *    Geräte desselben Kontos; `propagateFskToAccount` überspringt das auslösende,
 *  - derselbe Push mit `self_set: true` ({@link applySelfChosenFsk}) — der Weg
 *    für die anderen Geräte nach einer freien Wahl. Getrennt, weil nur er auch
 *    SENKEN darf.
 *
 * Warum es den mittleren Weg braucht: Der Server wendet eine Hand-Freischaltung
 * erst IM Handshake an, der Boot-`/whoami` läuft aber davor. Ohne ihn hob die
 * eigene Anmeldung nur die Server-Zeile, und sichtbar wurde sie erst beim Start
 * danach — auf einem Ein-Gerät-Konto brauchte es also zwei Starts.
 *
 * Die beiden `applyAccountFsk`-Wege heben nur an. Das ist keine Lücke nach unten:
 * senken kann der Handshake gar nicht (`setVerifiedAccountFsk` bricht ab, wenn die
 * neue Stufe nicht höher ist), und eine echte Herabstufung steht schon vor dem
 * App-Start in der Server-Zeile — dort holt der Boot-`/whoami` sie ab, 1:1 und vor
 * dem Handshake.
 */

import { dropLocal, readLocal, writeLocal, localKey } from "@/app/lib/local-store";
export type FskLevel = 0 | 6 | 12 | 16 | 18;

/**
 * 1140 — Eine Haus-Stufe ist eine MENGE, kein Einzelwert.
 *
 * Wer sie liest, fragt nicht „ist meine Stufe hoch genug", sondern „steht meine
 * Stufe in der Menge". Ein Einzelwert `v` von früher ist dabei die nach oben
 * GESCHLOSSENE Menge `{x >= v}` — für die sind beide Fragen wortgleich dasselbe.
 * Darum ändert die Mengen-Form am heutigen Verhalten nichts: jede Menge, die
 * heute entstehen kann, ist geschlossen. Erst eine Menge mit einer Lücke
 * (`{0,6,12}` — ein Kinder-Haus, das ein Erwachsener nicht findet) trennt die
 * beiden Lesarten, und die kann nur eine Hand-Freigabe erzeugen.
 *
 * Spiegel derselben vier Helfer in `signaling-server/server.js`. Entschieden wird
 * am Server; hier stehen sie für Anzeige und Vorfilter (S12 — Ausblenden ist
 * Höflichkeit, kein Schutz).
 */
export const FSK_LEVELS: FskLevel[] = [0, 6, 12, 16, 18];

/** Zahl ODER Liste → sortierte, doppelfreie Menge gültiger Stufen; `null` wenn nichts übrig bleibt. */
export function normalizeFskLevels(value: unknown): FskLevel[] | null {
  if (typeof value === 'number') return FSK_LEVELS.includes(value as FskLevel) ? fskLevelsFromFloor(value as FskLevel) : null;
  if (!Array.isArray(value)) return null;
  const set = FSK_LEVELS.filter((l) => value.some((v) => Number(v) === l));
  return set.length ? set : null;
}

/** Die nach oben geschlossene Menge zu einer Stufe — die Alt-Bedeutung „ab v aufwärts". */
export function fskLevelsFromFloor(level: FskLevel): FskLevel[] {
  return FSK_LEVELS.filter((l) => l >= level);
}

/** Untergrenze der Menge = der Alt-Einzelwert. Leere/kaputte Menge → strengster Wert. */
export function fskLevelsFloor(levels: FskLevel[] | null | undefined): FskLevel {
  return Array.isArray(levels) && levels.length ? levels[0] : 18;
}

/** Darf ein Konto dieser Stufe? Fail-closed bei kaputter Menge (S10). */
export function fskLevelAllowed(levels: FskLevel[] | null | undefined, level: number): boolean {
  return Array.isArray(levels) && levels.includes(level as FskLevel);
}

export interface FskStatus {
  level: FskLevel;
  verified: boolean;
  verifiedAt: string | null;
  /**
   * WOHER die Stufe kommt — die Karte in `FskTab` liest sie hier ab und
   * behauptet nichts, was sie nicht weiss (1714gz).
   *
   * `"account"` seit 1714hh und es ist der einzige der vier, der NICHTS ueber
   * eine Handlung sagt: die Stufe kam ueber den Konto-Abgleich (`/whoami`)
   * herein, und der Server fuehrt keine Herkunft — `user_auth` hat dafuer keine
   * Spalte. Ein Zweitgeraet kann also nie erfahren, wer die Stufe gesetzt hat,
   * egal wie gut der Abgleich wird; der Fall ist strukturell und bleibt
   * (Befund des Designers, 1714hh).
   *
   * Vorher stand dort `null`, und die Karte SCHLOSS die Herkunft aus dem Fehlen
   * der anderen drei. Das trug, solange `null`-mit-Stufe nur ueber diesen einen
   * Weg entstand — eine Aussage ueber den heutigen Code, nicht ueber den Satz.
   * Sie waere still gerissen, sobald eine achte Schreibstelle dazukommt, die den
   * Fall nicht kennt: das Wort stuende weiter da und waere fuer den neuen Fall
   * erfunden. Wer eine Herkunft nennt, nennt sie aus dem Satz, nicht aus dem
   * Fehlen (0.1.65).
   *
   * `null` MIT einer Stufe ueber 0 bleibt damit als echter Rest: ein Satz, den
   * diese App-Fassung nicht geschrieben hat (aus einer aelteren Sicherung
   * zurueckgespielt). Was die Karte dann sagt, steht in `FskTab`.
   */
  method: "eudi" | "parent" | "self" | "account" | null;
  eudiHash?: string | null;
}

export const STORAGE_KEY = localKey("aregoland_fsk", {
  travels: "server",
  how: "Die Altersstufe hält der Server; jedes Gerät bekommt sie über /whoami, auth_ok oder den Push account_fsk_synced.",
});

/**
 * Derselbe Schluessel fuer `storage-watch-keys.ts`: scheitert das Ablegen der
 * Stufe am vollen Speicher, sieht der Mensch die Absage dort, wo sie gilt
 * (**P14**, Card 0.1.13/0.1.56) — statt sich zu fragen, warum seine Stufe
 * plotzlich eine andere ist.
 */
export const FSK_STORAGE_KEY = STORAGE_KEY;

/**
 * 1056m — Merker „das Onboarding ist durch".
 *
 * Vorher hing der Erst-Start-Bildschirm an `fsk.verified`: unbestätigt = zeigen.
 * Das geht nicht mehr, seit ein FSK-0-Konto ein gültiger Endzustand ist (Aras:
 * „ein Nutzer darf reingehen aber eben mit FSK 0 Konto") — sonst stünde die
 * Tür-Auswahl bei jedem Start wieder da und das Konto würde ein zweites Mal
 * angelegt. Der Merker wird von JEDER Tür gesetzt, auch von denen, die statt
 * `onComplete()` einen Reload machen (Geräte-Kopplung, Konto-Rückholung).
 *
 * Bestandskonten brauchen ihn nicht: die sind `verified`, und die Abfrage in
 * App.tsx lässt beides gelten.
 *
 * Rein lokal. Überlebt „Lokal löschen" (die Identität bleibt dort ja auch stehen,
 * siehe account-deletion.ts) und fällt mit dem Konto-Reset weg.
 */
export const ONBOARDING_DONE_KEY = localKey("aregoland_onboarding_done", {
  stays: "marker",
  why: "Einmal-Merker: das Onboarding ist auf diesem Gerät abgeschlossen.",
});

export function isOnboardingDone(): boolean {
  try { return localStorage.getItem(ONBOARDING_DONE_KEY) === "1"; } catch { return false; }
}

export function markOnboardingDone(): void {
  writeLocal(ONBOARDING_DONE_KEY, "1");
}

/** Erstellt den initialen FSK-Status (FSK 0, nicht verifiziert). */
export function initFsk(): FskStatus {
  const fsk: FskStatus = {
    level: 0,
    verified: false,
    verifiedAt: null,
    method: null,
  };
  writeLocal(STORAGE_KEY, JSON.stringify(fsk));
  return fsk;
}

/**
 * Laedt den FSK-Status.
 *
 * **Bewusst OHNE Nachhol-Brett** — die eine Ausnahme von der Regel „wer einen
 * Schluessel liest, den `writeLocal` schreibt, liest ihn ueber `readLocal`"
 * (1409n). Das Brett haelt einen abgelehnten Stand fuer einen spaeteren Versuch
 * bereit, und fuer eine Warteschlange ist genau das richtig. Die Alters-Stufe
 * ist aber keine Warteschlange, sondern eine ERLAUBNIS: ein Satz, den der
 * Speicher nicht angenommen hat, darf nichts freischalten. Im Zweifel bleibt der
 * sichere Zustand stehen, nicht der freiere (**P16**).
 *
 * Damit liest diese Stelle dasselbe wie `loadFskLevel()` und
 * `isAccountUnverified()` in `child-lock.ts` — eine Sicht auf den Bestand, nicht
 * zwei. Der Fall aus 1409l (Ruecksperre bei vollem Speicher) haengt nicht am
 * Lesen, sondern am Schreiben: {@link writeFskRecord} nimmt den lockereren Satz
 * weg, statt den strengeren aufs Brett zu legen.
 */
export function loadFsk(): FskStatus | null {
  return storedFsk();
}

/**
 * Speichert den FSK-Status. Gibt zurueck, ob er WIRKLICH abgelegt wurde.
 *
 * Der Rueckgabewert ist die einzige ehrliche Auskunft (**P16**): vor 1409 gab
 * es ihn nicht, und `relockAfterGuardianLoss` meldete darum „zurueckgesetzt",
 * waehrend die alte Stufe stehen blieb.
 */
export function saveFsk(fsk: FskStatus): boolean {
  // 2942aj: compared as the level that COUNTS — no record is the strictest
  // (0, see loadFsk). A stricter write that ends with the record dropped (full
  // store, `writeFskRecord`) is a drop too, and must purge.
  const before = storedFsk()?.level ?? 0;
  const written = writeFskRecord(fsk);
  const after = storedFsk()?.level ?? 0;
  if (after !== before) runFskPurges();
  // Das Ereignis feuert in BEIDEN Faellen: seine Hoerer lesen mit `loadFsk()`
  // nach, bekommen also den wahren Stand — und bei einem abgelehnten
  // Schreibvorgang ist ein Neu-Lesen genau das Richtige.
  try { window.dispatchEvent(new CustomEvent("aregoland-fsk-updated", { detail: loadFsk() ?? fsk })); } catch { /* SSR / no DOM */ }
  return written;
}

/**
 * 2942ab — what was loaded under the old level goes when the level changes.
 *
 * Aras (2943s): content above the device's level must not even be LOADED.
 * Hiding a tile is not enough: what a module stored while the level was higher
 * (a house, its chats) would stay on the device. So every module that stores
 * rated content registers ONE purge here, and every write that changes the
 * stored level runs them all — whichever of the ways in the header brought the
 * level (boot `/whoami`, guardian setting, account mirror, child link, free
 * choice), with no module having to listen for it.
 *
 * Any change, not only a drop: a house level is a set and may have a gap
 * (`{0,6,12}`, see FSK_LEVELS), so a raise can leave a house behind as well.
 *
 * A purge removes whatever the CURRENT level (`loadFsk()`) does not admit and is
 * idempotent; it also runs once when it registers, which covers a change that
 * came before the module was loaded. It decides its own rule — this file does
 * not know what a house is. Errors are caught per purge: one failing module
 * must not keep the others' data on the device.
 */
export type FskPurge = () => void | Promise<unknown>;

const fskPurges = new Map<string, FskPurge>();

function runFskPurge(name: string, purge: FskPurge): void {
  try {
    void Promise.resolve(purge()).catch((err) => console.warn(`[fsk] purge ${name} failed`, err));
  } catch (err) {
    console.warn(`[fsk] purge ${name} failed`, err);
  }
}

function runFskPurges(): void {
  for (const [name, purge] of fskPurges) runFskPurge(name, purge);
}

/** Registers a module's purge under `name` (a second call replaces it) and runs it once. */
export function registerFskPurge(name: string, purge: FskPurge): () => void {
  fskPurges.set(name, purge);
  runFskPurge(name, purge);
  return () => {
    if (fskPurges.get(name) === purge) fskPurges.delete(name);
  };
}

/**
 * Bei vollem Speicher darf nie der LOCKERERE Stand stehen bleiben (**P16**,
 * **P1**).
 *
 * Der Fall, an dem es gemessen wurde (1409k/1409l, R1): Ein Kind verliert
 * seinen Verwalter, {@link relockAfterGuardianLoss} setzt auf Stufe 0 — und der
 * Speicher nimmt den Satz nicht an. Vorher blieb dann die vom Verwalter
 * gesetzte Stufe 16 stehen, und die Funktion meldete trotzdem „zurueckgesetzt".
 *
 * Der Ausweg steckt im Speicher selbst: **Wegnehmen macht Platz, statt ihn zu
 * verbrauchen** — `dropLocal` geht auch dann, wenn nichts mehr hineingeht. Und
 * ein FEHLENDER Satz ist hier der strengste Zustand, nicht der freieste:
 * `loadFsk()` liefert `null`, `loadFskLevel()` liest 0, `isAccountUnverified()`
 * meldet `true`, und `initFsk()` legt beim naechsten Start denselben stummen
 * Stand an. Erst den lockereren wegnehmen, dann den strengeren ablegen: geht
 * auch das zweite Schreiben nicht, steht am Ende trotzdem der sichere Zustand.
 *
 * Nur beim VERSCHAERFEN. Scheitert eine Hochstufung, bleibt der alte, niedrigere
 * Satz liegen — das ist schon die sichere Seite, da ist nichts wegzunehmen.
 *
 * Warum hier und nicht in jedem Aufrufer: es gibt sechs Wege, die die Stufe
 * senken. Eine Bitte an den naechsten Bauenden waere ein Schalter und kein
 * Schutz (**S12**).
 */
function writeFskRecord(next: FskStatus): boolean {
  if (writeLocal(STORAGE_KEY, JSON.stringify(next))) return true;
  if (!isStricterFsk(next, storedFsk())) return false;
  dropLocal(STORAGE_KEY);
  return writeLocal(STORAGE_KEY, JSON.stringify(next));
}

/** Der abgelegte Satz. Siehe {@link loadFsk}, warum ohne Nachhol-Brett. */
function storedFsk(): FskStatus | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as FskStatus) : null;
  } catch {
    return null; // Speicher gesperrt = kein Nachweis = strengster Zustand
  }
}

/** Ist `next` enger als `current`? Ohne `current` steht nichts Lockereres da. */
function isStricterFsk(next: FskStatus, current: FskStatus | null): boolean {
  if (!current) return false;
  if ((next.level ?? 0) < (current.level ?? 0)) return true;
  return current.verified === true && next.verified !== true;
}

/**
 * 1079 — Wann zuletzt eine ANMELDE-Antwort die Stufe angehoben hat (`auth_ok` oder
 * `account_fsk_synced`, beide über {@link applyAccountFsk}).
 *
 * Wozu: Der Boot-`/whoami` in `App.tsx` fragt den Stand ab, BEVOR sich das Gerät
 * anmeldet — seine Antwort ist ein Schnappschuss von vorher. Trifft sie erst nach
 * dem `auth_ok` ein (langsame Verbindung), trägt sie die überholte Stufe und
 * nimmt eine gerade freigeschaltete sofort wieder weg. Ohne diesen Merker hinge
 * die Freischaltung am Ausgang eines Rennens zweier Antworten; im Test ist genau
 * das reproduzierbar (die Spec dazu fiel im Schnitt 2870a69d).
 *
 * Zählt bewusst nur ANHEBUNGEN: eine Herabstufung erreicht das Gerät ausschließlich
 * über den Boot-`/whoami` (der Handshake kann nicht senken, siehe
 * `setVerifiedAccountFsk`) — die darf dieser Merker nie abfangen, sonst bliebe ein
 * herabgestuftes Konto auf seiner alten Stufe stehen. Reine Laufzeit-Größe, nichts
 * Gespeichertes: nach einem Neustart gibt es kein überholtes Rennen mehr.
 */
let lastAccountFskRaise = 0;

/** 1079 — Hat seit `since` (ms seit Epoche) eine Anmelde-Antwort die Stufe angehoben? */
export function accountFskRaisedSince(since: number): boolean {
  return lastAccountFskRaise > since;
}

/**
 * Aufgabe 36: Wendet einen kontoweit synchronisierten FSK-Wert an (nur Hochstufung).
 * Wird vom `account_fsk_synced`-Push des Servers aufgerufen — ausgelöst von einer
 * Hand-Freischaltung oder einem anderen Geraet desselben Kontos. Bestehende
 * Felder (verifiedAt, method, eudiHash) bleiben erhalten.
 * Gibt true zurueck, wenn sich der lokale Wert geaendert hat.
 */
export function applyAccountFsk(
  level: number,
  /**
   * 2943 D8: set ONLY by a caller that just fetched `/whoami` with owner proof
   * AFTER this device's login (auth_ok, return to foreground) — the moment the
   * request went out. Then the server's level is adopted in BOTH directions: a
   * locally raised level (a child editing its storage to 16/18) falls back to
   * the server's. The 1079 race stays covered: a raise by a login answer after
   * `askedAt` is not undone by this (older) answer.
   */
  opts?: { askedAt?: number },
): boolean {
  if (opts?.askedAt !== undefined && [0, 6, 12, 16, 18].includes(level)) {
    const current = loadFsk();
    if (current && current.level > level && !accountFskRaisedSince(opts.askedAt)) {
      return lowerToServerFsk(level as FskLevel, current);
    }
  }
  if (![6, 12, 16, 18].includes(level)) return false;
  const current = loadFsk();
  if (current && current.level >= level) return false;
  const updated: FskStatus = {
    level: level as FskLevel,
    verified: true,
    // 694: Diese Zeile wird nur bei einer ECHTEN Hochstufung erreicht (der `>=`-
    // Guard oben verwirft alles Nicht-Höhere). Darum markiert verifiedAt den
    // Zeitpunkt, an dem DIESE höhere Stufe erreicht wurde — nicht den einer
    // früheren, niedrigeren Stufe. Der Stale-Auftrag-Schutz (isStaleGuardianFsk)
    // vergleicht einen alten Verwalter-Auftrag gegen genau diesen Zeitpunkt.
    verifiedAt: new Date().toISOString(),
    method: current?.method ?? "eudi",
    eudiHash: current?.eudiHash ?? null,
  };
  saveFsk(updated);
  lastAccountFskRaise = Date.now();
  return true;
}

/**
 * 2943 D8: the server holds a LOWER level than this device — mirror it, as the
 * boot `/whoami` in App.tsx does (verified = level > 0; the origin stays, on 0
 * there is none). Lowering is the safe side, so the write goes through
 * {@link writeFskRecord} via saveFsk.
 */
function lowerToServerFsk(level: FskLevel, current: FskStatus): boolean {
  const next: FskStatus = {
    level,
    verified: level > 0,
    verifiedAt: current.verifiedAt ?? null,
    method: level > 0 ? current.method ?? "account" : null,
    eudiHash: current.eudiHash ?? null,
  };
  return saveFsk(next);
}

/**
 * Stale-Auftrag-Schutz (Aufgabe 694). Ein vom Verwalter gehaltener FSK-Auftrag
 * wird über die Hold-und-Pull-Outbox notfalls erst viel später zugestellt.
 * Ein SOLCHER veralteter Auftrag darf einen inzwischen erreichten NEUEREN Zustand
 * — vor allem einen EUDI-verbürgten Wert (12/16/18) — NICHT wieder herunterstufen.
 * Konflikt nach jüngstem Änderungs-Zeitstempel (analog Geräte-Abgleich): der
 * Auftrag ist stale, wenn er (a) die Stufe SENKEN würde UND (b) sein Setz-
 * Zeitstempel VOR dem des aktuellen FSK-Zustands (verifiedAt) liegt. Fehlt ein
 * Zeitstempel (alt/in-flight-Auftrag) oder senkt der Auftrag nicht, gilt er nie
 * als stale — Rückfall auf das bisherige Verhalten.
 *
 * Ordnet nur INNERHALB des 0↔6-Bereichs (ein alter „0"-Auftrag darf einen
 * neueren „6"-Auftrag nicht mehr überkippen). Der Schutz gegen ein Downgrade
 * eines 12+-Kindes läuft härter über {@link isGuardianFskLocked}: ab FSK 12
 * greift GAR kein Verwalter-Auftrag mehr, egal ob alt oder frisch (Aras-Grundsatz
 * 694 — ab 12 kein Verwalter-Eingriff).
 */
export function isStaleGuardianFsk(
  current: FskStatus | null,
  orderLevel: number,
  orderTs: string | null | undefined,
): boolean {
  if (!current || !orderTs) return false;
  if (orderLevel >= current.level) return false; // kein Downgrade → nie stale
  if (!current.verifiedAt) return false; // kein Zeitanker am aktuellen Zustand
  const orderMs = Date.parse(orderTs);
  const stateMs = Date.parse(current.verifiedAt);
  if (!Number.isFinite(orderMs) || !Number.isFinite(stateMs)) return false;
  return orderMs < stateMs;
}

/**
 * Verwalter-FSK-Sperre ab FSK 12 (Aufgabe 694, Aras-Grundsatz). Die App schützt
 * Kinder, sie ist KEIN Kontroll-Werkzeug für Eltern: das (später EUDI-verbürgte)
 * Alter des Kindes bestimmt die FSK. Der Verwalter hält NUR den kleinen Bereich
 * 0 ↔ 6 (0 und 6 unterscheiden sich kaum, {@link GUARDIAN_FSK_LEVELS}); die 12
 * schaltet das Kind selbst frei (2990).
 * Steht das Kind schon auf 12/16/18, ist jeder eingehende Auftrag ein
 * Downgrade-Versuch — er greift NIE mehr, weder
 * alt noch frisch. Härter als der reine Zeit-Vergleich {@link isStaleGuardianFsk}:
 * blockt auch einen FRISCHEN Auftrag gegen ein 12+-Kind (die früher offene
 * Produktfrage, von Aras entschieden: ab 12 kein Verwalter-Eingriff).
 */
export function isGuardianFskLocked(current: FskStatus | null): boolean {
  return (current?.level ?? 0) >= 12;
}

/**
 * Was ein Verwalter für sein Kind setzen darf. Spiegel derselben Menge im
 * Server (`/child-settings/update`, Kategorie `fsk`).
 *
 * 2990 (Aras, 06.10.2026): „Verwalter kann nur FSK 0 oder 6 setzten. Für FSK 12
 * ist dann EUDI nötig und das kann Kind selber machen." Die 12, die seit 1714
 * als „Ausgang" darin stand, ist wieder draußen. 12, 16 und 18 setzt das Kind
 * selbst (`POST /fsk/self-set`, der Platz des EUDI-Nachweises); ein Kind, das
 * sein Verwalter vorher auf 12 gesetzt hat, behält sie.
 */
export const GUARDIAN_FSK_LEVELS = [0, 6] as const;
export type GuardianFskLevel = (typeof GUARDIAN_FSK_LEVELS)[number];

/**
 * Aufgabe 369: Der Verwalter setzt die Stufe seines Kindes. Wird beim Kind
 * angewendet, sobald die (Ende-zu-Ende verschlüsselte) Verwalter-Einstellung der
 * Kategorie `fsk` ankommt (siehe guardian-settings.ts). Jede Stufe über 0
 * entsperrt die sozialen Bereiche (verified, method "parent"); FSK 0 ist der
 * dichte Default. Erlaubt ist, was in {@link GUARDIAN_FSK_LEVELS} steht.
 */
export function applyGuardianFsk(level: GuardianFskLevel): FskStatus {
  const current = loadFsk();
  const next: FskStatus = {
    verified: level > 0,
    verifiedAt: level > 0 ? (current?.verifiedAt ?? new Date().toISOString()) : null,
    method: level > 0 ? "parent" : null,
    level,
    eudiHash: current?.eudiHash ?? null,
  };
  saveFsk(next);
  return next;
}

/**
 * 1714 — Die Stufe, die der Mensch sich SELBST gegeben hat. Hoch UND runter.
 *
 * Gegenstück zu {@link applyAccountFsk} und bewusst eine eigene Funktion: jene
 * spiegelt eine VERBÜRGTE Stufe und hebt nur an (der `>=`-Riegel dort ist der
 * Schutz gegen das Antwort-Rennen aus 1079). Diese hier spiegelt eine
 * SELBSTAUSKUNFT, und die darf beides — Aras: „sie beliebig ändern".
 *
 * Geschrieben wird erst, nachdem der Server sie angenommen hat
 * (`POST /fsk/self-set`, siehe `fsk-actions.ts`). Diese Funktion ist der
 * Spiegel, nicht die Entscheidung: die Stufe kommt weiter vom Anker, nie aus der
 * App (**S17**). Der zweite Aufrufer ist der `account_fsk_synced`-Push mit
 * `self_set: true` — der Weg für die anderen Geräte desselben Kontos.
 *
 * `method: "self"` sagt hinterher, worauf die Zahl ruht. Ohne das sähe eine
 * selbst gewählte 18 aus wie eine geprüfte, und der nächste, der die Stufe
 * liest, könnte den Unterschied nicht mehr sehen (**S7**).
 */
export function applySelfChosenFsk(level: number): boolean {
  if (!FSK_LEVELS.includes(level as FskLevel)) return false;
  const current = loadFsk();
  if (current && current.level === level && current.method === "self") return false;
  return saveFsk({
    level: level as FskLevel,
    verified: level > 0,
    verifiedAt: level > 0 ? new Date().toISOString() : null,
    method: level > 0 ? "self" : null,
    eudiHash: current?.eudiHash ?? null,
  });
}

/**
 * 3304i — the AGE the EU wallet confirmed (0 = none; 12, 14, 16, 18 or 21;
 * Aras 20.10.2026). Not an FSK level: the FSK step stays 0/6/12/16/18 and the
 * server derives it (14 → 12, 21 → 18). It has a key of its own because every
 * FSK writer rewrites the FSK record whole; a field there would fall out at
 * the next guardian order. A function that needs „at least 14" asks
 * {@link loadProvenAge} — a self-chosen level never counts as a proven age.
 */
export const PROVEN_AGE_KEY = localKey("aregoland_proven_age", {
  travels: "server",
  how: "Das von der EU-Wallet bestätigte Alter hält der Server (user_auth.age_proven); jedes Gerät bekommt es über /whoami mit Eigentümer-Nachweis.",
});
export const PROVEN_AGES = [12, 14, 16, 18, 21] as const;

/** The wallet-confirmed age on this device's mirror (0 = none). */
export function loadProvenAge(): number {
  const v = Number(readLocal(PROVEN_AGE_KEY) ?? 0);
  return (PROVEN_AGES as readonly number[]).includes(v) ? v : 0;
}

/**
 * Mirror the server's `age_proven` (owner-proven `/whoami` only). Both
 * directions: the server is the truth, and a deleted or reset account reads 0.
 */
export function mirrorProvenAge(age: unknown): boolean {
  if (typeof age !== "number" || (age !== 0 && !(PROVEN_AGES as readonly number[]).includes(age))) return false;
  if (loadProvenAge() === age) return false;
  const ok = age === 0 ? (dropLocal(PROVEN_AGE_KEY), true) : writeLocal(PROVEN_AGE_KEY, String(age));
  try { window.dispatchEvent(new CustomEvent("aregoland-fsk-updated", { detail: loadFsk() })); } catch { /* SSR / no DOM */ }
  return ok;
}

/**
 * 3304 — the level the EU wallet proved, mirrored after the server has raised
 * the account (`/eudi/sandbox/*` → `setVerifiedAccountFsk`). `level` is the
 * server's answer from `/whoami`, read with owner proof AFTER the round trip —
 * never a number from the round trip itself (**S17**). `method: "eudi"` is the
 * one origin that earns the check mark; the stored anchor stays, so a later
 * guardian loss (the release at 18) does not relock it.
 */
export function applyWalletProvenFsk(level: number): boolean {
  if (![12, 16, 18].includes(level)) return false;
  const current = loadFsk();
  if (current && current.level > level) return false;
  const saved = saveFsk({
    level: level as FskLevel,
    verified: true,
    verifiedAt: new Date().toISOString(),
    method: "eudi",
    eudiHash: current?.eudiHash ?? null,
  });
  lastAccountFskRaise = Date.now();
  return saved;
}

/**
 * 2941h — Der `account_fsk_synced`-Weckruf, angewandt mit der Stufe aus der
 * nachgewiesenen `/whoami`-Antwort. `selfSet` ist allein die Weiche aus dem
 * Rahmen (heben über {@link applyAccountFsk}, heben UND senken über
 * {@link applySelfChosenFsk}).
 *
 * Die Weiche kommt aus einem relayfähigen Rahmen. Stand die Stufe schon, schrieb
 * {@link applySelfChosenFsk} trotzdem `method: "self"` — ein weitergereichter
 * Rahmen mit `self_set: true` etikettierte so eine geprüfte (`eudi`) oder vom
 * Verwalter gesetzte Stufe still zur Selbstauskunft um. Ändert sich die Zahl
 * nicht, gibt es nichts zu spiegeln; nur eine echte Änderung nimmt das Etikett.
 */
export function applySyncedAccountFsk(level: number, selfSet: boolean): boolean {
  if (!selfSet) return applyAccountFsk(level);
  if (loadFsk()?.level === level) return false;
  return applySelfChosenFsk(level);
}

/**
 * Rück-Sperre (Aufgabe 441l). Verliert ein Konto seinen letzten Verwalter
 * (Verwalter löst die Kind-Verknüpfung), fällt es zurück in den stummen,
 * unbestätigten Zustand: FSK 0, verified=false, method=null. Damit greift die
 * harte Mauer ({@link isAccountUnverified}) wieder und das Zwei-Türen-Onboarding
 * erscheint erneut — kein Schlupfloch, über das ein gelöstes Kind seine vom
 * Verwalter gesetzte Stufe behält.
 *
 * AUSNAHME 1: Eine EIGENSTÄNDIGE EUDI-Bestätigung (Tür A) bleibt unberührt — sie
 * hängt nicht am Verwalter. Erkennbar an method "eudi" MIT echtem eudiHash; ein
 * bloßes method "eudi" ohne Hash (z.B. aus einem Geräte-Sync übernommen) zählt
 * NICHT als eigene Bestätigung und wird mit zurückgesetzt.
 *
 * AUSNAHME 2 (1714gs): Eine Stufe, die der Verwalter GAR NICHT MEHR HÄLT, bleibt
 * ebenso stehen — {@link isGuardianFskLocked}, also ab FSK 12. Die Grenze ist
 * nicht neu erfunden: es ist dieselbe wie überall sonst (ab 12 greift kein
 * Verwalter-Auftrag mehr, 694/987), und der Server zieht sie am Gegenstück schon
 * lange genauso (`/child-unlink`: `SET fsk_stufe = 0 … AND fsk_stufe < 12`).
 *
 * Bis 1714 fielen die beiden Kriterien zusammen, darum fiel es nicht auf: der
 * Verwalter durfte nur 0/6 setzen, eine 12+ konnte also nur aus EUDI stammen,
 * und „method eudi" und „ab 12" meinten dieselbe Menge. Seit 1714w setzt er die
 * 12 selbst und seit 1714v gibt es `method: "self"` — seitdem liefen Client und
 * Server auseinander. Gemessen vom Prüfer (1714gs, zwei echte Konten): nach dem
 * Lösen stand der Server auf 12 und der Client auf 0.
 *
 * Warum die 12 BLEIBT: sie ist die Entlassung aus der Aufsicht, kein Zugang, den
 * der Verwalter gewährt. Sie beim Lösen zurückzunehmen dreht die Sache um — der
 * Verwalter ist weg, also gibt es weniger Grund, das Konto festzuhalten, nicht
 * mehr. Dasselbe Argument steht seit 1353c am Gegenstück `/child-link`: fiel das
 * Konto beim Verknüpfen auf 0, verlor es das Recht aus 987k, seinen Verwalter
 * selbst zu entfernen (**R12**).
 *
 * Und es schließt eine stille Wäsche (**S7**): fiel eine selbst gewählte 18 hier
 * auf 0, holte der nächste `auth_ok` sie über {@link applyAccountFsk} zurück —
 * dort wird `method` aus dem aktuellen Satz geerbt, und der ist nach der
 * Rück-Sperre `null`, also kam sie als `"eudi"` wieder. Eine Selbstauskunft sah
 * danach aus wie ein geprüftes Alter.
 *
 * Was UNVERÄNDERT fällt, ist das Schlupfloch, um das es 441l ging: 0 und 6 —
 * genau das, was der Verwalter wirklich hält.
 *
 * Gibt true zurück, wenn etwas zurückgesetzt wurde (saveFsk feuert dann das
 * `aregoland-fsk-updated`-Event, worauf App/Onboarding live reagieren).
 */
export function relockAfterGuardianLoss(): boolean {
  const current = loadFsk();
  if (!current) return false;
  // 605b: Fallback auf den persistierten EUDI-Hash-Schlüssel (aregoland_eudi_hash,
  // gesetzt von registerEudiHash/applyRecoverState). Ein frisch verknüpftes Gerät
  // kann den eudiHash kurzzeitig aus dem FSK-Status verloren haben (whoami-Update);
  // der Anker im LocalStorage bleibt aber — dann ist es eine echte EUDI-Bestätigung.
  if (
    current.method === "eudi" &&
    (current.eudiHash || readLocal("aregoland_eudi_hash"))
  )
    return false;
  // Ausnahme 2: was der Verwalter nicht mehr haelt, nimmt er beim Gehen auch
  // nicht mit. Bewusst DIESELBE Frage wie ueberall sonst statt eines eigenen
  // Vergleichs — zwei Fassungen derselben Grenze liefen beim naechsten Umbau
  // auseinander, und die veraltete saehe genauso richtig aus.
  if (isGuardianFskLocked(current)) return false;
  if (!current.verified && current.level === 0) return false; // schon stumm
  saveFsk({ level: 0, verified: false, verifiedAt: null, method: null });
  // Kein `return saveFsk(...)`: gemeldet wird, ob die Ruecksperre GILT, nicht ob
  // der Satz in den Speicher passte. {@link writeFskRecord} sorgt dafuer, dass
  // die alte Stufe auch bei vollem Speicher weg ist — sie steht danach so oder
  // so nicht mehr da, und die Aufrufer (Inbox-Push, Verknuepfung geloest) sehen
  // ein Ereignis, das nicht wiederkommt.
  return true;
}

// Die harte Mauer für unbestätigte Konten (Aufgabe 441i) hängt am `verified`-
// Anker und lebt als `isAccountUnverified()` in lib/child-lock.ts (dort, wo auch
// die soziale Kind-Sperre wohnt und die Screens sie bereits beziehen).
//
// **Kachel-Sperren gibt es wieder — hier stand jahrelang das Gegenteil.**
// Bis 1057 galt „keine Kachel-Schlösser, nur die Aktionen werden gegated"
// (Aras-Entscheidung zu 441i; die damalige `isFeatureLocked`/`FSK_LOCKED_FEATURES`-
// Logik war nie verdrahtet und wurde entfernt). Mit dem neu gefassten **P1**
// (Deckblatt 1041) hat Aras das umgedreht: jede Kachel und jede Funktion trägt
// eine Stufe, und wer sie nicht hat, sieht die Funktion **gar nicht** — nicht
// gesperrt, nicht ausgegraut, kein Hinweis „ab 18 verfügbar".
//
// The binding catalogue is the code itself (the text file was removed in 2608bz). Gebaut ist er
// an zwei Stellen: `FSK_REQUIRED` in `signaling-server/server.js` (dort wird
// ENTSCHIEDEN) und `lib/fsk-catalog.ts` in der App (dort wird nur AUSGEBLENDET —
// Höflichkeit, kein Schutz). Wer hier wieder „keine Kachel-Schlösser" liest,
// liest einen Stand von vor 1057.
