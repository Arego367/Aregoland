import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { mergeSpaceRoster, syncPayloadForRecipient, type SpaceMember } from '@/app/lib/spaces-domain';
import { boundedVersionMeta, MAX_PRIVILEGED_VERSION_JUMP, sanitizeIncomingVersionMeta, SPACE_VERSIONS_KEY, SpaceVersionStore, type SpaceVersionMeta } from '@/app/lib/gossip';
import { type SpaceSyncPayload } from '@/app/lib/spaces-api';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 5642c (card 6.23): the house sync's rules on this device's core — which
 * house state a device takes, what it keeps of a sender's version, what a
 * member, a stranger of a listed house and a stranger of an unlisted house
 * get, and how a removal travels through the roster merge.
 *
 * 6525: `cut` and `removal` read the standing Testhaus (card 6.73) — its
 * name, roster and founder; the stranger is made up (the house has none to
 * give) and the removal is a merge in memory, never applied. `order` keeps a
 * made-up house id whose version entry is taken out again at the end: the
 * version store is the one the real house's syncs are measured against, and
 * a probe version 5 under the Testhaus' id would turn its next real sync
 * away. Nothing is sent, no house is founded. Between devices the sync runs
 * in `house.family` (join, roster); what a device adds here is that its
 * engine decides the version order and the cuts as the card says.
 */
export default scenarioOf({
  id: 'house.version-sync',
  texts: {
    title: 'Haus-Abgleich: Versionen, Zuschnitt, Entfernen',
    steps: {
      order: 'Neuere Version wird genommen, ältere nicht; bei gleicher Version geht der höhere Rang vor',
      bounded: 'Eine kaputte Version wird verworfen; ein Mitglied springt höchstens um eins, der Gründer höchstens um 64',
      cut: 'Mitglied bekommt alles, ein Fremder nur das Schaufenster eines gelisteten Hauses, sonst nichts',
      removal: 'Eine Entfernung nach dem Beitritt nimmt das Mitglied heraus, eine ältere oder ein bloßes Fehlen nicht',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.version-sync', ['order', 'bounded', 'cut', 'removal']);
    if (!th) return;
    const { ctx, sp } = th;
    const spaceId = `testlauf-version-${newNonce()}`;
    const at = '2026-12-01T10:00:00.000Z';
    const meta = (version: number, role: string, by = 'AC-0000-0000-0001'): SpaceVersionMeta => ({ version, lastChangedBy: by, lastChangedRole: role, lastChangedAt: at });
    try {
      await ctx.step('order', async () => {
        SpaceVersionStore.set(spaceId, meta(5, 'member'));
        const said = (v: number, role: string) => SpaceVersionStore.shouldAccept(spaceId, meta(v, role));
        if (!said(6, 'member')) throw new Error('eine neuere Version eines Mitglieds wurde nicht genommen');
        if (said(4, 'founder')) throw new Error('eine ältere Version wurde genommen, weil der Gründer sie schickte');
        if (!said(5, 'founder')) throw new Error('bei gleicher Version ging der Gründer nicht vor dem Mitglied');
        if (said(5, 'guest')) throw new Error('bei gleicher Version ging ein Gast vor dem Mitglied');
        if (said(5, 'member')) throw new Error('dieselbe Version vom selben Rang wurde noch einmal genommen');
      });
      await ctx.step('bounded', async () => {
        if (sanitizeIncomingVersionMeta({ version: 'x' }) !== null) throw new Error('eine Version ohne Zahl wurde gelesen statt verworfen');
        const member = boundedVersionMeta(meta(5, 'member'), meta(500, 'member'), { deviceId: 'AC-0000-0000-0002', role: 'member', privileged: false });
        if (member.version !== 6) throw new Error(`ein Mitglied springt die Version auf ${member.version} statt um eins`);
        const founder = boundedVersionMeta(meta(5, 'member'), meta(500, 'founder'), { deviceId: 'AC-0000-0000-0003', role: 'founder', privileged: true });
        if (founder.version !== 5 + MAX_PRIVILEGED_VERSION_JUMP) throw new Error(`der Gründer springt die Version auf ${founder.version} statt höchstens um ${MAX_PRIVILEGED_VERSION_JUMP}`);
      });
      await ctx.step('cut', async () => {
        // The Testhaus' own name and roster; a probe role (the Testhaus keeps none of its own).
        const full = {
          name: sp.name, description: 'nur im Speicher', visibility: 'public',
          members: sp.members,
          customRoles: [{ name: 'Prüf-Rolle' }], roleDelegations: [{ role: 'Prüf-Rolle' }],
          versionMeta: meta(5, 'founder', th.founder),
        } as unknown as SpaceSyncPayload;
        const roster = sp.members;
        const stranger = `pruef-fremd-${newNonce()}`;
        if (syncPayloadForRecipient(full, { members: roster, visibility: 'private' }, th.me) !== full) throw new Error('ein Mitglied des Testhauses bekommt nicht den ganzen Hausstand');
        if (syncPayloadForRecipient(full, { members: roster, visibility: 'private' }, stranger) !== null) throw new Error('ein Fremder bekommt etwas von einem nicht gelisteten Haus');
        const guest = syncPayloadForRecipient(full, { members: roster, visibility: 'public' }, stranger) as Record<string, unknown> | null;
        if (!guest || guest.name !== sp.name) throw new Error('ein Fremder bekommt vom gelisteten Haus nicht einmal das Schaufenster');
        if ('visibility' in guest || 'roleDelegations' in guest) throw new Error('ein Fremder bekommt Felder außerhalb der Gästeliste');
        if (Array.isArray(guest.customRoles) && guest.customRoles.length) throw new Error('ein Fremder bekommt die eigenen Rollen des Hauses');
        if ((guest.versionMeta as SpaceVersionMeta | undefined)?.lastChangedBy) throw new Error('ein Fremder erfährt, wer das Haus zuletzt geändert hat');
      });
      await ctx.step('removal', async () => {
        // The Testhaus' founder and one of its members; the removal stays in this merge.
        const benId = [th.me, ...th.others].find((id) => id !== th.founder) ?? `pruef-mitglied-${newNonce()}`;
        const founder = { deviceId: th.founder, role: 'founder', roles: ['founder'], joinedAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z' } as unknown as SpaceMember;
        const ben = { deviceId: benId, role: 'member', roles: ['member'], joinedAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z' } as unknown as SpaceMember;
        const local = { members: [founder, ben], removedMembers: [] };
        const after = (removedAt: string | null) => mergeSpaceRoster(local, { members: [founder], removedMembers: removedAt ? [{ deviceId: ben.deviceId, removedAt }] : [] }, founder.deviceId, founder.deviceId)
          .members.some((m) => m.deviceId === ben.deviceId);
        if (after('2026-12-01T09:30:00.000Z')) throw new Error('eine Entfernung nach dem Beitritt nimmt das Mitglied nicht heraus');
        if (!after('2026-12-01T08:30:00.000Z')) throw new Error('eine Entfernung von vor dem Beitritt nimmt das Mitglied heraus');
        if (!after(null)) throw new Error('ein Sync, der das Mitglied nur nicht nennt, nimmt es heraus');
      });
    } finally {
      // The made-up house leaves no version behind.
      try {
        const raw = readLocal(SPACE_VERSIONS_KEY);
        const map = raw ? JSON.parse(raw) as Record<string, unknown> : null;
        if (map && spaceId in map) { delete map[spaceId]; writeLocal(SPACE_VERSIONS_KEY, JSON.stringify(map)); }
      } catch { /* nothing kept that matters */ }
    }
  },
});
