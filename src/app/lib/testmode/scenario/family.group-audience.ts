import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { audienceOf, audienceRecipients } from '@/app/lib/item-audience';
import { groupAudience } from '@/app/lib/own-name-gate';

/**
 * 4161 (card 11, 11.13): „… zuweisen" for Pinnwand, Abstimmungen, „Wer bringt
 * was" and Essen. The people ticked become the item's audience (with their
 * devices and the author); everybody ticked means the whole group; every send
 * of the item — the first and each later vote, claim, edit or removal — is
 * narrowed to the audience (`audienceRecipients`, the one rule inside the
 * four `announce…`); and only the audience decides whether my name goes
 * along. Pure: made-up ids, nothing is stored or sent.
 */
export default scenarioOf({
  id: 'family.group-audience',
  texts: {
    title: 'Zuweisen in Gruppen-Bereichen',
    steps: {
      chosen: 'Nur die angehakten Mitglieder bekommen den Eintrag',
      everyone: 'Alle angehakt heißt: die ganze Gruppe',
      resend: 'Spätere Änderungen gehen nur an die Ausgewählten',
      name: 'Nur die Ausgewählten entscheiden, ob mein Name mitgeht',
    },
  },
  timeoutMs: 5_000,
  async run(ctx) {
    const devices: Record<string, string[]> = { 'tm-aud-anna': ['tm-aud-anna', 'tm-aud-anna-2'], 'tm-aud-bene': ['tm-aud-bene'], 'tm-aud-caro': ['tm-aud-caro'] };
    const members = Object.keys(devices);
    const of = (m: string) => devices[m] ?? [];
    const me = 'tm-aud-ich';
    let audience: string[] | undefined;
    await ctx.step('chosen', async () => {
      audience = audienceOf(members, new Set(['tm-aud-anna', 'tm-aud-bene']), of, [me]);
      if (!audience) throw new Error('zwei von drei angehakt ergibt keine Zielgruppe');
      for (const id of [me, 'tm-aud-anna', 'tm-aud-anna-2', 'tm-aud-bene']) if (!audience.includes(id)) throw new Error(`${id} fehlt in der Zielgruppe`);
      if (audience.includes('tm-aud-caro')) throw new Error('die abgewählte Person steht in der Zielgruppe');
    });
    await ctx.step('everyone', async () => {
      if (audienceOf(members, new Set(members), of, [me]) !== undefined) throw new Error('alle angehakt ergibt nicht die ganze Gruppe');
    });
    await ctx.step('resend', async () => {
      const group = [me, 'tm-aud-anna', 'tm-aud-anna-2', 'tm-aud-bene', 'tm-aud-caro'];
      const to = audienceRecipients(group, audience);
      if (to.includes('tm-aud-caro')) throw new Error('eine spätere Änderung ginge an die abgewählte Person');
      if (!to.includes('tm-aud-bene')) throw new Error('eine spätere Änderung erreicht eine ausgewählte Person nicht');
      if (audienceRecipients(group, undefined).length !== group.length) throw new Error('ein Eintrag ohne Zielgruppe geht nicht mehr an alle');
    });
    await ctx.step('name', async () => {
      const people = groupAudience(members, [], audience);
      if (people.includes('tm-aud-caro')) throw new Error('die abgewählte Person entscheidet über meinen Namen mit');
      if (groupAudience(members, []).length !== members.length) throw new Error('ohne Zielgruppe entscheidet nicht mehr die ganze Gruppe');
    });
  },
});
