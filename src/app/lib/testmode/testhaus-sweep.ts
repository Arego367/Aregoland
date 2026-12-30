/**
 * 6525cn/co: the standing Testhaus keeps only the roles.
 *
 * `house.member-join-away` joins the Testhaus under a probe profile made for
 * the run. A run that turned red before the join was carried out left the
 * profile's request open on the server; the profile itself was forgotten. The
 * server hands such a request to the house's node as soon as no founder device
 * is online, and the node took the dead profile in (21.12. 20:27:44Z on
 * NestHaus: three of them at its next login, 15 members instead of 12).
 *
 * 6525cy: the node tells a founder whom it took in while he was away only when
 * his app opens the house (a version probe on the house's meta room, 3510gm).
 * The test page never opens the house screen: the first sweep (22.12.) ran on
 * a copy without the three and left them. So the sweep asks first
 * ({@link askNodeForAdmitted}).
 *
 * On the founder, both are swept here:
 *  - every open join request for the Testhaus from a device no role has is
 *    declined as „Ablehnen“ does (`respondJoinRequest`, action `reject`);
 *  - every member that is neither the founder nor a device of a role is
 *    removed as „Entfernen“ does: off the roster with a removal tombstone, the
 *    house state to the node and to every member, the MLS leaf removed.
 *    The dead profile itself gets no removal notice — nobody holds it.
 * A member whose row holds a role's device is never touched. With a partner
 * list shorter than {@link SWEEP_MIN_PARTNERS}, or more than
 * {@link SWEEP_MAX_STRANGERS} strangers at once, nothing is removed and the
 * reason is named instead — the sweep must never empty the Testhaus over a
 * list that came back short.
 */
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { knownRoles } from '@/app/lib/testmode/peer';
import { pause, writeHouse } from '@/app/lib/testmode/post-block-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { addRemovedMember, loadSpaces, memberHasDevice, type Space } from '@/app/lib/spaces-domain';
import { fetchJoinRequests, respondJoinRequest } from '@/app/lib/spaces-api';
import { getSigningKey } from '@/app/auth/identity';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { sendRosterChangeToRoster } from '@/app/lib/space-sync-send';
import { sendOnHouseLine } from '@/app/lib/house-line';
import { houseRoomsHeld, sendToHouseRoom } from '@/app/lib/house-rooms';
import { SpaceVersionStore } from '@/app/lib/gossip';

/** Fewer partners than this: the list is not trusted for a removal. */
export const SWEEP_MIN_PARTNERS = 5;
/** More strangers than this at once: nothing is removed, the count is named. */
export const SWEEP_MAX_STRANGERS = 5;

export interface SweepResult {
  /** Open requests declined. */
  declined: number;
  /** Members removed. */
  removed: number;
  /** What could not be done, in words (empty when all went). */
  problems: string[];
}

/** The sweep's outcome in one short German phrase for a step or a trail. */
export function sweepText(r: SweepResult): string {
  const parts: string[] = [];
  if (r.declined) parts.push(`${r.declined} fremde Beitrittsanfrage(n) abgelehnt`);
  if (r.removed) parts.push(`${r.removed} fremde(s) Mitglied(er) entfernt`);
  return [...parts, ...r.problems].join('; ');
}

/** How long the node may take to let the founder into the house's meta room — as long as step `line` gives a line that is dialled again. */
const META_JOIN_MS = 45_000;
/** How long the node's answer to the probe is waited for; silence means it took nobody in. */
const ADMITTED_WAIT_MS = 8_000;

/**
 * 6525cy: asks the house's node for the members it took in without a founder
 * device, as opening the house does: into `space-meta:<house>` on the node
 * line, the version probe, then up to {@link ADMITTED_WAIT_MS} for the roster
 * to change. False when the node did not let this device in (no line).
 */
async function askNodeForAdmitted(spaceId: string, me: string): Promise<boolean> {
  const { joinRoomOnNodeLine } = await import('@/app/lib/testmode/author-away-partner');
  const roster = () => (loadSpaces().find((s) => s.id === spaceId)?.members ?? []).map((m) => m.deviceId).sort().join();
  const room = `space-meta:${spaceId}`;
  const heldBefore = houseRoomsHeld().includes(room);
  if ((await joinRoomOnNodeLine(spaceId, room, META_JOIN_MS)) !== true) return false;
  try {
    const before = roster();
    const probe = { type: 'space-version-probe', spaceId, ...SpaceVersionStore.get(spaceId), responderId: me };
    if (!sendToHouseRoom(spaceId, room, JSON.stringify(probe))) return false;
    const until = Date.now() + ADMITTED_WAIT_MS;
    while (Date.now() < until && roster() === before) await pause(500);
    return true;
  } finally {
    if (!heldBefore) sendOnHouseLine(spaceId, { type: 'room_leave', room });
  }
}

/** Sweeps the Testhaus `spaceId` on its founder; never throws. */
export async function sweepTesthausStrangers(spaceId: string): Promise<SweepResult> {
  const out: SweepResult = { declined: 0, removed: 0, problems: [] };
  const { identity } = getTestBridge();
  const me = hausIdentity(spaceId) ?? identity;
  let known: string[];
  let awake: number;
  try {
    // 6527n: a role asleep keeps its place; the length is measured on the roles awake.
    const roles = await knownRoles();
    known = roles.map((p) => p.deviceId);
    awake = roles.filter((p) => !p.asleep).length;
  } catch (err) {
    out.problems.push(`Partner-Liste nicht zu holen (${err instanceof Error ? err.message : String(err)})`);
    return out;
  }
  if (awake < SWEEP_MIN_PARTNERS) {
    out.problems.push(`Partner-Liste zu kurz für das Aufräumen (${awake})`);
    return out;
  }
  const isKnown = (deviceId: string) => deviceId === me.deviceId || deviceId === identity.deviceId || known.includes(deviceId);

  // Open requests from devices no role has.
  try {
    const signingKey = getSigningKey(me);
    const rows = await fetchJoinRequests(me.deviceId, signingKey, me.publicKeyJwk, getOpeningKey(me) ?? undefined);
    for (const r of rows ?? []) {
      if (r.space_id !== spaceId || r.status !== 'pending' || isKnown(r.user_id)) continue;
      const ok = await respondJoinRequest(
        { user_id: r.user_id, space_id: spaceId, gruender_id: me.deviceId, action: 'reject' },
        { signingKey, publicKeyJwk: me.publicKeyJwk },
      );
      if (ok) out.declined++;
      else out.problems.push('der Server nahm eine Ablehnung nicht an');
    }
  } catch (err) {
    out.problems.push(`offene Anfragen nicht zu lesen (${err instanceof Error ? err.message : String(err)})`);
  }

  // Members no role has — those the node took in meanwhile included.
  try {
    if (!(await askNodeForAdmitted(spaceId, me.deviceId))) out.problems.push('der Knoten sagte nicht, wen er aufgenommen hat (keine Leitung)');
  } catch (err) {
    out.problems.push(`der Knoten war nicht nach Aufgenommenen zu fragen (${err instanceof Error ? err.message : String(err)})`);
  }
  const sp = loadSpaces().find((s) => s.id === spaceId);
  if (!sp) return out;
  const strangers = sp.members
    .filter((m) => !isKnown(m.deviceId) && !known.some((d) => memberHasDevice(m, d)) && !memberHasDevice(m, me.deviceId))
    .map((m) => m.deviceId);
  if (!strangers.length) return out;
  if (strangers.length > SWEEP_MAX_STRANGERS) {
    out.problems.push(`${strangers.length} fremde Mitglieder auf einmal — nicht entfernt, von Hand prüfen`);
    return out;
  }
  const problem = await removeFromTesthaus(spaceId, strangers);
  if (problem) out.problems.push(problem.text);
  if (!problem?.kept) out.removed = strangers.length;
  return out;
}

/**
 * Takes `ids` off the Testhaus' roster on its founder as „Entfernen“ does: a
 * removal tombstone each, the house state to the node and to every member who
 * stays, the MLS leaves out. The removed get no notice — their profiles are
 * run by no app. Null when all went; else what failed (`kept`: they still
 * stand on the roster).
 */
export async function removeFromTesthaus(spaceId: string, ids: readonly string[]): Promise<{ kept: boolean; text: string } | null> {
  const { identity } = getTestBridge();
  const me = hausIdentity(spaceId) ?? identity;
  const at = new Date().toISOString();
  let written: Space | null = null;
  const ok = await writeHouse(spaceId, me.deviceId, (fresh) => {
    let removed = fresh.removedMembers;
    for (const id of ids) removed = addRemovedMember(removed, id, at);
    written = { ...fresh, members: fresh.members.filter((m) => !ids.includes(m.deviceId)), removedMembers: removed };
    return written;
  });
  if (!ok || !written) {
    return { kept: true, text: 'das Entfernen fremder Mitglieder ließ sich nicht speichern' };
  }
  const house: Space = written;
  sendRosterChangeToRoster(house, me.deviceId, []);
  try {
    const { reconcileMlsMembershipForSpace } = await import('@/app/lib/mls/auto-switch');
    await reconcileMlsMembershipForSpace({ space: house, identity: me });
  } catch {
    return { kept: false, text: 'der Abgleich der Hausgruppe nach dem Entfernen schlug fehl' };
  }
  return null;
}
