import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { appCoreStarted } from '@/app/lib/core/app-core';
import { filterChannelsForRecipient, mergeSpaceChannels, mergeSpaceRoster, spaceSyncSenderAuthority, spaceSyncSenderMay, type SpaceChannel } from '@/app/lib/spaces-domain';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 4007i (card 6): the house sync's rules on this device's core (start module,
 * 6.141 part 2b). A chat goes only to a reader of it — a guest gets no chat
 * of a role, and the founder none he is not a reader of (no founder bypass,
 * 1173b); a guest may not change the chat list, a role with „Chats verwalten"
 * may; a received chat list is a union, never carries a preview and never a
 * time from the future; a removed member stays out, the founder never, and a
 * child flag never comes from the wire. Nothing of the person's is read or
 * written.
 * 6525: on the standing Testhaus (card 6.73) — its id, its founder (A) and a
 * guest of it (C). The member with „Chats verwalten" (B) is a probe row with
 * a probe role: the Testhaus keeps no role of its own, and giving a real
 * member one would change the standing house. The chats are „pruef-…" ones
 * of this run, the removal and the child flag a merge in memory, never applied.
 */
export default scenarioOf({
  id: 'connection.house-sync-core',
  texts: {
    title: 'Haus: Abgleich-Regeln im Kern',
    steps: {
      audience: 'Chats gehen nur an ihre Leser',
      merge: 'Chat-Liste wird vereinigt, ohne Vorschau und Zukunftszeit',
      roster: 'Entfernte bleiben draußen, der Gründer bleibt',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    const th = await testhausInput(outer, 'connection.house-sync-core', ['audience', 'merge', 'roster']);
    if (!th) return;
    const { ctx, sp } = th;
    const nonce = newNonce();
    const A = th.founder;
    const B = `pruef-helfer-${nonce}`;
    const C = (sp.members ?? []).find((m) => m.deviceId !== A && m.role === 'guest')?.deviceId ?? `pruef-gast-${nonce}`;
    const now = Date.now();
    const at = new Date(now).toISOString();
    const far = '9999-01-01T00:00:00.000Z';
    const members = [
      { deviceId: A, role: 'founder', roles: ['founder'] },
      { deviceId: B, role: 'Helfer', roles: ['Helfer'] },
      { deviceId: C, role: 'guest', roles: ['guest'] },
    ];
    const chat = (id: string, readRoles: string[], extra: Partial<SpaceChannel> = {}): SpaceChannel =>
      ({ id, spaceId: sp.id, name: id, isGlobal: id === 'pruef-global', readRoles, writeRoles: [], createdAt: at, unreadCount: 0, ...extra });
    await ctx.step('audience', async () => {
      const chats = [chat('pruef-global', []), chat('pruef-helfer', ['Helfer']), chat('pruef-beide', ['founder', 'Helfer'])];
      const ids = (to: string) => filterChannelsForRecipient(chats, to, members as never).map((c) => c.id).join(',');
      if (ids(C) !== 'pruef-global') throw new Error(`a guest gets ${ids(C)}`);
      if (ids(A) !== 'pruef-global,pruef-beide') throw new Error(`the founder gets ${ids(A)}`);
      const may = (from: string) => spaceSyncSenderMay(spaceSyncSenderAuthority({
        members: members as never,
        customRoles: [{ id: 'helfer', name: 'Helfer', color: '#888888', permissions: { manageChats: true } }] as never,
        founderId: A, senderDeviceId: from, myDeviceId: A,
      }), 'channels');
      if (!may(B)) throw new Error('a role with „Chats verwalten" may not change the chat list');
      if (may(C)) throw new Error('a guest may change the chat list');
    });
    await ctx.step('merge', async () => {
      const merged = mergeSpaceChannels([chat('pruef-global', [])], [chat('pruef-global', []), chat('pruef-neu', ['Helfer'], { lastMessage: 'geschmuggelt', lastMessageTime: far })], now);
      if (merged.map((c) => c.id).join(',') !== 'pruef-global,pruef-neu') throw new Error(`the union holds ${merged.map((c) => c.id).join(',')}`);
      const neu = merged[1];
      if (neu.lastMessage !== undefined) throw new Error('a preview came from the wire');
      if (neu.lastMessageTime !== undefined) throw new Error('a member\'s word stands as a post this device has');
      const t = Date.parse(neu.heardAt ?? '');
      if (!(t <= now + 60 * 60_000)) throw new Error(`a time from the future was taken: ${neu.heardAt}`);
    });
    await ctx.step('roster', async () => {
      const r = mergeSpaceRoster(
        { members: [{ deviceId: A, role: 'founder', roles: ['founder'] }, { deviceId: B, role: 'guest', roles: ['guest'] }] as never },
        {
          members: [{ deviceId: A, role: 'founder', roles: ['founder'] }, { deviceId: C, role: 'guest', roles: ['guest'], is_child: true }] as never,
          removedMembers: [{ deviceId: B, removedAt: at }, { deviceId: A, removedAt: at }],
        },
        A, A,
      );
      const ids = r.members.map((m) => m.deviceId);
      if (ids.includes(B)) throw new Error('a removed member stays');
      if (!ids.includes(A)) throw new Error('the founder was removed');
      if (!r.removedMembers.some((m) => m.deviceId === B)) throw new Error('the removal left no mark');
      if (r.members.some((m) => (m as { is_child?: unknown }).is_child !== undefined)) throw new Error('a child flag came from the wire');
    });
  },
});
