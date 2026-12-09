/**
 * The own-device sync's per-peer throttles and its heal tick (5985c, card 0
 * §0.134.8): the gates `DeviceSyncManager` asks before it acts again, cut out
 * of `device-sync.ts`.
 *
 * * `snapshot` — a „what came since X?" to the same sibling at most once a
 *   minute (577l, 869).
 * * `offer` — a restore-offer request to the same sibling at most every 20 s
 *   (869).
 * * `fetch` — a pending way-back fetch asked again at most every 90 s (2943cj).
 * * `reseed` / `reseedHidden` — the heal tick learns the account's devices at
 *   most every minute, in the background every five minutes (3435b).
 * * `sent` — an outbox entry sent to a sibling within the last 5 s counts as
 *   just sent: the drain on a fresh meeting does not send it again (2943).
 *
 * `paceMay(gate, last, now)`: for the first five, may it go now (`last` the
 * time of the last one, 0 for never); for `sent`, is the send at `last` still
 * recent. `healTickMs()`: the heal tick's period (607g).
 *
 * Since 5985c the gates are the core's (account card part `sync`, questions
 * `pace` / `healTickMs` over `transport::sync::pace`, the gates the core's own
 * sync engine follows too); this file only asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type PaceGate = "snapshot" | "offer" | "fetch" | "reseed" | "reseedHidden" | "sent";

export function paceMay(gate: PaceGate, last: number, now: number): boolean {
  return queryCard<boolean>(CoreCard.Account, { sync: { q: "pace", gate, last, now } });
}

let tickMs: number | null = null;

export function healTickMs(): number {
  if (tickMs === null) tickMs = queryCard<number>(CoreCard.Account, { sync: { q: "healTickMs" } });
  return tickMs;
}
