import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { diagHostLabel, getProbeText, isProbeEnabled, logDiag, maskDiagPath, probeCount, probeMark, setProbeEnabled, shortId } from '@/app/lib/diagnostics';
import { isDiagnosticsAutoSendOn, setDiagnosticsAutoSend } from '@/app/lib/diagnostics-auto-send';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 3722f (card 2.3.6): the diagnostics as this device's core answers them —
 * a probe's switch round-trips and is put back, a line lands in the
 * recording and stands in its shareable text, what a line may carry is
 * masked (a code in a path, a long id, a foreign host), and the
 * „Automatisch senden" switch round-trips; the text's clock stands in UTC
 * (6398). Nothing is sent: the daily send
 * itself is the smoke's (diagnostics-auto-send). The one line it leaves is
 * marked `testlauf` in the `connection` probe.
 */
export default scenarioOf({
  id: 'connection.diagnostics',
  texts: {
    title: 'Diagnose zeichnet auf und schützt Kennungen',
    steps: {
      switch: 'Schalter einer Sonde umlegen und zurückstellen',
      line: 'Eine Zeile landet im Mitschnitt',
      text: 'Die Zeile steht im teilbaren Text',
      mask: 'Codes, lange Kennungen und fremde Hosts verdeckt',
      auto: '„Automatisch senden“ umlegen und zurückstellen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const probe = 'connection';
    await ctx.step('switch', async () => {
      const before = isProbeEnabled(probe);
      try {
        setProbeEnabled(probe, !before);
        if (isProbeEnabled(probe) !== !before) throw new Error(`switched to ${!before}, the core reads ${isProbeEnabled(probe)}`);
      } finally {
        setProbeEnabled(probe, before);
      }
      if (isProbeEnabled(probe) !== before) throw new Error('the switch did not come back as it was');
    });
    const since = probeMark();
    const nonce = newNonce();
    await ctx.step('line', async () => {
      const before = isProbeEnabled(probe);
      try {
        if (!before) setProbeEnabled(probe, true);
        logDiag(probe, 'testlauf', `nonce=${nonce}`);
      } finally {
        if (!before) setProbeEnabled(probe, false);
      }
      const n = probeCount(probe, since);
      if (n < 1) throw new Error('the line did not land in the recording');
    });
    await ctx.step('text', async () => {
      const text = getProbeText(probe, 'Testlauf', since);
      if (!text.includes(nonce)) throw new Error('the shareable text does not carry the line');
      if (!text.includes('testlauf')) throw new Error('the shareable text lost the event name');
    });
    // 6398: the text may leave the device — its clock stands in UTC, so the
    // „Erstellt" clock equals the time of its ISO instant on every device,
    // whatever zone the device runs in (privacy §5: the zone stays here).
    await ctx.step('utc', async () => {
      const text = getProbeText(probe, 'Testlauf', since);
      const made = /^Erstellt: (\d\d:\d\d:\d\d\.\d{3})  \(\d{4}-\d\d-\d\dT(\d\d:\d\d:\d\d\.\d{3})Z\)$/m.exec(text);
      if (!made) throw new Error('the shareable text has no „Erstellt" line with clock and instant');
      if (made[1] !== made[2]) throw new Error(`the shareable text shows the device's zone: clock ${made[1]}, UTC ${made[2]} (offset ${new Date().getTimezoneOffset()} min)`);
    });
    await ctx.step('mask', async () => {
      const path = maskDiagPath('/code/K7M2XQ');
      if (path.includes('K7M2XQ')) throw new Error(`a short code stays in the path: ${path}`);
      const id = shortId('AC-0123456789ABCDEFGH');
      if (id.includes('ABCDEFGH')) throw new Error(`a long id stays whole: ${id}`);
      const foreign = diagHostLabel(new URL('https://my-bucket.example.org/x'), 'aregoland.eu');
      if (foreign.own || foreign.host.includes('my-bucket')) throw new Error(`a foreign host stands as ${foreign.host}`);
    });
    await ctx.step('auto', async () => {
      const before = isDiagnosticsAutoSendOn();
      try {
        setDiagnosticsAutoSend(!before);
        if (isDiagnosticsAutoSendOn() === before) throw new Error(`switched to ${!before}, the core reads ${before}`);
      } finally {
        setDiagnosticsAutoSend(before);
      }
      if (isDiagnosticsAutoSendOn() !== before) throw new Error('„Automatisch senden" did not come back as it was');
    });
  },
});
