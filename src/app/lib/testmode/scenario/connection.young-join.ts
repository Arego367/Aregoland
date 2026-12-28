import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { signData } from '@/app/auth/crypto';
import { getSigningKey } from '@/app/auth/identity';
import { isSelfDeterminedLevel } from '@/app/lib/child-lock';
import { newNonce } from '@/app/lib/testmode/peer';
import { serverFsk } from '@/app/lib/testmode/scenario-shared';

/**
 * 2952mz (card 6.91): below 12 there is no own way into a house — the server
 * refuses the join request itself (`join_needs_guardian` with a confirmed
 * guardian, else `join_no_guardian`), and nothing is laid. Asked for a house
 * the server never heard of, so no founder is woken. From 12 there is nothing
 * to check here (the request would be a real one).
 * 6527: not the standing Testhaus (card 6.73) — a device below 12 is no
 * member of it and does not hold its id, and were the refusal ever gone, its
 * request would wake the real founder. The refusal at the Testhaus is measured by
 * `house.guardian-join` (`childAlone`), where the founder looks and tidies.
 */
export default scenarioOf({
  id: 'connection.young-join',
  texts: {
    title: 'Haus-Beitritt unter 12 nur über Verwalter',
    steps: {
      level: 'Eigene Stufe lesen',
      refused: 'Server lehnt eigene Anfrage ab',
    },
  },
  // 3942: three whoami asks with pauses (up to 26.5 s) and the stall probe
  // (3 s), then the join request itself.
  timeoutMs: 45_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const fsk = await ctx.step('level', () => serverFsk(identity));
    if (isSelfDeterminedLevel(fsk)) return;
    await ctx.step('refused', async () => {
      const spaceId = `testlauf-${newNonce()}`;
      const timestamp = Date.now();
      const signature = await signData(getSigningKey(identity), `join-request|${identity.deviceId}|${spaceId}|${identity.deviceId}|${timestamp}`);
      const res = await fetch(apiUrl('/join-request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: identity.deviceId, space_id: spaceId, gruender_id: identity.deviceId, user_name: '', signature, timestamp, user_public_key_jwk: identity.publicKeyJwk }),
        signal: ctx.signal,
      });
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (res.ok) throw new Error(`unter 12 (Stufe ${fsk}) nahm der Server eine eigene Beitrittsanfrage an`);
      if (error !== 'join_needs_guardian' && error !== 'join_no_guardian') throw new Error(`abgelehnt, aber mit ${String(error ?? res.status)}`);
    });
  },
});
