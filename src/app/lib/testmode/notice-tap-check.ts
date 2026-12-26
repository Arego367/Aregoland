/**
 * 7100 (card 4 4.69) — a tapped „Neue Nachricht" opens the chat it reports, run
 * by `connection.notice-tap-chat`. Two made-up chats: one with an unread message
 * from four minutes ago, one whose reported message is not here yet. The target
 * is built as a notice builds it, carried through the shell's text and resolved
 * by the app's own `resolveTargetChat`. Nothing is sent; both chats and the
 * Kreis mark go again at the end.
 */

import { loadPersistedChats, removePersistedChat, savePersistedChat, type PersistedChat } from '@/app/lib/chats';
import { kreisNewsKeys, noteKreisNews, takeKreisNews } from '@/app/lib/kreis-news';
import { resolveTargetChat } from '@/app/lib/notification-start';
import { claimNotificationTapFor, decodeNotificationTarget, dropNotificationTap, noteNotificationTap } from '@/app/lib/notification-tap';
import { coarseWakeTarget, encodeNotificationTarget, NOTICE_LEAD_MS, type NotificationTarget } from '@/app/lib/notification-target';
import { wakeChatFields } from '@/app/lib/signal/wake-chat-tag';

const MIN = 60_000;

export interface NoticeTapRun {
  /** The wake's tags name the chat — it opens, not the one with older unread. */
  tagged(): Promise<void>;
  /** Tags of no chat here: no chat is guessed. */
  unknown(): Promise<void>;
  /** A tap waiting on the list: another chat's message does not redeem it, the reported one's does. */
  waiting(): Promise<void>;
  /** Without tags only what came with the notice counts. */
  untagged(): void;
  /** Older Kreis news is not what a new Kreis notice reports. */
  kreis(): void;
  end(): void;
}

export function noticeTapRun(): NoticeTapRun {
  const tag = crypto.randomUUID();
  const older = `testlauf-aelter-${tag}`;
  const reported = `testlauf-gemeldet-${tag}`;
  const group = `testlauf-kreis-${tag}`;
  const chat = (id: string, sortKey: number, unreadCount: number): PersistedChat => ({
    id, name: 'Testlauf', avatarUrl: '', isGroup: false, lastMessage: 'Testlauf', time: '', sortKey, unreadCount, roomId: `raum-${id}`,
  });
  savePersistedChat(chat(older, Date.now() - 4 * MIN, 1));
  savePersistedChat(chat(reported, Date.now() - 60 * MIN, 0));

  /** As the page gets it: the shell's text, decoded. */
  const arrived = (target: NotificationTarget | null): NotificationTarget => {
    const back = target && decodeNotificationTarget(encodeNotificationTarget(target));
    if (!back) throw new Error('the notice target does not come back from the shell');
    return back;
  };
  const opens = (target: NotificationTarget | null): string => {
    const id = resolveTargetChat(arrived(target))?.id;
    return id === reported ? 'reported' : id === older ? 'older' : id ? 'another' : 'list';
  };
  const wake = async (key: string, kind = 'message') => {
    const f = await wakeChatFields([key]);
    if (!('chat_nonce' in f)) throw new Error('the wake-up carries no chat tag');
    return coarseWakeTarget(kind, f.chat_nonce, f.chat_tags.join('.'));
  };

  return {
    async tagged() {
      if (loadPersistedChats().find((c) => c.id === older)?.unreadCount !== 1) throw new Error('the older chat does not stand unread');
      for (const kind of ['message', 'file']) {
        const got = opens(await wake(`raum-${reported}`, kind));
        if (got !== 'reported') throw new Error(`a tapped ${kind} notice opens ${got}, not the chat it reports`);
      }
    },
    async unknown() {
      const got = opens(await wake(`raum-fremd-${tag}`));
      if (got !== 'list') throw new Error(`a notice about a chat not here yet opens ${got}, not the list`);
    },
    async waiting() {
      const target = arrived(await wake(`raum-${reported}`));
      try {
        noteNotificationTap(target);
        if (claimNotificationTapFor(older)) throw new Error("another chat's message redeems the waiting tap");
        if (!claimNotificationTapFor(reported)) throw new Error("the reported chat's message does not redeem the waiting tap");
        if (claimNotificationTapFor(reported)) throw new Error('the tap is redeemed twice');
      } finally {
        dropNotificationTap('test');
      }
    },
    untagged() {
      // A minute ahead, so no real chat of this device counts as fresh.
      const at = Date.now() + MIN;
      const before = opens(coarseWakeTarget('message', undefined, undefined, at));
      if (before !== 'list') throw new Error(`an untagged notice opens ${before} before its message is here`);
      // Anew: saving over a standing row keeps its unread count.
      removePersistedChat(reported);
      savePersistedChat(chat(reported, at - 1000, 1));
      const row = loadPersistedChats().find((c) => c.id === reported);
      if (row?.unreadCount !== 1 || row.sortKey !== at - 1000) throw new Error('the reported chat does not stand unread');
      const after = opens(coarseWakeTarget('message', undefined, undefined, at));
      if (after !== 'reported') throw new Error(`an untagged notice opens ${after} although its message is here`);
    },
    kreis() {
      const at = Date.now();
      noteKreisNews(group, 'moments', at - 4 * MIN);
      const target = arrived(coarseWakeTarget('moment', undefined, undefined, at));
      if (target.screen !== 'kreis' || target.at !== at) throw new Error('the Kreis notice loses its time');
      if (!kreisNewsKeys().includes(group)) throw new Error('the Kreis news was not noted');
      if (kreisNewsKeys(at - NOTICE_LEAD_MS).includes(group)) throw new Error('older Kreis news counts as the reported one');
    },
    end() {
      removePersistedChat(older);
      removePersistedChat(reported);
      if (kreisNewsKeys().includes(group)) takeKreisNews(group);
    },
  };
}
