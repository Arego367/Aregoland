import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { strangerCallsAllowed } from '@/app/lib/menschen-unknown';
import { computeCallContactsPayload, syncCallContactsToNative } from '@/app/lib/native-call-gate';
import { callRoomAllowed, readCallContacts, type CallContactsLite } from '@/sw-call-gate';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5444g (card 4.111): the call push in the browser asks the receiving device
 * before it rings — the service worker reads the set the page mirrors
 * (`syncCallContactsToNative` → `SET_CALL_CONTACTS` → IndexedDB
 * `aregoland_notif_prefs`/`prefs`/`callContacts`) and answers with its
 * adapter `callRoomAllowed` (`src/sw-call-gate.ts`).
 * `payload` — the page's mirror reads as the core says
 * (stranger flag = `strangerCallsAllowed()`); `stored` — the page mirrors once
 * more and the worker's copy holds the same rooms within 5 s (skipped where
 * the shell has no service worker); `contact` — a contact's room rings;
 * `stranger` — a room of nobody rings only with strangers allowed; `group` —
 * a co-member's room rings for a group ring only. Read only: the mirror is
 * the device's own, nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.sw-call-gate',
  texts: {
    title: 'Anruf im Browser: nur Kontakte klingeln',
    steps: {
      payload: 'Anruf-Liste dieses Geräts lesen',
      stored: 'Service Worker hält dieselbe Liste',
      contact: 'Anruf eines Kontakts klingelt',
      stranger: 'Anruf eines Fremden bleibt still',
      group: 'Gruppenmitglied klingelt nur im Gruppenanruf',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const mirror = readCallContacts(JSON.parse(computeCallContactsPayload()));
    let gate: CallContactsLite = mirror;
    const same = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((r) => b.includes(r));
    await ctx.step('payload', async () => {
      if (mirror.allowStrangers !== strangerCallsAllowed()) throw new Error(`mirror says strangers ${mirror.allowStrangers ? 'allowed' : 'refused'}, the rule says ${strangerCallsAllowed() ? 'allowed' : 'refused'}`);
    });
    const worker = typeof navigator !== 'undefined' && navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : undefined;
    if (!worker?.active) {
      ctx.skip('stored', 'kein Service Worker auf diesem Gerät');
    } else {
      await ctx.step('stored', async () => {
        const read = () => new Promise<CallContactsLite | undefined>((resolve, reject) => {
          const open = indexedDB.open('aregoland_notif_prefs', 1);
          open.onupgradeneeded = () => { if (!open.result.objectStoreNames.contains('prefs')) open.result.createObjectStore('prefs'); };
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const req = db.transaction('prefs', 'readonly').objectStore('prefs').get('callContacts');
            req.onsuccess = () => { db.close(); resolve(req.result as CallContactsLite | undefined); };
            req.onerror = () => { db.close(); reject(req.error); };
          };
        });
        syncCallContactsToNative();
        let stored: CallContactsLite | undefined;
        for (let i = 0; i < 25; i++) {
          stored = await read();
          if (stored && stored.allowStrangers === mirror.allowStrangers && same(stored.rooms, mirror.rooms) && same(stored.groupRooms, mirror.groupRooms)) break;
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!stored) throw new Error('the service worker holds no call set after the mirror');
        if (stored.allowStrangers !== mirror.allowStrangers) throw new Error(`the worker's stranger flag is ${stored.allowStrangers}, the page mirrored ${mirror.allowStrangers}`);
        if (!same(stored.rooms, mirror.rooms)) throw new Error(`the worker holds ${stored.rooms.length} contact rooms, the page mirrored ${mirror.rooms.length}`);
        if (!same(stored.groupRooms, mirror.groupRooms)) throw new Error(`the worker holds ${stored.groupRooms?.length ?? 0} group rooms, the page mirrored ${mirror.groupRooms?.length ?? 0}`);
        gate = stored;
      });
    }
    const contactRoom = gate.rooms.find((r) => r);
    if (!contactRoom) {
      ctx.skip('contact', 'kein Kontakt auf diesem Gerät');
    } else {
      await ctx.step('contact', async () => {
        if (!callRoomAllowed(gate, contactRoom, false)) throw new Error('a contact\'s call does not ring');
      });
    }
    await ctx.step('stranger', async () => {
      const nobody = `testlauf-fremd-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
      const rings = callRoomAllowed(gate, nobody, false);
      if (rings !== gate.allowStrangers) throw new Error(`a stranger's call ${rings ? 'rings' : 'stays silent'} while strangers are ${gate.allowStrangers ? 'allowed' : 'refused'}`);
      if (callRoomAllowed(gate, '', false) !== gate.allowStrangers) throw new Error('a call without a room is treated wrongly');
    });
    const groupRoom = (gate.groupRooms ?? []).find((r) => r && !gate.rooms.includes(r));
    if (!groupRoom) {
      ctx.skip('group', 'kein Gruppenmitglied außerhalb der Kontakte');
    } else {
      await ctx.step('group', async () => {
        if (!callRoomAllowed(gate, groupRoom, true)) throw new Error('a co-member\'s group ring does not ring');
        if (!gate.allowStrangers && callRoomAllowed(gate, groupRoom, false)) throw new Error('a co-member\'s direct call rings like a contact');
      });
    }
  },
});
