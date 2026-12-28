import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { buildSyncPayload, mergeSpaceMembers, mergeSpaceRoster, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 6177 (card 6.81): there is no „zuletzt hier" any more (Aras) — no device
 * stores, sends or shows when someone was in a house. On this device's core,
 * on the standing Testhaus (6525, card 6.73: its founder and members, its
 * state as this device holds it, a „zuletzt hier" stamp put on for the call
 * only), nothing stored or sent: `merge` — a roster merge drops
 * the sign of life `lastSeen` of the incoming AND the local entries, also from
 * an old sender's full replacement; `payload` — a house's state as it travels
 * carries no `lastSeen` on any member, and (6189, card 6.26) no founder's
 * last-seen stamp `founderLastSeen` even if an old house still holds one;
 * `words` — the texts of the line and of
 * „Inaktive aufräumen" are gone.
 */
export default scenarioOf({
  id: 'house.no-last-seen',
  texts: {
    title: 'Kein „Zuletzt hier“ im Haus',
    steps: {
      merge: 'Der Abgleich der Mitglieder behält kein „Zuletzt hier“',
      payload: 'Der Hausstand verschickt kein „Zuletzt hier“',
      words: 'Die Texte von „Zuletzt hier“ und „Inaktive aufräumen“ sind weg',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.no-last-seen', ['merge', 'payload', 'words']);
    if (!th) return;
    const { ctx, sp } = th;
    const at = new Date(Date.now() - 60 * 60_000).toISOString();
    // 6525: the Testhaus' founder and two of its members (probe rows where it has fewer).
    const A = th.founder;
    const rest = [th.me, ...th.others].filter((id) => id !== A);
    while (rest.length < 2) rest.push(`pruef-mitglied-${rest.length}-${newNonce()}`);
    const [B, C] = rest;
    const m = (deviceId: string, role: string) => ({ deviceId, displayName: deviceId, role, roles: [role], joinedAt: at, updatedAt: at, lastSeen: at }) as unknown as SpaceMember;
    const seen = (list: readonly unknown[]) => list.filter((x) => x && typeof x === 'object' && 'lastSeen' in (x as object)).map((x) => (x as SpaceMember).deviceId);
    await ctx.step('merge', async () => {
      const r = mergeSpaceRoster({ members: [m(A, 'founder'), m(B, 'guest'), m(C, 'guest')] }, { members: [m(A, 'founder'), m(B, 'guest')] as never, removedMembers: [] }, A, A);
      const left = seen(r.members);
      if (left.length) throw new Error(`„zuletzt hier" blieb gespeichert bei ${left.join(',')}`);
      const old = mergeSpaceMembers([m(A, 'founder'), m(B, 'guest')], [m(A, 'founder'), m(B, 'guest')] as never);
      const oldLeft = seen(old);
      if (oldLeft.length) throw new Error(`ein alter Absender hinterließ „zuletzt hier" bei ${oldLeft.join(',')}`);
    });
    await ctx.step('payload', async () => {
      // The Testhaus as this device holds it, every row with a „zuletzt hier" stamp put on for this call.
      const house = { ...sp, members: (sp.members ?? []).map((r) => ({ ...r, lastSeen: at })), founderLastSeen: at } as unknown as Space;
      // A state goes out only to a named recipient (no recipient = nothing goes out, null).
      const out = buildSyncPayload(house, B);
      if (!out) throw new Error('kein Hausstand gebaut');
      const sent = seen(out.members);
      if (sent.length) throw new Error(`„zuletzt hier" reist mit bei ${sent.join(',')}`);
      if ('founderLastSeen' in (out as object)) throw new Error('der Gründer-Stempel „zuletzt hier" reist mit');
    });
    await ctx.step('words', async () => {
      for (const key of ['spaces.lastSeen', 'spaces.lastSeenToday', 'spaces.cleanupInactive', 'spaces.cleanupTitle']) {
        if (i18n.exists(key)) throw new Error(`der Text ${key} steht noch da`);
      }
    });
  },
});
