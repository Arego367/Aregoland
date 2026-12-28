import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { TEST_PDF_B64 } from '@/app/lib/testmode/test-text';
import { newNonce, partnerContact, pictureArrivalNote, RECEIPT_RELOAD_WAIT_MS, RECEIPT_WAIT_MS, sendTestPicture, deleteForBothWith, sendText, testFileName, testDocumentName, testText, waitForReceipt } from '@/app/lib/testmode/peer';
import { PICTURE_GONE_SCENARIO, pictureGoneNonce } from '@/app/lib/testmode/media-gone-partner';

/**
 * 3461bl: a picture to a partner device, which answers it — sent, carried,
 * arrived. 4073: a partner still on another build gets a second wait (it is
 * reloading for the new code), so the run may last up to 5 minutes.
 * 6251aq (card 4 P38, 4.72/4.75): beside the picture a PDF, as „Dokument"
 * sends one — both answered, so both arrived. `delete-both`: the picture is
 * deleted „Für beide löschen" the chat menu's way (`deleteMessageForBoth`),
 * and the partner answers once it is gone from its history there — the list
 * „Medien und Dokumente" reads that history.
 */
export default scenarioOf({
  id: 'media.picture',
  texts: {
    title: 'Bild und PDF an Partner, Bild für beide löschen',
    steps: {
      partner: 'Partner wählen',
      send: 'Bild und PDF senden',
      receipt: 'Partner bestätigt beide',
      'delete-both': 'Bild „Für beide löschen“, beim Partner weg',
    },
  },
  timeoutMs: 30_000 + 2 * RECEIPT_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const docNonce = newNonce();
    const name = testFileName('media.picture', nonce);
    const docName = testDocumentName('media.picture', docNonce);
    let pictureId = '';
    await ctx.step('send', async () => {
      pictureId = await sendTestPicture(p.deviceId, name);
      await sendTestPicture(p.deviceId, docName, TEST_PDF_B64, 'application/pdf');
    });
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, [nonce, docNonce], ctx.signal, `${p.role} hat das Bild oder das PDF nicht bestätigt`);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        throw new Error(`${err instanceof Error ? err.message : String(err)}${await pictureArrivalNote(p.deviceId, [name, docName])}`);
      }
    });
    await ctx.step('delete-both', async () => {
      await deleteForBothWith(p.deviceId, pictureId);
      const gone = pictureGoneNonce(nonce);
      await sendText(p.deviceId, testText(PICTURE_GONE_SCENARIO, gone));
      await waitForReceipt(p, gone, ctx.signal, `bei ${p.role} steht das Bild nach „Für beide löschen" noch`);
    });
  },
});
