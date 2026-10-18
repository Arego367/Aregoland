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

import {
  isChildAccount,
  isChildLocked,
  isChildSelfDetermined,
  loadChildCallsEnabled,
  CHILD_WORLD_MODE_KEY,
  CHILD_CALL_VOTES_KEY,
  CHILD_SPACE_SEARCH_KEY,
  CHILD_STRANGERS_KEY,
} from "@/app/lib/child-lock";
import { loadGuardianQuietHours } from "@/app/lib/quiet-hours";
import { loadHiddenGuardianSpaces } from "@/app/lib/calendar-proposals";
import { loadFsk } from "@/app/auth/fsk";
import { writeLocal, localKey } from "@/app/lib/local-store";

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

/** Die Kategorien, die der Verwalter beim Kind festsetzen kann (GUARDIAN_SETTING_CATEGORIES). */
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
  | "calls"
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
  "calls",
  "allow_links",
  // 2944z: the reward section in Einstellungen → Alltag mounts the box.
  "rewards",
];

/** Does a lock-hint box stand at this category's screen? (See the list above.) */
export function hasGuardianLockNotice(kategorie: string): boolean {
  return (GUARDIAN_LOCK_NOTICE_CATEGORIES as readonly string[]).includes(kategorie);
}

interface GuardianLockRecord {
  /** Geräte-ID des Verwalters, der zuletzt gesetzt hat. Bleibt auf dem Gerät. */
  guardianId: string;
  /** Zeitpunkt der Übernahme (ISO). */
  at: string;
}

type GuardianLockStore = Partial<Record<GuardianLockCategory, GuardianLockRecord>>;

function loadStore(): GuardianLockStore {
  try {
    const parsed = JSON.parse(localStorage.getItem(GUARDIAN_LOCKS_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as GuardianLockStore;
  } catch {
    return {};
  }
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
  if (!isGuardianLockCategory(kategorie)) return;
  try {
    const store = loadStore();
    store[kategorie] = { guardianId: guardianId ?? "", at: new Date().toISOString() };
    writeLocal(GUARDIAN_LOCKS_KEY, JSON.stringify(store));
  } catch {
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(GUARDIAN_LOCKS_EVENT));
  }
}

/**
 * Räumt alle Merker weg. Für den Moment, in dem die Verwalter-Verknüpfung
 * endet (Kind wird eigenständig / Verwalter gelöst) — ab da gibt es niemanden
 * mehr, der etwas gesetzt haben könnte.
 */
export function clearGuardianLocks(): void {
  try {
    localStorage.removeItem(GUARDIAN_LOCKS_KEY);
  } catch {
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(GUARDIAN_LOCKS_EVENT));
  }
}

const CATEGORIES: readonly GuardianLockCategory[] = [
  "language",
  "start_screen",
  "notifications",
  "quiet_hours",
  "visible_spaces",
  "fsk",
  "room_likes",
  "call_votes",
  "world",
  "calls",
  "allow_links",
  "space_search",
  "strangers",
  "rewards",
];

function isGuardianLockCategory(value: string): value is GuardianLockCategory {
  return (CATEGORIES as readonly string[]).includes(value);
}

/**
 * Kategorien, die für ein verwaltetes Kind IMMER beim Verwalter liegen — auch
 * wenn er nie etwas zugestellt hat. Beide sind ab Werk ZU und haben kind-seitig
 * gar keinen eigenen Bedien-Weg: `allow_links` liest bei `isChildLocked()`
 * ausschließlich den Verwalter-Wert (allow-links.ts), `room_likes` ist ohne
 * Verwalter-Freigabe gesperrt (DSA Art. 28 / Leitlinie 6.3.1.9). Ein Hinweis
 * ist dort also auch ohne Zustellung wahr — anders als bei „Welt" oder
 * „Anrufen", die ohne Verwalter-Eingriff schlicht normal laufen.
 */
const STRUCTURAL: readonly GuardianLockCategory[] = ["allow_links", "room_likes"];

/**
 * Kategorien, bei denen ALLEIN der gespeicherte Wert zählt — der Merker genügt
 * nicht. Mehrere Fälle, alle aus demselben Grund: der zugestellte Wert kann der
 * NORMALZUSTAND sein und schränkt dann nichts ein.
 *  - `quiet_hours`: eine leere bzw. abgeschaltete Ruhezeiten-Vorgabe. Sonst
 *    stünde der Hinweis über dem eigenen Ruhezeiten-Editor des Kindes, ohne dass
 *    es eine Verwalter-Ruhezeit gäbe.
 *  - `space_search` (1129b): Default AN. Stellt der Verwalter die Haus-Suche
 *    wieder AN, ist das genau der Normalzustand — ein Hinweis behauptete dann,
 *    das Kind dürfe etwas nicht.
 *  - `call_votes` (556): default ON like `space_search` — "on" is the normal
 *    state. For the same reason NOT in {@link STRUCTURAL}: without a guardian
 *    the child may vote, so a hint there would be false.
 *  - `visible_spaces`: nimmt der Verwalter seine Kalender-Auswahl zurück
 *    („alle"), kommt ein `null` an und das Kind hat keine Whitelist mehr — der
 *    Merker bleibt aber von der Übernahme stehen. Und auch mit Liste gilt nur,
 *    was wirklich fehlt (`loadHiddenGuardianSpaces`).
 * Bei allen anderen Kategorien ist jeder zugestellte Wert eine echte Vorgabe
 * (auch „an" oder „normal").
 */
const VALUE_ONLY: readonly GuardianLockCategory[] = ["quiet_hours", "space_search", "strangers", "call_votes", "visible_spaces"];

/**
 * Liegt für diese Kategorie ein vom Verwalter gesetzter Wert im Speicher?
 * Deckt die Geräte ab, auf denen schon vor dem Merker (989) gesetzt wurde.
 * Für `language`/`start_screen`/`notifications` gibt es keine Spur — der
 * Verwalter schreibt dort in dieselben Schlüssel, die das Kind sonst selbst
 * setzt; die sind nicht unterscheidbar. Dort zählt allein der Merker.
 */
function hasGuardianValue(kategorie: GuardianLockCategory): boolean {
  try {
    switch (kategorie) {
      case "quiet_hours": {
        const q = loadGuardianQuietHours();
        return q.enabled || q.windows.length > 0;
      }
      case "visible_spaces":
        // 1774: Nicht „es liegt eine Liste", sondern „es fehlt wirklich ein
        // Haus". Eine Liste, die nur fremde Kennungen trägt oder jedes
        // gemeinsame Haus freigibt, schränkt nichts ein.
        return loadHiddenGuardianSpaces().length > 0;
      case "fsk":
        return loadFsk()?.method === "parent";
      case "world":
        return localStorage.getItem(CHILD_WORLD_MODE_KEY) !== null;
      case "calls":
        return loadChildCallsEnabled() !== undefined;
      case "space_search":
        // 1129b: Default AN — nur ein ausdrückliches "false" ist eine Vorgabe.
        // Ein gespeichertes "true" ist der Normalzustand und darf keinen Hinweis
        // erzeugen, das Kind dürfe etwas nicht.
        return localStorage.getItem(CHILD_SPACE_SEARCH_KEY) === "false";
      case "strangers":
        // 3404i: Default AN, wie `space_search` — nur "false" ist eine Vorgabe.
        return localStorage.getItem(CHILD_STRANGERS_KEY) === "false";
      case "call_votes":
        // 556: default ON like `space_search` — only "false" restricts.
        return localStorage.getItem(CHILD_CALL_VOTES_KEY) === "false";
      default:
        return false;
    }
  } catch {
    return false;
  }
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
  if (!isChildSelfDetermined()) return false;
  return !(GUARDIAN_PAST_SELF_DETERMINATION as readonly string[]).includes(kategorie);
}

/**
 * Hat der Verwalter diese Kategorie beim Kind festgesetzt? DIE eine Frage, die
 * jede Einstellungs-Seite stellt, bevor sie ihren Schalter sperrt.
 */
export function isGuardianLocked(kategorie: string): boolean {
  if (!isGuardianLockCategory(kategorie)) return false;
  if (!isChildAccount()) return false;
  // Aras 2944q/2944z: the weekly reward of a child account is the parent's —
  // always, whether a guardian has sent one yet or not (the child has no way of
  // its own to set it), and also from 12 on (the exception above).
  if (kategorie === "rewards") return true;
  // 987: Ab FSK 12 wirkt keine Verwalter-Vorgabe mehr — also auch keine Sperre.
  if (isGuardianCategorySelfDetermined(kategorie)) return false;
  if ((STRUCTURAL as readonly string[]).includes(kategorie)) return isChildLocked();
  if ((VALUE_ONLY as readonly string[]).includes(kategorie)) return hasGuardianValue(kategorie);
  if (loadStore()[kategorie]) return true;
  return hasGuardianValue(kategorie);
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
  if (!isGuardianLocked(kategorie)) return null;
  const recorded = isGuardianLockCategory(kategorie) ? loadStore()[kategorie]?.guardianId : "";
  if (recorded) return recorded;
  return guardianIds.length === 1 ? guardianIds[0] : null;
}
