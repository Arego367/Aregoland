/**
 * 3522bs (CEO): the roles a script drives from the CC server — a browser under
 * Playwright, run by the tester for one device check (scripts/devices/
 * server-sender.mjs), not a device that is always on. Name for name as
 * `TEST_SCRIPT_ROLES` in signaling-server/testgeraete.js: hidden (never in the
 * role pick), the last partner of one role only, dev only like every role.
 *
 * Such a page runs no test round of its own but the contacts scenario — it is
 * there to send and read what a device check asks, and a call or a picture
 * scenario aimed at its partner would land in the middle of that check. And
 * its partner does not wait for its line: the browser is off between checks
 * (`connection.pair-rooms` leaves it out).
 */

/** P98/P99 (card 4): sends the picture to the Galaxy (kind) and reads what arrived. */
export const SCRIPT_SENDER_ROLE = 'skript-sender';
/**
 * 3964h — P152 (card 2): the child below 12 linked to the iPhone (elternteil)
 * as its guardian (scripts/devices/server-child.mjs); the partner of elternteil only.
 */
export const SCRIPT_CHILD_ROLE = 'skript-kind';

const SCRIPT_ROLES: readonly string[] = [SCRIPT_SENDER_ROLE, SCRIPT_CHILD_ROLE];

/** The only scenarios a script role's page runs. */
export const SCRIPT_ROLE_SCENARIOS: readonly string[] = ['connection.contacts'];

export function isScriptRole(role: string | null | undefined): boolean {
  return !!role && SCRIPT_ROLES.includes(role);
}
