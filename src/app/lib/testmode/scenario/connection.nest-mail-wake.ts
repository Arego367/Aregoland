import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { isWebPushSupported } from '@/app/lib/web-push';
import { isNativeShell } from '@/app/lib/native/bridge';
import { signData } from '@/app/auth/crypto';
import { getSigningKey, loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { getOwnNestCard, sameDeviceId } from '@/app/lib/nest/nest-card';
import { nestMailAnswerKind, nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { getNestMailProbeLine, NEST_MAIL_PROBE_TAG } from '@/app/lib/nest/nest-mail-sink';
import { whenCards } from '@/app/lib/core/app-core';
import { lastNestWakeTake, lastWakeDelivery } from '@/app/lib/wake-marks';
import { ownNestLeavingReason } from '@/app/lib/testmode/scenario-shared';

/**
 * 6291 (card 10 10.62 „The Nest wakes its owner's devices on new mail", card 4
 * 4.132): my own Nest wakes my devices when it keeps new mail. This device
 * plays the contact and sends its own Nest one probe mail (tag
 * NEST_MAIL_PROBE_TAG — the pickup files it as taken, no chat sees it).
 * `kept`: the Nest answers for exactly this mail (held or receipt). `woken`:
 * within 60 s a `message` wake-up reaches this page through the push path
 * (FCM, APNs or web push — the Nest's `nestmail` wake, which the server
 * pushes as a plain message wake-up) and the page asks its Nest for mail
 * (`takeNestMailOnWake`). A Nest before 1.90 wakes nobody: skipped with that
 * reason; so is a device without a push path (the PC app, a browser without
 * push permission). The ended app is the tester's check (P317).
 */
export default scenarioOf({
  id: 'connection.nest-mail-wake',
  texts: {
    title: 'Mein Nest weckt mich bei neuer Post',
    steps: {
      kept: 'Nest behält die Post',
      woken: 'Weckruf kommt binnen 60 s, die Seite fragt ihr Nest',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const card = getOwnNestCard();
    const line = getNestMailProbeLine();
    const notHere = !card?.jwk ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : !line ? 'no P2P manager running' : null;
    if (notHere || !card?.jwk || !line) {
      for (const s of ['kept', 'woken']) ctx.skip(s, notHere ?? 'not here');
      return;
    }
    const nestId = card.nestId;
    const leaving = await ownNestLeavingReason(nestId);
    if (leaving) {
      for (const s of ['kept', 'woken']) ctx.skip(s, leaving);
      return;
    }
    const pid = `tl-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    const inner = JSON.stringify({ tag: NEST_MAIL_PROBE_TAG, payload: 'wake' });
    const proof = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inner))), (b) => b.toString(16).padStart(2, '0')).join('');
    const sig = await signData(getSigningKey(me), nestMailSignedData(nestId, me.deviceId, pid, proof));
    const body = new TextEncoder().encode(JSON.stringify({ inner, sig, to: me.deviceId, kind: NEST_MAIL_PROBE_TAG, at: new Date().toISOString(), hold: 1 }));
    const bytes = new Uint8Array(await (await encryptForRecipient(nestId, card.jwk, body.slice().buffer)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const { kty, crv, x, y } = me.publicKeyJwk;
    const frame = { type: 'nest_mail', v: 1, id: pid, from: me.deviceId, jwk: { kty, crv, x, y }, sealed: btoa(bin) };
    let answered = '';
    const since = Date.now();
    const stop = await line(nestId, frame, (msg) => {
      const kind = nestMailAnswerKind(msg);
      if (kind && msg.id === pid && !answered) answered = kind;
    });
    try {
      await ctx.step('kept', async () => {
        const until = Date.now() + 30_000;
        while (!answered && Date.now() < until && !ctx.signal.aborted) await new Promise((r) => setTimeout(r, 250));
        if (!answered) throw new Error('mein Nest antwortete in 30 s nicht auf die Post');
        if (answered === 'undeliverable') throw new Error('mein Nest nannte die neue Post sofort unzustellbar');
      });
      // A device that cannot be pushed is not woken by anybody — the Nest's wake has no other way.
      let pushPath = isNativeShell();
      if (!pushPath && isWebPushSupported() && Notification.permission === 'granted') {
        const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
        pushPath = !!(await reg?.pushManager.getSubscription().catch(() => null));
      }
      if (!pushPath) {
        ctx.skip('woken', 'this device has no push path (no shell, no web push subscription)');
        return;
      }
      let woke = false;
      let took = false;
      const until = Date.now() + 60_000;
      while (!(woke && took) && Date.now() < until && !ctx.signal.aborted) {
        const m = lastWakeDelivery();
        woke = !!m && m.kind === 'message' && m.at >= since;
        const n = lastNestWakeTake();
        took = !!n && n.at >= since;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!woke) {
        // A Nest before 1.90 keeps the mail and wakes nobody — read its version before calling it red.
        const t = getNestByteTransport();
        const ep = t.getEndpoints().find((e) => !e.guest && !!e.deviceId && sameDeviceId(e.deviceId, nestId));
        const st = ep ? await t.fetchNestSettingsState(ep.url, { force: true }) : null;
        const version = st?.kind === 'ok' ? st.settings.version ?? null : null;
        const [maj, min] = String(version ?? '').split('.').map((n) => Number.parseInt(n, 10));
        if (version && (maj < 1 || (maj === 1 && min < 90))) {
          ctx.skip('woken', `own Nest ${version} is older than 1.90: it wakes nobody on new mail`);
          return;
        }
      }
      await ctx.step('woken', async () => {
        if (!woke) throw new Error('mein Nest weckte dieses Gerät nicht innerhalb von 60 s, nachdem es die Post behielt');
        if (!took) throw new Error('der Weckruf kam, aber die Seite fragte ihr Nest nicht nach der Post');
      });
    } finally {
      stop();
    }
  },
});
