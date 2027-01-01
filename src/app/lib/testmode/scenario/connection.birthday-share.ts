import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';

/** 4476ie (card 4 4.66): which parts of the birthday go out, to whom, and the age read from them (birthday-share-check.ts). */
export default scenarioOf({
  id: 'connection.birthday-share',
  texts: {
    title: 'Geburtstag im Profil: nur das Gewählte geht hinaus',
    steps: {
      parts: 'Tag, Monat und Jahr gehen nur hinaus, wenn sie gewählt sind',
      age: 'Das Alter wechselt am Geburtstag, in den gewählten Einheiten',
      visible: 'Wer ihn nicht sehen darf, bekommt ihn nicht',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const check = await import('@/app/lib/testmode/birthday-share-check');
    await ctx.step('parts', async () => check.birthdayParts());
    await ctx.step('age', async () => check.birthdayAge());
    await ctx.step('visible', async () => check.birthdayVisible());
  },
});
