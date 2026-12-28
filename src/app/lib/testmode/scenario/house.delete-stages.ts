import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import CustomEmojiDeleteDialog from '@/app/components/CustomEmojiDeleteDialog';
import HouseDeleteDialog from '@/app/components/spaces/HouseDeleteDialog';
import { ContactDeleteQuestion, contactDeleteWords } from '@/app/components/ContactDeleteQuestion';
import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import { createTemplate, deleteTemplate, getTemplate as getRoomTaskTemplate, loadTemplatesForSpace } from '@/app/lib/room-task-templates';
import { ConfirmDialog } from '@/app/components/ui/AppDialog';
import { testhausInput, openDialogs } from '@/app/lib/testmode/scenario-shared';

/**
 * 5812cc (0.1.8 „Deleting asks twice", card 6.2): a house's own emoji and a
 * room's task template ask twice before they go. `emoji`: the real
 * `CustomEmojiDeleteDialog` with a made-up emoji — stage 1 shows its picture
 * and `:kürzel:`, „Abbrechen" keeps it, „Löschen" leads to „Bist du sicher?"
 * with the sentence, and only „Ja, löschen" deletes, once. `template`: the
 * real `RoomTaskTemplatesSection` of the standing Testhaus (6525, card 6.73;
 * skipped with the reason while this device is no member) with one
 * „Prüf-Vorlage-…" on its shelf on this device beside whatever it holds —
 * the probe's bin asks „Vorlage „…“ löschen?", „Abbrechen" keeps it, stage 2
 * says it is gone after, „Ja, löschen" removes it from the store and leaves
 * every other template standing. Nothing of the person's is read or written;
 * the probe is taken off the shelf at the end whatever happens (never the
 * shelf as a whole), nothing is sent, the dialog stands off-screen for a
 * moment only. `house` (6251p, card 6 P38): the real `HouseDeleteDialog`
 * — stage 1 asks and offers „Ja, übertragen", „Abbrechen" keeps the house,
 * „Haus löschen" leads to „Bist du sicher?" with „… für alle geschlossen …",
 * its „Abbrechen" keeps it too, and only „Ja, Haus löschen" deletes, once.
 * `contact` (6251ap, card 4 P71): the real `ContactDeleteQuestion` of the
 * contact page and of the chat menu — „Kontakt „…“ löschen?", „Abbrechen"
 * keeps, „Löschen" leads to „Bist du sicher?" with what is gone after, its
 * „Abbrechen" keeps too, and only „Ja, löschen" deletes, once.
 */
export default scenarioOf({
  id: 'house.delete-stages',
  texts: {
    title: 'Emoji, Vorlage, Haus, Kontakt und Chat fragen zweimal vor dem Löschen',
    steps: {
      emoji: 'Emoji: Bild und :kürzel:, Abbrechen behält, „Ja, löschen“ löscht einmal',
      template: 'Vorlage: „Vorlage „…“ löschen?“, Abbrechen behält, „Ja, löschen“ löscht',
      house: 'Haus: Übertragen angeboten, „Bist du sicher?“, Abbrechen behält, „Ja, Haus löschen“ löscht einmal',
      contact: 'Kontakt: Kontaktseite und Chat-Menü fragen „Bist du sicher?“, Abbrechen behält, „Ja, löschen“ löscht einmal',
      chat: 'Chat: „Chat „…“ löschen?“ sagt, dass er bei allen verschwindet, Abbrechen behält, „Ja, löschen“ löscht einmal',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const settle = () => new Promise((r) => setTimeout(r, 80));
    const dialogs = openDialogs;
    const dialogButton = (text: string): HTMLButtonElement | undefined => {
      for (const d of dialogs()) {
        const hit = Array.from(d.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);
        if (hit) return hit;
      }
      return undefined;
    };
    const dialogText = () => dialogs().map((d) => d.textContent ?? '').join(' ');
    const del = i18n.t('common.delete');
    const cancel = i18n.t('common.cancel');
    const yes = i18n.t('common.confirmYesDelete');
    const sure = i18n.t('common.confirmSureTitle');

    await ctx.step('emoji', async () => {
      const { root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const shortcode = `pruef_${newNonce().slice(0, 6)}`;
      const target = { shortcode, imageData: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' };
      let open = true;
      let confirmed = 0;
      const render = () => flushSync(() => root.render(createElement(CustomEmojiDeleteDialog, {
        target: open ? target : undefined,
        onCancel: () => { open = false; render(); },
        onConfirm: () => { confirmed += 1; open = false; render(); },
      })));
      const count = (): number => confirmed;
      try {
        render();
        await settle();
        const text = dialogText();
        if (!text.includes(i18n.t('spaces.customEmoji_confirmTitle'))) throw new Error('Stufe 1 fragt nicht „Emoji wirklich löschen?"');
        if (!text.includes(`:${shortcode}:`)) throw new Error('Stufe 1 nennt das :kürzel: nicht');
        if (!dialogs().some((d) => d.querySelector(`img[alt="${shortcode}"]`))) throw new Error('Stufe 1 zeigt das Bild nicht');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (count() !== 0) throw new Error('„Abbrechen" hat gelöscht');
        if (dialogs().length) throw new Error('„Abbrechen" ließ die Frage stehen');
        open = true; render();
        await settle();
        const first = dialogButton(del);
        if (!first) throw new Error(`Stufe 1 hat kein „${del}"`);
        first.click();
        await settle();
        if (count() !== 0) throw new Error('schon Stufe 1 hat gelöscht');
        if (!dialogText().includes(sure)) throw new Error('Stufe 2 fragt nicht „Bist du sicher?"');
        if (!dialogText().includes(i18n.t('spaces.customEmoji_confirmFinal', { shortcode }))) throw new Error('Stufe 2 sagt nicht, was danach weg ist');
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 hat kein „${yes}"`);
        second.click();
        await settle();
        if (count() !== 1) throw new Error(`„${yes}" lief ${count()}-mal statt einmal`);
      } finally {
        done();
      }
    });

    const th = await testhausInput(ctx, 'house.delete-stages', ['template']);
    if (th) await th.ctx.step('template', async () => {
      const spaceId = th.sp.id;
      const name = `Prüf-Vorlage-${newNonce().slice(0, 6)}`;
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const others = loadTemplatesForSpace(spaceId).length;
      const probes = () => loadTemplatesForSpace(spaceId).filter((t) => t.name === name);
      let made: string | null = null;
      try {
        made = createTemplate(spaceId, { name, items: [{ title: 'Prüf-Schritt' }], createdBy: th.me }).id;
        if (probes().length !== 1) throw new Error('die Prüf-Vorlage ließ sich im Testhaus nicht anlegen');
        flushSync(() => root.render(createElement(RoomTaskTemplatesSection, {
          spaceId, myDeviceId: th.me,
          members: (th.sp.members ?? []).map((m) => ({ deviceId: m.deviceId, displayName: m.displayName ?? '', role: m.role })),
          customRoleNames: [], canManage: true,
        })));
        const head = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
        if (!head) throw new Error('die Vorlagen-Sektion hat keinen Kopf');
        flushSync(() => head.click());
        await settle();
        // The probe's own card — the Testhaus may hold other templates beside it.
        const bin = (): HTMLButtonElement | undefined => Array.from(host.querySelectorAll<HTMLElement>('div.rounded-xl'))
          .find((card) => card.querySelector('.font-semibold')?.textContent === name)
          ?.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('spaces.taskTemplates.delete')}"]`) ?? undefined;
        const b1 = bin();
        if (!b1) throw new Error('die Vorlage hat keinen Mülleimer');
        b1.click();
        await settle();
        if (!dialogText().includes(i18n.t('spaces.taskTemplates.deleteTitle', { name }))) throw new Error('Stufe 1 fragt nicht „Vorlage „…“ löschen?"');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (probes().length !== 1) throw new Error('„Abbrechen" hat die Vorlage gelöscht');
        const b2 = bin();
        if (!b2) throw new Error('nach „Abbrechen" ist der Mülleimer weg');
        b2.click();
        await settle();
        const first = dialogButton(i18n.t('spaces.taskTemplates.delete'));
        if (!first) throw new Error('Stufe 1 hat kein „Löschen"');
        first.click();
        await settle();
        if (probes().length !== 1) throw new Error('schon Stufe 1 hat gelöscht');
        if (!dialogText().includes(i18n.t('spaces.taskTemplates.deleteFinal', { name }))) throw new Error('Stufe 2 sagt nicht, was danach weg ist');
        const second = dialogButton(yes);
        if (!second) throw new Error(`Stufe 2 hat kein „${yes}"`);
        second.click();
        await settle();
        if (probes().length !== 0) throw new Error(`„${yes}" hat die Vorlage nicht gelöscht`);
        if (loadTemplatesForSpace(spaceId).length !== others) throw new Error('das Löschen der Prüf-Vorlage nahm eine andere Vorlage des Testhauses mit');
      } finally {
        done();
        for (const t of probes()) deleteTemplate(spaceId, t.id);
        if (made && getRoomTaskTemplate(spaceId, made)) deleteTemplate(spaceId, made);
      }
    });

    // 6251p (card 6 P38): the house delete question the house settings show —
    // the real `HouseDeleteDialog`, no house of the person's touched.
    await ctx.step('house', async () => {
      const { root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      let open = true;
      let confirmed = 0;
      let transferred = 0;
      const render = () => flushSync(() => root.render(createElement(HouseDeleteDialog, {
        open,
        error: null,
        onOpenChange: (o: boolean) => { open = o; render(); },
        onConfirm: () => { confirmed += 1; open = false; render(); },
        onTransfer: () => { transferred += 1; open = false; render(); },
      })));
      const houseDel = i18n.t('spaces.deleteSpace');
      const deleted = (): number => confirmed;
      const handed = (): number => transferred;
      try {
        render();
        await settle();
        const text = dialogText();
        if (!text.includes(i18n.t('spaces.deleteConfirmTitle'))) throw new Error('Stufe 1 fragt nicht „Möchtest du dieses Haus wirklich löschen?"');
        if (!text.includes(i18n.t('spaces.deleteTransferTitle'))) throw new Error('Stufe 1 bietet das Übertragen nicht an');
        if (!dialogButton(i18n.t('spaces.deleteTransferYes'))) throw new Error('Stufe 1 hat kein „Ja, übertragen"');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (deleted() !== 0) throw new Error('„Abbrechen" hat das Haus gelöscht');
        if (dialogs().length) throw new Error('„Abbrechen" ließ die Frage stehen');
        open = true; render();
        await settle();
        const first = dialogButton(houseDel);
        if (!first) throw new Error(`Stufe 1 hat kein „${houseDel}"`);
        first.click();
        await settle();
        if (deleted() !== 0) throw new Error('schon Stufe 1 hat das Haus gelöscht');
        if (!dialogText().includes(sure)) throw new Error('Stufe 2 fragt nicht „Bist du sicher?"');
        if (!dialogText().includes(i18n.t('spaces.deleteFinalDesc'))) throw new Error('Stufe 2 sagt nicht, dass das Haus für alle geschlossen ist');
        // AppDialog's finalVerb: one word is lowered („Löschen" → „Ja, löschen"), several stay.
        const houseYes = i18n.t('common.confirmYes', { action: /\s/.test(houseDel.trim()) ? houseDel.trim() : houseDel.trim().charAt(0).toLocaleLowerCase() + houseDel.trim().slice(1) });
        const second = dialogButton(houseYes);
        if (!second) throw new Error(`Stufe 2 hat kein „${houseYes}"`);
        const keep2 = dialogButton(cancel);
        if (!keep2) throw new Error('Stufe 2 hat kein „Abbrechen"');
        keep2.click();
        await settle();
        if (deleted() !== 0) throw new Error('„Abbrechen" in Stufe 2 hat das Haus gelöscht');
        open = true; render();
        await settle();
        dialogButton(houseDel)?.click();
        await settle();
        const yesAgain = dialogButton(houseYes);
        if (!yesAgain) throw new Error(`Stufe 2 hat beim zweiten Mal kein „${houseYes}"`);
        yesAgain.click();
        await settle();
        if (deleted() !== 1) throw new Error(`„${houseYes}" lief ${deleted()}-mal statt einmal`);
        if (handed() !== 0) throw new Error('das Löschen hat das Übertragen ausgelöst');
      } finally {
        done();
      }
    });

    // 6251ap (card 4 P71): deleting a contact asks twice in the page's bar —
    // the real `ContactDeleteQuestion` the contact page and the chat menu
    // both show, once per place. Its own buttons, no dialog; no contact of
    // the person's touched.
    await ctx.step('contact', async () => {
      for (const from of ['contact', 'chat'] as const) {
        const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
        const name = 'Prüf-Kontakt';
        const words = contactDeleteWords(from);
        let open = true;
        let confirmed = 0;
        const render = () => flushSync(() => root.render(open ? createElement(ContactDeleteQuestion, {
          name,
          from,
          onCancel: () => { open = false; render(); },
          onConfirm: () => { confirmed += 1; open = false; render(); },
        }) : null));
        const count = (): number => confirmed;
        const button = (text: string): HTMLButtonElement | undefined => Array.from(host.querySelectorAll<HTMLButtonElement>('button'))
          .find((b) => b.textContent?.trim() === text);
        const text = () => host.textContent ?? '';
        const where = from === 'contact' ? 'Kontaktseite' : 'Chat-Menü';
        try {
          render();
          await settle();
          if (!text().includes(i18n.t('contactDetail.deleteTitle', { name }))) throw new Error(`${where}: Stufe 1 fragt nicht „Kontakt „${name}“ löschen?"`);
          if (!text().includes(i18n.t(words.desc))) throw new Error(`${where}: Stufe 1 sagt nicht, was geschieht`);
          const keep = button(cancel);
          if (!keep) throw new Error(`${where}: Stufe 1 hat kein „Abbrechen"`);
          keep.click();
          await settle();
          if (count() !== 0) throw new Error(`${where}: „Abbrechen" hat gelöscht`);
          if (button(del)) throw new Error(`${where}: „Abbrechen" ließ die Frage stehen`);
          open = true; render();
          await settle();
          const first = button(del);
          if (!first) throw new Error(`${where}: Stufe 1 hat kein „${del}"`);
          flushSync(() => first.click());
          await settle();
          if (count() !== 0) throw new Error(`${where}: schon Stufe 1 hat gelöscht`);
          if (!text().includes(sure)) throw new Error(`${where}: Stufe 2 fragt nicht „Bist du sicher?"`);
          if (!text().includes(i18n.t(words.final))) throw new Error(`${where}: Stufe 2 sagt nicht, was danach weg ist`);
          const keep2 = button(cancel);
          if (!keep2) throw new Error(`${where}: Stufe 2 hat kein „Abbrechen"`);
          keep2.click();
          await settle();
          if (count() !== 0) throw new Error(`${where}: „Abbrechen" in Stufe 2 hat gelöscht`);
          open = true; render();
          await settle();
          const again = button(del);
          if (!again) throw new Error(`${where}: nach „Abbrechen" fragt Stufe 1 nicht von vorn`);
          flushSync(() => again.click());
          await settle();
          const second = button(yes);
          if (!second) throw new Error(`${where}: Stufe 2 hat kein „${yes}"`);
          second.click();
          await settle();
          if (count() !== 1) throw new Error(`${where}: „${yes}" lief ${count()}-mal statt einmal`);
        } finally {
          done();
        }
      }
    });

    // 6525bw (card 6 P10, 2957am): deleting a house chat asks twice — the
    // real `ConfirmDialog` with the house screen's own words for a made-up
    // chat name; nothing of the house is touched.
    await ctx.step('chat', async () => {
      const { root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;');
      const name = `Prüf-Kanal ${newNonce().slice(0, 6)}`;
      let open = true;
      let confirmed = 0;
      const render = () => flushSync(() => root.render(createElement(ConfirmDialog, {
        open,
        onOpenChange: (o: boolean) => { open = o; render(); },
        title: i18n.t('spaces.chatDeleteConfirmTitle', { name }),
        description: i18n.t('spaces.chatDeleteConfirmBody'),
        confirmLabel: del,
        cancelLabel: cancel,
        variant: 'delete',
        onConfirm: () => { confirmed += 1; open = false; render(); },
      })));
      const count = (): number => confirmed;
      try {
        render();
        await settle();
        const text = dialogText();
        if (!text.includes(i18n.t('spaces.chatDeleteConfirmTitle', { name }))) throw new Error(`Stufe 1 fragt nicht „Chat „${name}“ löschen?"`);
        if (!text.includes(i18n.t('spaces.chatDeleteConfirmBody'))) throw new Error('Stufe 1 sagt nicht, dass der Chat bei allen Mitgliedern verschwindet');
        const keep = dialogButton(cancel);
        if (!keep) throw new Error('Stufe 1 hat kein „Abbrechen"');
        keep.click();
        await settle();
        if (count() !== 0) throw new Error('„Abbrechen" hat den Chat gelöscht');
        if (dialogs().length) throw new Error('„Abbrechen" ließ die Frage stehen');
        open = true; render();
        await settle();
        const first = dialogButton(del);
        if (!first) throw new Error(`Stufe 1 hat kein „${del}"`);
        first.click();
        await settle();
        if (count() !== 0) throw new Error('schon Stufe 1 hat den Chat gelöscht');
        if (!dialogText().includes(sure)) throw new Error('Stufe 2 fragt nicht „Bist du sicher?"');
        // AppDialog's finalVerb: one word is lowered („Löschen" → „Ja, löschen").
        const chatYes = i18n.t('common.confirmYes', { action: /\s/.test(del.trim()) ? del.trim() : del.trim().charAt(0).toLocaleLowerCase() + del.trim().slice(1) });
        const second = dialogButton(chatYes);
        if (!second) throw new Error(`Stufe 2 hat kein „${chatYes}"`);
        second.click();
        await settle();
        if (count() !== 1) throw new Error(`„${chatYes}" lief ${count()}-mal statt einmal`);
      } finally {
        done();
      }
    });
  },
});
