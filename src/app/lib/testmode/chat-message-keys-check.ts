/**
 * 7205 — the messages of a chat by keyboard (card 0 0.3, 0.1.33), run by
 * `connection.chat-message-keys`: a made-up group of this device drawn by the
 * real chat screen, off the page. Nothing is sent, changed or deleted; the
 * made-up history is taken away again at the end.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { clearChatLocal, saveHistory, type StoredMessage } from '@/app/lib/chats';
import { clockStamp } from '@/app/lib/clock-format';
import { lookFor, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const COUNT = 6;

export interface ChatMessageKeysRun {
  /** The messages are one Tab stop, the newest first, and it says its text. */
  stop(): Promise<void>;
  /** Arrows, Home and End go from message to message; the stop goes along. */
  arrows(): Promise<void>;
  /** Enter and Space open the menu at its first entry; Esc leads back to the message. */
  menu(): Promise<void>;
  /** Enter on something a message holds (a link, a player) opens no menu. */
  inside(): Promise<void>;
  /** Every message holds a named menu button for a screen reader, outside the Tab order; its press opens the menu. */
  reader(): Promise<void>;
  end(): void;
}

export async function chatMessageKeysRun(signal: AbortSignal): Promise<ChatMessageKeysRun> {
  const { default: ChatScreen } = await import('@/app/components/ChatScreen');
  const until = lookFor(signal);
  const chatId = `group-testlauf-${crypto.randomUUID()}`;
  const at = Date.now();
  const idOf = (i: number) => `${chatId}-${i}`;
  const line = (i: number): StoredMessage => ({
    id: idOf(i), text: `Testlauf ${i}`, sender: i % 2 ? 'me' : 'them', senderLabel: 'Testlauf',
    timestamp: clockStamp(at), at, status: 'delivered', type: 'text',
  });
  const wrote = saveHistory(chatId, Array.from({ length: COUNT }, (_, i) => line(i)), { mirror: false });
  if (wrote.outcome !== 'written') {
    clearChatLocal(chatId);
    throw new Error(`der Verlauf der Test-Gruppe wurde nicht gespeichert (${wrote.outcome})`);
  }
  const { host, root, done } = probeRoot(signal, SCREEN);
  const end = () => { done(); clearChatLocal(chatId); };

  const box = (i: number) => host.querySelector<HTMLElement>(`[data-message-stop="${idOf(i)}"]`)!;
  const stops = () => [...host.querySelectorAll<HTMLElement>('[data-message-stop][tabindex="0"]')];
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
  const press = (el: HTMLElement, key: string) => {
    flushSync(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  };
  const standsAt = (i: number, after: string) => {
    if (document.activeElement !== box(i)) throw new Error(`nach ${after} steht der Fokus nicht auf Nachricht ${i}`);
    const now = stops();
    if (now.length !== 1 || now[0] !== box(i)) throw new Error(`nach ${after} ist nicht genau Nachricht ${i} mit Tab erreichbar`);
    const named = box(i).getAttribute('aria-labelledby');
    if (!named || document.getElementById(named) !== box(i)) throw new Error(`Nachricht ${i} hat für den Screenreader keinen Namen`);
  };

  const noop = () => {};
  const no = async () => false as const;
  try {
    flushSync(() => root.render(createElement(ChatScreen, {
      chatId, chatName: 'Testlauf Gruppe', chatAvatar: '', isGroup: true, roomId: chatId, onBack: noop,
      p2pStatus: 'disconnected', p2pError: null,
      sendP2PMessage: no, sendP2PFile: no, sendP2PEdit: no, sendP2PDelete: no, sendP2PChatClear: no,
      registerMessageHandler: noop, unregisterMessageHandler: noop, registerStatusHandler: noop, unregisterStatusHandler: noop,
      registerEditHandler: noop, unregisterEditHandler: noop, registerDeleteHandler: noop, unregisterDeleteHandler: noop,
      registerClearHandler: noop, unregisterClearHandler: noop,
      sendCallSignal: no, connectCallRoom: noop, registerCallSignalHandler: noop, unregisterCallSignalHandler: noop, setActiveCallRooms: noop,
      onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
    })));
    await until('der Chat zeigt die Nachrichten nicht', () => host.querySelectorAll('[data-msg-id]').length === COUNT);
  } catch (err) {
    end();
    throw err;
  }

  return {
    async stop() {
      const now = stops();
      if (now.length !== 1) throw new Error(`${now.length} Nachrichten sind mit Tab erreichbar statt einer`);
      if (now[0] !== box(COUNT - 1)) throw new Error('mit Tab erreicht man nicht die neueste Nachricht');
      now[0].focus({ preventScroll: true });
      standsAt(COUNT - 1, 'Tab');
    },
    async arrows() {
      const last = COUNT - 1;
      for (const [key, from, to] of [['ArrowUp', last, last - 1], ['ArrowUp', last - 1, last - 2], ['ArrowDown', last - 2, last - 1], ['Home', last - 1, 0], ['End', 0, last]] as const) {
        press(box(from), key);
        standsAt(to, key);
      }
    },
    async menu() {
      for (const key of ['Enter', ' ']) {
        const name = key === ' ' ? 'Leertaste' : key;
        const from = box(2);
        from.focus({ preventScroll: true });
        press(from, key);
        const open = await until(`${name} auf einer Nachricht öffnet das Menü nicht`, menu);
        const first = open.querySelector('[role="menuitem"]');
        await until(`nach ${name} steht der Fokus nicht auf dem ersten Eintrag`, () => !!first && document.activeElement === first);
        press(document.activeElement as HTMLElement, 'Escape');
        await until('das Menü geht mit Esc nicht zu', () => !menu());
        await until('nach Esc steht der Fokus nicht wieder auf der Nachricht', () => document.activeElement === from);
      }
    },
    async inside() {
      // Whether a link can be tapped is the person's own setting: any part of the message stands in for it.
      const part = box(3).querySelector<HTMLElement>('p:last-of-type');
      if (!part) throw new Error('der Text der Nachricht fehlt');
      press(part, 'Enter');
      if (menu()) throw new Error('eine Taste in der Nachricht öffnet das Menü der Nachricht');
    },
    async reader() {
      for (let i = 0; i < COUNT; i++) {
        const own = [...box(i).querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')];
        if (own.length !== 1 || !own[0].textContent?.trim()) throw new Error(`Nachricht ${i} hat keinen benannten Menü-Knopf für den Screenreader`);
        if (own[0].tabIndex !== -1) throw new Error(`der Menü-Knopf von Nachricht ${i} ist ein eigener Halt der Tabulator-Taste`);
      }
      flushSync(() => { box(1).querySelector<HTMLElement>('button[aria-haspopup="menu"]')!.click(); });
      const open = await until('ein Druck auf den Menü-Knopf öffnet das Menü nicht', menu);
      await until('nach dem Druck steht der Fokus nicht auf dem ersten Eintrag', () => {
        const first = open.querySelector('[role="menuitem"]');
        return !!first && document.activeElement === first;
      });
      press(document.activeElement as HTMLElement, 'Escape');
      await until('das Menü geht mit Esc nicht zu', () => !menu());
      await until('nach Esc steht der Fokus nicht auf der Nachricht', () => document.activeElement === box(1));
    },
    end,
  };
}
