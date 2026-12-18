/**
 * The name a Nest is shown under in „Wolke → Geräte“ (5927n, build order 5927j
 * point 8): its own name, never „Gerät 2“ or its address.
 *
 * The Nest calls itself „Nest (<host>)“ by default (daemon/nest/nest-config.js);
 * the row shows the host part alone („aregohome“), the second line already says
 * „Nest“. A name the person gave the Nest stays as it is.
 *
 * The server keeps no device names (eudi_identity_link has no name column), so
 * the name is remembered here when the Nest confirms the pairing — in the store
 * for names this device gives to devices that are not its own roster entries
 * ({@link setPeerDeviceName}, 941 C). It never travels to contacts: that store
 * only hands names on for the contact's own attested devices. A sister device
 * with the Nest's address learns it from the Nest itself (NestDeviceRow); one
 * without shows „Nest“.
 */
import { CoreCard, queryCardOr } from "@/app/lib/core/app-core";
import { getPeerDeviceName, setPeerDeviceName } from "@/app/lib/peer-device-names";

/**
 * The shown name from what the Nest says about itself — null when it says
 * nothing usable (or while the cards module loads). The rule is the core's
 * (card 10 part `nestCard`, `shownName`).
 */
export function nestNameFrom(info: { name?: string | null; host?: string | null } | null | undefined): string | null {
  const ask: Record<string, string> = { q: "shownName" };
  if (typeof info?.name === "string") ask.name = info.name;
  if (typeof info?.host === "string") ask.host = info.host;
  return queryCardOr<string | null, null>(CoreCard.Cloud, { nestCard: ask }, null);
}

/** Remember the Nest's name on this device (no-op without device id or name, or when unchanged). */
export function rememberNestName(deviceId: string | null | undefined, name: string | null): void {
  if (!deviceId || !name) return;
  try {
    if (getPeerDeviceName(deviceId)?.name === name) return;
    setPeerDeviceName(deviceId, name);
  } catch { /* cards module not ready: the next pairing or the Nest row says it again */ }
}

/** The remembered name of this Nest, or null. */
export function knownNestName(deviceId: string | null | undefined): string | null {
  if (!deviceId) return null;
  try { return getPeerDeviceName(deviceId)?.name ?? null; } catch { return null; }
}

/**
 * 6592: the one name a Nest is shown under everywhere (Wolke card, Nest page,
 * Geräte row, its notices): what it says about itself now, else the name
 * remembered on this device, else `fallback` („Nest“) — never its address,
 * online or not.
 */
export function shownNestName(deviceId: string | null | undefined, reported: string | null | undefined, fallback: string): string {
  const told = typeof reported === "string" && reported.trim() ? nestNameFrom({ name: reported }) : null;
  return told ?? knownNestName(deviceId) ?? fallback;
}
