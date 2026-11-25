/**
 * An own entry is announced to the sibling devices only when it changed since
 * this device last announced it (5289e, battery).
 *
 * WHY. Two pots announced this device's own entry at EVERY start — the account
 * device entry (`account-devices.ts`) and the Nest placement
 * (`nest/nest-placement-sync.ts`) — even when nothing in it had changed. Each
 * announce is an outbox entry, and an outbox entry wakes every own sibling at
 * once and then drives the heal tick's knocks (30 s, 1 min, 2 min … 30 min,
 * `device-sync.ts`) until a sibling acknowledges it. A phone that a push brings
 * up from a killed process starts its WebView fresh, so every such start woke
 * the other devices, and the PC app's web part, which reloads on every update,
 * did the same to the phone: Support #307 (24.11.) shows the PC knocking the
 * phone on that curve all day, two `sync_change` (`account_device`,
 * `nest_placement`) at each of its starts. 3390 already dropped the second
 * announce within one run; this keeps the mark across starts.
 *
 * WHAT IS KEPT. Only a short fingerprint of the entry as last announced (FNV-1a
 * over its JSON) — no content. A changed entry (a new key, a new name, a new
 * placement) differs and goes out as before. A sibling that never got the
 * entry still gets it: the announce stays in the outbox until one sibling
 * acknowledges it, and every meeting's state answer (`readState`) carries the
 * own entry to the rest.
 */

import { localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";

const announcedKey = localKeyFamily("aregoland_announced_own_", {
  stays: "marker",
  why: "Fingerabdruck des zuletzt angekündigten eigenen Eintrags: unverändert geht er beim Start nicht noch einmal an die anderen Geräte.",
});

/** FNV-1a 32-bit over the text, as hex — a change mark, no secret. */
export function changeMark(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Is `entry` (the own entry of `pot`, as JSON) new since the last announce of
 * this device? `true` marks it announced — the caller sends it then.
 */
export function shouldAnnounceOwn(pot: string, entry: string): boolean {
  const key = announcedKey(pot);
  const mark = changeMark(entry);
  if (readLocal(key) === mark) return false;
  writeLocal(key, mark);
  return true;
}
