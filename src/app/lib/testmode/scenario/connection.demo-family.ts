import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6313 (card 0 0.59): the demo shows the placeholder family Mustermann. Pure
 * reads of the demo's own table and its view parser — nothing is seeded, the
 * test account stays untouched (the demo modules load lazily, as in main.tsx).
 */
export default scenarioOf({
  id: 'connection.demo-family',
  texts: {
    title: 'Demo zeigt Familie Mustermann',
    steps: {
      views: 'Aufrufe max, maria, lea, lina; alte und unbekannte Werte landen bei Max',
      names: 'Platzhalter-Namen, Nummern aus den Film- und Fernsehblöcken, E-Mail example.com',
      children: 'Lea (FSK 12) und Lina (FSK 6) mit Max als Verwalter',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { sichtAus } = await import('@/demo/demo-boot');
    const { MENSCHEN, SICHT_NEU, voll } = await import('@/demo/demo-menschen');
    await ctx.step('views', async () => {
      const cases: Array<[string, string]> = [
        ['?demo=1', 'max'], ['?demo=max', 'max'], ['?demo=maria', 'maria'], ['?demo=lea', 'lea'],
        ['?demo=lina', 'lina'], ['?demo=MARIA', 'maria'], [`?demo=${SICHT_NEU}`, SICHT_NEU],
        ['?demo=karin', 'max'], ['?demo=emma', 'max'], ['?demo=jonas', 'max'],
      ];
      for (const [query, want] of cases) {
        const got = sichtAus(query, null);
        if (got !== want) throw new Error(`${query} starts as „${got}", not „${want}"`);
      }
    });
    await ctx.step('names', async () => {
      const want = ['Max Mustermann', 'Maria Musterfrau', 'Lea Mustermann', 'Lina Mustermann'];
      const got = MENSCHEN.map(voll);
      if (got.join('|') !== want.join('|')) throw new Error(`the demo family reads „${got.join(', ')}"`);
      for (const m of MENSCHEN) {
        if (m.email !== null && !m.email.endsWith('@example.com')) throw new Error(`${voll(m)}: e-mail ${m.email} is not example.com`);
        for (const nr of [m.mobile, m.landline]) {
          if (nr !== null && !/^(0171 39200\d\d|0176 040690\d\d|030 23125\d{3})$/.test(nr)) throw new Error(`${voll(m)}: number ${nr} is outside the reserved blocks`);
        }
      }
    });
    await ctx.step('children', async () => {
      const lea = MENSCHEN.find((m) => m.id === 'lea');
      const lina = MENSCHEN.find((m) => m.id === 'lina');
      if (lea?.fskLevel !== 12 || lina?.fskLevel !== 6) throw new Error(`levels read ${lea?.fskLevel} and ${lina?.fskLevel}, not 12 and 6`);
      for (const kid of [lea, lina]) {
        if (kid?.verwalter.join() !== 'max') throw new Error(`${kid ? voll(kid) : '?'} is not in Max's care`);
      }
    });
  },
});
