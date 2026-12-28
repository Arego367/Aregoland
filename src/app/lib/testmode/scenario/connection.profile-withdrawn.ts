import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 7096 (card 2 2.4.8, card 4 4.24): „Profildaten löschen" and what the contacts
 * see (`profile-withdrawn-check.ts`; made-up profile, contact and chat, nothing
 * is sent). `delete`: profile and name go from this device, the contact gets
 * the withdrawal instead of the profile, a repeated deletion says nothing new,
 * a new profile ends it. `contact`: that withdrawal, received, takes name,
 * picture and shared data from contact, chat row and label (the AL-ID stands);
 * the chat stays, and nobody else can withdraw a contact's profile.
 */
export default scenarioOf({
  id: 'connection.profile-withdrawn',
  texts: {
    title: 'Profildaten löschen: weg vom Gerät und bei den Kontakten',
    steps: {
      delete: 'Profil und Name sind weg, der Kontakt bekommt den Rückzug statt des Profils',
      contact: 'Beim Kontakt bleiben weder Name noch Bild, dort steht die AL-ID, der Chat bleibt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const { identity, manager } = getTestBridge();
    const check = await import('@/app/lib/testmode/profile-withdrawn-check');
    const nonce = newNonce();
    const gone = await ctx.step('delete', async () => check.ownProfileWithdrawn(ctx.signal, identity, nonce));
    await ctx.step('contact', async () => check.contactForgetsProfile(manager, identity, gone, nonce));
  },
});
