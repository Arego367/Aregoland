import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { askDay } from '@/app/lib/day-core';

/**
 * 4477ahi (card 5 5.8): every house has its layer in Alltag, one rule in the
 * core for the web page and the Android page. `new` — a new house starts
 * hidden, in its own colour, blue without one; `keep` — a renamed, recoloured
 * house keeps the person's switch, picked colour and stamp; `gone` — the layer
 * of a house that is gone goes, houses that cannot be read drop nothing;
 * `shown` — only a visible layer brings its appointments, in the picked
 * colour, else the house's. Made-up houses, nothing is stored.
 */
export default scenarioOf({
  id: 'calendar.house-layers',
  texts: {
    title: 'Haus-Termine im Alltag',
    steps: {
      new: 'Neues Haus erst ausgeblendet',
      keep: 'Eigene Wahl bleibt beim Umbenennen',
      gone: 'Haus weg, Eintrag weg',
      shown: 'Nur eingeblendete Häuser, in ihrer Farbe',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    type Layer = Record<string, unknown>;
    const layers = (houses: unknown, had: Layer[]) => askDay<Layer[] | null>('frame', 'houseLayers', { houses, layers: had });
    const want = (what: string, is: unknown, should: unknown) => {
      if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)} statt ${JSON.stringify(should)}`);
    };
    const garden = { id: 'a', name: 'Garten', color: 'teal' };
    const choir = { id: 'b', name: 'Chor' };
    const chosen: Layer = { spaceId: 'a', spaceName: 'Garten', color: 'teal', colorOverride: 'violet', visible: true, updatedAt: '2026-01-02T03:04:05.000Z' };
    const plain: Layer = { spaceId: 'b', spaceName: 'Chor', color: 'blue', visible: false };
    await ctx.step('new', async () => {
      want('zwei neue Häuser', layers([garden, choir], []), [{ spaceId: 'a', spaceName: 'Garten', color: 'teal', visible: false }, plain]);
    });
    await ctx.step('keep', async () => {
      want('nichts Neues', layers([garden, choir], [chosen, plain]), null);
      want('umbenannt', layers([{ ...garden, name: 'Beet', color: 'pink' }, choir], [chosen, plain]), [{ ...chosen, spaceName: 'Beet', color: 'pink' }, plain]);
    });
    await ctx.step('gone', async () => {
      want('ein Haus weg', layers([choir], [chosen, plain]), [plain]);
      want('unlesbare Häuser', layers(null, [chosen, plain]), null);
    });
    await ctx.step('shown', async () => {
      const post = { id: 'p', badge: 'event', title: 'Treffen', eventDate: '2026-03-04', eventTime: '18:00' };
      const posts = askDay<unknown[]>('frame', 'housePosts', { spaces: [{ ...garden, posts: [post] }, { ...choir, posts: [post] }] });
      const shown = (had: Layer[]) => askDay<{ id: string; color: string }[]>('frame', 'houseRecords', { posts, layers: had }).map((r) => [r.id, r.color]);
      want('gewählte Farbe', shown([chosen, plain]), [['space-a-p', 'violet']]);
      const { colorOverride: _picked, ...own } = chosen;
      want('Haus-Farbe', shown([own, plain]), [['space-a-p', 'teal']]);
      want('alle ausgeblendet', shown([{ ...chosen, visible: false }, plain]), []);
    });
  },
});
