import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7295 (cards 0.1.7, 0.1.15, 5.3): with every text twice as large on a phone
 * 320 px wide nothing leaves the screen and no text runs over its box
 * (large-text-check.ts). `day`: Alltag, the date in the bar. `discover`: the
 * tiles of Entdecken. `card`: „Neue Woche – kurz planen?" keeps its heading
 * readable above its buttons. `blocks`: choice pills, tabs, weekdays, buttons
 * and times side by side. `pages`: Kochen, Geld, Hilfe, Einstellungen.
 * Drawn off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.large-text',
  texts: {
    title: 'Größte Schrift: nichts läuft aus dem Bild',
    steps: {
      day: 'Alltag: das Datum in der Leiste steht ganz im Bild',
      discover: 'Entdecken: jeder Name bleibt in seiner Kachel',
      card: 'Die Karte zur neuen Woche bleibt lesbar',
      blocks: 'Knöpfe, Reiter und Felder nebeneinander bleiben im Bild',
      pages: 'Kochen, Geld, Hilfe und Einstellungen bleiben im Bild',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const { checkLargeText } = await import('@/app/lib/testmode/large-text-check');
    for (const step of ['day', 'discover', 'card', 'blocks', 'pages'] as const) {
      await ctx.step(step, async () => { await checkLargeText(step, ctx.signal); });
    }
  },
});
