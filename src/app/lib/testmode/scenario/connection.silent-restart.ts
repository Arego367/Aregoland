import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { SILENT_RESTART_HIDDEN_MS, silentRestartDue, pageHoldsTypedText } from '@/app/lib/version-sync';

/**
 * 5548 (2.9.2, Aras 5548n/5548t): the silent restart takes a new version
 * unseen after 10 minutes in the background — on every platform, the browser
 * included — and never while a call runs or typed text stands on the page.
 * Runs this device's own rule and text check; nothing restarts the device.
 */
export default scenarioOf({
  id: 'connection.silent-restart',
  texts: {
    title: 'Stiller Neustart',
    steps: {
      rule: 'Neustart erst nach 10 Minuten im Hintergrund, nie im Anruf',
      typed: 'Getippter Text hält den Neustart auf',
    },
  },
  timeoutMs: 5_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      if (SILENT_RESTART_HIDDEN_MS !== 10 * 60 * 1000) throw new Error(`Hintergrundzeit ${SILENT_RESTART_HIDDEN_MS} ms statt 10 Minuten`);
      const base = { hiddenMs: SILENT_RESTART_HIDDEN_MS, ready: true, busy: false, typed: false };
      if (!silentRestartDue(base)) throw new Error('nach 10 Minuten mit bereiter Version kein Neustart');
      if (silentRestartDue({ ...base, hiddenMs: SILENT_RESTART_HIDDEN_MS - 1000 })) throw new Error('Neustart vor 10 Minuten');
      if (silentRestartDue({ ...base, ready: false })) throw new Error('Neustart ohne bereite Version');
      if (silentRestartDue({ ...base, busy: true })) throw new Error('Neustart während eines Anrufs');
      if (silentRestartDue({ ...base, hiddenMs: null })) throw new Error('Neustart ohne Zeit im Hintergrund');
    });
    await ctx.step('typed', async () => {
      const doc = document.implementation.createHTMLDocument('probe');
      const area = doc.createElement('textarea');
      doc.body.appendChild(area);
      if (pageHoldsTypedText(doc)) throw new Error('leeres Feld zählt als getippter Text');
      area.value = 'halb geschrieben';
      if (!pageHoldsTypedText(doc)) throw new Error('getippter Text hält den Neustart nicht auf');
      if (silentRestartDue({ hiddenMs: SILENT_RESTART_HIDDEN_MS, ready: true, busy: false, typed: pageHoldsTypedText(doc) })) {
        throw new Error('Neustart trotz getipptem Text');
      }
    });
  },
});
