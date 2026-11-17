/**
 * Verwalter-Sperren auf dem KIND-Gerät (989) — was hat der Verwalter für dieses
 * Kind festgesetzt, und WER war es.
 *
 * Das Kind sieht auf seinem eigenen Gerät die volle Erklärung — die Einstellung
 * steht sichtbar da, ausgegraut, mit dem Namen des Verwalters daneben. Der Name
 * kommt aus dem LOKALEN Kontakt-Eintrag und verlässt das Gerät nie (hier liegt
 * nur die Verwalter-Geräte-ID; aufgelöst wird erst in der Anzeige, siehe
 * `useGuardianLock`).
 *
 * Zwei Quellen, warum eine Kategorie als gesperrt gilt — bewusst beide, damit
 * auch ein Gerät, auf dem der Verwalter schon VOR dieser Aufgabe etwas gesetzt
 * hat, den Hinweis zeigt:
 *  1. **Merker** ({@link recordGuardianLock}): `applyGuardianSetting` schreibt
 *     bei jeder echten Übernahme, welcher Verwalter welche Kategorie gesetzt
 *     hat. Nur so ist der NAME bekannt.
 *  2. **Wert-Spur** ({@link hasGuardianValue}): der vom Verwalter gesetzte Wert
 *     liegt ohnehin im Speicher (Ruhezeiten, Welt-Modus, Anruf-Schalter …).
 *     Liegt er, gilt die Kategorie als gesetzt — dann ohne Namen.
 *
 * KEIN stiller Sonderfall: Kategorien, die der Verwalter nie angefasst hat,
 * melden `false` — der Bildschirm sieht aus wie bisher.
 *
 * Ab FSK 12 ({@link isChildSelfDetermined}) gibt es NIE eine Sperre: dort wirkt
 * keine Verwalter-Vorgabe mehr (987), also darf auch kein Hinweis behaupten,
 * das Kind dürfe etwas nicht. Der Merker bleibt liegen (fällt das Konto je
 * wieder unter 12, greift er erneut) — gleiches Muster wie beim gespeicherten
 * Verwalter-Wert selbst.
 *
 * Die eine Ausnahme ist `rewards` (Aras 2944z, {@link GUARDIAN_PAST_SELF_DETERMINATION}):
 * die Wochen-Belohnung eines Kind-Kontos stellt immer der Verwalter ein, auch ab 12.
 */

import { isChildAccount, isChildLocked, isChildSelfDetermined } from "@/app/lib/child-lock";
import { loadGuardianQuietHours } from "@/app/lib/quiet-hours";
import { loadHiddenGuardianSpaces } from "@/app/lib/calendar-proposals";
import { loadFsk } from "@/app/auth/fsk";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900a: the memo and the rules over it live in the core's account card
// (card 2, part `guardianLock`, start module). What it needs from other cards
// — the child account, the age level, the guardian's quiet hours, the hidden
// houses — is read here and goes in as facts.
function lockAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianLock: question });
}
function lockAct(action: Record<string, unknown>): number {
  return actCard<{ notices: number }>(CoreCard.Account, { guardianLock: action }).notices;
}
function notify(notices: number): void {
  if (notices && typeof window !== "undefined") window.dispatchEvent(new Event(GUARDIAN_LOCKS_EVENT));
}

/** What the lock question reads from other cards, asked only when it is needed. */
function lockFacts(): Record<string, boolean> {
  const child = isChildAccount();
  if (!child) return guardianLockFactsOf({ child });
  return guardianLockFactsOf({
    child,
    self: isChildSelfDetermined(),
    locked: isChildLocked(),
    quiet: loadGuardianQuietHours(),
    hidden: loadHiddenGuardianSpaces().length,
    fskMethod: loadFsk()?.method ?? null,
  });
}

/** The facts read on this device (`hidden` = how many guardian spaces are hidden). */
export interface GuardianLockRaw {
  child: boolean;
  self?: boolean;
  locked?: boolean;
  quiet?: { enabled: boolean; windows: unknown[] };
  hidden?: number;
  fskMethod?: string | null;
}

/** The lock facts derived from what this device read. */
export function guardianLockFactsOf(raw: GuardianLockRaw): Record<string, boolean> {
  // 4456at: the derivation is the core's (part `guardianLock`).
  return lockAsk<Record<string, boolean>>({ q: "factsOf", raw });
}

/** Merker-Topf: welcher Verwalter hat welche Kategorie gesetzt. */
export const GUARDIAN_LOCKS_KEY = localKey("aregoland_guardian_locks", {
  travels: "guardian",
  how: "Welcher Verwalter welche Kategorie gesetzt hat, schreibt jede zugestellte Verwalter-Einstellung auf jedem Kind-Gerät.",
});

/**
 * Feuert, wenn sich ein Merker ändert. Die Anzeige-Seite (useGuardianLock)
 * hört darauf und liest neu — der Hinweis erscheint also sofort, wenn eine
 * Verwalter-Zustellung ankommt, ohne die Seite neu zu öffnen.
 */
export const GUARDIAN_LOCKS_EVENT = "aregoland-guardian-locks-changed";

/** Die Kategorien, die der Verwalter beim Kind festsetzen kann (`guardianSettingCategories()`). */
export type GuardianLockCategory =
  | "language"
  | "start_screen"
  | "notifications"
  | "quiet_hours"
  | "visible_spaces"
  | "fsk"
  | "room_likes"
  | "call_votes"
  | "world"
  | "allow_links"
  | "space_search"
  | "strangers"
  | "rewards";

/**
 * 1979f: The categories at whose screen a lock-hint box stands — the ten of
 * {@link GuardianLockCategory} that mount `GuardianLockNotice`, plus
 * `visible_spaces`, whose box is `GuardianHiddenSpacesNotice`.
 *
 * That is the ONE question 0.1.89 asks of a guardian package this app cannot
 * apply: is there a screen at which this state changes something? Stands here
 * and not beside the mounts, because the BANNER needs the complement — a
 * category with no box has no near place, so its sentence goes app-wide. Read
 * off the category, never off the reason for the refusal.
 *
 * `space_search` is deliberately absent: it has no box today, so today it takes
 * the banner. Add a box, add it here — section 6 of
 * `tests/guardian-delivery-marks.smoke.mjs` („The list matches the mounts in the
 * source") measures this list against the real `.tsx` files and goes red on
 * either half alone.
 */
export const GUARDIAN_LOCK_NOTICE_CATEGORIES: readonly GuardianLockCategory[] = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "visible_spaces",
  "fsk",
  "room_likes",
  // 556: Einstellungen → Haus mounts the box once the guardian turned it off.
  "call_votes",
  "world",
  "allow_links",
  // 2944z: the reward section in Einstellungen → Alltag mounts the box.
  "rewards",
];

/** Does a lock-hint box stand at this category's screen? (See the list above.) */
export function hasGuardianLockNotice(kategorie: string): boolean {
  return lockAsk<boolean>({ q: "notice", kategorie: String(kategorie) });
}


/**
 * Merkt, dass ein Verwalter diese Kategorie gesetzt hat. Gerufen von
 * `applyGuardianSetting` — und zwar NUR bei einer echten Übernahme: ein
 * abgelehnter, veralteter oder wegen Selbstbestimmung ignorierter Auftrag darf
 * keinen Hinweis erzeugen, der behauptet, das Kind dürfe etwas nicht.
 *
 * Ohne `guardianId` (Alt-Paket ohne Absender-Feld) wird der Merker trotzdem
 * gesetzt — dann eben ohne Namen. Die Sperre ist dieselbe, nur die Anzeige
 * bleibt beim allgemeinen „dein Verwalter".
 */
export function recordGuardianLock(kategorie: string, guardianId?: string): void {
  notify(lockAct({ op: "record", kategorie: String(kategorie), ...(guardianId === undefined ? {} : { guardianId: String(guardianId) }) }));
}

/**
 * Räumt alle Merker weg. Für den Moment, in dem die Verwalter-Verknüpfung
 * endet (Kind wird eigenständig / Verwalter gelöst) — ab da gibt es niemanden
 * mehr, der etwas gesetzt haben könnte.
 */
export function clearGuardianLocks(): void {
  notify(lockAct({ op: "clearLocks" }));
}

/**
 * Aras 2944z: the ONE exception to 987 („from 12 no guardian setting has any
 * effect"). The weekly reward of a child account is set by its parent only —
 * also from FSK 12 on, as long as the account has a guardian. Every other
 * category ends at 12 as before. Asked by every place that applies the 12
 * cut-off to a guardian setting (apply, lock, keeping an unreadable package);
 * the server mirrors it at `/child-settings/update`.
 */
export const GUARDIAN_PAST_SELF_DETERMINATION: readonly GuardianLockCategory[] = ["rewards"];

/**
 * Does the child decide this category itself (987) — so a guardian value of it
 * has no effect here? `true` from FSK 12 for every category except
 * {@link GUARDIAN_PAST_SELF_DETERMINATION}.
 */
export function isGuardianCategorySelfDetermined(kategorie: string): boolean {
  return lockAsk<boolean>({ q: "selfDetermined", kategorie: String(kategorie), self: isChildSelfDetermined() });
}

/**
 * Hat der Verwalter diese Kategorie beim Kind festgesetzt? DIE eine Frage, die
 * jede Einstellungs-Seite stellt, bevor sie ihren Schalter sperrt.
 */
export function isGuardianLocked(kategorie: string): boolean {
  return lockAsk<boolean>({ q: "locked", kategorie: String(kategorie), facts: lockFacts() });
}

/**
 * Geräte-ID des Verwalters, der diese Kategorie gesetzt hat — oder `null`.
 * Auflösen in einen Namen macht erst die Anzeige (`useGuardianLock`), damit
 * dieses Modul schlank bleibt und der lokale Spitzname dort bleibt, wo er
 * hingehört: auf dem Gerät.
 *
 * Rückfall ohne Merker: hat das Kind GENAU EINEN Verwalter, war er es
 * zwangsläufig. Bei zwei Verwaltern raten wir nicht — dann bleibt der Hinweis
 * beim allgemeinen „dein Verwalter".
 */
export function guardianLockSetterId(kategorie: string, guardianIds: string[]): string | null {
  return lockAsk<string | null>({ q: "setter", kategorie: String(kategorie), guardians: guardianIds, facts: lockFacts() });
}
