import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { addRecipe, getRecipe, removeRecipe, updateRecipe } from '@/app/lib/recipes';
import { joinAmount, scaleAmount, splitAmount } from '@/app/lib/cooking';
import { loadCookingSettings, normalizeCookingSettings } from '@/app/lib/cooking-settings';
import { storeNotSaved } from '@/app/lib/testmode/scenario-shared';

/**
 * 5262 (card 14.2): the form „Neues Rezept" as this device keeps what it
 * writes. `units`: Meine Einheiten are plain words, unique case aside, none
 * by default; `amount`: number and unit split and join into one amount text,
 * an amount without a number loses nothing, a joined amount still scales;
 * `steps`: a recipe with a note on an ingredient and the minutes of a step is
 * stored and read back as written, the steps still plain texts; `words`: the
 * new texts are there, „Ein Schritt pro Zeile" is gone; `media` (5262j): a
 * photo and a video go into the sealed on-device store, read back as stored
 * and are deleted again; 5283h: the recipe carries them as further media and
 * at a step beside its minutes, and the ids the recipe page resolves are
 * found on this device. The recipe it writes
 * is gone at the end (it travels and its delete follows, as in
 * `connection.cooking`); the settings are only read.
 */
export default scenarioOf({
  id: 'connection.cooking-form',
  texts: {
    title: 'Kochen: Neues Rezept mit Einheit, Notiz und Zeit',
    steps: {
      units: 'Eigene Einheiten lesen',
      amount: 'Menge in Zahl und Einheit teilen',
      steps: 'Notiz und Minuten ablegen und lesen',
      media: 'Foto und Video auf dem Gerät ablegen und lesen',
      words: 'Neue Texte da, alte weg',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    let recipeId = '';
    try {
      await ctx.step('units', async () => {
        const n = normalizeCookingSettings({ units: [' Tasse ', 'tasse', '', 7, 'Becher'] });
        if (JSON.stringify(n.units) !== JSON.stringify(['Tasse', 'Becher'])) throw new Error(`own units read ${JSON.stringify(n.units)}`);
        if (normalizeCookingSettings({}).units.length !== 0) throw new Error('the defaults carry own units');
        if (!Array.isArray(loadCookingSettings().units)) throw new Error('the stored settings carry no list of units');
      });
      await ctx.step('amount', async () => {
        const a = splitAmount('1,5 EL');
        if (a.number !== '1,5' || a.unit !== 'EL') throw new Error(`„1,5 EL“ splits into ${JSON.stringify(a)}`);
        const free = splitAmount('eine Prise');
        if (free.number !== '' || free.unit !== 'eine Prise') throw new Error(`„eine Prise“ splits into ${JSON.stringify(free)}`);
        if (joinAmount('2', 'Tasse') !== '2 Tasse' || joinAmount('', '') !== '') throw new Error('number and unit do not join into one text');
        const scaled = scaleAmount(joinAmount('500', 'g'), 2);
        if (scaled !== '1 kg') throw new Error(`„500 g“ for twice the persons reads „${scaled}“`);
      });
      await ctx.step('steps', async () => {
        const r = addRecipe({
          name: `Testlauf ${newNonce()}`,
          ingredients: [{ id: 'i1', name: 'Linsen', amount: '250 g', note: 'rote' }],
          steps: ['Waschen.', 'Kochen.'],
          stepDetails: [{}, { minutes: 20 }],
        });
        if (!r) throw storeNotSaved('das Rezept', 'aregoland_recipes');
        recipeId = r.id;
        const back = getRecipe(recipeId);
        if (back?.ingredients[0]?.note !== 'rote' || back.ingredients[0].amount !== '250 g') throw new Error(`the ingredient reads ${JSON.stringify(back?.ingredients[0])}`);
        if (JSON.stringify(back.steps) !== JSON.stringify(['Waschen.', 'Kochen.'])) throw new Error(`the steps read ${JSON.stringify(back.steps)}`);
        if (back.stepDetails?.[1]?.minutes !== 20) throw new Error(`the minutes read ${JSON.stringify(back.stepDetails)}`);
        const cleared = updateRecipe(recipeId, { stepDetails: undefined });
        if (cleared?.stepDetails !== undefined) throw new Error('an edit without minutes keeps the old ones');
      });
      await ctx.step('media', async () => {
        const { putRecipeMedia, getRecipeMediaPicture, getRecipeMedia, deleteRecipeMedia, newRecipeMediaId } = await import('@/app/lib/recipe-media');
        const photo = newRecipeMediaId();
        const video = newRecipeMediaId();
        try {
          await putRecipeMedia([
            { id: photo, kind: 'photo', picture: 'data:image/jpeg;base64,AAAA' },
            { id: video, kind: 'video', video: new Blob(['Testlauf-Video'], { type: 'video/mp4' }), mime: 'video/mp4' },
          ]);
          const p = await getRecipeMediaPicture(photo);
          if (p?.kind !== 'photo' || p.picture !== 'data:image/jpeg;base64,AAAA') throw new Error(`the photo reads back as ${JSON.stringify(p)}`);
          const v = await getRecipeMedia(video);
          if (v?.kind !== 'video' || (await v.video?.text()) !== 'Testlauf-Video') throw new Error('the video does not read back as stored');
          if (recipeId) {
            // 5283h: what the recipe page and „Jetzt kochen“ read — note, minutes, further media and a step's media.
            const shown = updateRecipe(recipeId, { media: [{ id: photo, kind: 'photo' }], stepDetails: [{}, { minutes: 20, media: [{ id: video, kind: 'video' }] }] });
            if (!shown) throw storeNotSaved('das Rezept mit Bildern', 'aregoland_recipes');
            const back = getRecipe(recipeId);
            if (back?.ingredients[0]?.note !== 'rote' || back.stepDetails?.[1]?.minutes !== 20) throw new Error(`note and minutes read ${JSON.stringify(back)}`);
            const refs = [...(back.media ?? []), ...(back.stepDetails?.[1]?.media ?? [])];
            const found = await Promise.all(refs.map((r) => getRecipeMediaPicture(r.id)));
            if (found.map((f) => f?.kind).join() !== 'photo,video') throw new Error(`the page would find ${JSON.stringify(found.map((f) => f?.kind ?? null))}`);
          }
        } finally {
          await deleteRecipeMedia([photo, video]);
        }
        if (await getRecipeMediaPicture(photo)) throw new Error('a deleted photo is still in the store');
      });
      await ctx.step('words', async () => {
        for (const key of [
          'cooking.formMedia', 'cooking.mediaTakePhoto', 'cooking.mediaTakeVideo', 'cooking.mediaGallery', 'cooking.mediaTitle',
          'cooking.mediaTitleHint', 'cooking.mediaRemoveVideo', 'cooking.formStepMedia',
          'cooking.formUnitAria', 'cooking.unitNew', 'cooking.unitNewTitle', 'cooking.unitNewCreate', 'cooking.unit.tsp', 'cooking.unitLong.g',
          'cooking.formNotePlaceholder', 'cooking.formStepsHint', 'cooking.formStepPlaceholder', 'cooking.formStepTime', 'cooking.formStepMinutes',
          'cooking.settings.unitsTitle', 'cooking.settings.unitsHint',
          'cooking.stepMinutesAria', 'cooking.mediaPhotoView', 'cooking.mediaVideoPlay',
        ]) {
          const text = i18n.t(key);
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
        for (const key of ['cooking.formStepsPlaceholder', 'cooking.formPhoto', 'cooking.formPhotoPick']) {
          if (i18n.exists(key)) throw new Error(`der weggefallene Text ${key} steht noch`);
        }
      });
    } finally {
      if (recipeId) removeRecipe(recipeId);
    }
  },
});
