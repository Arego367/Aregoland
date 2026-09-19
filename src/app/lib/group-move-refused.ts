/**
 * Announcements about a group this device already holds that it could NOT
 * confirm (task 1705, card 0.1.80; the move itself is card 11.36).
 *
 * WHY THIS EXISTS. A founder's group moves onto a bound identifier. Her SECOND
 * device may announce that move, but it can only attach the permission
 * (`movedFromProof`) when it has the founder device's certificate to hand —
 * that is normal operation of a founder with two devices, not a bug (**S17**:
 * only the founder device itself can sign that it belongs to this account).
 * Without the permission `mayAnnounceGroupMove` says no, and the receiving
 * device does the only safe thing there is: it leaves what it holds standing.
 *
 * WHAT WAS MISSING IS THE SENTENCE ABOUT IT. Measured at 1705a: under level 12
 * the refusal is the harder shape — the announcement then counts as a brand-new
 * group, so the admission question of 11.45 is asked and the invitation is
 * parked as a GUARDIAN question, for a group the child has been in for months.
 * The child saw nothing at all and its group simply stood there: a „geht nicht"
 * with no reason, which is exactly what **P14** forbids.
 *
 * WHAT IS REMEMBERED, AND WHAT IS NOT. Only two identifiers per entry: the
 * group I HOLD, and the group that was announced. Nothing from the packet — no
 * name, no sender, no reason. The row on screen takes its name from this
 * device's own mirror (**S17**), and the three shapes of the sentence are read
 * off what this device holds at the time of looking, not off anything stored
 * here. An entry is therefore never a claim about the world; it is a note that
 * this device refused something, and only this device wrote it.
 *
 * Deliberately WITHOUT imports beyond the storage door — the two clearers live
 * at the functions that make an entry pointless: `group-guardian-admission.ts`
 * when the waiting invitation is removed, and `group-teardown.ts` when a group
 * identifier is retired at all (that is where all four removal paths meet). An
 * import in the other direction would be a ring, and that does not show up as
 * an error but as an empty value at load time (same build as
 * `group-move-log.ts`).
 */

import { writeLocal, localKey } from "@/app/lib/local-store";

const REFUSED_KEY = localKey("aregoland_group_move_refused", {
  stays: "device",
  why: "Was DIESES Gerät nicht bestätigen konnte: jedes Gerät urteilt für sich, und das Urteil eines anderen sagt hier nichts (S17).",
});

/** One refusal: the group this device holds → the group that was announced. */
export interface RefusedGroupMove {
  /** The announced, bound identifier. Never shown — only used to read the shape. */
  announced: string;
  /** When it was refused (ms) — only for reading in the error case. */
  at: number;
}

/**
 * The raw book, or `null` when it is empty. The cheap exit matters: the
 * question hangs on every group row of the circle, and for almost everybody
 * nothing was ever refused — then it must not cost a JSON parse each time.
 * Same build as `group-move-log.ts`, and for the same reason.
 */
function rawBook(): string | null {
  try {
    const raw = localStorage.getItem(REFUSED_KEY);
    return !raw || raw === "{}" ? null : raw;
  } catch {
    return null;
  }
}

function readAll(): Record<string, RefusedGroupMove> {
  const text = rawBook();
  if (!text) return {};
  try {
    const raw = JSON.parse(text) as Record<string, RefusedGroupMove>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, RefusedGroupMove> = {};
    for (const [held, rec] of Object.entries(raw)) {
      // Rubbish counts as „no entry": an entry pointing nowhere would put a row
      // on screen that speaks about nothing.
      if (!held || !rec || typeof rec.announced !== "string" || !rec.announced || rec.announced === held) continue;
      out[held] = {
        announced: rec.announced,
        at: typeof rec.at === "number" && Number.isFinite(rec.at) ? rec.at : 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, RefusedGroupMove>): void {
  writeLocal(REFUSED_KEY, JSON.stringify(map));
}

/** Fires whenever the book changes — the circle listens and redraws its rows. */
export const GROUP_MOVE_REFUSED_EVENT = "aregoland:group-move-refused";

function announce(): void {
  try { window.dispatchEvent(new CustomEvent(GROUP_MOVE_REFUSED_EVENT)); } catch { /* kein Fenster */ }
}

/**
 * Note that an announcement about `heldGroupId` could not be confirmed.
 *
 * ONLY to be called where this device really holds `heldGroupId` in its own
 * mirror and `mayAnnounceGroupMove` said no. Both halves matter: without the
 * first the row would have no name of its own to carry and would have to take
 * one off the wire (**S17**); without the second it would stand over a move
 * that went through.
 *
 * The newest refusal wins. Two devices of the same founder announce the same
 * move (1414ac), so the same pair can arrive more than once — and if the
 * ANNOUNCED identifier ever differs, the row has to speak about the one that
 * actually left something behind here.
 */
export function noteRefusedGroupMove(heldGroupId: string, announcedGroupId: string): void {
  if (!heldGroupId || !announcedGroupId || heldGroupId === announcedGroupId) return;
  const all = readAll();
  const known = all[heldGroupId];
  if (known?.announced === announcedGroupId) return;
  all[heldGroupId] = { announced: announcedGroupId, at: Date.now() };
  writeAll(all);
  announce();
}

/** What was announced about this group, or "" when nothing was refused for it. */
export function refusedGroupMoveFor(heldGroupId: string): string {
  if (!heldGroupId || !rawBook()) return "";
  return readAll()[heldGroupId]?.announced ?? "";
}

/**
 * Clear the note for a group I HOLD — the state is through.
 *
 * Called from `purgeGroupContentLocal`, which every path runs through that
 * retires a group identifier: the move arriving after all (the founder device
 * announced, reason (1) carries without any permission), the person removing
 * the group, and the deletion note of another of my own devices. A row about
 * something that is over is chatter (0.1.78).
 */
export function clearRefusedGroupMove(heldGroupId: string): void {
  if (!heldGroupId || !rawBook()) return;
  const all = readAll();
  if (!all[heldGroupId]) return;
  delete all[heldGroupId];
  writeAll(all);
  announce();
}

/**
 * Clear every note that speaks about this ANNOUNCED group — the person has
 * decided about the waiting invitation.
 *
 * Whoever removes the thing the row points at has decided; the row goes with it
 * and does NOT fall back to a different sentence (card 0.1.80). There are two
 * such things, and each shape has its own: the WAITING INVITATION
 * (`dismissGroupInvitation`) and the SECOND GROUP that was taken in
 * (`purgeGroupContentLocal`, reached from „Gruppe entfernen" and from a sister
 * device's deletion note).
 *
 * The second one was missing until 1705j, and the gap had a point of its own
 * (finding of the Tester): the `Twice` sentence tells the person to decide which
 * group they use — and doing exactly that left the row standing, silently fallen
 * back to the shape that names no way out at all. The row survived the very way
 * out it pointed at.
 *
 * Both clearings sit at the removing function and not at the screen (**S12**):
 * a second way to remove either thing would otherwise leave the row standing
 * over nothing.
 */
export function clearRefusedGroupMoveByAnnounced(announcedGroupId: string): void {
  if (!announcedGroupId || !rawBook()) return;
  const all = readAll();
  let hit = false;
  for (const [held, rec] of Object.entries(all)) {
    if (rec.announced !== announcedGroupId) continue;
    delete all[held];
    hit = true;
  }
  if (!hit) return;
  writeAll(all);
  announce();
}

/** Every note — for the circle and for check runs. */
export function allRefusedGroupMoves(): Array<{ held: string; announced: string }> {
  if (!rawBook()) return [];
  return Object.entries(readAll()).map(([held, rec]) => ({ held, announced: rec.announced }));
}

/**
 * WHICH of the five sentences it is — the choice itself, so a check run can
 * measure it without a browser.
 *
 * It lives here and not at the screen for the reason 2025g wrote down for
 * `heldInvitationLine`: the sentence a person READS hung on a condition no run
 * ever touched, and the Tester took a branch out with everything staying green.
 *
 * READ OFF WHAT THIS DEVICE HOLDS, never off the account's level and never off
 * the absence of the other branches (card 0.1.80). The state is always the
 * same; only what the announcement left behind here differs.
 *
 * THE NAMELESS SENTENCE IS THE BASE, THE NAME CLAIM IS AN EXTRA BRANCH — and
 * the whole reason this function does the comparing ITSELF (1705m, finding of
 * the Tester). The row used to say „mit demselben Namen" without ever having
 * looked: it passed the only test the first round set itself (no placeholder in
 * the sentence) and was false anyway, with the card underneath reading
 * „KLICK-HIER-GEWINNSPIEL". A caller cannot hand a naked `true` in here; it
 * hands the two NAMES, and a `SameName` key is reachable only where both are
 * present and equal. A missing name, an empty one, a comparison that never ran
 * — all of them land on the nameless sentence, because an equality nobody
 * compared is not a known equality but an unknown one (0.1.65).
 *
 * BOTH NAMES COME FROM THIS DEVICE'S OWN STORAGE, and both are COMPARED, never
 * shown. That distinction is what makes it safe at all: the name of an
 * announced group did originally arrive over the wire, so putting it on screen
 * would hand a stranger a freely chosen line (**S17**, **R1**). What leaves
 * this function is one bit choosing between two sentences we wrote ourselves.
 * Whoever sets the announced name equal to ours only makes a sentence true that
 * the person can read off their own two cards.
 *
 * The values are PASSED IN, not read: this module must not import the
 * invitation store or the group stores (`group-guardian-admission.ts` and
 * `group-teardown.ts` import this one, and a ring does not show up as an error
 * but as an empty value at load time). Passing them in is also what makes the
 * choice measurable — a run can state every case.
 */
export function refusedGroupMoveLine(args: {
  /** The heading's name — this device's own card for the group it HOLDS. */
  ownName?: string;
  /** The invitation for the ANNOUNCED group, if one waits here. */
  waitingInvitation?: { name?: string } | null;
  /** The ANNOUNCED group's own entry, if this device took it in. */
  announcedGroup?: { name?: string } | null;
}): string {
  const { ownName, waitingInvitation, announcedGroup } = args;
  const sameName = (other?: string): boolean =>
    !!ownName && !!other && ownName === other;
  if (waitingInvitation) {
    return sameName(waitingInvitation.name)
      ? "kreis.groupMoveUnverifiedHeldSameName"
      : "kreis.groupMoveUnverifiedHeld";
  }
  if (announcedGroup) {
    return sameName(announcedGroup.name)
      ? "kreis.groupMoveUnverifiedTwiceSameName"
      : "kreis.groupMoveUnverifiedTwice";
  }
  return "kreis.groupMoveUnverified";
}
