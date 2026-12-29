import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified, isChildLocked, isInPersonContactOnly } from '@/app/lib/child-lock';
import { requiresTouchToSign } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { VIRTUAL_SERVER, testhausInput } from '@/app/lib/testmode/scenario-shared';

/**
 * 6660w (cards 4.28, 4.29, 4.30): the two switches for contact requests, at
 * the server and at the sender (request-switches-check.ts). The receiver is an
 * account made for this run: `child` below 12, `untouched` who chose
 * nothing: at 12 refused by recommendation or link (6937), as an adult the
 * sender reads the same as below 12; `house-on`, `house-off`, `follow` — one
 * house against the switch for all, asked by this device out of the Testhaus;
 * `link-off`, `blocked`, `old-app`; `link-dialog` — a refused contact link
 * connects nobody; `late` — refused at a resend after „sent" (7187): kept while
 * nobody sees the app, then said once; `own-house` — this device's own choice for the Testhaus,
 * switched and put back. Not measured here: the choice at joining (by hand).
 */
export default scenarioOf({
  id: 'connection.request-switches',
  texts: {
    title: 'Kontakt-Anfragen: aus Häusern, über Empfehlung und Link',
    steps: {
      child: 'Unter 12: aus einem Haus abgelehnt, sonst dieselbe Antwort wie bei allen',
      untouched: 'Ohne eigene Wahl: mit 12 über Empfehlung und Link abgelehnt, ab 18 kommt es an',
      'house-on': 'Alle Häuser aus, dieses an: Die Anfrage kommt an',
      'house-off': 'Alle Häuser an, dieses aus: Die Anfrage wird abgelehnt',
      follow: 'Eigene Wahl zurückgenommen: Das Haus folgt dem Schalter für alle',
      'link-off': 'Über Empfehlung und Link ausgeschaltet: abgelehnt',
      blocked: 'Ein Blockierter merkt nichts von der Blockierung',
      'old-app': 'Der eine Schalter einer älteren App gilt für beide',
      'link-dialog': 'Der Kontakt-Link sagt die Absage und verbindet niemanden',
      late: 'Später abgelehnt: Der Absender liest es, sobald er die App sieht',
      'own-house': 'Eigene Wahl für ein Haus umschalten und zurückstellen',
    },
  },
  timeoutMs: 420_000,
  async run(ctx) {
    await whenCards();
    const all = ['child', 'untouched', 'house-on', 'house-off', 'follow', 'link-off', 'blocked', 'old-app', 'link-dialog', 'late', 'own-house'];
    if (isAccountUnverified()) { for (const s of all) ctx.skip(s, 'level 0 without proof meets the wall'); return; }
    const th = await testhausInput(ctx, 'connection.request-switches', all);
    if (!th) return;
    const { identity, manager } = getTestBridge();
    const { requestSwitchesRun } = await import('@/app/lib/testmode/request-switches-check');
    let run: Awaited<ReturnType<typeof requestSwitchesRun>> | null = null;
    try {
      await th.ctx.step('child', async () => {
        run = await requestSwitchesRun(identity, manager, VIRTUAL_SERVER, th.sp.id, ctx.signal);
        await run.child();
      });
      const r = run!;
      await th.ctx.step('untouched', () => r.untouched());
      await th.ctx.step('house-on', () => r.houseOn());
      await th.ctx.step('house-off', () => r.houseOff());
      await th.ctx.step('follow', () => r.follow());
      await th.ctx.step('link-off', () => r.linkOff());
      await th.ctx.step('blocked', () => r.blocked());
      await th.ctx.step('old-app', () => r.oldApp());
      if (isChildLocked() || isInPersonContactOnly()) th.ctx.skip('link-dialog', 'this account adds nobody by link');
      else await th.ctx.step('link-dialog', () => r.linkDialog());
      if (isChildLocked() || requiresTouchToSign(identity)) th.ctx.skip('late', 'nothing goes out again by itself here');
      else await th.ctx.step('late', () => r.late());
      if (isChildLocked()) th.ctx.skip('own-house', 'below 12 there is no switch for a house');
      else await th.ctx.step('own-house', () => r.ownHouse());
    } finally {
      (run as Awaited<ReturnType<typeof requestSwitchesRun>> | null)?.end();
    }
  },
});
