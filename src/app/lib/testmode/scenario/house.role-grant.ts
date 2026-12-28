import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { type SpaceMember } from '@/app/lib/spaces-domain';
import { newNonce } from '@/app/lib/testmode/peer';
import { throwawayNodeKey, testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 5282 (card 6.76): an admin's role assignment as the founder's device takes
 * it — 6:P31 on this device's core. A made-up house with this device as its
 * founder and a throwaway delegate (its own identity and account key, signed
 * here by hand); nothing is stored, nothing leaves the device. `delegation`:
 * this device signs the delegate's delegation without a touch, and it checks;
 * `grant`: the delegate's grant for a third member's custom role (with the
 * delegation inline) is taken by `computeBestGrants` and set by
 * `applyRosterRoles`; `refused`: the same grant without its delegation, with
 * a founder-only role, or with changed roles is refused, and the probe's
 * reason (`space-role-diag.ts`) names it. An identity that signs only with a
 * touch skips the steps with the reason.
 * 6526: on the standing Testhaus (card 6.73) — its id, and as target a real
 * member row of it (a throwaway id when the house has none). On the
 * Testhaus' founder device the founder is the real one; on a member's device
 * this device stands in as founder in memory (a member cannot sign as the
 * founder — the missing right keeps that seat made-up, and so the house the
 * delegation names: the core signs one only as a house's stored founder, 6637).
 * The delegate stays
 * a throwaway key: its grant needs a private key no real member hands over.
 * Nothing is applied to the house, stored or sent.
 */
export default scenarioOf({
  id: 'house.role-grant',
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.role-grant', ['delegation', 'grant', 'refused']);
    if (!th) return;
    const { ctx } = th;
    const { createRoleDelegation, verifyRoleDelegation, roleGrantCanonical, computeBestGrants, applyRosterRoles } = await import('@/app/lib/space-role-signature');
    const { accountKeyCertPayload } = await import('@/app/lib/account-key-cert');
    const { roleGrantRefusalReason } = await import('@/app/lib/space-role-diag');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    if (requiresTouchToSign(me)) {
      for (const name of ['delegation', 'grant', 'refused']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Testlauf berührt nicht');
      return;
    }
    const ecdsa = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    const pair = async () => {
      const k = await crypto.subtle.generateKey(ecdsa, true, ['sign', 'verify']);
      return { pub: await crypto.subtle.exportKey('jwk', k.publicKey), priv: await crypto.subtle.exportKey('jwk', k.privateKey) };
    };
    const id = await pair();
    const acct = await pair();
    const delegateId = await deriveDeviceIdFromJwk(id.pub);
    const cert = await signData({ keyType: 'jwk', privateKeyJwk: id.priv }, accountKeyCertPayload(acct.pub));
    const target = th.others.find((id) => id !== th.founder) ?? (await throwawayNodeKey()).deviceId;
    // 6637: the core signs a delegation only as the house's stored founder — on a member's device a made-up house stands in.
    const spaceId = th.me === th.founder ? th.sp.id : `pruef-haus-rolle-${newNonce()}`;
    const founderId = me.deviceId;
    const delegation = await ctx.step('delegation', async () => {
      const d = await createRoleDelegation({ spaceId, delegateDeviceId: delegateId, allowTouch: false });
      if (!d) throw new Error('die Vollmacht ließ sich ohne Berührung nicht unterschreiben');
      if (d.founder_id !== founderId || d.delegate_device_id !== delegateId) throw new Error('die Vollmacht nennt nicht diesen Gründer und diesen Bevollmächtigten');
      if (!(await verifyRoleDelegation(d, { spaceId, founderId }))) throw new Error('die eigene Vollmacht prüft nicht');
      return d;
    });
    const now = Date.now();
    const base = { v: 1 as const, space_id: spaceId, target_device_id: target, roles: ['Neutral'], granted_at: now, founder_id: founderId, issuer_id: delegateId };
    const grant = {
      ...base,
      founder_identity_public_key_jwk: id.pub, founder_account_key_jwk: acct.pub, founder_account_key_cert: cert,
      account_signature: await signData({ keyType: 'jwk', privateKeyJwk: acct.priv }, roleGrantCanonical(base)),
      delegation,
    };
    const local = [
      { deviceId: founderId, role: 'founder', roles: ['founder'] },
      { deviceId: delegateId, role: 'admin', roles: ['admin'] },
      { deviceId: target, role: 'guest', roles: ['guest'] },
    ] as unknown as SpaceMember[];
    const localById = new Map(local.map((m) => [m.deviceId, m]));
    const withGrant = (g: unknown) => local.map((m) => (m.deviceId === target ? { ...m, role: 'Neutral', roles: ['Neutral'], roleGrant: g } : m)) as unknown as SpaceMember[];
    await ctx.step('grant', async () => {
      const best = await computeBestGrants(spaceId, founderId, local, withGrant(grant), [delegation], now, []);
      if (best.get(target)?.roles?.[0] !== 'Neutral') throw new Error('der Gründer nimmt die Rolle vom Admin nicht an');
      const after = applyRosterRoles(withGrant(grant), { founderId, bestGrants: best, localById });
      if ((after.find((m) => m.deviceId === target)?.role as string | undefined) !== 'Neutral') throw new Error('die Mitgliederliste des Gründers zeigt die Rolle vom Admin nicht');
    });
    await ctx.step('refused', async () => {
      const ctxOf = (founderOnlyRoles: string[]) => ({ founderId, targetDeviceId: target, delegations: [delegation], founderOnlyRoles, now });
      const { delegation: _inline, ...bare } = grant;
      void _inline;
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(bare), [], now, [])).has(target)) throw new Error('eine Rolle ohne Vollmacht wurde angenommen');
      if (roleGrantRefusalReason(bare as never, { ...ctxOf([]), delegations: [] }) !== 'no-delegation') throw new Error('die Diagnose nennt bei fehlender Vollmacht nicht no-delegation');
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(grant), [delegation], now, ['Neutral'])).has(target)) throw new Error('eine Gründer-Rolle vom Admin wurde angenommen');
      if (roleGrantRefusalReason(grant as never, ctxOf(['Neutral'])) !== 'founder-only') throw new Error('die Diagnose nennt bei einer Gründer-Rolle nicht founder-only');
      const changed = { ...grant, roles: ['admin'] };
      if ((await computeBestGrants(spaceId, founderId, local, withGrant(changed), [delegation], now, [])).has(target)) throw new Error('eine geänderte Rolle wurde angenommen');
      if (roleGrantRefusalReason(changed as never, ctxOf([])) !== 'signature') throw new Error('die Diagnose nennt bei einer geänderten Rolle nicht signature');
    });
  },
});
