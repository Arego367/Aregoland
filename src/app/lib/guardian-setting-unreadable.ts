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

import { localKey } from "@/app/lib/local-store";
import { isChildSelfDetermined } from "@/app/lib/child-lock";
import { actCard, CoreCard } from "@/app/lib/core/app-core";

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

// 3900a: the kept packages and their rules (one per category and guardian,
// a newer one wins, the deadline, the strict-end mark) live in the core's
// account card (card 2, part `guardianLock`, start module). Every read clears
// what is past its deadline on the way, so it is an action too; the notice
// goes out as often as the core wrote.
function act<T>(action: Record<string, unknown>): T {
  const done = actCard<{ answer: T; notices: number }>(CoreCard.Account, { guardianLock: action });
  if (typeof window !== "undefined") {
    for (let i = 0; i < done.notices; i++) {
      try { window.dispatchEvent(new Event(GUARDIAN_SETTING_UNREADABLE_EVENT)); } catch { /* noop */ }
    }
  }
  return done.answer;
}

/**
 * Wipes the lot. For the moment the guardianship ends — the link is released,
 * or the child becomes self-determined. From then on there is nobody whose
 * setting could still be on its way, and the sentence at the child's screen
 * („Dein Verwalter hat etwas eingestellt …") would name a role that has
 * nothing left to say. Same reason and same moment as `clearGuardianLocks`.
 */
export function clearUnreadableGuardianSettings(): void {
  act({ op: "clearUnreadable" });
}

/** Keeps (or renews) the package for this category and guardian. */
export function keepUnreadableGuardianSetting(
  kategorie: string,
  guardianId: string,
  timestamp: string,
  frame: Record<string, unknown>,
): void {
  // 987/P17: From 12 on NO guardian setting has any effect — so there is
  // nothing to keep for an update to apply later, and „Sobald du die App
  // aktualisierst, wird es übernommen." would be a promise we cannot keep.
  // The core refuses it there (Aras 2944z: except `rewards`).
  act({
    op: "keep", kategorie: String(kategorie ?? ""), guardianId: String(guardianId ?? ""),
    timestamp: String(timestamp ?? ""), frame: JSON.stringify(frame ?? {}), self: isChildSelfDetermined(),
  });
}

/**
 * 1979ar: Notes that this app itself pushed the category to its strict end
 * because of the kept package. Only the caller knows whether the write really
 * went through, so only the caller may set it.
 */
export function markSafeStateApplied(kategorie: string): void {
  act({ op: "markSafe", kategorie: String(kategorie) });
}

/**
 * 1979ar: The categories at whose place THIS APP wrote the strict end. The
 * child's box reads this to know whether it may still say „dein Verwalter hat
 * entschieden" — at these places he did not; the app did.
 *
 * As a sorted string for the same reason as {@link unreadableCategoryKey}.
 */
export function safeStateCategoryKey(): string {
  return act<string>({ op: "unreadable", ask: "safe" });
}

/**
 * A setting of this category was applied: whatever was kept for it is
 * superseded — a newer understood setting wins, and an older one would have
 * been refused by the replay ledger before it got here.
 */
export function dropUnreadableGuardianSetting(kategorie: string): void {
  act({ op: "drop", kategorie: String(kategorie) });
}

/**
 * Runs every kept package through the one door again — at every connect of a
 * child account. After an update the app applies it, acknowledges, and the
 * entry goes; without one it simply stays. Never outside that door: nothing is
 * applied here that was not checked there.
 */
export function replayUnreadableGuardianSettings(handle: (frame: Record<string, unknown>) => void): number {
  const frames = act<string[]>({ op: "unreadable", ask: "replay" });
  for (const frame of frames) handle(JSON.parse(frame) as Record<string, unknown>);
  return frames.length;
}

/**
 * 1979f: Which categories currently have a kept package (0.1.89). The child's
 * screens read this — the sentence stands at the setting where one waits, and
 * in the banner row where this app has no screen for it.
 *
 * As a sorted string, not a Set: `useSyncExternalStore` compares by identity,
 * and a fresh Set on every read would re-render for ever.
 */
export function unreadableCategoryKey(): string {
  return act<string>({ op: "unreadable", ask: "categories" });
}

/** The categories of {@link unreadableCategoryKey}, as a list. */
export function unreadableCategories(): string[] { // test seam (2943l)
  const key = unreadableCategoryKey();
  return key ? key.split("\u0000") : [];
}
