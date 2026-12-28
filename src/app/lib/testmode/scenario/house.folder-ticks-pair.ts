import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { trailText } from '@/app/lib/testmode/test-text';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import type { SpaceIndexFileRecord } from '@/app/lib/space-cloud-index-sync';
import { FOLDER_TICKS_FREE_WAIT_MS, FOLDER_TICKS_SCENARIO, FOLDER_TICKS_STEP_WAIT_MS, folderTicksNames, folderTicksNonce } from '@/app/lib/testmode/folder-ticks-partner';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { CHAT_EVENTS, hasReceipt, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';
import { partnerSaid, testhausInput, testhausLine, CHAT_DELETE_ROLE } from '@/app/lib/testmode/scenario-shared';

/**
 * 7106 (cards 6 6.74, 10 10.7): what the folder of a room offers with one tick
 * arrives at another account — this device a member of the standing Testhaus,
 * the founder answers in folder-ticks-partner.ts. File entries without bytes.
 *  - `made`: the founder's room, its folder, the file and the tick „löschen"
 *    stand here; only the trash is offered, no change;
 *  - `trash`, `restore`: each arrives at the founder;
 *  - `upload`: with only „hochladen" the delete date, a tag, two new folders,
 *    one renamed and moved, are offered and arrive;
 *  - `founder-back`: the founder removed everything again.
 */
export default scenarioOf({
  id: FOLDER_TICKS_SCENARIO,
  texts: {
    title: 'Haus-Wolke: Was ein Häkchen erlaubt, kommt beim anderen Konto an',
    steps: {
      line: 'Dieses Gerät steht im Testhaus, seine Leitung ist offen',
      made: 'Der Gründer legt einen Prüf-Ordner an und gibt nur „löschen“',
      trash: 'Die Datei liegt auch beim Gründer im Papierkorb',
      restore: 'Zurückgeholt steht sie auch beim Gründer wieder da',
      upload: 'Mit „hochladen“ allein kommen Datum, Schlagwort und Ordner beim Gründer an',
      'founder-back': 'Der Gründer hat alles wieder weggeräumt',
    },
  },
  timeoutMs: FOLDER_TICKS_FREE_WAIT_MS + 5 * FOLDER_TICKS_STEP_WAIT_MS,
  async run(outer) {
    const steps = ['line', 'made', 'trash', 'restore', 'upload', 'founder-back'];
    if (outer.role !== CHAT_DELETE_ROLE) {
      for (const step of steps) outer.skip(step, `runs on ${CHAT_DELETE_ROLE}, a member of the Testhaus; the founder's half answers there`);
      return;
    }
    const th = await testhausInput(outer, FOLDER_TICKS_SCENARIO, steps);
    if (!th) return;
    const { ctx, sp } = th;
    const founder = (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE);
    if (!founder) throw new Error(`${TESTHAUS_FOUNDER_ROLE} steht nicht in der Partner-Liste`);
    const me = loadIdentity();
    if (!me) throw new Error('keine Identität auf diesem Gerät');
    const [key, actor] = [getSigningKey(me), hausIdentity(sp.id)?.deviceId ?? me.deviceId];
    const [api, index, room] = await Promise.all([
      import('@/app/lib/space-cloud-api'), import('@/app/lib/space-cloud-index-sync'), import('@/app/lib/space-room-cloud'),
    ]);
    const nonce = newNonce();
    const names = folderTicksNames(nonce);
    const refused = () => partnerSaid(founder.deviceId, nonce);
    const word = async (n: string, ms: number, what: string) => {
      await waitFor(() => partnerSaid(founder.deviceId, n) !== null || refused() !== null, CHAT_EVENTS, ms, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} ${what}`);
      const said = refused();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    };
    const file = () => index.readSpaceRecords<SpaceIndexFileRecord>('file', sp.id).find((f) => f.name === names.file);
    const offers = () => {
      const [f, o] = [file(), room.spaceCloudOffers(sp.id)];
      return f ? { trash: o.trash(f), roomDelete: o.roomDelete(f), change: o.change(f), into: o.into(f.folderId) } : null;
    };
    const until = async (done: () => boolean, fail: () => string) => {
      for (const end = Date.now() + 60_000; !done(); await new Promise((r) => setTimeout(r, 1_000))) {
        if (ctx.signal.aborted) throw new Error('abgebrochen');
        if (Date.now() > end) throw new Error(fail());
      }
    };
    const shown = () => JSON.stringify(offers());
    try {
      await ctx.step('line', () => testhausLine(sp.id, ctx.signal));
      await ctx.step('made', async () => {
        await sendText(founder.deviceId, testText(FOLDER_TICKS_SCENARIO, nonce));
        await word(folderTicksNonce.made(nonce), FOLDER_TICKS_FREE_WAIT_MS + 60_000, 'legte den Prüf-Raum nicht an');
        await until(() => { const o = offers(); return !!o && o.trash && o.roomDelete && !o.change && !o.into; }, () => `mit nur „löschen" bietet dieses Gerät das Falsche an: ${shown()}`);
      });
      const id = file()!.id;
      await ctx.step('trash', async () => {
        await api.deleteSpaceFile(key, actor, sp.id, id);
        await word(folderTicksNonce.trashed(nonce), FOLDER_TICKS_STEP_WAIT_MS, 'sah die Datei nicht im Papierkorb');
      });
      await ctx.step('restore', async () => {
        await api.restoreSpaceFile(key, actor, sp.id, id);
        await word(folderTicksNonce.restored(nonce), FOLDER_TICKS_STEP_WAIT_MS, 'sah die Datei nicht zurück');
      });
      await ctx.step('upload', async () => {
        await until(() => { const o = offers(); return !!o && o.change && o.into && !o.roomDelete; }, () => `mit nur „hochladen" bietet dieses Gerät das Falsche an: ${shown()}`);
        const top = file()!.folderId;
        await api.setSpaceFileDeletableAfter(key, actor, sp.id, id, names.date);
        await api.addSpaceFileTag(key, actor, sp.id, id, names.tag);
        const inner = await api.createSpaceFolder(key, actor, sp.id, names.inner, top);
        const made = await api.createSpaceFolder(key, actor, sp.id, names.made, top);
        await api.renameSpaceFolder(key, actor, sp.id, made.id, names.renamed);
        await api.moveSpaceFolder(key, actor, sp.id, made.id, inner.id);
        await word(folderTicksNonce.changed(nonce), FOLDER_TICKS_STEP_WAIT_MS, 'sah die Änderungen nicht');
      });
    } finally {
      // The founder clears up on this word whatever happened.
      await sendText(founder.deviceId, trailText(folderTicksNonce.end(nonce), 'ende')).catch(() => {});
    }
    await ctx.step('founder-back', async () => {
      await waitFor(() => hasReceipt(founder.deviceId, nonce) || refused() !== null, CHAT_EVENTS, 120_000, ctx.signal, `${TESTHAUS_FOUNDER_ROLE} gab keine Quittung`);
      const said = refused();
      if (said !== null) throw new Error(`${TESTHAUS_FOUNDER_ROLE}: ${said}`);
    });
  },
});
