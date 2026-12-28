import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadContacts } from '@/app/auth/contacts';
import { loadLinkedChildren } from '@/app/lib/guardian-children';
import { getVerwalter, loadIdentity } from '@/app/auth/identity';
import { isCallContact } from '@/app/lib/menschen-unknown';
import i18n from '@/i18n/i18n';

export default scenarioOf({
  id: 'calls.no-contact-ask',
  texts: {
    title: 'Anruf an Nicht-Kontakt fragt vorher',
    steps: {
      stranger: 'Ein Fremder ist kein Kontakt',
      contact: 'Jeder Kontakt zählt als Kontakt',
      family: 'Verwalter und verknüpfte Kinder zählen als Kontakt',
      words: 'Texte des Fensters',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const me = loadIdentity()?.deviceId ?? null;
    await ctx.step('stranger', async () => {
      const stranger = `testlauf-fremd-${Math.random().toString(36).slice(2, 10)}`;
      if (isCallContact(stranger, me)) throw new Error('ein Fremder zählt als Kontakt — der Anruf fragte nicht');
    });
    await ctx.step('contact', async () => {
      const wrong = loadContacts().filter((c) => c.deviceId && !isCallContact(c.deviceId, me));
      if (wrong.length) throw new Error(`${wrong.length} Kontakt(e) gelten als fremd, erster ${wrong[0].deviceId.slice(0, 8)}`);
    });
    await ctx.step('family', async () => {
      const family = [...getVerwalter(), ...loadLinkedChildren().map((c) => c.childId).filter((x): x is string => !!x)];
      const wrong = family.filter((id) => !isCallContact(id, me));
      if (wrong.length) throw new Error(`Verwalter/Kind gilt als fremd: ${wrong[0].slice(0, 8)}`);
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.call.noContactTitle', 'chat.call.noContactText', 'absence.callWrite', 'absence.callAnyway']) {
        const text = i18n.t(key, { name: 'X' });
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});
