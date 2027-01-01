import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse, NOBODY } from '@/app/lib/testmode/made-up-house';
import { NO_CALL_WAIT_MS, withoutCalls } from '@/app/lib/testmode/no-call';
import { newNonce } from '@/app/lib/testmode/peer';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';
import { hideAppToast, subscribeAppToast } from '@/app/lib/app-toast';
import { roomHiddenText } from '@/app/lib/open-house-chat';
import { internalRemoveSpaceRecord, internalSaveSpaceRecord } from '@/app/lib/space-cloud-index-sync';
import { ROOM_RIGHTS_CHANGED_EVENT, ROOM_RIGHTS_KEY, roomRightId, type RoomCloudRightRecord } from '@/app/lib/space-room-rights-sync';
import { readLocal, writeLocal } from '@/app/lib/local-store';
import { loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import i18n from '@/i18n/i18n';

/**
 * 5530lw (card 6.24 „A file that fails after its page is gone"): on the app's
 * own house screen with a made-up house. The file is one whose bytes cannot be
 * read; it fails the moment the scenario says so, before anything is sent.
 *  - `here`: the page is up — the sentence stands on it, no code, no toast;
 *  - `back`, `tab`, `room`: the page was left by the back arrow, for another tab
 *    or went with its room — one toast names the file;
 *  - `form`: an entry being filed in „Downloads" fails with its form open — the
 *    sentence stands in the form;
 *  - `downloads`: the room of an entry being filed in „Downloads" is gone — the
 *    toast names the file and the room.
 */
const LOOK_MS = 15_000;

export default scenarioOf({
  id: 'house.file-fails-away',
  texts: {
    title: 'Scheitert ein Hochladen im Haus, sagt es die App auch, wenn die Seite schon zu ist',
    steps: {
      free: 'Kein Anruf läuft',
      here: 'Steht die Seite noch da, steht der Satz auf ihr, ohne Fehlercode und ohne zweiten Hinweis',
      back: 'Nach dem Zurückgehen nennt ein Hinweis die Datei',
      tab: 'Auf einem anderen Reiter nennt ein Hinweis die Datei',
      room: 'Ist der Raum weg, kommt nach dem Hinweis zum Raum einer zur Datei',
      form: 'Scheitert es bei offenem Formular unter „Downloads“, steht der Satz im Formular',
      downloads: 'Unter „Downloads“ nennt der Hinweis die Datei und den Raum, den es nicht mehr gibt',
    },
  },
  timeoutMs: NO_CALL_WAIT_MS + 120_000,
  async run(ctx) {
    const { way, identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-datei-${nonce}`;
    const room = `raum-${id}`;
    const folder = `ordner-${nonce}`;
    const ROOM = 'Testlauf Raum';
    const FOLDER = 'Testlauf Ordner';
    const FILE = `testlauf-${nonce}.txt`;
    const TITLE = `Testlauf Datei ${nonce}`;
    const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
    const said: string[] = [];
    const seenToasts = new Set<number>();
    const offToasts = subscribeAppToast((all) => {
      for (const x of all) if (!seenToasts.has(x.id)) { seenToasts.add(x.id); said.push(x.text); }
    });
    const quiet = () => { hideAppToast(); said.length = 0; };
    const until = async <T>(look: () => T | null | undefined | false, what: string): Promise<T> => {
      for (const end = Date.now() + LOOK_MS; ;) {
        ctx.signal.throwIfAborted();
        const hit = look();
        if (hit) return hit;
        if (Date.now() > end) throw new Error(what);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const rest = (ms = 500) => new Promise((r) => setTimeout(r, ms));
    const root = () => document.getElementById('root') ?? document.body;
    const shown = (el: Element) => el.getClientRects().length > 0;
    const named = (at: ParentNode, name: string) => [...at.querySelectorAll<HTMLButtonElement>('button')]
      .filter((b) => shown(b) && (b.getAttribute('aria-label') === name || b.innerText.trim() === name)).pop();
    const roomRow = () => [...root().querySelectorAll<HTMLButtonElement>('[data-room-row]')].find((b) => shown(b) && b.innerText.includes(ROOM));
    const change = (next: (s: Space) => Space) => { saveSpaces(loadSpaces().map((s) => (s.id === id ? next(s) : s))); };
    let rooms: NonNullable<Space['rooms']> = [];
    const layRoom = () => change((s) => ({ ...s, listDeletedIds: undefined, rooms }));
    const otherRights = () => (JSON.parse(readLocal(ROOM_RIGHTS_KEY) ?? '[]') as RoomCloudRightRecord[]).filter((r) => r.spaceId !== id);
    const keepRights = (mine: RoomCloudRightRecord[]) => {
      writeLocal(ROOM_RIGHTS_KEY, JSON.stringify([...otherRights(), ...mine]));
      window.dispatchEvent(new Event(ROOM_RIGHTS_CHANGED_EVENT));
    };
    /** A file whose bytes fail to be read when `fail` is called. */
    const heldFile = (): { file: File; fail: () => void; asked: () => boolean } => {
      let fail = () => {};
      let asked = false;
      const bytes = new Promise<ArrayBuffer>((_, no) => { fail = () => no(new Error('testlauf_code')); });
      bytes.catch(() => {});
      const read = () => { asked = true; return bytes; };
      const file = new File(['testlauf'], FILE, { type: 'text/plain' });
      Object.defineProperty(file, 'arrayBuffer', { value: read });
      Object.defineProperty(file, 'slice', { value: () => ({ size: 8, arrayBuffer: read }) });
      return { file, fail: () => fail(), asked: () => asked };
    };
    const pick = (input: HTMLInputElement, file: File) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      delete (input as { files?: unknown }).files;
    };
    const openTab = async (tab: 'roomSubTabFiles' | 'roomSubTabDownloads' | 'roomSubTabChats') => {
      if (way!.house()?.roomId !== room) {
        (await until(roomRow, 'der Raum steht nicht bei den Chats')).click();
        await until(() => way!.house()?.roomId === room, 'der Raum ging nicht auf');
      }
      const words = t(`spaces.${tab}`);
      (await until(() => [...root().querySelectorAll<HTMLButtonElement>('[role="tab"], button')].find((b) => shown(b) && b.innerText.trim() === words), `kein Reiter „${words}“ im Raum`)).click();
      await rest();
    };
    /** In the folder under „Dateien", a file on its way up. */
    const upload = async () => {
      await openTab('roomSubTabFiles');
      const into = () => named(root(), t('spaceCloud.openFolder', { name: FOLDER }));
      (await until(into, 'der Ordner steht nicht unter „Dateien“')).click();
      await until(() => !into(), 'der Ordner ging nicht auf');
      const input = await until(() => root().querySelector<HTMLInputElement>('input[type="file"].hidden'), 'kein Feld für die Datei');
      quiet();
      const held = heldFile();
      pick(input, held.file);
      await until(held.asked, 'das Hochladen begann nicht');
      return held;
    };
    const heard = async (words: string[]) => {
      await until(() => said.length >= words.length, `Hinweise: ${said.join(' | ') || 'keiner'}`);
      await rest();
      if (said.join(' | ') !== words.join(' | ')) throw new Error(`Hinweise: ${said.join(' | ') || 'keiner'}`);
    };
    const notUp = t('spaceCloud.notUploaded', { file: FILE });
    try {
      await withoutCalls(ctx.signal, async () => {
        await ctx.step('free', async () => {
          if (!way) throw new Error('diese App bietet den Weg durch ihre Seiten nicht an');
          layMadeUpHouse({ id, me: identity.deviceId, role: 'admin', channels: [], room: { id: room, folder } });
          change((s) => ({ ...s, attachmentCloudFolder: { folderId: folder, providers: [{ position: 0, provider: 'custom-s3' }] } }));
          const at = new Date().toISOString();
          if (internalSaveSpaceRecord('folder', { id: folder, spaceId: id, updatedAt: at, parentFolderId: null, name: FOLDER, createdByDeviceId: NOBODY, createdAt: at }) === false) throw new Error('die Haus-Wolke nahm den Prüf-Ordner nicht an');
          keepRights([{ id: roomRightId(room, identity.deviceId), spaceId: id, roomId: room, memberDeviceId: identity.deviceId, canSee: true, canUpload: true, canDelete: false, updatedAt: at }]);
          rooms = loadSpaces().find((s) => s.id === id)?.rooms ?? [];
          way.link(id, 'chats');
          await until(() => way.house()?.tab === 'chats' && way.house()?.spaceId === id, 'die Chats des Prüf-Hauses gingen nicht auf');
        });
        await ctx.step('here', async () => {
          const held = await upload();
          held.fail();
          await until(() => root().innerText.includes(notUp), 'der Satz steht nicht auf der Seite');
          // A change of somebody else's in the house re-reads the list: the sentence stays.
          const at = new Date().toISOString();
          internalSaveSpaceRecord('folder', { id: `${folder}-2`, spaceId: id, updatedAt: at, parentFolderId: folder, name: 'Testlauf Zweiter', createdByDeviceId: NOBODY, createdAt: at });
          await until(() => named(root(), t('spaceCloud.openFolder', { name: 'Testlauf Zweiter' })), 'der neue Ordner kam nicht in die Liste');
          await rest();
          if (!root().innerText.includes(notUp)) throw new Error('der Satz ging mit dem Neulesen der Liste weg');
          if (root().innerText.includes('testlauf_code')) throw new Error('auf der Seite steht ein Fehlercode');
          if (said.length) throw new Error(`ein Hinweis, obwohl die Seite noch steht: ${said[0]}`);
        });
        await ctx.step('tab', async () => {
          await openTab('roomSubTabChats');
          const held = await upload();
          await openTab('roomSubTabChats');
          held.fail();
          await heard([notUp]);
        });
        await ctx.step('back', async () => {
          const held = await upload();
          await until(() => [...root().querySelectorAll<HTMLButtonElement>('[data-device-back]')].filter(shown).pop(), 'kein Weg zurück').then((b) => b.click());
          await until(() => !root().querySelector('input[type="file"].hidden'), 'die Seite „Dateien“ steht noch da');
          held.fail();
          await heard([notUp]);
        });
        await ctx.step('room', async () => {
          way!.link(id, 'chats');
          const held = await upload();
          change((s) => ({ ...s, rooms: [] }));
          await until(() => !way!.house()?.roomId, 'der Raum steht noch offen');
          await until(() => said.length > 0, 'kein Hinweis zum Raum');
          held.fail();
          await heard([roomHiddenText(ROOM), notUp]);
          layRoom();
        });
        /** An entry being filed in „Downloads", its file on the way up. */
        const fileEntry = async () => {
          await openTab('roomSubTabDownloads');
          (await until(() => named(root(), t('spaceDownloads.add')), 'kein Knopf zum Einstellen')).click();
          const form = await until(() => openDialogs().find((d) => d.querySelector('#space-download-file')), 'das Formular ging nicht auf');
          const title = await until(() => form.querySelector<HTMLInputElement>(`[aria-label="${t('spaceDownloads.fieldTitle')}"]`), 'kein Feld für den Titel');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, TITLE);
          title.dispatchEvent(new Event('input', { bubbles: true }));
          const held = heldFile();
          pick(form.querySelector<HTMLInputElement>('#space-download-file')!, held.file);
          const save = await until(() => { const b = named(form, t('common.save')); return b && !b.disabled ? b : null; }, '„Speichern“ bleibt gesperrt');
          quiet();
          save.click();
          await until(held.asked, 'das Hochladen begann nicht');
          return { held, form };
        };
        await ctx.step('form', async () => {
          const { held, form } = await fileEntry();
          held.fail();
          await until(() => form.innerText.includes(t('spaceDownloads.errGeneric')), 'im Formular steht nicht, dass es nicht ging');
          await rest();
          if (said.length) throw new Error(`ein Hinweis, obwohl das Formular noch steht: ${said[0]}`);
          named(form, t('common.cancel'))?.click();
          await until(() => !openDialogs().includes(form), 'das Formular ging nicht zu');
        });
        await ctx.step('downloads', async () => {
          const { held } = await fileEntry();
          change((s) => ({ ...s, rooms: [] }));
          await until(() => said.length > 0, 'kein Hinweis zum Raum');
          held.fail();
          await heard([roomHiddenText(ROOM), t('spaceDownloads.notUploadedRoomHidden', { file: TITLE, room: ROOM })]);
          if (openDialogs().some((d) => d.querySelector('#space-download-file'))) throw new Error('das Formular des Raums steht noch offen');
        });
      });
    } finally {
      offToasts();
      hideAppToast();
      way?.open('dashboard');
      await rest();
      for (const f of [folder, `${folder}-2`]) internalRemoveSpaceRecord('folder', id, f);
      if (readLocal(ROOM_RIGHTS_KEY) !== null) keepRights([]);
      dropMadeUpHouse(id);
    }
  },
});
