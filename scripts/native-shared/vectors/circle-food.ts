/**
 * Circle food offer vectors (N2, card 11 0.1.107 „Essen", 3956d): the food
 * offers of a Kreis group `aregoland_food_offers` (`food-offers.ts`), written
 * by the web app's own functions — every writer step by step (offers and sent
 * recipes created, changed by the author with „Ich koche" set or released,
 * „Ich koch's" / „doch nicht", „Ich ess mit" on and off, removal marks),
 * offers received from members with the author rule (a new offer only from
 * its author's account, title/day/recipe/removal only from the author, the
 * cook taken only for oneself and released only by the cook or the author,
 * only the sender's own eat mark, no group change by id), offers from my own
 * devices, the per-field and per-eater merge (LWW over each stamp read as
 * milliseconds), the cleaning of a recipe and of the eaters, the wire limits,
 * the cap with its removal marks first, what the readers give back (by day,
 * „Ohne Tag" last, then newest), `isFoodOfferRefused` /
 * `foodOfferWaitsForAuthor`, the local clean-up and move of a group, stored
 * texts that make the code throw, a store that refuses (shelf and nowhere),
 * stamps in forms other than `toISOString`.
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT. The account rule
 * (`isSenderAccountProven`) runs on my identity and my linked devices
 * (`identity`).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_food.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';

const KEYS = ['aregoland_food_offers', `aregoland_food_pending_${R1}`, `aregoland_food_pending_${R2}`] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const SETUP: Step[] = [{ op: 'identity', deviceId: 'me1', linked: ['me2'] }];

const RECIPE = { ingredients: [{ name: 'Nudeln', amount: '500 g' }, { name: 'Salz' }], steps: ['Kochen', 'Abgießen'], servings: 4 };
const eater = (deviceId: string, on: unknown, over: Record<string, unknown> = {}) => ({ deviceId, name: `Name ${deviceId}`, on, updatedAt: iso(T0 - 9 * MIN), ...over });
const offer = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', title: `Essen ${id}`, day: '2026-10-25', contentUpdatedAt: iso(T0 - 10 * MIN),
  cookUpdatedAt: iso(T0 - 10 * MIN), eaters: [] as unknown[], createdBy: 'a1', createdByName: 'Anna', createdAt: iso(T0 - 10 * MIN), ...over,
});

const ME = j({ deviceId: 'me1', name: 'Ich' });
const ME2 = j({ deviceId: 'me2', name: 'Ich 2' });

// 4115t: audiences an item must refuse — `null`, empty, no list, no wire id,
// a doubled id, one too many. 500 ids is the cap and still taken.
const MANY = (n: number) => Array.from({ length: n }, (_, k) => `m${k}`);
const BAD_AUDIENCES: unknown[] = [null, [], 'b1', { b1: true }, ['b1', 7], [''], ['x'.repeat(201)], ['a\nb'], ['b1', 'b1'], MANY(501)];

const SCENARIOS: Scenario[] = [
  {
    name: 'food-own',
    steps: [
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCreate', groupId: 'g1', input: j({ title: ' Lasagne ', day: '2026-10-24', iCook: true }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Suppe', iCook: false, recipe: RECIPE }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Rezept', day: '2026-10-23', iCook: true, kind: 'recipe', recipe: RECIPE }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Ohne Rezept', iCook: false, kind: 'recipe' }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: '   ', iCook: true }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'T'.repeat(250), day: 'kein Tag', iCook: true }), me: j({ deviceId: 'me1' }) },
      { op: 'fCreate', groupId: 'g2', input: j({ title: 'Andere', day: '2026-10-22', iCook: false }), me: ME },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCount', groupId: 'g1' },
      { op: 'fCount', groupId: 'g2' },
      // The author changes: „Ich koche" released, then set again, day and recipe off and on.
      { op: 'fUpdate', at: 0, input: j({ title: ' Lasagne neu ', iCook: false }), me: ME },
      { op: 'fUpdate', at: 0, input: j({ title: 'Lasagne', day: '2026-10-26', recipe: RECIPE, iCook: true }), me: ME },
      { op: 'fUpdate', at: 0, input: j({ title: 'Lasagne', day: '2026-10-26', iCook: true }), me: ME },
      { op: 'fUpdate', at: 1, input: j({ title: 'Suppe', iCook: false }), me: ME },
      { op: 'fUpdate', at: 1, input: j({ title: '  ', iCook: false }), me: ME },
      { op: 'fUpdate', id: 'gibtsnicht', input: j({ title: 'x', iCook: false }), me: ME },
      // Cook and eaters.
      { op: 'fCook', at: 1, cook: ME2 },
      { op: 'fCook', at: 1, cook: null },
      { op: 'fCook', at: 1, cook: j({ deviceId: 'me1' }) },
      { op: 'fEat', at: 0, me: ME, on: true },
      { op: 'fEat', at: 0, me: ME2, on: true },
      { op: 'fEat', at: 0, me: ME, on: false },
      { op: 'fEat', id: 'gibtsnicht', me: ME, on: true },
      { op: 'fCook', id: 'gibtsnicht', cook: null },
      { op: 'fRemove', at: 2 },
      { op: 'fRemove', id: 'gibtsnicht' },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCount', groupId: 'g1' },
      { op: 'fLoad', groupId: 'g3' },
    ],
  },
  {
    name: 'food-received',
    steps: [
      ...SETUP,
      { op: 'fWaits', offer: j(offer('fa')), sender: 'a1' },
      { op: 'fWaits', offer: j(offer('fa')), sender: 'b1' },
      // A new offer only from its author; only the author's own eat mark and cook.
      { op: 'fReceive', offer: j(offer('fa')), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fa', { cookDeviceId: 'b1', cookName: 'Ben', eaters: [eater('a1', true), eater('b1', true)] })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fb', { cookDeviceId: 'a1', cookName: 'Anna', eaters: [eater('a1', true)] })), sender: 'a1' },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fWaits', offer: j(offer('fa')), sender: 'b1' },
      { op: 'fRefused', offer: j(offer('fa')), sender: 'b1' },
      { op: 'fRefused', offer: j(offer('fa', { groupId: 'g2' })), sender: 'a1' },
      // A member takes the cook for itself: taken. For another: not. Releasing another's cook: not.
      { op: 'fReceive', offer: j(offer('fa', { cookDeviceId: 'b1', cookName: 'Ben', cookUpdatedAt: iso(T0 - 9 * MIN) })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fb', { cookDeviceId: 'c1', cookUpdatedAt: iso(T0 - 9 * MIN) })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fb', { cookUpdatedAt: iso(T0 - 8 * MIN) })), sender: 'b1' },
      // The cook releases its own; the author releases anyone's.
      { op: 'fReceive', offer: j(offer('fa', { cookUpdatedAt: iso(T0 - 8 * MIN) })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fb', { cookUpdatedAt: iso(T0 - 7 * MIN) })), sender: 'a1' },
      // Eat marks: own only, LWW per eater.
      { op: 'fReceive', offer: j(offer('fa', { eaters: [eater('b1', true, { updatedAt: iso(T0 - 8 * MIN) }), eater('a1', false, { updatedAt: iso(T0) })] })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fa', { eaters: [eater('b1', false, { updatedAt: iso(T0 - 9 * MIN) })] })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fa', { eaters: [eater('b1', false, { updatedAt: iso(T0 - 7 * MIN) })] })), sender: 'b1' },
      // Title, day, recipe and removal only from the author.
      { op: 'fReceive', offer: j(offer('fa', { title: 'Gekapert', contentUpdatedAt: iso(T0), deleted: true, deletedAt: iso(T0) })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fa', { title: 'Gekapert', contentUpdatedAt: iso(T0), createdBy: 'b1' })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fa', { title: 'Neu', recipe: RECIPE, contentUpdatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fa', { title: 'Neuer', day: 'kaputt', contentUpdatedAt: iso(T0 - 4 * MIN) })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fa', { title: 'Älter', contentUpdatedAt: iso(T0 - 6 * MIN) })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fa', { groupId: 'g2', contentUpdatedAt: iso(T0) })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fb', { deleted: true, deletedAt: iso(T0 - MIN) })), sender: 'a1' },
      { op: 'fLoad', groupId: 'g1' },
      // My own linked device stands for me.
      { op: 'fReceive', offer: j(offer('fc', { createdBy: 'me2', cookDeviceId: 'me1', eaters: [eater('me1', true)] })), sender: 'me2' },
      { op: 'fReceive', offer: j(offer('fc', { createdBy: 'me2', title: 'Meins', contentUpdatedAt: iso(T0) })), sender: 'me1' },
      // Garbled offers, recipes and eaters.
      { op: 'fReceive', offer: 'null', sender: 'a1' },
      { op: 'fReceive', offer: '"text"', sender: 'a1' },
      { op: 'fReceive', offer: j({ id: 5, groupId: 'g1' }), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('', {})), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('x'.repeat(129))), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fd', { groupId: '' })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fe')), sender: '' },
      {
        op: 'fReceive',
        offer: j({
          extra: 1,
          ...offer('ff', {
            kind: 'recipe', title: `${'T'.repeat(199)}\u{1F600}`, day: '2026-1-5', contentUpdatedAt: 'z', cookUpdatedAt: 12345, createdAt: iso(T0 + 6 * MIN),
            cookDeviceId: '', cookName: 'X', createdByName: 'N'.repeat(250), deleted: true, deletedAt: 'kaputt',
            recipe: {
              ingredients: [null, 5, [], { name: 7 }, { name: '' }, { name: 'I'.repeat(600), amount: '' }, { name: 'B', amount: 'A'.repeat(600) }, { name: 'C', amount: 5 },
                ...Array.from({ length: 110 }, (_, i) => ({ name: `Z${i}` }))],
              steps: ['S'.repeat(600), 5, null, ...Array.from({ length: 105 }, (_, i) => `s${i}`)], servings: 2.5, extra: 1,
            },
            eaters: [
              eater('e1', true), eater('e1', false), eater('', true), eater('x'.repeat(129), true), eater('e2', 'yes', { name: 'N'.repeat(250) }),
              eater('e3', true, { updatedAt: 'z' }), null, 5, { deviceId: 'e4', on: true, updatedAt: iso(T0 - MIN), name: 7 },
              ...Array.from({ length: 205 }, (_, i) => eater(`m${i}`, true)),
            ],
          }),
        }),
        sender: 'me1',
      },
      { op: 'fReceive', offer: j(offer('fg', { kind: 'other', title: 5, recipe: [], eaters: 'none', createdBy: 7, cookDeviceId: 5, createdByName: 5 })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fh', { recipe: { ingredients: 'x', steps: [], servings: 0 } })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fi', { recipe: { ingredients: [], steps: ['nur'], servings: 99.4 } })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fj', { recipe: { steps: ['x'], servings: 100 }, day: '2026-10-25\n' })), sender: 'a1' },
      // Stamps in other forms Date.parse reads.
      { op: 'fReceive', offer: j(offer('fk', { contentUpdatedAt: '2026-10-21T11:00:00Z', cookUpdatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT', createdAt: '2026-10-21' })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fk', { title: 'neu', contentUpdatedAt: '2026-10-21T11:00:01Z', cookDeviceId: 'a1', cookUpdatedAt: '2026-10-21T11:30:00.001Z' })), sender: 'a1' },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCount', groupId: 'g1' },
      // From my own device: every field and every eater by its stamps.
      { op: 'fSynced', offer: j(offer('fa', { title: 'Vom Handy', contentUpdatedAt: iso(T0), cookDeviceId: 'zz', cookUpdatedAt: iso(T0), eaters: [eater('zz', true)] })) },
      { op: 'fSynced', offer: j(offer('fa', { groupId: 'g2', deleted: true, deletedAt: iso(T0) })) },
      { op: 'fSynced', offer: j(offer('fl', { createdBy: 'zz', cookDeviceId: 'yy', eaters: [eater('yy', true)] })) },
      { op: 'fSynced', offer: 'null' },
      { op: 'fRefused', offer: 'null', sender: 'a1' },
      { op: 'fRefused', offer: j({ id: 'fa' }), sender: 'a1' },
      { op: 'fWaits', offer: 'null', sender: 'a1' },
      { op: 'fWaits', offer: j({ id: 'neu', createdBy: 5 }), sender: 'a1' },
      { op: 'fWaits', offer: j({ id: 'neu', createdBy: 'me2' }), sender: 'me1' },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fLoad', groupId: 'g2' },
    ],
  },
  {
    name: 'food-order',
    steps: [
      {
        op: 'raw', key: 'aregoland_food_offers', value: j([
          offer('o1', { day: '2026-10-25', createdAt: 'b' }), offer('o2', { day: undefined, createdAt: 'c' }), offer('o3', { day: '2026-10-24', createdAt: 'a' }),
          offer('o4', { day: '2026-10-25', createdAt: 'c' }), offer('o5', { day: '9999', createdAt: 'z' }), offer('o6', { day: 5, createdAt: 'b' }),
          offer('o7', { day: '2026-10-25', createdAt: 'b' }), offer('o8', { day: null, createdAt: 'd' }), offer('o9', { deleted: 1 }),
          { id: 'o10', groupId: 'g1' },
        ]),
      },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCount', groupId: 'g1' },
    ],
  },
  {
    name: 'food-cap',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_food_offers', value: j([
          offer('old1', { deleted: true, deletedAt: iso(T0 - 61 * DAY) }),
          ...Array.from({ length: 199 }, (_, i) => offer(`c${i}`, { createdAt: iso(T0 - (i % 4) * MIN) })),
          offer('mark1', { deleted: true, deletedAt: iso(T0 - 2 * DAY) }),
          offer('mark2', { deleted: true }),
          offer('mark3', { deleted: true, deletedAt: iso(T0 - 3 * DAY) }),
        ]),
      },
      { op: 'fCount', groupId: 'g1' },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Nummer 200', iCook: false }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Nummer 201', iCook: false }), me: ME },
      { op: 'fReceive', offer: j(offer('neu1')), sender: 'a1' },
      { op: 'fEat', at: 3, me: ME, on: true },
      { op: 'fLoad', groupId: 'g1' },
    ],
  },
  {
    name: 'food-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '[5,"x",true]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_food_offers', value },
        { op: 'fLoad', groupId: 'g1' },
        { op: 'fCount', groupId: 'g1' },
      ]),
      { op: 'raw', key: 'aregoland_food_offers', value: '[{"id":"a","groupId":"g1","createdBy":"a1","contentUpdatedAt":"2026-10-21T11:00:00.000Z"},{"id":"b","groupId":"g1","eaters":[null]},{"id":"c","groupId":"g1","eaters":"ab","createdBy":"a1"}]' },
      { op: 'fEat', id: 'a', me: ME, on: true },
      { op: 'fEat', id: 'b', me: ME, on: true },
      { op: 'fEat', id: 'c', me: ME, on: true },
      { op: 'fCook', id: 'a', cook: ME },
      { op: 'fUpdate', id: 'a', input: j({ title: 'x', day: '2026-10-21', iCook: true }), me: ME },
      { op: 'fReceive', offer: j(offer('a', { eaters: [eater('a1', true)] })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('b', { eaters: [] })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('c', { eaters: [eater('a1', true)] })), sender: 'a1' },
      { op: 'fSynced', offer: j(offer('a', { contentUpdatedAt: iso(T0) })) },
      { op: 'raw', key: 'aregoland_food_offers', value: '[{"id":"a","groupId":"g1","eaters":[]},null]' },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'fCount', groupId: 'g1' },
      { op: 'fEat', id: 'a', me: ME, on: true },
      { op: 'fEat', id: 'b', me: ME, on: true },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'x', iCook: false }), me: ME },
      { op: 'fReceive', offer: j(offer('b')), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('a', { createdBy: 'a1' })), sender: 'a1' },
      { op: 'fWaits', offer: j(offer('b')), sender: 'a1' },
      { op: 'fRefused', offer: j(offer('b')), sender: 'a1' },
      { op: 'fRefused', offer: j(offer('a')), sender: 'a1' },
      { op: 'fGroupRemove', groupId: 'g1' },
      { op: 'fMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: 'aregoland_food_offers', value: '[{"groupId":"g1"},""]' },
      { op: 'fRefused', offer: '{}', sender: 'a1' },
      { op: 'fRefused', offer: 'null', sender: 'a1' },
    ],
  },
  {
    name: 'food-group-and-full',
    steps: [
      ...SETUP,
      { op: 'fReceive', offer: j(offer('ga')), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('gb', { groupId: 'g2' })), sender: 'a1' },
      { op: 'raw', key: `aregoland_food_pending_${R1}`, value: j([offer('ga'), offer('gb', { groupId: 'g2' })]) },
      { op: 'raw', key: `aregoland_food_pending_${R2}`, value: j([offer('ga')]) },
      { op: 'fMove', from: 'g1', to: 'g3' },
      { op: 'fMove', from: 'g1', to: 'g3' },
      { op: 'fMove', from: 'g3', to: '' },
      { op: 'fLoad', groupId: 'g3' },
      { op: 'fGroupRemove', groupId: 'g1' },
      { op: 'fGroupRemove', groupId: 'g2' },
      { op: 'fGroupRemove', groupId: 'g2' },
      { op: 'full', on: true },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Brett', iCook: true }), me: ME },
      { op: 'fEat', at: 1, me: ME, on: true },
      { op: 'fLoad', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_food_offers', value: j([offer('big', { title: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'nirgends', iCook: false }), me: ME },
      { op: 'fCook', id: 'big', cook: ME },
      { op: 'fRemove', id: 'big' },
      { op: 'fReceive', offer: j(offer('gc')), sender: 'a1' },
      { op: 'fMove', from: 'g1', to: 'g2' },
      { op: 'fGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'fCount', groupId: 'g1' },
    ],
  },
  {
    // 4115t: the members ticked in „… zuweisen" travel with the offer; the
    // one stored first stays — a change, a later state cannot widen, narrow
    // or add it.
    name: 'food-audience',
    steps: [
      ...SETUP,
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Nur Ben', iCook: true, audience: ['b1', 'me1'] }), me: ME },
      { op: 'fCreate', groupId: 'g1', input: j({ title: 'Viele', iCook: false, audience: MANY(500) }), me: ME },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'fCreate', groupId: 'g1', input: j({ title: 'Falsch', iCook: false, audience }), me: ME })),
      { op: 'fUpdate', at: 0, input: j({ title: 'Nur Ben neu', iCook: true, audience: ['x9'] }), me: ME },
      { op: 'fEat', at: 0, me: ME2, on: true },
      { op: 'fCook', at: 0, cook: ME2 },
      { op: 'fRemove', at: 0 },
      { op: 'fReceive', offer: j(offer('fa', { audience: ['b1', 'me1'] })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fa', { title: 'weiter', contentUpdatedAt: iso(T0 - 5 * MIN), audience: ['a1', 'b1', 'me1', 'x9'] })), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fa', { eaters: [eater('b1', true, { updatedAt: iso(T0 - 5 * MIN) })] })), sender: 'b1' },
      { op: 'fReceive', offer: j(offer('fb')), sender: 'a1' },
      { op: 'fReceive', offer: j(offer('fb', { title: 'enger', contentUpdatedAt: iso(T0 - 5 * MIN), audience: ['b1'] })), sender: 'a1' },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'fReceive', offer: j(offer('fc', { audience })), sender: 'a1' })),
      { op: 'fReceive', offer: j(offer('fa', { title: 'falsch', contentUpdatedAt: iso(T0 - 3 * MIN), audience: [] })), sender: 'a1' },
      { op: 'fSynced', offer: j(offer('fa', { title: 'eigen', contentUpdatedAt: iso(T0 - 2 * MIN), audience: ['zz'] })) },
      { op: 'fSynced', offer: j(offer('fd', { audience: ['me1'] })) },
      { op: 'fLoad', groupId: 'g1' },
    ],
  },
];

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('circle-food-vectors');
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const food = await import('../../../src/app/lib/food-offers');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    // What the app reads — a refused write lies on the shelf. Only where it differs.
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const stored = () => store.readLocalList<{ id?: unknown }>('aregoland_food_offers');
    const pickId = (step: Step) => (step.at !== undefined ? stored()[step.at as number]?.id : step.id) as string;

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'fLoad': ret = food.loadFoodOffers(step.groupId as string); break;
            case 'fCount': ret = food.foodOfferCount(step.groupId as string); break;
            case 'fCreate': ret = food.createFoodOffer(step.groupId as string, JSON.parse(step.input as string), JSON.parse(step.me as string)); break;
            case 'fUpdate': ret = food.updateFoodOffer(pickId(step), JSON.parse(step.input as string), JSON.parse(step.me as string)); break;
            case 'fCook': ret = food.setFoodCook(pickId(step), step.cook === null ? null : JSON.parse(step.cook as string)); break;
            case 'fEat': ret = food.setFoodEating(pickId(step), JSON.parse(step.me as string), step.on as boolean); break;
            case 'fRemove': ret = food.removeFoodOffer(pickId(step)); break;
            case 'fReceive': ret = food.applyReceivedFoodOffer(JSON.parse(step.offer as string), step.sender as string); break;
            case 'fSynced': ret = food.applySyncedFoodOffer(JSON.parse(step.offer as string)); break;
            case 'fRefused': ret = food.isFoodOfferRefused(JSON.parse(step.offer as string), step.sender as string); break;
            case 'fWaits': ret = food.foodOfferWaitsForAuthor(JSON.parse(step.offer as string), step.sender as string); break;
            case 'fGroupRemove': ret = food.removeGroupFoodOffersLocal(step.groupId as string); break;
            case 'fMove': ret = food.moveGroupFoodOffersLocal(step.from as string, step.to as string); break;
            default: throw new Error(`circle-food vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-food vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === food.FOOD_EVENT || t === 'aregoland-circle-pending-changed');
        out.push({ ...step, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis food offers aregoland_food_offers (card 11, 0.1.107, 2950c)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-food: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-food: no step makes the code throw');
  if (!steps.some((s) => s.op === 'fCreate' && s.ret === 'null')) problems.push('circle-food: no create was refused');
  if (!steps.some((s) => s.op === 'fReceive' && s.ret === 'true')) problems.push('circle-food: no received offer was taken');
  if (!steps.some((s) => s.op === 'fReceive' && s.ret === 'false')) problems.push('circle-food: no received offer was refused');
  if (!steps.some((s) => s.op === 'fCreate' && typeof s.ret === 'string' && s.ret.includes('"audience"'))) problems.push('circle-food: no offer kept its audience');
  return problems;
}
