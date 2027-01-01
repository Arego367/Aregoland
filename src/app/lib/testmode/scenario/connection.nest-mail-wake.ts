import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { isWebPushSupported } from '@/app/lib/web-push';
import { isNativeShell } from '@/app/lib/native/bridge';
import { signData } from '@/app/auth/crypto';
import { getSigningKey, loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { getOwnNestCard, sameDeviceId } from '@/app/lib/nest/nest-card';
import { nestMailAnswerKind, nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { getNestMailProbeLine, holdNestMailProbe, NEST_MAIL_PROBE_TAG } from '@/app/lib/nest/nest-mail-sink';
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
 * `silent` (7434): a second probe stands for a child's family round — nothing
 * to read. The wake that follows (the Nest waits a minute between two) must be
 * the silent one; as „message" it told people of messages that did not exist.
 */
export default scenarioOf({
  id: 'connection.nest-mail-wake',
  texts: {
    title: 'Mein Nest weckt mich bei neuer Post',
    steps: {
      kept: 'Nest behält die Post',
      woken: 'Weckruf kommt binnen 60 s, die Seite fragt ihr Nest',
      silent: 'Post ohne Nachricht weckt still, nicht als neue Nachricht',
    },
  },
  timeoutMs: 260_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const card = getOwnNestCard();
    const line = getNestMailProbeLine();
    const notHere = !card?.jwk ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : !line ? 'no P2P manager running' : null;
    if (notHere || !card?.jwk || !line) {
      for (const s of ['kept', 'woken', 'silent']) ctx.skip(s, notHere ?? 'not here');
      return;
    }
    const nestId = card.nestId;
    const nestKey = card.jwk;
    const leaving = await ownNestLeavingReason(nestId);
    if (leaving) {
      for (const s of ['kept', 'woken', 'silent']) ctx.skip(s, leaving);
      return;
    }
    /** One probe mail from me as a contact: `wakeTag` = the kind of packet it stands for. */
    const probe = async (payload: string) => {
      const pid = `tl-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const inner = JSON.stringify({ tag: NEST_MAIL_PROBE_TAG, payload });
      const proof = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(inner))), (b) => b.toString(16).padStart(2, '0')).join('');
      const sig = await signData(getSigningKey(me), nestMailSignedData(nestId, me.deviceId, pid, proof));
      const body = new TextEncoder().encode(JSON.stringify({ inner, sig, to: me.deviceId, kind: NEST_MAIL_PROBE_TAG, at: new Date().toISOString(), hold: 1 }));
      const bytes = new Uint8Array(await (await encryptForRecipient(nestId, nestKey, body.slice().buffer)).arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const { kty, crv, x, y } = me.publicKeyJwk;
      return { pid, frame: { type: 'nest_mail', v: 1, id: pid, from: me.deviceId, jwk: { kty, crv, x, y }, sealed: btoa(bin) } };
    };
    /** The own Nest's version as numbers, or null when it does not say. */
    const nestVersion = async (): Promise<{ text: string; n: number } | null> => {
      const t = getNestByteTransport();
      const ep = t.getEndpoints().find((e) => !e.guest && !!e.deviceId && sameDeviceId(e.deviceId, nestId));
      const st = ep ? await t.fetchNestSettingsState(ep.url, { force: true }) : null;
      const text = st?.kind === 'ok' ? st.settings.version ?? '' : '';
      const [maj, min] = text.split('.').map((v) => Number.parseInt(v, 10));
      return Number.isFinite(maj) && Number.isFinite(min) ? { text, n: maj * 1000 + min } : null;
    };
    const { pid, frame } = await probe('wake');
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
        for (const s of ['woken', 'silent']) ctx.skip(s, 'this device has no push path (no shell, no web push subscription)');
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
        const v = await nestVersion();
        if (v && v.n < 1090) {
          for (const s of ['woken', 'silent']) ctx.skip(s, `own Nest ${v.text} is older than 1.90: it wakes nobody on new mail`);
          return;
        }
      }
      await ctx.step('woken', async () => {
        if (!woke) throw new Error('mein Nest weckte dieses Gerät nicht innerhalb von 60 s, nachdem es die Post behielt');
        if (!took) throw new Error('der Weckruf kam, aber die Seite fragte ihr Nest nicht nach der Post');
      });
      const v = await nestVersion();
      if (!v || v.n < 1107) {
        ctx.skip('silent', v ? `own Nest ${v.text} is older than 1.107: every mail wakes as a message` : 'the own Nest does not tell its version');
        return;
      }
      // The probe stays on the Nest until its wake came: a mail taken before wakes nobody any more.
      holdNestMailProbe(true);
      const second = await probe(JSON.stringify({ wakeTag: 'family_round' }));
      let taken = false;
      const sentAt = Date.now();
      const stopSecond = await line(nestId, second.frame, (msg) => {
        if (msg.id === second.pid && nestMailAnswerKind(msg) === 'ack') taken = true;
      });
      try {
        let kind = '';
        const end = sentAt + 100_000;
        while (!kind && !taken && Date.now() < end && !ctx.signal.aborted) {
          const m = lastWakeDelivery();
          if (m && m.at >= sentAt && (m.kind === 'revoke' || m.kind === 'message')) kind = m.kind;
          await new Promise((r) => setTimeout(r, 500));
        }
        if (!kind && taken) {
          ctx.skip('silent', 'another device of this account took the probe before its wake was due');
          return;
        }
        await ctx.step('silent', async () => {
          if (!kind) throw new Error('mein Nest weckte dieses Gerät nicht innerhalb von 100 s für die zweite Post');
          if (kind === 'message') throw new Error('Post ohne Nachricht weckte dieses Gerät als neue Nachricht');
        });
      } finally {
        stopSecond();
      }
    } finally {
      holdNestMailProbe(false);
      stop();
    }
  },
});
