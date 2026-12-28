import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 6575x (card 10 10.51): the outbox of a house file for a member
 * (member-outbox-check.ts). `offer` — who gets which answer; `answers` — what
 * each answer does to the waiting copy; `again` (6575ac) — when it is offered
 * again: soon at first, never ending; `chunks` — cut whole, never more than
 * announced; `full` — a full outbox refuses the new copy and drops none;
 * `house` — the house gone here takes the copy and its Nest order along;
 * `own-devices` (6575ah) — a change in the house goes to the own further
 * devices too, from the one that joined and from a further one.
 * Made-up house and people, nothing is sent.
 */
export default scenarioOf({
  id: 'media.member-outbox',
  texts: {
    title: 'Haus-Datei an ein Mitglied – der Ausgang',
    steps: {
      offer: 'Nur ein Mitglied desselben Hauses darf eine Datei schicken',
      answers: 'Die Datei wartet, bis sie abgelegt ist',
      again: 'Eine wartende Datei wird immer wieder angeboten',
      chunks: 'Die Datei kommt ganz an',
      full: 'Ein voller Ausgang verliert keine wartende Datei',
      house: 'Mit dem Haus geht auch die wartende Datei',
      'own-devices': 'Die eigenen Geräte erfahren von jeder Datei im Haus',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const check = await import('@/app/lib/testmode/member-outbox-check');
    await ctx.step('offer', async () => check.offersAnswered());
    await ctx.step('answers', async () => check.answersSettle());
    await ctx.step('again', async () => check.offeredAgain());
    await ctx.step('chunks', async () => check.chunksWhole());
    await ctx.step('full', async () => check.fullRefuses());
    await ctx.step('house', async () => check.goesWithTheHouse());
    await ctx.step('own-devices', async () => check.ownDevicesHear(me.deviceId));
  },
});
