/**
 * 7234, run by `chat.mirror-unread`: what another own device hands on is given
 * to the chat mirror by hand, and the real Menschen screen, drawn off the page
 * before it, has to show it. The conversation is made up and gone at the end.
 */
import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import { deriveRoomId } from '@/app/auth/share';
import { loadIdentity } from '@/app/auth/identity';
import { chatMirrorPot, mirrorRoomOf } from '@/app/lib/chat-mirror-sync';
import { clearHistory, loadPersistedChats, removePersistedChat, savePersistedChat, type StoredMessage } from '@/app/lib/chats';
import { peopleAct } from '@/app/lib/core/people-core';
import { loadMenschenEntries } from '@/app/lib/menschen';
import { lookFor, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';

export interface MirrorUnreadRun {
  open(): Promise<void>;
  twice(): Promise<void>;
  own(): Promise<void>;
  read(): Promise<void>;
  old(): Promise<void>;
  done(): void;
}

export function mirrorUnreadRun(nonce: string, signal: AbortSignal): MirrorUnreadRun {
  const me = loadIdentity()?.deviceId;
  if (!me) throw new Error('keine Identität auf diesem Gerät');
  const id = `testlauf-${nonce}-p`;
  const room = mirrorRoomOf(deriveRoomId(me, id));
  const until = lookFor(signal);
  const base = Date.now() - 60_000;
  let n = 0;
  const message = (name: string, sender: 'me' | 'them' = 'them'): StoredMessage => ({
    id: `testlauf-${nonce}-${name}`, text: `Testlauf ${nonce} ${name}`, sender, timestamp: '08:00', at: base + ++n * 1000, status: 'delivered', type: 'text',
  });
  const arrives = (m: StoredMessage, live = true) => Promise.resolve(chatMirrorPot.applyUpsert({ roomId: room, message: m }, { live }));
  const unread = () => loadPersistedChats().find((c) => c.id === id)?.unreadCount ?? null;
  const counts = (want: number, what: string) => {
    if (unread() !== want) throw new Error(`${what}: ${unread()} ungelesen statt ${want}`);
  };
  const clear = () => {
    clearHistory(room);
    removePersistedChat(id);
    peopleAct('read', { op: 'drop', id });
  };
  const lay = () => {
    savePersistedChat({ id, name: `Testlauf ${nonce}`, avatarUrl: '', isGroup: false, lastMessage: '', roomId: room, time: '', sortKey: Date.now(), unreadCount: 0 });
  };
  const first = message('eins');

  return {
    async open() {
      lay();
      // A locked child's list holds approved people only; the count is looked at there all the same.
      const listed = loadMenschenEntries().some((e) => e.id === id);
      const { default: MenschenScreen } = await import('@/app/components/MenschenScreen');
      const nothing = () => {};
      const { host, root, done } = probeRoot(signal, SCREEN);
      try {
        flushSync(() => root.render(h(MenschenScreen, {
          onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenMenschenSettings: nothing,
        })));
        const row = () => [...host.querySelectorAll<HTMLElement>('li, [role="listitem"]')].find((r) => r.textContent?.includes(`Testlauf ${nonce}`));
        const drawn = listed && !!row();
        await arrives(first);
        counts(1, 'nach der Nachricht');
        if (!drawn) return;
        await until('die offene Liste zeigt den Text der Nachricht nicht', () => (row()?.textContent?.includes(first.text) ? row() : undefined));
        await until('die offene Liste zeigt keine Ungelesen-Zahl', () => [...(row()?.querySelectorAll<HTMLElement>('*') ?? [])].find((e) => e.children.length === 0 && e.textContent?.trim() === '1'));
      } finally {
        done();
      }
    },
    async twice() {
      await arrives(first);
      counts(1, 'nach derselben Nachricht noch einmal');
    },
    async own() {
      await arrives(message('ich', 'me'));
      counts(1, 'nach einer eigenen Nachricht');
    },
    async read() {
      const late = message('spaet');
      const next = message('danach');
      // Read on this device: the mark names what stood there.
      peopleAct('chats', { op: 'clear', id });
      await arrives(late);
      peopleAct('read', { op: 'mark', id, now: Date.now() });
      peopleAct('chats', { op: 'clear', id });
      clearHistory(room);
      // The same messages come again, without the history they stood in.
      await arrives(first);
      await arrives(late);
      counts(0, 'nach schon gelesenen Nachrichten');
      await arrives(next, false);
      counts(1, 'nach einer Nachricht, die nach dem Lesen kam');
    },
    async old() {
      clear();
      lay();
      await arrives(message('alt'), false);
      counts(0, 'nach einer alten Nachricht ohne Lese-Marke');
    },
    done: clear,
  };
}
