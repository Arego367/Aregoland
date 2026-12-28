import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { throwawayNodeKey, testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 4895 (card 6.99): the Haus leave on this device's core — a made-up house
 * and a throwaway founder key; nothing is stored, nothing leaves the device.
 * The leave is signed as this device without a touch (what my Nest carries
 * is signed before it is parked), the applier's check takes it only from a
 * device of the leaving row and only unchanged, and the founder's key for
 * the sealed copy my Nest carries is taken from the house roster — the key
 * that fits the founder's id, never another one. An identity that signs only
 * with a touch has nothing for the Nest: the steps are skipped with the reason.
 * 6526: on the standing Testhaus (card 6.73) — the leave names the Testhaus,
 * its founder and this device's own roster row, and is signed and checked
 * only: never parked, applied or sent, so this device stays a member. `key`
 * takes the founder's key from the Testhaus' own roster (on the founder's
 * device another member's, 6816a). Made-up stay: the
 * foreign sender (a stranger the real house has none of), the wrong key of
 * `key`, and on the founder's own device the founder of `sign`/`check` (a
 * founder does not leave its own house — it hands it over, 6.117).
 */
export default scenarioOf({
  id: 'house.leave',
  texts: {
    title: 'Haus verlassen: Austritt für den Nest',
    steps: {
      sign: 'Austritt ohne Berührung unterschreiben',
      check: 'Gründer nimmt ihn nur von diesem Gerät und unverändert an',
      key: 'Schlüssel des Gründers aus der Mitgliederliste',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.leave', ['sign', 'check', 'key']);
    if (!th) return;
    const { ctx, sp } = th;
    const { createSpaceLeave, verifySpaceLeave } = await import('@/app/lib/space-leave');
    const { rosterDeviceKey } = await import('@/app/lib/space-leave-sync');
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    const founder = th.me === th.founder ? await throwawayNodeKey() : { deviceId: th.founder };
    const other = await throwawayNodeKey();
    const spaceId = sp.id;
    const real = (sp.members ?? []).find((m) => m.deviceId === th.me);
    const row = (th.me === th.founder
      ? { deviceId: me.deviceId, displayName: 'Prüf-Ich', role: 'guest', roles: ['guest'], joinedAt: new Date(Date.now() - 60 * 60_000).toISOString() }
      : real) as unknown as SpaceMember;
    if (requiresTouchToSign(me)) {
      for (const name of ['sign', 'check']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Nest trägt nichts von ihr');
    } else {
      const leave = await ctx.step('sign', async () => {
        const l = await createSpaceLeave({ spaceId, memberId: row.deviceId, founderId: founder.deviceId, allowTouch: false });
        if (!l) throw new Error('der Austritt ließ sich ohne Berührung nicht unterschreiben');
        if (l.device_id !== me.deviceId || l.member_id !== row.deviceId) throw new Error('der Austritt nennt nicht dieses Gerät');
        return l;
      });
      await ctx.step('check', async () => {
        const expected = { spaceId, founderId: founder.deviceId, row };
        if (!(await verifySpaceLeave(leave, { ...expected, senderDeviceId: me.deviceId }))) throw new Error('der Gründer nimmt den echten Austritt nicht an');
        if (await verifySpaceLeave(leave, { ...expected, senderDeviceId: other.deviceId })) throw new Error('der Austritt gilt auch von einem fremden Gerät');
        if (await verifySpaceLeave({ ...leave, left_at: leave.left_at + 1 }, { ...expected, senderDeviceId: me.deviceId })) throw new Error('ein geänderter Austritt gilt noch');
      });
    }
    await ctx.step('key', async () => {
      // 6816a: the founder's own row carries no key on the founder's device in a house it
      // never opened — nobody seals to himself. There another member's key is read.
      const whose = th.me === th.founder
        ? (sp.members ?? []).find((m) => m.deviceId !== th.me && m.signalBundle?.publicKeyJwk)?.deviceId ?? th.founder
        : th.founder;
      const jwk = await rosterDeviceKey(sp, whose);
      if (!jwk) throw new Error(`aus der Mitgliederliste des Testhauses kommt kein Schlüssel, der zur Kennung ${whose === th.founder ? 'des Gründers' : 'des Mitglieds'} passt`);
      if ((await deriveDeviceIdFromJwk(jwk)) !== whose) throw new Error('der Schlüssel aus der Mitgliederliste passt nicht zu seiner Kennung');
      const founderRow = { deviceId: th.founder, role: 'founder', signalBundle: { publicKeyJwk: other.jwk, bundle: {} } };
      const wrong = { members: [founderRow] } as unknown as Pick<Space, 'members'>;
      if (await rosterDeviceKey(wrong, th.founder)) throw new Error('ein Schlüssel, der nicht zur Kennung des Gründers passt, wurde genommen');
    });
  },
});
