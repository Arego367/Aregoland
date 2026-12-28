import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { memberCanModerateBlocks, computeModerateAcl, type CustomRole, type SpaceMember } from '@/app/lib/spaces-domain';
import { canonicalRoleMatrix, resolveIncomingRoleMatrix, roleMatrixSenderBehind } from '@/app/lib/space-role-matrix-signature';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput, testhausRows } from '@/app/lib/testmode/scenario-shared';

/**
 * 5921c (cards 6.79, 6.51, 6.71): the role matrix on this device's core — the
 * block-and-ban right of a holder who is Admin AND „Helfer“ follows the role's
 * switch (the admin role only with the founder's own switch, a delegate's
 * grant never), a matrix that comes in without a valid founder signature never
 * replaces the held one, and a sender whose matrix is older than the held one
 * is shown the newer one (the push-back of 5921: the matrix travels only in
 * the house sync, which a member whose counter stands ahead never asks for).
 * Nothing stored or sent.
 * 6526: on the standing Testhaus (card 6.73) — its id, its founder (F) and
 * two of its other rows (B, D; „pruef-…" rows fill up a smaller house). The
 * role „Prüf-Helfer" and the rows' roles are in memory only: the Testhaus
 * keeps no role of its own, and giving a real member one would change the
 * standing house. The forged matrix and the other founder of `behind` stay
 * made-up: the real house has neither a forged signature nor a second founder.
 */
export default scenarioOf({
  id: 'house.role-matrix',
  texts: {
    title: 'Haus: Rollen-Matrix',
    steps: {
      holder: 'Admin mit „Helfer“ darf sperren und bannen, solange das Recht der Rolle an ist; ohne es nur mit dem Admin-Schalter des Gründers, nie aus der Hand eines Bevollmächtigten',
      unsigned: 'Eine Rollen-Matrix ohne gültigen Nachweis des Gründers ersetzt die gehaltene nicht',
      behind: 'Wer eine ältere Rollen-Matrix schickt, bekommt die neuere zurück; bei gleicher Matrix wird nichts geschickt',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.role-matrix', ['holder', 'unsigned', 'behind']);
    if (!th) return;
    const { ctx } = th;
    const house = th.sp.id;
    const F = th.founder;
    const [B, D] = testhausRows(th, 3).filter((id) => id !== F).concat(th.me === F ? [] : [th.me]).slice(0, 2);
    const helfer = (on: boolean): CustomRole[] => [{ id: 'role-h', name: 'Prüf-Helfer', color: 'blue', permissions: {
      inviteMembers: false, removeMembers: false, manageChats: false, postNews: false, createEvents: false,
      reactNews: false, viewSettings: false, visibleSettingsSections: [], manageSchedule: false,
      reportAbsence: false, viewAbsenceDetails: false, manageBookingSlots: false, moderateCalls: false,
      manageRoles: false, moderateBlocks: on, moderateWishes: false } } as CustomRole];
    const adminHelfer = { deviceId: B, role: 'admin', roles: ['admin', 'Prüf-Helfer'] } as SpaceMember;
    const helferOnly = { deviceId: D, role: 'Prüf-Helfer', roles: ['Prüf-Helfer'] } as unknown as SpaceMember;
    await ctx.step('holder', async () => {
      if (!memberCanModerateBlocks(adminHelfer, helfer(true), false)) throw new Error('Admin + „Helfer“ darf mit eingeschaltetem Recht nicht sperren');
      if (memberCanModerateBlocks(adminHelfer, helfer(false), false)) throw new Error('Admin + „Helfer“ sperrt noch, obwohl das Recht der Rolle aus ist');
      if (!memberCanModerateBlocks(adminHelfer, helfer(false), true)) throw new Error('der Admin-Schalter des Gründers gibt dem Admin das Recht nicht');
      if (memberCanModerateBlocks(helferOnly, helfer(false), true)) throw new Error('der Admin-Schalter gibt einem Nicht-Admin das Recht');
      if (memberCanModerateBlocks({ ...adminHelfer, roleGrant: { issuer_id: 'AC-0000-0000-000X' } } as unknown as SpaceMember, helfer(true), true)) throw new Error('eine Rolle aus der Hand eines Bevollmächtigten gibt das Sperr-Recht');
      const acl = (on: boolean) => computeModerateAcl([{ deviceId: F, role: 'founder' } as SpaceMember, adminHelfer, helferOnly], helfer(on), false).reader_ids.slice().sort().join(',');
      if (acl(true) !== [B, D, F].sort().join(',')) throw new Error(`die Liste der Sperr-Berechtigten ist mit Recht ${acl(true)}`);
      if (acl(false) !== F) throw new Error(`die Liste der Sperr-Berechtigten ist ohne Recht ${acl(false)} statt nur des Gründers`);
    });
    await ctx.step('unsigned', async () => {
      const now = Date.now();
      const forged = { v: 1, space_id: house, matrix: canonicalRoleMatrix(helfer(false)), updated_at: now, founder_id: F };
      const base = { spaceId: house, founderId: F, knownDelegations: [], now, localCustomRoles: helfer(true), localGrant: undefined, incomingGrant: undefined };
      const bare = await resolveIncomingRoleMatrix({ ...base, incomingCustomRoles: helfer(false) });
      if (bare.via !== 'local' || bare.customRoles.length !== 1 || (bare.customRoles[0] as CustomRole).permissions.moderateBlocks !== true) throw new Error('eine Rollen-Matrix ohne Nachweis ersetzt die gehaltene');
      const fake = await resolveIncomingRoleMatrix({ ...base, incomingCustomRoles: helfer(false), incomingGrant: forged as never });
      if (fake.via !== 'local' || (fake.customRoles[0] as CustomRole).permissions.moderateBlocks !== true) throw new Error('eine Rollen-Matrix mit falschem Nachweis ersetzt die gehaltene');
    });
    await ctx.step('behind', async () => {
      const kept = (at: number) => ({ via: 'local' as const, roleMatrix: { updated_at: at, founder_id: F } });
      if (!roleMatrixSenderBehind(kept(2_000), { updated_at: 1_000 }, F)) throw new Error('ein Absender mit älterer Matrix bekommt die neuere nicht');
      if (!roleMatrixSenderBehind(kept(2_000), undefined, F)) throw new Error('ein Absender ohne Matrix bekommt die gehaltene nicht');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 2_000 }, F)) throw new Error('bei gleicher Matrix wird zurückgeschickt (Pingpong)');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 3_000 }, F)) throw new Error('eine neuere, abgelehnte Matrix löst ein Zurückschicken aus');
      if (roleMatrixSenderBehind({ via: 'incoming', roleMatrix: { updated_at: 3_000, founder_id: F } }, { updated_at: 3_000 }, F)) throw new Error('eine angenommene Matrix löst ein Zurückschicken aus');
      if (roleMatrixSenderBehind(kept(2_000), { updated_at: 1_000 }, `pruef-anderer-gruender-${newNonce()}`)) throw new Error('die Matrix eines anderen Gründers wird zurückgeschickt');
    });
  },
});
