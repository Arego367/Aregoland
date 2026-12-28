import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { filterReportsForRecipient, mergeIncomingReports, type SpaceMember } from '@/app/lib/spaces-domain';
import { isSpaceReportMessage, spaceReportMessage } from '@/app/lib/space-report-send';
import { type SpaceReport } from '@/app/lib/spaces-api';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 5726c (card 6.63): the reporting system on this device's core — a report
 * belongs to the holders of its target role, nobody else. A reporter who
 * holds that role himself keeps his own report (P1 opens it in his
 * „Meldungen“), one without it drops his copy at the next merge; the founder
 * is no holder of a custom role. The sync hands each recipient only the
 * reports for his roles, and the report message of its own keeps its mark.
 * 6525: in the standing Testhaus (card 6.73) — its id, its roster as this
 * device holds it (the founder, a member without a role of the house) and
 * one probe row „Prüf-Helfer" holding the probe role: the Testhaus keeps no
 * role of its own, and giving a real member one would change the standing
 * house. The reports live only in this run — nothing stored or sent.
 */
export default scenarioOf({
  id: 'house.reports',
  texts: {
    title: 'Haus: Meldungen',
    steps: {
      role: 'Eine Meldung bleibt bei den Trägern ihrer Ziel-Rolle, auch beim Melder selbst, wenn er die Rolle hat; ohne Rolle fällt sie weg',
      recipient: 'Jeder Empfänger bekommt nur die Meldungen an seine Rollen, ein Mitglied ohne Rolle oder ein Fremder keine',
      message: 'Die eigene Meldungs-Nachricht trägt ihr Haus, ihre Meldung und das Meldungs-Zeichen, ein ganzer Hausstand nicht',
    },
  },
  timeoutMs: 30_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.reports', ['role', 'recipient', 'message']);
    if (!th) return;
    const { ctx, sp } = th;
    const house = sp.id;
    const F = th.founder;
    const H = `pruef-helfer-${newNonce()}`;
    // A guest of the Testhaus — a member without any role of the house.
    const C = (sp.members ?? []).find((m) => m.deviceId !== F && m.role === 'guest')?.deviceId ?? `pruef-mitglied-${newNonce()}`;
    const members = [
      ...(sp.members ?? []),
      ...((sp.members ?? []).some((m) => m.deviceId === C) ? [] : [{ deviceId: C, role: 'guest' }]),
      { deviceId: H, role: 'guest', roles: ['Prüf-Helfer'] },
    ] as SpaceMember[];
    const rep = (target: string, by: string): SpaceReport => ({
      id: `rep-pruef-${newNonce()}`, spaceId: house, type: 'member', targetId: C, targetRoleId: target,
      reporterId: by, reporterAnonymous: false, createdAt: new Date().toISOString(),
    });
    await ctx.step('role', async () => {
      if (mergeIncomingReports([rep('Prüf-Helfer', H)], [], H, members).reports.length !== 1) throw new Error('wer die Ziel-Rolle selbst hat, verliert seine eigene Meldung');
      if (mergeIncomingReports([rep('Prüf-Helfer', C)], [], C, members).reports.length !== 0) throw new Error('wer die Ziel-Rolle nicht hat, behält seine eigene Meldung');
      if (mergeIncomingReports([], [rep('Prüf-Helfer', C)], F, members).reports.length !== 0) throw new Error('der Gründer bekommt eine Meldung an eine eigene Rolle, die er nicht hat');
      const toFounder = mergeIncomingReports([], [rep('founder', C)], F, members);
      if (toFounder.reports.length !== 1 || toFounder.added.length !== 1) throw new Error('eine Meldung an den Gründer kommt bei ihm nicht an');
    });
    await ctx.step('recipient', async () => {
      const helper = rep('Prüf-Helfer', C);
      const founder = rep('founder', C);
      const sees = (id: string) => filterReportsForRecipient([helper, founder], id, members).map(r => r.id).join(',');
      if (sees(H) !== helper.id) throw new Error(`der Prüf-Helfer bekommt ${JSON.stringify(sees(H))} statt nur der Meldung an „Prüf-Helfer“`);
      if (sees(F) !== founder.id) throw new Error(`der Gründer bekommt ${JSON.stringify(sees(F))} statt nur der Meldung an ihn`);
      if (sees(C) !== '' || sees(`pruef-fremd-${newNonce()}`) !== '') throw new Error('ein Mitglied ohne Rolle oder ein Fremder bekommt eine Meldung');
    });
    await ctx.step('message', async () => {
      const msg = spaceReportMessage(house, rep('Prüf-Helfer', H));
      if (!isSpaceReportMessage(msg)) throw new Error('die eigene Meldungs-Nachricht wird nicht als Meldung erkannt');
      if (msg.space_id !== house || msg.reports.length !== 1 || msg.versionMeta.version !== -1) throw new Error(`die Meldungs-Nachricht trägt nicht ihr Haus, ihre Meldung und die Version -1: ${JSON.stringify(msg).slice(0, 200)}`);
      if (isSpaceReportMessage({ name: 'Testhaus', members: [] })) throw new Error('ein ganzer Hausstand gilt als Meldungs-Nachricht');
    });
  },
});
