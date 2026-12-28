import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { findActiveBlock, isSelfBlockTarget, loadBlocksSetFromReports, saveBlocksSetFromReports, type SoftBlock } from '@/app/lib/soft-blocks';
import { reportMarkCarries } from '@/app/lib/sender-key-ask';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 5686e (card 6.65): the soft block on this device's core — which block holds
 * for a house and a scope, that nobody blocks himself, that the moderator's
 * device keeps the blocks it set from reports (and only the running ones),
 * and what a packet under the report mark may carry past a posting block.
 *
 * 6525: in the standing Testhaus (card 6.73) — the blocks name its id, its
 * founder as the setter and one of its members as the blocked one. They are
 * probe blocks („sb-pruef-…") that live only in this run: none is set on the
 * server or sent, the moderator's kept map is put back as it was at the end.
 * Between devices the block runs in the checklist points (P1, P36, P65, P77);
 * what a device adds here is that its engine reads a block as the card says.
 */
export default scenarioOf({
  id: 'house.soft-block',
  texts: {
    title: 'Haus: Soft-Block',
    steps: {
      active: 'Ein laufender Block sperrt nur sein Haus und seinen Bereich; abgelaufen oder widerrufen sperrt er nicht',
      self: 'Niemand sperrt sich selbst, und ein Gesperrter hebt seinen eigenen Block nicht auf',
      kept: 'Das Gerät des Moderators behält seine laufenden Blöcke aus Meldungen, abgelaufene nicht',
      mark: 'Unter dem Meldungs-Zeichen kommt eine Meldung am Block vorbei, ein ganzer Hausstand nicht',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.soft-block', ['active', 'self', 'kept', 'mark']);
    if (!th) return;
    const { ctx } = th;
    const house = th.sp.id;
    const F = th.founder;
    const C = [th.me, ...th.others].find((id) => id !== F) ?? `pruef-mitglied-${newNonce()}`;
    const now = Date.now();
    const iso = (ms: number) => new Date(now + ms).toISOString();
    const block = (over: Partial<SoftBlock> = {}): SoftBlock => ({
      id: `sb-pruef-${newNonce()}`, device_id: C, scope: 'space-post', scope_target: house,
      reason: '', reason_sealed: null, set_by: F, set_at: iso(-60_000), expires_at: iso(86_400_000),
      status: 'active', ...over,
    });
    await ctx.step('active', async () => {
      if (!findActiveBlock([block()], 'space-post', house, now)) throw new Error('ein laufender Block zum Posten wird nicht gefunden');
      if (findActiveBlock([block()], 'space-call', house, now)) throw new Error('ein Block zum Posten sperrt auch Anrufe');
      if (findActiveBlock([block()], 'space-post', `${house}-anderes`, now)) throw new Error('ein Block gilt auch in einem anderen Haus');
      if (findActiveBlock([block({ expires_at: iso(-1000) })], 'space-post', house, now)) throw new Error('ein abgelaufener Block sperrt noch');
      if (findActiveBlock([block({ status: 'revoked' })], 'space-post', house, now)) throw new Error('ein widerrufener Block sperrt noch');
    });
    await ctx.step('self', async () => {
      if (!isSelfBlockTarget(F, F)) throw new Error('jemand kann sich selbst sperren');
      if (isSelfBlockTarget(C, F)) throw new Error('ein Block auf jemand anderen gilt als Selbst-Sperre');
      if (!isSelfBlockTarget(C, F, C)) throw new Error('ein Gesperrter darf seinen eigenen Block anfassen');
    });
    await ctx.step('kept', async () => {
      const before = loadBlocksSetFromReports(now);
      const live = `report-pruef-${newNonce()}`;
      const old = `report-pruef-${newNonce()}`;
      try {
        saveBlocksSetFromReports({ ...before, [live]: block(), [old]: block({ expires_at: iso(-60_000) }) }, now);
        const kept = loadBlocksSetFromReports(now);
        if (!kept[live]) throw new Error('der Moderator vergisst einen laufenden Block aus einer Meldung');
        if (kept[old]) throw new Error('der Moderator behält einen abgelaufenen Block');
      } finally {
        saveBlocksSetFromReports(before, now);
      }
    });
    await ctx.step('mark', async () => {
      const report = { kind: 'space-report', space_id: house, reports: [], versionMeta: { version: -1, lastChangedBy: '', lastChangedRole: 'guest', lastChangedAt: '' } };
      if (!reportMarkCarries(report)) throw new Error('eine Meldung kommt unter dem Meldungs-Zeichen nicht durch');
      if (reportMarkCarries({ name: 'Testhaus', members: [] })) throw new Error('ein ganzer Hausstand kommt unter dem Meldungs-Zeichen am Block vorbei');
    });
  },
});
