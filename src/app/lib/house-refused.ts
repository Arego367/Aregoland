/**
 * 5530ip — A HOUSE WHOSE SERVER REFUSES THIS PERSON (card 6.73, designer order
 * 5530ip).
 *
 * The house's server holds the house and says again and again that this person
 * is no member, or is banned. Then nothing new arrives and nothing goes out:
 * the opened house shows one card that says so, its row says „Kein Zugang“.
 *
 * It is the server's word, not a removal signed by the founder, so nothing of
 * the house goes from the device by itself. `house-line.ts` notes the refusal
 * ({@link noteHouseRefused}, after several in a row: a newcomer hears the
 * first ones too) and takes it back when the line logs in. The mark is kept,
 * so the card stands offline and after a restart as well.
 *
 * 5530jo: „no member" about a FURTHER device of a member says nothing of the
 * person until that server let the device in once — a device linked a moment ago
 * is not on its list yet. The member's own device is, by its joining.
 *
 * Not for the founder (a founder who is refused is a fault, not this state),
 * not for a house still waiting for its first state, a closed one, the demo.
 */
import { isDemoRun } from "@/app/lib/demo-run";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { dropLocal, localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { isSpaceDead } from "@/app/lib/space-death";
import { loadSpaces, spaceAwaitsFounder } from "@/app/lib/spaces-domain";

const REFUSED = localKey("aregoland_houses_refused", {
  stays: "device",
  why: "Bei welchen Häusern dieses Geräts deren Server die Person nicht einlässt (kein Mitglied, oder gesperrt und bis wann). Jedes eigene Gerät hört es an seiner eigenen Leitung.",
});

const LET_IN = localKey("aregoland_houses_let_in", {
  stays: "device",
  why: "Welche Häuser dieses Gerät als weiteres Gerät eines Mitglieds schon eingelassen haben. Gilt nur für dieses Gerät: erst danach sagt eine Absage etwas über die Person.",
});

export const HOUSE_REFUSED_EVENT = "aregoland:house-refused-changed";

export interface HouseRefusal {
  why: "not_member" | "banned";
  /** The end of a ban (ISO); null: none, or the server named none. */
  until: string | null;
}

function readAll(): Record<string, HouseRefusal> {
  try {
    const all = JSON.parse(readLocal(REFUSED) ?? "{}") as Record<string, Partial<HouseRefusal>> | null;
    if (!all || typeof all !== "object" || Array.isArray(all)) return {};
    return Object.fromEntries(Object.entries(all)
      .filter(([, r]) => r?.why === "not_member" || r?.why === "banned")
      .map(([id, r]) => [id, { why: r.why!, until: typeof r.until === "string" ? r.until : null }]));
  } catch { return {}; }
}

function writeAll(all: Record<string, HouseRefusal>): void {
  if (Object.keys(all).length) writeLocal(REFUSED, JSON.stringify(all));
  else dropLocal(REFUSED);
  try { window.dispatchEvent(new Event(HOUSE_REFUSED_EVENT)); } catch { /* no window */ }
}

function letIn(): string[] {
  try {
    const ids = JSON.parse(readLocal(LET_IN) ?? "[]") as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }
}

/** 5530jo: is this device in the house as a further device of a member (not the one that joined)? */
function isFurtherDevice(spaceId: string): boolean {
  const me = hausIdentity(spaceId)?.deviceId;
  const space = me ? loadSpaces().find((s) => s.id === spaceId) : undefined;
  return !!space && !space.members?.some((m) => m.deviceId === me);
}

/** The house's server refused this person for good. `until`: as the server sent it. */
export function noteHouseRefused(spaceId: string, why: HouseRefusal["why"], until?: unknown): void {
  const end = why === "banned" && typeof until === "string" && Number.isFinite(Date.parse(until)) ? until : null;
  const all = readAll();
  if (all[spaceId]?.why === why && all[spaceId].until === end) return;
  const held = new Set(loadSpaces().map((s) => s.id));
  if (!held.has(spaceId)) return;
  if (why === "not_member" && !letIn().includes(spaceId) && isFurtherDevice(spaceId)) {
    logDiag("connection", "house-refused:device-new", `house=${shortId(spaceId)}`);
    return;
  }
  logDiag("connection", "house-refused:set", `house=${shortId(spaceId)} ${why}`);
  writeAll({ ...Object.fromEntries(Object.entries(all).filter(([id]) => held.has(id))), [spaceId]: { why, until: end } });
}

/** The house's server let this person in: the house is as before. */
export function noteHouseLetIn(spaceId: string): void {
  if (dropMark(spaceId)) logDiag("connection", "house-refused:gone", `house=${shortId(spaceId)}`);
  const known = letIn();
  if (!known.includes(spaceId) && isFurtherDevice(spaceId)) writeLocal(LET_IN, JSON.stringify([...known, spaceId]));
}

/** 5530ld: that server serves another house now — what it refused was never this house's word. */
export function noteHouseElsewhere(spaceId: string): void {
  if (dropMark(spaceId)) logDiag("connection", "house-refused:elsewhere", `house=${shortId(spaceId)}`);
}

/** The house left this device (`purgeSpaceData`): whoever joins it again starts without the mark. */
export function forgetHouseRefusal(spaceId: string): void {
  dropMark(spaceId);
  const known = letIn();
  if (!known.includes(spaceId)) return;
  const rest = known.filter((id) => id !== spaceId);
  if (rest.length) writeLocal(LET_IN, JSON.stringify(rest));
  else dropLocal(LET_IN);
}

function dropMark(spaceId: string): boolean {
  const all = readAll();
  if (!all[spaceId]) return false;
  delete all[spaceId];
  writeAll(all);
  return true;
}

/** The houses that are out of reach because their server refuses this person. */
export function refusedHouses(): ReadonlyMap<string, HouseRefusal> {
  const out = new Map<string, HouseRefusal>();
  if (isDemoRun()) return out;
  const all = readAll();
  if (!Object.keys(all).length) return out;
  for (const space of loadSpaces()) {
    const refusal = all[space.id];
    if (!refusal || isSpaceDead(space.id)) continue;
    const me = hausIdentity(space.id);
    if (isFounderDevice(space, me) || spaceAwaitsFounder(space, me?.deviceId)) continue;
    out.set(space.id, refusal);
  }
  return out;
}

export function isHouseRefused(spaceId: string): boolean {
  return refusedHouses().has(spaceId);
}
