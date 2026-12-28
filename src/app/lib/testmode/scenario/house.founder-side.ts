import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity, requiresTouchToSign } from '@/app/auth/identity';
import { newNonce } from '@/app/lib/testmode/peer';
import { throwawayNodeKey, TESTHAUS_LEVELS, testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 6008f (cards 6.49, 6.112, 6.117): the founder side of a house on this
 * device's core, made-up houses only — nothing leaves the device.
 * `levels` (6.49): a house's age levels as a set — sorted, without doubles and
 * invalid ones, a single number read as „from here up", the floor, 14 read as
 * 12 and 21 as 18, a broken set fail-closed; `anchor` (6.112): a failed founder
 * anchor for a made-up house is kept with its first time, counted, its reason
 * replaced by the newer one, and gone once cleared (cleared again at the end
 * whatever happens); `transfer` (6.117): this device signs a hand-over of a
 * made-up house without a touch, and it does NOT verify — without our
 * approval no hand-over holds, nor one naming another founder; `newer`: a
 * later hand-over is newer than an earlier one, not the other way round. An
 * identity that signs only with a touch skips the two signing steps.
 * 6526: on the standing Testhaus (card 6.73) — `levels` also reads the
 * Testhaus' own set (6 · 12 · 16 · 18, laid by `house.testhaus`) as it is
 * held on this device (on a member's device once it holds a set); the hand-over names the Testhaus and a real member of
 * it as target, and is signed and checked only — never applied, stored or
 * sent, so the standing house keeps its founder. On a member's device the
 * hand-over names a made-up house (the core signs one only as a house's
 * stored founder, 6637). `anchor` keeps a made-up
 * „pruef-…" house: a failure noted and cleared under the Testhaus' id would
 * clear a real anchor failure of the standing house.
 */
export default scenarioOf({
  id: 'house.founder-side',
  texts: {
    title: 'Gründer-Seite eines Hauses',
    steps: {
      levels: 'Die Altersstufen eines Hauses als Menge',
      anchor: 'Ein gescheiterter Gründer-Anker bleibt sichtbar, bis er gelingt',
      transfer: 'Eine Übergabe ohne unsere Freigabe gilt nicht',
      newer: 'Die spätere Übergabe ist die neuere',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.founder-side', ['levels', 'anchor', 'transfer', 'newer']);
    if (!th) return;
    const { ctx } = th;
    const { normalizeFskLevels, fskLevelsFloor, fskLevelAllowed } = await import('@/app/auth/fsk');
    const { noteSpaceAnchorFailure, loadSpaceAnchorFailure, clearSpaceAnchorFailure } = await import('@/app/lib/space-anchor-failure');
    const { createFounderTransfer, verifyFounderTransfer, founderTransferCanonical, transferIsNewer } = await import('@/app/lib/space-role-signature');
    await ctx.step('levels', async () => {
      const set = JSON.stringify(normalizeFskLevels([18, 12, 12, 7, 0]));
      if (set !== '[0,12,18]') throw new Error(`die Menge [18,12,12,7,0] liest sich als ${set} statt [0,12,18]`);
      const from = JSON.stringify(normalizeFskLevels(16));
      if (from !== '[16,18]') throw new Error(`die Zahl 16 liest sich als ${from} statt „ab 16“`);
      if (normalizeFskLevels([]) !== null) throw new Error('eine leere Menge bleibt stehen');
      if (fskLevelsFloor([12, 16, 18]) !== 12) throw new Error('die Untergrenze von 12/16/18 ist nicht 12');
      if (fskLevelsFloor(null) !== 18) throw new Error('eine kaputte Menge gilt nicht als die strengste Stufe');
      if (!fskLevelAllowed([12, 16], 14)) throw new Error('ein Konto ab 14 kommt nicht in ein Haus ab 12');
      if (!fskLevelAllowed([18], 21)) throw new Error('ein Konto ab 21 kommt nicht in ein Haus ab 18');
      if (fskLevelAllowed([18], 16)) throw new Error('ein Konto ab 16 kommt in ein Haus ab 18');
      if (fskLevelAllowed(null, 18)) throw new Error('eine kaputte Menge lässt jemanden herein');
      // The founder lays the set (house.testhaus `level`); a member holds it once the house's level grant reached it.
      if (th.me === th.founder || th.sp.fskLevels) {
        const held = JSON.stringify(normalizeFskLevels(th.sp.fskLevels ?? null));
        if (held !== JSON.stringify(TESTHAUS_LEVELS)) throw new Error(`das Testhaus hält auf diesem Gerät die Stufen ${held} statt ${JSON.stringify(TESTHAUS_LEVELS)}`);
        if (fskLevelsFloor(th.sp.fskLevels ?? null) !== 6) throw new Error('die Untergrenze des Testhauses ist nicht 6');
      }
    });
    await ctx.step('anchor', async () => {
      const spaceId = `pruef-haus-anker-${newNonce()}`;
      try {
        noteSpaceAnchorFailure(spaceId, 'Testlauf', 'nicht_erreichbar', 503);
        const first = loadSpaceAnchorFailure(spaceId);
        if (!first || first.reason !== 'nicht_erreichbar' || first.attempts !== 1) throw new Error(`der erste Fehlschlag steht nicht da: ${JSON.stringify(first)}`);
        noteSpaceAnchorFailure(spaceId, undefined, 'fremd', 403, 'not_founder');
        const second = loadSpaceAnchorFailure(spaceId);
        if (!second || second.reason !== 'fremd') throw new Error(`der neue Grund ersetzt den alten nicht: ${JSON.stringify(second)}`);
        if (second.attempts !== 2 || second.firstAt !== first.firstAt) throw new Error('Versuche oder erster Zeitpunkt stimmen nach dem zweiten Fehlschlag nicht');
        if (second.spaceName !== 'Testlauf') throw new Error('der bekannte Name ging verloren');
        clearSpaceAnchorFailure(spaceId);
        if (loadSpaceAnchorFailure(spaceId) !== null) throw new Error('der Fehlschlag bleibt nach dem Gelingen stehen');
      } finally {
        clearSpaceAnchorFailure(spaceId);
      }
    });
    const me = loadIdentity();
    if (!me?.deviceId) throw new Error('dieses Gerät hat keine Identität');
    if (requiresTouchToSign(me)) {
      for (const name of ['transfer', 'newer']) ctx.skip(name, 'diese Identität unterschreibt nur mit Berührung — der Testlauf berührt nicht');
      return;
    }
    // 6637: the core signs a hand-over only as the house's stored founder — on a member's device a made-up house stands in.
    const spaceId = th.me === th.founder ? th.sp.id : `pruef-haus-uebergabe-${newNonce()}`;
    const target = th.others.find((id) => id !== th.founder) ?? (await throwawayNodeKey()).deviceId;
    const t0 = Date.now();
    const earlier = await ctx.step('transfer', async () => {
      const t = await createFounderTransfer({ spaceId, newFounderId: target, allowTouch: false, now: t0 });
      if (!t) throw new Error('die Übergabe ließ sich ohne Berührung nicht unterschreiben');
      if (t.old_founder_id !== me.deviceId || t.new_founder_id !== target || t.space_id !== spaceId) throw new Error('die Übergabe nennt nicht dieses Haus, diesen Gründer und dieses Ziel');
      if (!founderTransferCanonical(t).includes(`|${spaceId}|${me.deviceId}|${target}|`)) throw new Error('die unterschriebene Aussage nennt nicht Haus, Gründer und Ziel');
      if (await verifyFounderTransfer(t, { spaceId, currentFounderId: me.deviceId, newFounderId: target })) throw new Error('eine Übergabe ohne unsere Freigabe gilt');
      if (await verifyFounderTransfer(t, { spaceId, currentFounderId: target, newFounderId: target })) throw new Error('eine Übergabe von jemand anderem als dem Gründer gilt');
      if (await verifyFounderTransfer(null, { spaceId, currentFounderId: me.deviceId, newFounderId: target })) throw new Error('eine fehlende Übergabe gilt');
      return t;
    });
    await ctx.step('newer', async () => {
      const later = await createFounderTransfer({ spaceId, newFounderId: target, allowTouch: false, now: t0 + 60_000 });
      if (!later) throw new Error('die zweite Übergabe ließ sich nicht unterschreiben');
      if (!transferIsNewer(later, earlier, spaceId)) throw new Error('die spätere Übergabe gilt nicht als neuer');
      if (transferIsNewer(earlier, later, spaceId)) throw new Error('die frühere Übergabe gilt als neuer');
    });
  },
});
