/**
 * 6527 (cards 6.7, 6.14, 6.91, 6.73) — the founder's half of
 * `house.guardian-join`: runs inside the partner half (partner-half.ts) on the
 * Testhaus' founder device (chrome-laptop, Prüf-A). The device that asks is
 * elternteil, a member of the Testhaus that keeps the scenario accounts (a
 * guardian and its linked child below 12, virtual-accounts.ts).
 *
 *   `[Testlauf] house.guardian-join <nonce>` from a member of this device's
 *   standing Testhaus → once its own round is free this side
 *    1. waits for `<nonce>i` „<guardian id> <child id>" and refuses when one
 *       of the two is a role's device or already stands in the roster under
 *       another member's row — only the two script accounts are ever let in;
 *    2. issues a guest code as „Einladen" does and says `<nonce>c` „code <code>";
 *    3. answers the asks `<nonce>a0`, `<nonce>a1`, … each with `<nonce>r0`, …:
 *       `open guardian|child` → what the founder sees of its open request
 *       (`FounderSight`: open, none, or leaks — the row names the guardian's
 *       way, R4), read from the server as the founder;
 *       `approve guardian|child` → the request approved as the request toast
 *       does, „ok" once the account stands in the roster, else why not;
 *       `end` → 4.;
 *    4. ends, also when elternteil went silent and whatever happened before:
 *       an open request of the two is declined, both are taken off the roster
 *       (testhaus-sweep.ts `removeFromTesthaus`) and must be gone; then the
 *       receipt `<nonce>`, or `[Testlauf-Spur] <nonce> <why>`.
 *
 * The standing Testhaus keeps nothing but the two removal tombstones every
 * removed member leaves; the next run's approval takes them away again. A
 * page that died in between leaves the two to `house.testhaus`' sweep.
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { holdForHouseCall, houseCallHeld, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { partners, receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { ownTesthaus, pause, waitHeard } from '@/app/lib/testmode/post-block-partner';
import { removeFromTesthaus } from '@/app/lib/testmode/testhaus-sweep';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { issueHouseInvite } from '@/app/lib/house-actions';
import { loadSpaces, memberHasDevice } from '@/app/lib/spaces-domain';
import { fetchJoinRequests, respondJoinRequest } from '@/app/lib/spaces-api';
import { approveJoinRequestFromStore } from '@/app/lib/space-join-approve';
import { getSigningKey } from '@/app/auth/identity';
import { getOpeningKey } from '@/app/lib/device-seal-key';
import { founderSees } from '@/app/lib/testmode/virtual-accounts';
import { signData } from '@/app/auth/crypto';
import { apiUrl, signalingWsUrl } from '@/app/lib/server-base';

export const GUARDIAN_JOIN_SCENARIO = 'house.guardian-join';
/** How long the founder waits for its own round, or another held run, to end before it takes the order. */
export const GUARDIAN_JOIN_FREE_WAIT_MS = 4 * 60_000;
/** How long the founder waits for each next ask. */
export const GUARDIAN_JOIN_STEP_WAIT_MS = 2 * 60_000;
/** More asks than the scenario ever sends: the loop ends on its own. */
const MAX_ASKS = 20;

/** Trail nonces: one per thing said, so the final answer stays apart. */
export const guardianJoinNonce = {
  ids: (n: string) => `${n}i`,
  code: (n: string) => `${n}c`,
  ask: (n: string, i: number) => `${n}a${i}`,
  answer: (n: string, i: number) => `${n}r${i}`,
};

export type GuardianJoinWho = 'guardian' | 'child';

/** `house.guardian-join` from `peer`: the founder's side, as described above. */
export async function guardianJoinFounder(peer: string, nonce: string): Promise<void> {
  const say = (n: string, why: string) => sendText(peer, trailText(n, why));
  const { identity, calls } = getTestBridge();
  const sp = ownTesthaus(identity.deviceId);
  if (!sp) return say(nonce, 'dieses Gerät gründet kein Testhaus');
  if (!sp.members.some((m) => memberHasDevice(m, peer))) return say(nonce, 'der Fragende ist kein Mitglied im Testhaus dieses Gründers');
  const me = hausIdentity(sp.id) ?? identity;

  // Another partner's run holds this device too: its own sweep at the end
  // would take the two accounts out in the middle of this one.
  const giveUp = Date.now() + GUARDIAN_JOIN_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || houseCallHeld()) {
    if (Date.now() > giveUp) {
      return say(nonce, `das Gerät des Gründers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'der Lauf eines anderen Partners hält es'})`);
    }
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + 5 * GUARDIAN_JOIN_STEP_WAIT_MS);

  const errors: string[] = [];
  let ids: Record<GuardianJoinWho, string> | null = null;
  const signer = { id: me.deviceId, jwk: me.publicKeyJwk, sign: (text: string) => signData(getSigningKey(me), text) };
  const requests = async () => (await fetchJoinRequests(me.deviceId, getSigningKey(me), me.publicKeyJwk, getOpeningKey(me) ?? undefined) ?? [])
    .filter((r) => r.space_id === sp.id && r.status === 'pending');
  const inHouse = (id: string) => (loadSpaces().find((s) => s.id === sp.id)?.members ?? []).some((m) => memberHasDevice(m, id));
  const answer = async (what: string, who: GuardianJoinWho): Promise<string> => {
    const id = ids![who];
    if (what === 'open') {
      return founderSees({ url: apiUrl, wsUrl: signalingWsUrl }, signer, sp.id)(id);
    }
    if (what === 'approve') {
      const row = (await requests()).find((r) => r.user_id === id);
      if (!row) return 'beim Gründer liegt keine offene Anfrage';
      if (!(await approveJoinRequestFromStore(me, row))) return 'der Server nahm die Zusage nicht an';
      return inHouse(id) ? 'ok' : 'nach der Zusage steht das Konto nicht in der Mitgliederliste des Gründers';
    }
    return `unbekannte Frage „${what}"`;
  };
  try {
    const said = (await waitHeard(peer, guardianJoinNonce.ids(nonce), GUARDIAN_JOIN_STEP_WAIT_MS))?.trim().split(/\s+/) ?? [];
    if (said.length !== 2 || said[0] === said[1]) throw new Error('die beiden Szenario-Konten wurden nicht genannt');
    const roles = (await partners()).map((p) => p.deviceId);
    const taken = said.find((id) => id === me.deviceId || id === identity.deviceId || roles.includes(id)
      || (loadSpaces().find((s) => s.id === sp.id)?.members ?? []).some((m) => m.deviceId !== id && memberHasDevice(m, id)));
    if (taken) throw new Error('ein genanntes Konto gehört einem Testgerät oder einem Mitglied, kein Szenario-Konto');
    ids = { guardian: said[0], child: said[1] };
    // Left over from a run cut off before: out first, or the approval would find a member.
    const left = said.filter(inHouse);
    if (left.length) {
      const problem = await removeFromTesthaus(sp.id, left);
      if (problem?.kept) throw new Error(`Reste eines früheren Laufs: ${problem.text}`);
    }
    const inv = await issueHouseInvite(me, loadSpaces().find((s) => s.id === sp.id) ?? sp, 'guest', new Date(Date.now() + 60 * 60_000).toISOString());
    if (!inv.ok) throw new Error(`kein Einladungscode (${inv.error})`);
    if (inv.qrOnly) throw new Error('das Testhaus bekam den Vor-Ort-QR statt des Kurzcodes');
    await say(guardianJoinNonce.code(nonce), `code ${inv.code}`);

    for (let i = 0; ; i++) {
      const ask = i < MAX_ASKS ? await waitHeard(peer, guardianJoinNonce.ask(nonce, i), GUARDIAN_JOIN_STEP_WAIT_MS) : null;
      if (ask === null) { errors.push('das Mitglied sagte kein Ende'); break; }
      const [what, who] = ask.trim().split(/\s+/);
      if (what === 'end') break;
      const reply = who === 'guardian' || who === 'child'
        ? await answer(what, who).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
        : `unbekannte Frage „${ask}"`;
      await say(guardianJoinNonce.answer(nonce, i), reply);
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  } finally {
    // The standing house keeps neither of the two, whatever happened above.
    try {
      if (ids) {
        const both = Object.values(ids);
        for (const r of (await requests()).filter((x) => both.includes(x.user_id))) {
          const ok = await respondJoinRequest(
            { user_id: r.user_id, space_id: sp.id, gruender_id: me.deviceId, action: 'reject' },
            { signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk },
          );
          if (!ok) errors.push('der Server nahm die Ablehnung einer übrigen Anfrage nicht an');
        }
        const here = both.filter(inHouse);
        const problem = here.length ? await removeFromTesthaus(sp.id, here) : null;
        if (problem) errors.push(problem.text);
        if (both.some(inHouse)) errors.push('ein Szenario-Konto steht nach dem Lauf noch im Testhaus');
      }
    } catch (err) {
      errors.push(`Aufräumen: ${err instanceof Error ? err.message : String(err)}`);
    }
    holdForHouseCall(null);
  }
  await (errors.length ? say(nonce, errors.join('; ')) : sendText(peer, receiptText(nonce)));
}
