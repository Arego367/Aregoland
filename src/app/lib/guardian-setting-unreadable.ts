/**
 * 1979f — Guardian settings this app received genuinely but cannot apply
 * (**P18**). Child side.
 *
 * Two ways lead here, both measured in 1979b: a package in a format newer than
 * this app (`newer-format` from `admitGuardianSetting` — only its frozen head
 * could be checked), and a package in a known format whose category or value
 * this app does not know (`unknown` from `applyGuardianSetting`). Before 1979f
 * both ended in the console: no acknowledgement, no word on the child's device,
 * and nothing said an update fixes it.
 *
 * What is kept is the frame as it arrived — sealed value and signatures
 * included — so that an updated app can run it through the ONE door again
 * (`handleChildSettingsUpdate`) and nothing is applied that was not checked
 * there. One entry per category and guardian; a newer one replaces an older one.
 *
 * DEADLINE (**R6**): {@link UNREADABLE_KEEP_MS} after the entry LAST arrived.
 * The guardian's device resends a package until it is acknowledged, and this
 * app never acknowledges one it could not apply — so every resend renews the
 * entry, and the deadline only ends a copy nobody is sending any more (the
 * guardian set something newer, or the link is gone).
 *
 * Nothing of this goes back to the guardian (**P18**, „nothing goes back to
 * the sender"): his side only sees that no acknowledgement came.
 */

import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { isGuardianCategorySelfDetermined } from "@/app/lib/guardian-locks";

/** Kept for 30 days after it last arrived — see the head of this file. */
export const UNREADABLE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export const GUARDIAN_SETTING_UNREADABLE_KEY = localKey("aregoland_guardian_setting_unreadable", {
  travels: "guardian",
  how: "Der Verwalter stellt jedes Paket jedem Kind-Gerät selbst zu und wiederholt es, bis dieses Gerät es quittiert.",
});

/** Fires when the kept packages change — the child's view listens to it. */
export const GUARDIAN_SETTING_UNREADABLE_EVENT = "aregoland-guardian-setting-unreadable-changed";

export interface UnreadableGuardianSetting {
  kategorie: string;
  guardianId: string;
  /** The guardian's setting time (the signed one). */
  timestamp: string;
  /** Unix ms of the last arrival — the deadline runs from here. */
  receivedAt: number;
  /** The frame exactly as it arrived. */
  frame: Record<string, unknown>;
  /**
   * 1979ar: THIS APP wrote the strict end for this category, because it could
   * not read the package (`applyGuardianSafeState` really applied). Recorded,
   * not inferred: „kept + the category has a strict end" would also be true
   * when the write was refused (full storage) — and then the child would read
   * that the safest setting stands here while the old one does. A sentence
   * about a protective setting has to be true (**P16**).
   *
   * It dies with the entry, so it cannot outlive what it describes (**R6**).
   */
  safeStateApplied?: boolean;
}

function isEntry(x: unknown): x is UnreadableGuardianSetting {
  const e = x as UnreadableGuardianSetting | null;
  return !!e && typeof e.kategorie === "string" && typeof e.guardianId === "string"
    && typeof e.timestamp === "string" && typeof e.receivedAt === "number"
    && !!e.frame && typeof e.frame === "object";
}

function save(list: UnreadableGuardianSetting[]): void {
  writeLocalList(GUARDIAN_SETTING_UNREADABLE_KEY, list);
  if (typeof window !== "undefined") {
    try { window.dispatchEvent(new Event(GUARDIAN_SETTING_UNREADABLE_EVENT)); } catch { /* noop */ }
  }
}

/** The kept packages, with every one past its deadline cleared on the way. */
function loadUnreadableGuardianSettings(now: number = Date.now()): UnreadableGuardianSetting[] {
  const all = readLocalList<unknown>(GUARDIAN_SETTING_UNREADABLE_KEY).filter(isEntry);
  const alive = all.filter((e) => now - e.receivedAt < UNREADABLE_KEEP_MS);
  if (alive.length !== all.length) save(alive);
  return alive;
}

/**
 * Wipes the lot. For the moment the guardianship ends — the link is released,
 * or the child becomes self-determined. From then on there is nobody whose
 * setting could still be on its way, and the sentence at the child's screen
 * („Dein Verwalter hat etwas eingestellt …") would name a role that has
 * nothing left to say. Same reason and same moment as `clearGuardianLocks`.
 */
export function clearUnreadableGuardianSettings(): void {
  if (!readLocalList<unknown>(GUARDIAN_SETTING_UNREADABLE_KEY).length) return;
  save([]);
}

/** Keeps (or renews) the package for this category and guardian. */
export function keepUnreadableGuardianSetting(
  kategorie: string,
  guardianId: string,
  timestamp: string,
  frame: Record<string, unknown>,
  now: number = Date.now(),
): void {
  if (!kategorie || !guardianId) return;
  // 987/P17: From 12 on NO guardian setting has any effect — so there is
  // nothing to keep for an update to apply later, and „Sobald du die App
  // aktualisierst, wird es übernommen." would be a promise we cannot keep. The
  // ordinary apply already refuses from 12 (`ACKED_ONLY`); a newer-format
  // package never reaches that refusal, because its value cannot be read at
  // all — so the bar stands here too, at the one place that keeps.
  // Aras 2944z: except `rewards`, which the guardian sets also from 12.
  if (isGuardianCategorySelfDetermined(kategorie)) return;
  const list = loadUnreadableGuardianSettings(now);
  const prev = list.find((e) => e.kategorie === kategorie && e.guardianId === guardianId);
  // An older package never replaces a newer one that is already kept.
  if (prev && Date.parse(prev.timestamp) > Date.parse(timestamp)) return;
  const next = list.filter((e) => !(e.kategorie === kategorie && e.guardianId === guardianId));
  next.push({ kategorie, guardianId, timestamp, receivedAt: now, frame });
  save(next);
}

/**
 * 1979ar: Notes that this app itself pushed the category to its strict end
 * because of the kept package. Only the caller knows whether the write really
 * went through, so only the caller may set it.
 */
export function markSafeStateApplied(kategorie: string, now: number = Date.now()): void {
  const list = loadUnreadableGuardianSettings(now);
  let geaendert = false;
  const next = list.map((e) => {
    if (e.kategorie !== kategorie || e.safeStateApplied) return e;
    geaendert = true;
    return { ...e, safeStateApplied: true };
  });
  if (geaendert) save(next);
}

/**
 * 1979ar: The categories at whose place THIS APP wrote the strict end. The
 * child's box reads this to know whether it may still say „dein Verwalter hat
 * entschieden" — at these places he did not; the app did.
 *
 * As a sorted string for the same reason as {@link unreadableCategoryKey}.
 */
export function safeStateCategoryKey(now: number = Date.now()): string {
  return loadUnreadableGuardianSettings(now)
    .filter((e) => e.safeStateApplied)
    .map((e) => e.kategorie)
    .sort()
    .join("\u0000");
}

/**
 * A setting of this category was applied: whatever was kept for it is
 * superseded — a newer understood setting wins, and an older one would have
 * been refused by the replay ledger before it got here.
 */
export function dropUnreadableGuardianSetting(kategorie: string): void {
  const list = loadUnreadableGuardianSettings();
  const next = list.filter((e) => e.kategorie !== kategorie);
  if (next.length !== list.length) save(next);
}

/**
 * Runs every kept package through the one door again — at every connect of a
 * child account. After an update the app applies it, acknowledges, and the
 * entry goes; without one it simply stays. Never outside that door: nothing is
 * applied here that was not checked there.
 */
export function replayUnreadableGuardianSettings(handle: (frame: Record<string, unknown>) => void): number {
  const list = loadUnreadableGuardianSettings();
  for (const entry of list) handle(entry.frame);
  return list.length;
}

/**
 * 1979f: Which categories currently have a kept package (0.1.89). The child's
 * screens read this — the sentence stands at the setting where one waits, and
 * in the banner row where this app has no screen for it.
 *
 * As a sorted string, not a Set: `useSyncExternalStore` compares by identity,
 * and a fresh Set on every read would re-render for ever.
 */
export function unreadableCategoryKey(now: number = Date.now()): string {
  return loadUnreadableGuardianSettings(now).map((e) => e.kategorie).sort().join("\u0000");
}

/** The categories of {@link unreadableCategoryKey}, as a list. */
export function unreadableCategories(now: number = Date.now()): string[] { // test seam (2943l)
  const key = unreadableCategoryKey(now);
  return key ? key.split("\u0000") : [];
}
