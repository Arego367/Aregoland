import { encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveDeviceIdFromJwk, signData, verifyData } from '@/app/auth/crypto';
import { getSigningKey, loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { getOwnNestCard, sameDeviceId } from '@/app/lib/nest/nest-card';
import { nestMailAnswerKind, nestMailAnswerSignedData, nestMailAskFrame, nestMailSignedData } from '@/app/lib/nest/nest-mail-send';
import { getNestMailProbeLine, holdNestMailProbe, NEST_MAIL_PROBE_TAG } from '@/app/lib/nest/nest-mail-sink';
import { takeNestMailOnWake } from '@/app/lib/nest/nest-sync-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { ownNestLeavingReason } from '@/app/lib/testmode/scenario-shared';

/**
 * 5975 C6 (card 10 10.62 „Option C", card 0 0.80): my own Nest holds a mail
 * until one of my devices takes it. This device plays the contact and sends
 * its own Nest one probe mail marked `hold` (tag NEST_MAIL_PROBE_TAG — the
 * pickup files it as taken, no chat sees it), sealed and signed as the Nest
 * route does. `held`: the Nest answers `nest_mail_held`, signed by the Nest
 * for exactly this id and this device — not the receipt (a Nest before 1.69
 * answers the receipt at once: red). `ask`: the light question with the
 * packet's hash gets `held` again, no bytes sent twice. `taken`: this device
 * takes its Nest mail now (the wake path) and the late signed `nest_mail_ack`
 * comes for that id. `undeliverable`: a second probe asks for a 15 s hold
 * (only a probe may, Nest 1.78); untaken, the Nest deletes it and answers
 * `nest_mail_undeliverable`, signed — an older Nest answers `held` again and
 * the step is skipped with that reason. Only my own Nest sees the probes.
 */
export default scenarioOf({
  id: 'connection.nest-mail-held',
  texts: {
    title: 'Mein Nest hält Post, bis ein Gerät sie abholt',
    steps: {
      held: 'Nest antwortet „gehalten“ statt sofort zu quittieren',
      ask: 'Nachfrage bekommt wieder „gehalten“',
      taken: 'Nach dem Abholen kommt die späte Quittung',
      undeliverable: 'Nach 7 Tagen ungeholt: „nicht zustellbar“',
    },
  },
  timeoutMs: 240_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const card = getOwnNestCard();
    const line = getNestMailProbeLine();
    const notHere = !card?.jwk ? 'no own Nest entered on this device' : requiresTouchToSign(me) ? 'the identity needs a touch to sign' : !line ? 'no P2P manager running' : null;
    if (notHere || !card?.jwk || !line) {
      for (const s of ['held', 'ask', 'taken', 'undeliverable']) ctx.skip(s, notHere ?? 'not here');
      return;
    }
    const nestId = card.nestId;
    const leaving = await ownNestLeavingReason(nestId);
    if (leaving) {
      for (const s of ['held', 'ask', 'taken', 'undeliverable']) ctx.skip(s, leaving);
      return;
    }
    const hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('');
    const nestJwk = card.jwk;
    /** One probe mail with `hold`, sealed and signed as the Nest route does; `payload` is what the Nest may read of it. */
    const probeMail = async (payload: string) => {
      const pid = `tl-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const pinner = JSON.stringify({ tag: NEST_MAIL_PROBE_TAG, payload });
      const pproof = await hex(pinner);
      const psig = await signData(getSigningKey(me), nestMailSignedData(nestId, me.deviceId, pid, pproof));
      const body = new TextEncoder().encode(JSON.stringify({ inner: pinner, sig: psig, to: me.deviceId, kind: NEST_MAIL_PROBE_TAG, at: new Date().toISOString(), hold: 1 }));
      const bytes = new Uint8Array(await (await encryptForRecipient(nestId, nestJwk, body.slice().buffer)).arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const { kty, crv, x, y } = me.publicKeyJwk;
      return { id: pid, proof: pproof, frame: { type: 'nest_mail', v: 1, id: pid, from: me.deviceId, jwk: { kty, crv, x, y }, sealed: btoa(bin) } };
    };
    const first = await probeMail('held');
    const { id, proof, frame } = first;
    // 5975ci: the bridge's own pickup leaves the probe on the Nest until the step `taken`.
    holdNestMailProbe(true);

    // Every signed answer of my Nest for these ids, in the order it came.
    const answers: Array<{ kind: string; ok: boolean }> = [];
    const late: Array<{ kind: string; ok: boolean }> = [];
    let lateId = '';
    let wake: (() => void) | null = null;
    const check = async (msg: Record<string, unknown>) => {
      const kind = nestMailAnswerKind(msg);
      if (!kind || (msg.id !== id && msg.id !== lateId)) return;
      const aid = msg.id as string;
      const jwk = msg.jwk as JsonWebKey | undefined;
      let ok = false;
      try {
        ok = !!jwk && sameDeviceId(await deriveDeviceIdFromJwk({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }), nestId)
          && await verifyData(jwk, String(msg.sig), nestMailAnswerSignedData(kind, aid, me.deviceId, nestId, String(msg.at)));
      } catch { ok = false; }
      (aid === id ? answers : late).push({ kind, ok });
      wake?.();
    };
    const next = async (count: number, ms: number): Promise<{ kind: string; ok: boolean } | null> => {
      const until = Date.now() + ms;
      while (answers.length < count && Date.now() < until && !ctx.signal.aborted) {
        await new Promise<void>((r) => { wake = r; setTimeout(r, 1_000); });
      }
      return answers[count - 1] ?? null;
    };
    /** The first answer for the second probe of kind `kind` within `ms`. */
    const lateAnswer = async (kind: string, ms: number) => {
      const until = Date.now() + ms;
      const found = () => late.find((a) => a.kind === kind) ?? null;
      while (!found() && Date.now() < until && !ctx.signal.aborted) {
        await new Promise<void>((r) => { wake = r; setTimeout(r, 1_000); });
      }
      return found();
    };
    const stop = await line(nestId, frame, (msg) => { void check(msg); });
    try {
      await ctx.step('held', async () => {
        const a = await next(1, 30_000);
        if (!a) throw new Error('mein Nest antwortete in 30 s nicht');
        if (!a.ok) throw new Error(`die Antwort „${a.kind}" ist nicht von meinem Nest für diese Post unterschrieben`);
        if (a.kind === 'ack') throw new Error('mein Nest quittierte sofort, statt die Post zu halten (Nest älter als 1.69?)');
        if (a.kind !== 'held') throw new Error(`mein Nest antwortete „${a.kind}" statt „held"`);
      });
      await ctx.step('ask', async () => {
        // The Nest answers one ask per sender every 10 s.
        await new Promise((r) => setTimeout(r, 11_000));
        const stopAsk = await line(nestId, nestMailAskFrame(id, me.deviceId, proof), () => {});
        stopAsk();
        const a = await next(2, 30_000);
        if (!a) throw new Error('auf die Nachfrage kam in 30 s keine Antwort');
        if (!a.ok || a.kind !== 'held') throw new Error(`auf die Nachfrage kam „${a.kind}"${a.ok ? '' : ' (nicht unterschrieben)'} statt „held"`);
      });
      await ctx.step('taken', async () => {
        holdNestMailProbe(false);
        takeNestMailOnWake();
        const a = await next(3, 60_000);
        if (!a) throw new Error('nach dem Abholen kam in 60 s keine späte Quittung');
        if (!a.ok || a.kind !== 'ack') throw new Error(`nach dem Abholen kam „${a.kind}"${a.ok ? '' : ' (nicht unterschrieben)'} statt der Quittung`);
      });
      // A second probe asks for a 15 s hold (Nest 1.78, `probeHoldMs`); untaken, the Nest deletes it and answers „undeliverable".
      const short = await probeMail(JSON.stringify({ holdMs: 15_000 }));
      lateId = short.id;
      const stopShort = await line(nestId, short.frame, () => {});
      const heldShort = await lateAnswer('held', 30_000);
      await new Promise((r) => setTimeout(r, 17_000));
      // An ask makes the Nest look at its deadlines (it also does at every new mail).
      const stopAsk2 = await line(nestId, nestMailAskFrame(short.id, me.deviceId, short.proof), () => {});
      stopAsk2();
      const gone = await lateAnswer('undeliverable', 30_000);
      stopShort();
      if (!gone && heldShort && late.filter((a) => a.kind === 'held').length >= 2) {
        ctx.skip('undeliverable', 'own Nest older than 1.78: it keeps a probe mail the full 7 days');
      } else {
        await ctx.step('undeliverable', async () => {
          if (!heldShort) throw new Error('die zweite Post wurde nicht gehalten');
          if (!gone) throw new Error('nach Ablauf der kurzen Frist kam in 30 s kein „unzustellbar"');
          if (!gone.ok) throw new Error('„unzustellbar" ist nicht von meinem Nest für diese Post unterschrieben');
        });
      }
    } finally {
      holdNestMailProbe(false);
      stop();
    }
  },
});
