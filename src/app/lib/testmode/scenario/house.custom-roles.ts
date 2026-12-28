import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { canSeeChannel, memberRoleList, removeRoleFromSpace, renameRoleInSpace, type Space, type SpaceChannel, type SpaceMember } from '@/app/lib/spaces-domain';
import { testhausInput, testhausRows } from '@/app/lib/testmode/scenario-shared';

/**
 * 4982i (card 6.3): a house's own roles on this device's core — the rules
 * Einstellungen › „Rollen & Rechte" runs when a role is renamed or deleted.
 * A made-up house in memory: founder, B with two roles „Prüf-Eins" and
 * „Prüf-Zwei", C with „Prüf-Eins" only, a house chat and a room chat for
 * both roles. `rename` — „Prüf-Eins" → „Prüf-Neu" moves to the members and
 * to every chat's read and write list; `delete` — deleting „Prüf-Eins"
 * leaves B its other role, only C (no role left) becomes „guest", the
 * founder is untouched and the name leaves every chat list; `sight` — after
 * the delete B still sees the chat by „Prüf-Zwei", C does not; `words` — the
 * delete question has its texts. Nothing is stored, nothing leaves the device.
 * 6526: a copy in memory of the standing Testhaus (card 6.73) — its id, its
 * founder (A) and two of its other rows (B, C; „pruef-…" rows fill up a
 * smaller house). The roles „Prüf-Eins"/„Prüf-Zwei" and the „pruef-…" chats
 * live in the copy only: the Testhaus keeps no role of its own, and the copy
 * is never saved or sent, so the standing house keeps its roster.
 */
export default scenarioOf({
  id: 'house.custom-roles',
  texts: {
    title: 'Haus: eigene Rollen umbenennen und löschen',
    steps: {
      rename: 'Umbenannte Rolle steht bei Mitgliedern und Chats',
      delete: 'Gelöschte Rolle: andere Rollen bleiben, nur wer keine hat, wird Gast',
      sight: 'Nach dem Löschen sieht nur noch, wer eine passende Rolle hat',
      words: 'Lösch-Frage hat ihre Texte',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.custom-roles', ['rename', 'delete', 'sight', 'words']);
    if (!th) return;
    const { ctx } = th;
    await whenCards();
    const one = 'Prüf-Eins';
    const two = 'Prüf-Zwei';
    const renamed = 'Prüf-Neu';
    const a = th.founder;
    const [b, c] = testhausRows(th, 3).filter((id) => id !== a).concat(th.me === a ? [] : [th.me]).slice(0, 2);
    const chat = (id: string) => ({ id, name: id, readRoles: [one, two], writeRoles: [one] }) as unknown as SpaceChannel;
    const house = {
      ...th.sp,
      founderId: a,
      members: [
        { deviceId: a, role: 'founder', roles: ['founder'] },
        { deviceId: b, role: one, roles: [one, two] },
        { deviceId: c, role: one, roles: [one] },
      ],
      channels: [chat('pruef-haus')],
      rooms: [{ id: 'pruef-raum', name: 'Prüf-Raum', channels: [chat('pruef-raum-chat')] }],
      customRoles: [{ id: 'r1', name: one, permissions: {} }, { id: 'r2', name: two, permissions: {} }],
    } as unknown as Space;
    const rolesOf = (s: Space, id: string) => memberRoleList(s.members.find((m) => m.deviceId === id) ?? { role: 'guest' } as SpaceMember).map(String);
    const lists = (s: Space) => [...s.channels, ...(s.rooms ?? []).flatMap((rm) => rm.channels)].map((ch) => ({ read: (ch.readRoles ?? []).map(String), write: (ch.writeRoles ?? []).map(String) }));
    await ctx.step('rename', async () => {
      const after = renameRoleInSpace(house, one, renamed);
      if (rolesOf(after, b).join() !== [renamed, two].join()) throw new Error(`B trägt nach dem Umbenennen ${rolesOf(after, b).join(', ')}`);
      if (rolesOf(after, c).join() !== renamed) throw new Error(`C trägt nach dem Umbenennen ${rolesOf(after, c).join(', ')}`);
      for (const l of lists(after)) {
        if (l.read.includes(one) || !l.read.includes(renamed) || l.write.join() !== renamed) throw new Error(`ein Chat liest ${l.read.join(', ')} / schreibt ${l.write.join(', ')} nach dem Umbenennen`);
      }
    });
    const deleted = await ctx.step('delete', async () => {
      const after = removeRoleFromSpace(house, one);
      if (rolesOf(after, b).join() !== two) throw new Error(`B behält nicht nur „${two}", sondern ${rolesOf(after, b).join(', ')}`);
      if (rolesOf(after, c).join() !== 'guest') throw new Error(`C ohne andere Rolle wird nicht Gast, sondern ${rolesOf(after, c).join(', ')}`);
      if (rolesOf(after, a).join() !== 'founder') throw new Error(`der Gründer trägt ${rolesOf(after, a).join(', ')}`);
      for (const l of lists(after)) {
        if (l.read.includes(one) || l.write.includes(one)) throw new Error('die gelöschte Rolle steht noch in einem Chat');
        if (l.read.join() !== two) throw new Error(`ein Chat liest ${l.read.join(', ')} nach dem Löschen`);
      }
      return after;
    });
    await ctx.step('sight', async () => {
      for (const ch of [...deleted.channels, ...(deleted.rooms ?? []).flatMap((rm) => rm.channels)]) {
        if (!canSeeChannel(rolesOf(deleted, b), ch)) throw new Error(`B sieht „${ch.name}" mit „${two}" nicht mehr`);
        if (canSeeChannel(rolesOf(deleted, c), ch)) throw new Error(`C sieht als Gast „${ch.name}" noch`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of ['spaces.roleDeleteConfirmTitle', 'spaces.roleDeleteConfirmBody']) {
        const text = i18n.t(key, { name: one });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});
