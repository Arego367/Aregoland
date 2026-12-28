import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { callAudioControl, legacyCallAudioRoutes, videoCallWantsSpeaker } from '@/app/lib/call-audio-route';
import { servingPartnerCall } from '@/app/lib/testmode/partner-half';
import { readCallAudioRoutes, nativeSetCallAudioMode, hasTauriAndroidShell } from '@/app/lib/native/bridge';

export default scenarioOf({
  id: 'calls.audio-route',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const kind = (raw: unknown) => callAudioControl(readCallAudioRoutes(raw)).kind;
      if (kind(null) !== 'none') throw new Error('ohne Hülle stand ein Knopf');
      if (kind({ active: true, current: 'speaker', routes: [{ id: 'speaker' }] }) !== 'none') throw new Error('ein Knopf für nur einen Weg');
      const pair = callAudioControl(readCallAudioRoutes({ active: true, current: 'earpiece', routes: [{ id: 'earpiece' }, { id: 'speaker' }] }));
      if (pair.kind !== 'toggle' || pair.to !== 'speaker') throw new Error(`Hörer + Lautsprecher: ${JSON.stringify(pair)}`);
      const back = callAudioControl(legacyCallAudioRoutes('speaker'));
      if (back.kind !== 'toggle' || back.to !== 'earpiece') throw new Error(`alte Hülle: ${JSON.stringify(back)}`);
      if (kind({ active: true, current: 'bluetooth', routes: [{ id: 'bluetooth', name: 'X' }, { id: 'earpiece' }, { id: 'speaker' }] }) !== 'menu') throw new Error('mit Kopfhörer kein Menü');
      const read = readCallAudioRoutes({ active: true, current: 'radio', routes: [{ id: 'radio' }, { id: 'speaker' }, { id: 'speaker' }] });
      if (!read || read.current !== null || read.routes.length !== 1) throw new Error(`fremde Wege gelesen: ${JSON.stringify(read)}`);
      // 4893: a video call goes to the loudspeaker only where the earpiece would play.
      const ear = readCallAudioRoutes({ active: true, current: 'earpiece', routes: [{ id: 'earpiece' }, { id: 'speaker' }] });
      const headset = readCallAudioRoutes({ active: true, current: 'bluetooth', routes: [{ id: 'bluetooth' }, { id: 'earpiece' }, { id: 'speaker' }] });
      if (!videoCallWantsSpeaker(ear, true, false)) throw new Error('Videoanruf blieb auf dem Hörer');
      if (videoCallWantsSpeaker(ear, false, false)) throw new Error('Sprachanruf ging von selbst auf Lautsprecher');
      if (videoCallWantsSpeaker(headset, true, false)) throw new Error('Videoanruf nahm dem Kopfhörer den Ton');
      if (videoCallWantsSpeaker(ear, true, true)) throw new Error('Videoanruf überging die eigene Wahl (Hörer)');
    });
    if (!hasTauriAndroidShell()) return;
    if (servingPartnerCall()) return; // a call runs here — its route is not ours to move
    const first = await ctx.step('route', async () => {
      const s = await nativeSetCallAudioMode(true);
      if (!s) return null; // shell before 4470
      if (!s.active || !s.current) throw new Error(`keine Route gesetzt: ${JSON.stringify(s)}`);
      if (!s.routes.some((r) => r.id === 'speaker')) throw new Error('kein Lautsprecher gemeldet');
      if (s.current === 'speaker' && s.routes.length > 1) throw new Error(`von selbst auf Lautsprecher (da: ${s.routes.map((r) => r.id).join(',')})`);
      return s;
    });
    try {
      if (!first) return;
      await ctx.step('pick', async () => {
        const s = await nativeSetCallAudioMode(true, 'speaker');
        if (s?.current !== 'speaker') throw new Error(`Lautsprecher gewählt, gesetzt: ${s?.current ?? 'nichts'}`);
        const again = await nativeSetCallAudioMode(true);
        if (again?.current !== 'speaker') throw new Error(`die Wahl hielt nicht: ${again?.current ?? 'nichts'}`);
      });
    } finally {
      const end = await nativeSetCallAudioMode(false);
      if (first) await ctx.step('release', async () => {
        if (end?.active !== false || end.routes.length !== 0) throw new Error(`Route nicht freigegeben: ${JSON.stringify(end)}`);
      });
    }
  },
});
