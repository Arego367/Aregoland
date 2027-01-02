import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { callDiagnosticsTrail, isCallDiagnosticsEnabled } from '@/app/lib/call-diagnostics';
import { readTrailText } from '@/app/lib/testmode/test-text';
import { GROUP_ALONE_MS, GROUP_CALL_RELEASED, groupJoinedNonce, groupMediaCheck, groupMediaNonce, groupPictureNonce, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { groupPictureCheck, showDrawnPicture } from '@/app/lib/testmode/group-picture-check';
import { WAKEUP_SENT_EVENT } from '@/app/lib/signal/push-wakeup';
import { CHAT_EVENTS, hasReceipt, historyWith, partnerContact, waitFor } from '@/app/lib/testmode/peer';
import { withCallTrail, announceCall, ringsTaken, pause } from '@/app/lib/testmode/scenario-shared';

/**
 * 5021 (card 4.134): a group call taken — the same group call a group's call
 * button starts (`startGroupCall`: ring over the pair line, the call push
 * marked `group`, the mesh room), to the partner device. The two test devices
 * are contacts, so the ring needs no group of its own (a co-member who is no
 * contact rings only for a real group, 3509g). The partner takes it on its
 * banner (partner-half.ts `serveGroupCall`); both must see each other in the
 * call, then this side hangs up and the partner says whether its call ended
 * and let go of the shell's ongoing-call service („Anruf läuft").
 */
const GROUP_CALL_SEEN_MS = 60_000;

/** 5021d: how long both sides may take, after seeing each other, until audio flows both ways. */
const GROUP_CALL_MEDIA_MS = 30_000;

/** 5382: how long the path step waits for this end's direct-way look to end (the restart's 8 s answer time and room). */
const GROUP_CALL_PATH_MS = 12_000;

/** 7300: how long both sides may take until each judged the other's picture. */
const GROUP_CALL_PICTURE_MS = 45_000;

/** 5021: the line stands this long before the caller hangs up. */
const GROUP_CALL_TALK_MS = 10_000;

/** 5021: the partner's report: its alone time, its tick and the way back. */
const GROUP_CALL_REPORT_MS = GROUP_ALONE_MS + 45_000;

export default scenarioOf({
  id: 'calls.group-accept',
  texts: {
    title: 'Gruppen-Anruf – Partner nimmt an',
    steps: {
      partner: 'Partner wählen',
      announce: 'Anruf ankündigen',
      call: 'Gruppen-Anruf starten',
      rung: 'Anruf-Push vom Server angenommen',
      joined: 'Beide sehen sich im Anruf',
      media: 'Ton kommt in beide Richtungen an',
      path: 'Leitung startet über den Relay, Direktweg-Suche endet, Leitung steht weiter',
      picture: 'Bild kommt in beide Richtungen heil an',
      hangup: 'Auflegen',
      released: 'Beim Partner endet der Anruf, „Anruf läuft" verschwindet',
    },
  },
  // 3594: the announce wait, then ring, line, talk, hang-up and the partner's report.
  timeoutMs: 600_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const { calls, groupCall } = getTestBridge();
    if (!groupCall) throw new Error('die App bietet keinen Gruppen-Anruf an');
    try {
      const nonce = await ctx.step('announce', () => announceCall(ctx.signal, p, calls, 'calls.group-accept'));
      setOwnCall('calling', p.deviceId);
      const shown: { hide?: () => void } = {};
      const since = Date.now();
      const rings: string[] = [];
      const onWakeSent = (e: Event) => {
        const d = (e as CustomEvent<{ kind?: string; result?: string }>).detail;
        if (d?.kind === 'call' && d.result) rings.push(d.result);
      };
      window.addEventListener(WAKEUP_SENT_EVENT, onWakeSent);
      try {
        await ctx.step('call', async () => {
          calls.leave();
          const refused = groupCall.start([p.deviceId], 'audio');
          // 5066: what ran here then — the refusal alone („Es läuft schon ein Anruf") does not say.
          if (refused) throw new Error(`der Gruppen-Anruf ging nicht los: ${refused} (hier: ${groupCall.now()?.state ?? 'kein Gruppen-Anruf'}${calls.inCall() ? ', Anruf läuft' : ''}${servingPartnerCall() ? ', Partner-Anruf in Arbeit' : ''})`);
        });
        await ctx.step('rung', async () => {
          await waitFor(() => rings.length > 0, [WAKEUP_SENT_EVENT], 20_000, ctx.signal, 'kein Anruf-Push an den Server gegangen');
          await ringsTaken(rings);
        });
        // Both sides: the partner in this call, and its receipt that it sees this device in its own.
        await ctx.step('joined', () => withCallTrail(since,
          waitFor(
            () => (groupCall.now()?.participants.includes(p.deviceId) ?? false) && hasReceipt(p.deviceId, groupJoinedNonce(nonce)),
            CHAT_EVENTS,
            GROUP_CALL_SEEN_MS,
            ctx.signal,
            groupCall.now()?.participants.includes(p.deviceId)
              ? `${p.role} steht im Anruf, meldet aber dieses Gerät nicht`
              : `${p.role} kam nicht in den Gruppen-Anruf (${groupCall.now()?.state ?? 'kein Anruf mehr'})`,
          ), p.deviceId, ctx.signal));
        // 5021d: seeing each other is not hearing each other (5019: all in the call, nobody heard anybody).
        // This side reads the partner's line, track and rising audio bytes; the partner's receipt says the same of this device.
        await ctx.step('media', () => withCallTrail(since, (async () => {
          const until = Date.now() + GROUP_CALL_MEDIA_MS;
          let mine: { ok: boolean; text: string; sending?: string } = { ok: false, text: 'nicht geprüft' };
          for (;;) {
            if (!mine.ok) mine = await groupMediaCheck(groupCall, p.deviceId);
            const theirs = hasReceipt(p.deviceId, groupMediaNonce(nonce));
            if (mine.ok && theirs) return;
            if (ctx.signal.aborted) throw new Error('abgebrochen');
            if (Date.now() > until) {
              // 5519: freund heard grosseltern, grosseltern heard nothing from freund — a fresh read says whether this side sent to it then.
              const now = theirs || !mine.ok ? mine : await groupMediaCheck(groupCall, p.deviceId);
              throw new Error([
                mine.ok ? null : `hier kein Ton von ${p.role}: ${mine.text}`,
                theirs ? null : `${p.role} meldet keinen Ton von hier${mine.ok && now.sending ? ` (hier ${now.sending})` : ''}`,
              ].filter(Boolean).join('; ') + ` (${Math.round(GROUP_CALL_MEDIA_MS / 1000)} s gewartet)`);
            }
            await pause(1_000, ctx.signal);
          }
        })(), p.deviceId, ctx.signal));
        // 5382 (card 4.137): the line to the partner was built on the way the
        // device's start chose (relay-only with relay credentials, 5286), and —
        // when this end made the line's first offer — its direct-way look ended
        // within the restart's answer time; the line still stands after it.
        // Without the recording there is nothing to read — skipped, not passed.
        if (!isCallDiagnosticsEnabled()) ctx.skip('path', 'Anruf-Diagnose aus');
        else await ctx.step('path', () => withCallTrail(since, (async () => {
          const line = `an=${p.deviceId.slice(0, 12)}…`;
          const entries = () => callDiagnosticsTrail(since).split(' › ').filter((e) => e.includes(line));
          const started = entries().find((e) => e.startsWith('Haus-Anruf Leitungsweg beim Start'));
          if (!started) throw new Error(`kein „Leitungsweg beim Start" für die Leitung zu ${p.role} aufgezeichnet`);
          // Another start (the setting off, no relay credentials) builds it with all types — nothing to look for.
          if (started.includes('über den Relay')) {
            const until = Date.now() + GROUP_CALL_PATH_MS;
            for (;;) {
              const now = entries();
              const looked = now.some((e) => e.startsWith('Haus-Anruf Direktweg wird gesucht'));
              const done = now.some((e) => e.startsWith('Haus-Anruf Leitungsweg nach Direktweg-Suche') || e.startsWith('Haus-Anruf Direktweg-Antwort kam nicht'));
              // Not looked here: the other end made the first offer and looks itself.
              if (!looked || done) break;
              if (Date.now() > until) throw new Error(`Direktweg-Suche zu ${p.role} ohne Ergebnis (${Math.round(GROUP_CALL_PATH_MS / 1000)} s gewartet)`);
              if (ctx.signal.aborted) throw new Error('abgebrochen');
              await pause(1_000, ctx.signal);
            }
          }
          if (!groupCall.now()?.participants.includes(p.deviceId)) throw new Error(`${p.role} fiel nach der Direktweg-Suche aus dem Anruf`);
        })(), p.deviceId, ctx.signal));
        // 7300: both cameras on (drawn pictures), each side judges the other's picture.
        await ctx.step('picture', () => withCallTrail(since, (async () => {
          const hide = await showDrawnPicture(groupCall);
          if (!hide) throw new Error('die Kamera ging im Gruppen-Anruf nicht an');
          shown.hide = hide;
          const until = Date.now() + GROUP_CALL_PICTURE_MS;
          for (;;) {
            const mine = await groupPictureCheck(groupCall, p.deviceId);
            if (mine.ok === false) throw new Error(`von ${p.role}: ${mine.text}`);
            const theirs = hasReceipt(p.deviceId, groupPictureNonce(nonce));
            if (mine.ok && theirs) return;
            if (ctx.signal.aborted) throw new Error('abgebrochen');
            if (Date.now() > until) {
              throw new Error([
                mine.ok ? null : `hier kein Bild von ${p.role}: ${mine.text}`,
                theirs ? null : `${p.role} meldet kein heiles Bild von hier`,
              ].filter(Boolean).join('; ') + ` (${Math.round(GROUP_CALL_PICTURE_MS / 1000)} s gewartet)`);
            }
            await pause(1_000, ctx.signal);
          }
        })(), p.deviceId, ctx.signal));
        // 5382: the trail says how the partner left (its line's last state here, its own words there).
        await ctx.step('hangup', () => withCallTrail(since, (async () => {
          await pause(GROUP_CALL_TALK_MS, ctx.signal);
          if (!groupCall.now()?.participants.includes(p.deviceId)) throw new Error(`${p.role} fiel vor dem Auflegen aus dem Anruf`);
          groupCall.leave();
          await waitFor(() => groupCall.now() === null, [], 10_000, ctx.signal, 'der eigene Gruppen-Anruf endete nicht');
        })(), p.deviceId, ctx.signal));
        // 5518: no report is a red that says nothing — the partner's own trail says whether its call ended and the report left.
        await ctx.step('released', async () => {
          const report = () => {
            for (const m of historyWith(p.deviceId)) {
              if (m.sender !== 'them') continue;
              const t = readTrailText(m.text.trim(), nonce);
              if (t !== null) return t;
            }
            return null;
          };
          await withCallTrail(since, waitFor(() => report() !== null, CHAT_EVENTS, GROUP_CALL_REPORT_MS, ctx.signal, `${p.role} meldete das Ende seines Anrufs nicht`), p.deviceId, ctx.signal);
          const said = report() ?? '';
          if (!said.startsWith(`${GROUP_CALL_RELEASED};`)) throw new Error(`${p.role}: ${said}`);
          return said;
        });
      } finally {
        window.removeEventListener(WAKEUP_SENT_EVENT, onWakeSent);
        groupCall.leave();
        shown.hide?.();
        try { calls.hangup(); } catch { /* nothing runs */ }
      }
    } finally {
      setOwnCall(null);
    }
  },
});
