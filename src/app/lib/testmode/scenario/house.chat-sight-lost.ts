import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { NO_CALL_WAIT_MS, withoutCalls } from '@/app/lib/testmode/no-call';
import { newNonce } from '@/app/lib/testmode/peer';
import { openDialogs } from '@/app/lib/testmode/scenario-shared';
import { hideAppToast, subscribeAppToast } from '@/app/lib/app-toast';
import { readDraft } from '@/app/lib/drafts';
import { chatHiddenText, noteOwnHouseChange, roomHiddenText } from '@/app/lib/open-house-chat';
import { purgeChannelData } from '@/app/lib/space-purge';
import { saveSpaceChatMessage, type SpaceChatMessage } from '@/app/lib/space-chats';
import { loadSpaces, saveSpaces, type Space } from '@/app/lib/spaces-domain';
import i18n from '@/i18n/i18n';

/**
 * 5530lk (card 6.24 „A chat that may no longer be seen"): walked on the app's
 * own house screen with a made-up house, whose stored state changes the way a
 * received one does:
 *  - `house`: the reading right goes while a chat stands open — it closes to
 *    the list, one toast names it, the focus stands in the list, text begun is
 *    kept; the right back opens nothing and says nothing;
 *  - `write`: only the writing right goes — the chat stays;
 *  - `room`: a chat in a room closes to the room, and to the house's chats when
 *    the room is closed to the person too;
 *  - `deleted`: a deleted chat closes with the same sentence, its text is gone;
 *  - `own`: what this device changed itself closes it without a word;
 *  - `page`, `above`, `own-room` (5530lr): the same for an open room page — from
 *    Chats, Dateien and Downloads, up to the nearest room that may be seen, one
 *    toast, none when this device did it; a room that comes back stays closed;
 *  - `report`: a report being filled in about a message of it stays open;
 *  - `house-change` (5530lz): a tapped notification leads from an open room into
 *    another house — the room is left, not lost: no toast;
 *  - `jump` (5530lw): the way from a received report to its message leads nowhere
 *    when the chat may not be seen or is gone — the reports stay, one toast says it.
 */
const LOOK_MS = 15_000;
const HOUSE_CHAT = 'Testlauf Chat';

export default scenarioOf({
  id: 'house.chat-sight-lost',
  texts: {
    title: 'Ein offener Haus-Chat oder Raum schließt sich, wenn man ihn nicht mehr sehen darf',
    steps: {
      free: 'Kein Anruf läuft',
      house: 'Das Leserecht geht: der Chat schließt zur Liste, ein Hinweis sagt es, angefangener Text bleibt',
      write: 'Geht nur das Schreibrecht, bleibt der Chat offen',
      own: 'Was dieses Gerät selbst geändert hat, schließt den Chat ohne Hinweis',
      report: 'Eine angefangene Meldung über eine Nachricht bleibt offen',
      deleted: 'Ein gelöschter Chat schließt mit demselben Hinweis, sein angefangener Text ist weg',
      room: 'Ein Chat in einem Raum schließt zum Raum, und ohne den Raum zu den Chats des Hauses',
      page: 'Eine offene Raum-Seite schließt auf jedem ihrer Reiter zu den Chats des Hauses, ein Hinweis sagt es',
      above: 'Ein Unterraum schließt zum Raum darüber, und gehen beide, zum Haus; mit offenem Chat kommt nur ein Hinweis',
      'own-room': 'Einen Raum, den dieses Gerät selbst gelöscht hat, schließt es ohne Hinweis',
      'house-change': 'Wer aus einem offenen Raum in ein anderes Haus geführt wird, liest nicht, der Raum sei weg',
      jump: 'Aus einer Meldung führt kein Sprung in einen Chat, den man nicht sehen darf oder den es nicht mehr gibt; ein Hinweis sagt es',
    },
  },
  timeoutMs: NO_CALL_WAIT_MS + 180_000,
  async run(ctx) {
    const { way, identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-sicht-${nonce}`;
    const chat = `ch-${id}`;
    const roomChat = `ch-raum-${id}`;
    const room = `raum-${id}`;
    const other = `testlauf-anderes-${nonce}`;
    const said: string[] = [];
    const seenToasts = new Set<number>();
    const offToasts = subscribeAppToast((all) => {
      for (const t of all) if (!seenToasts.has(t.id)) { seenToasts.add(t.id); said.push(t.text); }
    });
    const until = async (ok: () => boolean, what: () => string) => {
      const end = Date.now() + LOOK_MS;
      while (!ok()) {
        ctx.signal.throwIfAborted();
        if (Date.now() > end) throw new Error(what());
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const rest = (ms = 500) => new Promise((r) => setTimeout(r, ms));
    const root = () => document.getElementById('root') ?? document.body;
    const shown = (el: Element) => el.getClientRects().length > 0;
    const row = (kind: 'house' | 'room', name: string) => [...root().querySelectorAll<HTMLButtonElement>(`[data-chat-row="${kind}"]`)]
      .find((b) => shown(b) && b.innerText.includes(name));
    const button = (name: string) => [...root().querySelectorAll<HTMLButtonElement>('button')].filter((b) => shown(b) && b.innerText.includes(name)).pop();
    const openNow = () => way!.house()?.channelId ?? null;
    const field = () => [...root().querySelectorAll<HTMLInputElement>('input, textarea')].find((f) => shown(f) && f.getAttribute('aria-label') === i18n.t('spaces.chatInputPlaceholder'));
    const house = () => loadSpaces().find((s) => s.id === id)!;
    /** The house as a received state changes it: stored past the screen's own writer. */
    const change = (next: (s: Space) => Space) => { saveSpaces(loadSpaces().map((s) => (s.id === id ? next(s) : s))); };
    const rights = (read: string[], write: string[]) => change((s) => ({ ...s, channels: s.channels.map((c) => ({ ...c, readRoles: read, writeRoles: write })) }));
    const roomRights = (read: string[]) => change((s) => ({ ...s, rooms: (s.rooms ?? []).map((r) => ({ ...r, channels: r.channels.map((c) => ({ ...c, readRoles: read })) })) }));
    const open = async (kind: 'house' | 'room', name: string, channelId: string) => {
      await until(() => !!row(kind, name), () => `der Chat „${name}“ steht nicht in der Liste`);
      row(kind, name)!.click();
      await until(() => openNow() === channelId, () => `„${name}“ ging nicht auf`);
      await rest();
      hideAppToast(); // the same sentence still up is not shown twice
      said.length = 0;
    };
    const closed = async (name: string, words: number) => {
      await until(() => openNow() === null, () => `der Chat „${name}“ steht noch offen`);
      await rest();
      const hits = said.filter((t) => t.includes(chatHiddenText(name))).length;
      if (hits !== words) throw new Error(`der Hinweis zu „${name}“ kam ${hits}-mal statt ${words}-mal (${said.join(' | ') || 'kein Hinweis'})`);
    };
    const focusInList = (kind: 'house' | 'room') => {
      const at = document.activeElement;
      if (!at || at === document.body) throw new Error('der Fokus steht nach dem Schließen auf nichts');
      if (row(kind, '') && !at.closest('[data-chat-row]')) throw new Error(`der Fokus steht nicht in der Liste, sondern auf „${(at.getAttribute('aria-label') ?? at.textContent ?? '').slice(0, 40)}“`);
    };
    const type = (text: string) => {
      const f = field();
      if (!f) throw new Error('kein Schreibfeld im offenen Chat');
      f.focus();
      const proto = f instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(f, text);
      f.dispatchEvent(new Event('input', { bubbles: true }));
    };
    /** The made-up house's room, to lay it again. */
    let rooms: NonNullable<Space['rooms']> = [];
    const all = ['founder', 'admin', 'guest'];
    const without = ['founder', 'admin'];
    try {
      await withoutCalls(ctx.signal, async () => {
        await ctx.step('free', async () => {
          if (!way) throw new Error('diese App bietet den Weg durch ihre Seiten nicht an');
          layMadeUpHouse({ id, me: identity.deviceId, role: 'guest', others: [{ deviceId: 'testlauf-kollege', role: 'guest' }], channels: [{ id: chat, readRoles: all, writeRoles: all }], room: { id: room, folder: `ordner-${nonce}` } });
          change((s) => ({
            ...s,
            channels: [...s.channels, { ...s.channels[0], id: `${chat}-2`, name: 'Testlauf Zweiter' }],
            rooms: (s.rooms ?? []).map((r) => ({ ...r, channels: [{ ...s.channels[0], id: roomChat, name: 'Testlauf Raum-Chat' }] })),
          }));
          rooms = house().rooms ?? [];
          way.link(id, 'chats');
          await until(() => way.house()?.tab === 'chats' && way.house()?.spaceId === id, () => 'die Chats des Prüf-Hauses gingen nicht auf');
        });
        await ctx.step('house', async () => {
          await open('house', HOUSE_CHAT, chat);
          type('Testlauf angefangen');
          await rest();
          change((s) => ({ ...s, channels: s.channels.map((c) => (c.id === chat ? { ...c, readRoles: without } : c)) }));
          await closed(HOUSE_CHAT, 1);
          if (field()) throw new Error('das Schreibfeld des geschlossenen Chats steht noch da');
          if (row('house', HOUSE_CHAT)) throw new Error('der Chat steht noch in der Liste');
          focusInList('house');
          if (readDraft(`space-chat:${chat}`) !== 'Testlauf angefangen') throw new Error('der angefangene Text ist weg');
          said.length = 0;
          rights(all, all);
          await until(() => !!row('house', HOUSE_CHAT), () => 'mit dem Recht kam der Chat nicht in die Liste zurück');
          await rest();
          if (openNow() || said.length) throw new Error(openNow() ? 'der Chat ging von selbst wieder auf' : `ein Hinweis bei der Rückkehr des Rechts: ${said[0]}`);
        });
        await ctx.step('write', async () => {
          await open('house', HOUSE_CHAT, chat);
          if (field()?.value !== 'Testlauf angefangen') throw new Error('der angefangene Text steht nicht wieder im Feld');
          rights(all, without);
          await until(() => !field(), () => 'das Schreibfeld blieb ohne Schreibrecht stehen');
          await rest();
          if (openNow() !== chat || said.length) throw new Error('ohne Schreibrecht schloss sich der Chat, das Leserecht galt weiter');
          rights(all, all);
          await until(() => !!field(), () => 'mit dem Schreibrecht kam das Feld nicht zurück');
        });
        await ctx.step('own', async () => {
          const next = { ...house(), channels: house().channels.map((c) => (c.id === chat ? { ...c, readRoles: without } : c)) };
          noteOwnHouseChange(next);
          change(() => next);
          await closed(HOUSE_CHAT, 0);
          rights(all, all);
        });
        await ctx.step('report', async () => {
          const author = 'testlauf-kollege';
          const msg: SpaceChatMessage = { id: `msg-${nonce}`, channelId: chat, authorId: author, authorName: 'Testlauf' as SpaceChatMessage['authorName'], text: `Testlauf gemeldet ${nonce}`, timestamp: new Date().toISOString(), type: 'text' };
          if (!await saveSpaceChatMessage(chat, msg)) throw new Error('die Nachricht des anderen ließ sich nicht ablegen');
          await open('house', HOUSE_CHAT, chat);
          const flag = () => [...root().querySelectorAll<HTMLButtonElement>(`[data-space-chat-msg="${msg.id}"] button`)].find((b) => b.getAttribute('aria-label') === i18n.t('spaces.reportMessage'));
          await until(() => !!flag(), () => 'die Nachricht des anderen hat keinen Knopf zum Melden');
          flag()!.click();
          const sheet = () => openDialogs().find((d) => (d.textContent ?? '').includes(msg.text));
          await until(() => !!sheet(), () => 'der Bogen zum Melden ging nicht auf');
          change((s) => ({ ...s, channels: s.channels.map((c) => (c.id === chat ? { ...c, readRoles: without } : c)) }));
          await purgeChannelData(chat);
          await closed(HOUSE_CHAT, 1);
          if (!sheet()) throw new Error('der angefangene Bogen ging mit dem Chat zu oder verlor die Nachricht');
          [...sheet()!.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === i18n.t('common.cancel'))?.click();
          await until(() => !sheet(), () => 'der Bogen ging nicht zu');
          await rest();
          focusInList('house');
          rights(all, all);
        });
        await ctx.step('deleted', async () => {
          await open('house', HOUSE_CHAT, chat);
          type('Testlauf weg');
          await rest();
          change((s) => ({ ...s, channels: s.channels.filter((c) => c.id !== chat), listDeletedIds: [...(s.listDeletedIds ?? []), chat] }));
          void purgeChannelData(chat);
          await closed(HOUSE_CHAT, 1);
          if (readDraft(`space-chat:${chat}`)) throw new Error('der angefangene Text des gelöschten Chats blieb auf dem Gerät');
        });
        await ctx.step('room', async () => {
          await until(() => !!button('Testlauf Raum'), () => 'der Raum steht nicht bei den Chats');
          button('Testlauf Raum')!.click();
          await until(() => way!.house()?.roomId === room, () => 'der Raum ging nicht auf');
          await open('room', 'Testlauf Raum-Chat', roomChat);
          roomRights(without);
          await closed('Testlauf Raum-Chat', 1);
          if (way!.house()?.roomId !== room) throw new Error('der Chat schloss nicht zum Raum');
          roomRights(all);
          await open('room', 'Testlauf Raum-Chat', roomChat);
          change((s) => ({ ...s, rooms: [] }));
          await closed('Testlauf Raum-Chat', 1);
          if (way!.house()?.roomId) throw new Error('der Raum, den es nicht mehr gibt, steht noch offen');
        });
        const ROOM = 'Testlauf Raum';
        const SUB = 'Testlauf Unterraum';
        const sub = `unterraum-${id}`;
        const roomRow = (name: string) => [...root().querySelectorAll<HTMLButtonElement>('[data-room-row]')].find((b) => shown(b) && b.innerText.includes(name));
        const roomNow = () => way!.house()?.roomId ?? null;
        /** Both rooms as they were, this person in them. */
        const layRooms = () => change((s) => ({
          ...s, listDeletedIds: undefined,
          rooms: [
            { ...rooms[0], id: room, name: ROOM, channels: [] },
            { ...rooms[0], id: sub, name: SUB, parentRoomId: room, channels: [{ ...rooms[0].channels[0], id: roomChat, name: 'Testlauf Raum-Chat', readRoles: all }] },
          ],
        }));
        const openRoomPage = async (name: string, roomId: string) => {
          await until(() => !!roomRow(name), () => `der Raum „${name}“ steht nicht in der Liste`);
          roomRow(name)!.click();
          await until(() => roomNow() === roomId, () => `der Raum „${name}“ ging nicht auf`);
          await rest();
          hideAppToast();
          said.length = 0;
        };
        const roomClosed = async (from: string, name: string, to: string | null, words: string[]) => {
          await until(() => roomNow() !== from, () => `der Raum „${name}“ steht noch offen`);
          await rest();
          if (roomNow() !== to) throw new Error(`„${name}“ schloss nicht ${to ? 'zum Raum darüber' : 'zu den Chats des Hauses'}`);
          if (said.join(' | ') !== words.join(' | ')) throw new Error(`Hinweise beim Schließen von „${name}“: ${said.join(' | ') || 'keiner'}`);
          const at = document.activeElement;
          if (words.length && (!at || at === document.body)) throw new Error('der Fokus steht nach dem Schließen auf nichts');
        };
        await ctx.step('page', async () => {
          for (const tab of ['roomSubTabChats', 'roomSubTabFiles', 'roomSubTabDownloads'] as const) {
            layRooms();
            await openRoomPage(ROOM, room);
            await until(() => !!button(i18n.t(`spaces.${tab}`)), () => `kein Reiter „${i18n.t(`spaces.${tab}`)}“ im Raum`);
            button(i18n.t(`spaces.${tab}`))!.click();
            await rest();
            change((s) => ({ ...s, rooms: [] }));
            await roomClosed(room, ROOM, null, [roomHiddenText(ROOM)]);
          }
          said.length = 0;
          layRooms();
          await rest();
          if (roomNow() || said.length) throw new Error('der Raum ging mit dem Recht von selbst wieder auf oder ein Hinweis kam');
          await openRoomPage(ROOM, room);
          button(i18n.t('spaces.roomSubTabChats'))!.click();
          await rest();
        });
        await ctx.step('above', async () => {
          await openRoomPage(SUB, sub);
          change((s) => ({ ...s, rooms: (s.rooms ?? []).map((r) => (r.id === sub ? { ...r, memberIds: [], creatorId: 'testlauf-kollege', moderatorId: undefined, visibleRoles: undefined } : r)) }));
          await roomClosed(sub, SUB, room, [roomHiddenText(SUB)]);
          layRooms();
          await openRoomPage(SUB, sub);
          change((s) => ({ ...s, rooms: (s.rooms ?? []).filter((r) => r.id !== sub) }));
          await roomClosed(sub, SUB, room, [roomHiddenText(SUB)]);
          layRooms();
          await openRoomPage(SUB, sub);
          change((s) => ({ ...s, rooms: [] }));
          await roomClosed(sub, SUB, null, [roomHiddenText(SUB)]);
          layRooms();
          await openRoomPage(ROOM, room);
          await openRoomPage(SUB, sub);
          await open('room', 'Testlauf Raum-Chat', roomChat);
          change((s) => ({ ...s, rooms: (s.rooms ?? []).filter((r) => r.id !== sub) }));
          await roomClosed(sub, SUB, room, [chatHiddenText('Testlauf Raum-Chat')]);
          if (openNow()) throw new Error('der Chat des Raums steht noch offen');
        });
        await ctx.step('own-room', async () => {
          hideAppToast();
          said.length = 0;
          const next = { ...house(), rooms: [] };
          noteOwnHouseChange(next);
          change(() => next);
          await roomClosed(room, ROOM, null, []);
        });
        await ctx.step('house-change', async () => {
          layRooms();
          await openRoomPage(ROOM, room);
          layMadeUpHouse({ id: other, me: identity.deviceId, role: 'guest', others: [], channels: [{ id: `ch-${other}`, readRoles: all, writeRoles: all }] });
          way!.link(other, 'chats');
          await until(() => way!.house()?.spaceId === other && !roomNow(), () => 'das andere Haus ging nicht auf, oder der Raum steht darin noch offen');
          await rest(1_000);
          if (said.length) throw new Error(`ein Hinweis beim Wechsel in ein anderes Haus: ${said.join(' | ')}`);
          way!.link(id, 'chats');
          await until(() => way!.house()?.spaceId === id && !!roomRow(ROOM), () => 'der Raum steht nach dem Rückweg nicht mehr in der Liste');
          await rest();
          if (said.length) throw new Error(`ein Hinweis beim Rückweg: ${said.join(' | ')}`);
        });
        await ctx.step('jump', async () => {
          layRooms();
          change((s) => ({
            ...s,
            reports: [{ id: `rep-${nonce}`, spaceId: id, type: 'message', targetId: `msg-${nonce}`, channelId: roomChat, preview: 'Testlauf', targetRoleId: 'guest', reporterId: 'testlauf-kollege', reporterAnonymous: false, createdAt: new Date().toISOString() }],
          }) as Space);
          way!.link(id, 'reports');
          const go = () => button(i18n.t('spaces.reportOpenMessage'));
          const words = i18n.t('spaces.reportChatHidden') as string;
          const stays = async (why: string) => {
            await until(() => !!go(), () => 'die Meldung steht nicht unter „Meldungen“');
            await rest();
            hideAppToast();
            said.length = 0;
            go()!.click();
            await rest(1_000);
            if (said.join(' | ') !== words) throw new Error(`${why}: Hinweise ${said.join(' | ') || 'keiner'}`);
            if (way!.house()?.tab !== 'reports' || roomNow() || openNow()) throw new Error(`${why}: der Sprung führte von den Meldungen weg`);
          };
          roomRights(without);
          await stays('Chat ohne Leserecht');
          change((s) => ({ ...s, rooms: [] }));
          await stays('Chat, den es nicht mehr gibt');
          layRooms();
          await rest();
          said.length = 0;
          go()!.click();
          await until(() => openNow() === roomChat, () => 'mit dem Recht führt der Sprung nicht in den Chat');
          if (said.length) throw new Error(`ein Hinweis beim erlaubten Sprung: ${said[0]}`);
        });
      });
    } finally {
      offToasts();
      way?.open('dashboard');
      await rest();
      for (const h of [id, other]) dropMadeUpHouse(h);
      await Promise.all([chat, roomChat].map((c) => purgeChannelData(c)));
    }
  },
});
