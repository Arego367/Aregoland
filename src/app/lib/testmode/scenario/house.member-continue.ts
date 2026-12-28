import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 6008h (card 6.137): a member continues under another of its own identities —
 * on this device's core, a made-up house kept in memory only; nothing is
 * stored or sent. `statement`: the signed statement names house, old id, new
 * id and time, and a statement without both signed halves does not hold;
 * `rekey`: the entry keeps role, roles, points and joinedAt under the new id
 * and the new name, the old id's role grant goes, the old id is tombstoned,
 * rooms and channels name the new id, and an id that is no member gives no
 * house; `founder`: a founder may continue as an id not in the house, not as a
 * member, and nobody but the founder may start it.
 * 6526: a copy in memory of the standing Testhaus (card 6.73) — its id, its
 * founder and a real member row of it as the one who continues (a „pruef-…"
 * row when the house has no other member). The row's roles, points and role
 * grant, the „pruef-…" room and chat and the new id are probe values in the
 * copy only; it is never saved or sent, so nobody's place in the standing
 * house ends.
 */
export default scenarioOf({
  id: 'house.member-continue',
  texts: {
    title: 'Unter anderer eigener Identität weitermachen',
    steps: {
      statement: 'Die Aussage nennt Haus und beide Kennungen und braucht beide Unterschriften',
      rekey: 'Rolle, Punkte und Beitritt bleiben, die alte Kennung geht',
      founder: 'Nur der Gründer setzt unter einer neuen Kennung fort',
    },
  },
  timeoutMs: 15_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.member-continue', ['statement', 'rekey', 'founder']);
    if (!th) return;
    const { ctx, sp } = th;
    const cont = await import('@/app/lib/space-member-continue');
    const spaceId = sp.id;
    const T0 = '2026-12-01T00:00:00.000Z';
    const F = th.founder;
    const OLD = (th.me !== F ? th.me : th.member) ?? `pruef-mitglied-${newNonce()}`;
    const NEW = `pruef-neu-${newNonce()}`;
    const NOBODY = `pruef-niemand-${newNonce()}`;
    const founderRow = (sp.members ?? []).find((m) => m.deviceId === F);
    const house = {
      ...sp, removedMembers: [],
      members: [
        { ...founderRow, deviceId: F, role: 'founder', roles: ['founder'] },
        { deviceId: OLD, displayName: 'Prüf-Anna', role: 'admin', roles: ['admin', 'Prüf-Kassenwart'], joinedAt: T0, updatedAt: T0, points: 42, roleGrant: { testlauf: true } },
      ],
      channels: [{ id: 'pruef-kanal', name: 'Prüf-Allgemein', isGlobal: true, excludedMemberIds: [OLD] }],
      rooms: [{ id: 'pruef-raum', spaceId, name: 'Prüf-Garten', creatorId: OLD, moderatorId: OLD, memberIds: [F, OLD], createdAt: T0 }],
    } as unknown as Parameters<typeof cont.continueMemberInSpace>[0];
    await ctx.step('statement', async () => {
      const line = cont.spaceContinueCanonical(spaceId, OLD, NEW, 123);
      if (line !== `space-member-continue|${spaceId}|${OLD}|${NEW}|123`) throw new Error(`die Aussage lautet ${line}`);
      const bare = { type: 'space-member-continue', spaceId, oldId: OLD, newId: NEW, at: Date.now(), old: {}, new: {} };
      if (await cont.verifyContinueStatement(bare as unknown as Parameters<typeof cont.verifyContinueStatement>[0])) throw new Error('eine Aussage ohne unterschriebene Hälften gilt');
    });
    await ctx.step('rekey', async () => {
      const next = cont.continueMemberInSpace(house, OLD, NEW, { at: T0, displayName: 'Prüf-Anna P' });
      if (!next) throw new Error('das Mitglied ließ sich nicht fortsetzen');
      const row = next.members.find((m) => m.deviceId === NEW) as unknown as Record<string, unknown> | undefined;
      if (!row) throw new Error('die neue Kennung steht nicht in der Liste');
      if (row.role !== 'admin' || JSON.stringify(row.roles) !== '["admin","Prüf-Kassenwart"]' || row.points !== 42 || row.joinedAt !== T0) throw new Error('Rolle, Rollen, Punkte oder Beitrittsdatum gingen verloren');
      if (row.displayName !== 'Prüf-Anna P') throw new Error('der neue Name steht nicht da');
      if ('roleGrant' in row) throw new Error('der Rollen-Nachweis der alten Kennung blieb');
      if (next.members.some((m) => m.deviceId === OLD)) throw new Error('die alte Kennung steht noch in der Liste');
      if (!(next.removedMembers ?? []).some((t) => t.deviceId === OLD)) throw new Error('die alte Kennung hat keinen Grabstein');
      const room = (next.rooms ?? [])[0] as unknown as { creatorId: string; moderatorId: string; memberIds: string[] } | undefined;
      if (!room || room.creatorId !== NEW || room.moderatorId !== NEW || !room.memberIds.includes(NEW) || room.memberIds.includes(OLD)) throw new Error('der Raum nennt noch die alte Kennung');
      const channel = (next.channels ?? [])[0] as unknown as { excludedMemberIds?: string[] } | undefined;
      if (JSON.stringify(channel?.excludedMemberIds) !== JSON.stringify([NEW])) throw new Error('der Kanal nennt noch die alte Kennung');
      if (cont.continueMemberInSpace(house, NOBODY, NEW, { at: T0 }) !== null) throw new Error('eine fremde Kennung ließ sich fortsetzen');
    });
    await ctx.step('founder', async () => {
      if (cont.founderContinueStart(house, F, NEW) !== 'go') throw new Error('der Gründer kann nicht unter einer neuen Kennung weitermachen');
      if (cont.founderContinueStart(house, F, OLD) !== 'not-possible') throw new Error('der Gründer kann als ein Mitglied weitermachen');
      if (cont.founderContinueStart(house, OLD, NEW) !== 'not-possible') throw new Error('ein Mitglied kann die Gründer-Fortsetzung starten');
    });
  },
});
