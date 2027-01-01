import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { newNonce } from '@/app/lib/testmode/peer';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { RunningCallCard } from '@/app/components/GroupCallLiveCard';
import { askGuestCall, forgetGuestCall, guestCallReturn, keptGuestCall, noteGuestCall } from '@/app/lib/guest-call-return';

/**
 * 5530hp (card 6.25 „The way back"): a guest whose app started anew finds back
 * into a house call that still runs.
 *  - `no-seat`: a made-up house call is kept as after a start of the app and
 *    asked for: no address of a house server came with it, so the answer is „over",
 *    nothing is shown, and forgetting it leaves nothing on the device.
 *  - `card`: the real card — two named buttons in a video call, one in a voice
 *    call; over: the buttons are off and carry the sentence that says so.
 * Nothing is joined. A device that keeps a real guest call skips `no-seat`.
 */
export default scenarioOf({
  id: 'calls.guest-return',
  texts: {
    title: 'Als Gast nach einem Neustart zurück in den Haus-Anruf',
    steps: {
      'no-seat': 'Ohne Platz im Anruf: nichts zu sehen, nichts bleibt gespeichert',
      card: 'Karte: Video zwei Knöpfe, Sprache einer, nach dem Ende aus und mit Grund',
    },
  },
  timeoutMs: 40_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    await ctx.step('no-seat', async () => {
      if (keptGuestCall()) return; // a real one: hands off
      const call = { callId: `pruef-gast-${newNonce()}`, houseName: 'Prüfhaus', inviter: 'pruef-einlader', callType: 'video' as const, me: identity.deviceId };
      try {
        noteGuestCall(call);
        const kept = keptGuestCall();
        if (kept?.callId !== call.callId || kept.inviter !== call.inviter || kept.callType !== 'video') throw new Error('der Anruf wurde nicht so gespeichert, wie er war');
        let said = await askGuestCall(kept);
        for (let i = 0; said === 'unknown' && i < 5; i++) { await new Promise((r) => setTimeout(r, 2_000)); said = await askGuestCall(kept); }
        if (said !== 'over') throw new Error(`ohne Platz im Anruf lautete die Antwort „${said}“`);
        if (guestCallReturn()?.call.callId === call.callId) throw new Error('ein Anruf ohne Platz steht als Karte da');
      } finally {
        if (keptGuestCall()?.callId === call.callId) forgetGuestCall();
      }
      if (keptGuestCall()) throw new Error('nach dem Ende blieb der Anruf gespeichert');
    });
    await ctx.step('card', async () => {
      const probe = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      try {
        const buttons = (video: boolean, over: boolean) => {
          flushSync(() => probe.root.render(createElement(RunningCallCard, {
            video, off: over, onJoin: () => { /* nothing joins */ },
            description: i18n.t('groupCall.live.asGuest', { house: 'Prüfhaus' }),
            reason: over ? i18n.t('groupCall.live.over') : null,
          })));
          if (!probe.host.textContent?.includes('Prüfhaus')) throw new Error('die Karte nennt das Haus nicht');
          return [...probe.host.querySelectorAll('button')];
        };
        const name = (b: HTMLButtonElement) => b.getAttribute('aria-label') ?? b.textContent?.trim();
        const video = buttons(true, false).map(name).join('|');
        if (video !== `${i18n.t('groupCall.live.joinVideo')}|${i18n.t('groupCall.live.joinAudio')}`) throw new Error(`Knöpfe im Videoanruf: ${video}`);
        const voice = buttons(false, false).map(name).join('|');
        if (voice !== i18n.t('groupCall.live.join')) throw new Error(`Knöpfe im Sprachanruf: ${voice}`);
        for (const b of buttons(true, true)) {
          const why = document.getElementById(b.getAttribute('aria-describedby') ?? '')?.textContent;
          if (!b.disabled || why !== i18n.t('groupCall.live.over')) throw new Error(`nach dem Ende: ${name(b)} aus=${b.disabled}, Grund „${why}“`);
        }
      } finally { probe.done(); }
    });
  },
});
