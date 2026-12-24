/**
 * 6660 — who wrote it in a group chat (card 4.87), run by
 * `connection.group-sender`: a made-up group of this device, its messages
 * written into the device's own history and drawn by the real chat screen.
 * Nothing is sent, nothing goes to the own devices; everything made here is
 * taken away again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { UserIdentity } from '@/app/auth/identity';
import { loadContacts } from '@/app/auth/contacts';
import { ownDisplayName, resolveGroupSenderName, resolveKnownSenderName } from '@/app/lib/app-helpers';
import { clearChatLocal, saveHistory, type StoredMessage } from '@/app/lib/chats';
import { clockStamp } from '@/app/lib/clock-format';
import { deleteGroupMembers, saveGroupMembers, type GroupMember } from '@/app/lib/menschen-group-members';
import { wireName } from '@/app/lib/shareable-name';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { freshAccount } from '@/app/lib/testmode/virtual-accounts';

export interface GroupSenderRun {
  /** The order of names for one sender, never the device id. */
  names(): Promise<void>;
  /** Picture and name beside every message of somebody else. */
  chat(): Promise<void>;
  /** A tap on the picture, and on the name, opens the member window. */
  open(): Promise<void>;
  /** A name that comes later stands at the old messages too. */
  later(): Promise<void>;
  end(): void;
}

export async function groupSenderRun(me: UserIdentity, signal: AbortSignal): Promise<GroupSenderRun> {
  const { default: ChatScreen } = await import('@/app/components/ChatScreen');
  // Real device ids (the hash of a key made for the run): only those are told from a name.
  const [mia, ben, gone, late] = (await Promise.all([freshAccount(), freshAccount(), freshAccount(), freshAccount()])).map((a) => a.id);
  const groupId = `group-testlauf-${crypto.randomUUID()}`;
  const otherGroup = `group-testlauf-${crypto.randomUUID()}`;
  const unknown = i18n.t('menschen.unknownLabel');
  const row = (deviceId: string, name: string, role: GroupMember['role'] = 'member'): GroupMember => ({ deviceId, displayName: wireName(name), role });
  const members = [row(me.deviceId, '', 'owner'), row(mia, 'Mia alt'), row(ben, 'Ben Testlauf')];
  let undraw: (() => void) | null = null;

  const until = async (ok: () => boolean, ms = 10_000) => {
    for (const stop = Date.now() + ms; Date.now() < stop && !signal.aborted;) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return ok();
  };
  const name = (id: string, wire?: string, group = groupId) => resolveGroupSenderName({ groupId: group, senderDeviceId: id, wireName: wire, myDeviceId: me.deviceId });
  const must = (got: string, want: string, when: string) => {
    if (got !== want) throw new Error(`${when}: „${got}" statt „${want}"`);
  };

  // What the receive path files: the travelling name as it came, also none or the bare id.
  const from: Array<[string, string, string | undefined]> = [
    ['mia', mia, 'Mia Testlauf'], ['ben', ben, ben], ['gone', gone, 'Gerd Testlauf'], ['late', late, undefined],
  ];
  const at = Date.now();
  const line = (id: string, rest: Partial<StoredMessage>): StoredMessage => ({
    id: `${groupId}-${id}`, text: `Testlauf ${id}`, sender: 'them', timestamp: clockStamp(at), at, status: 'delivered', type: 'text', ...rest,
  });

  const end = () => {
    undraw?.();
    clearChatLocal(groupId);
    deleteGroupMembers(groupId);
    deleteGroupMembers(otherGroup);
  };

  const draw = async (): Promise<HTMLElement> => {
    const { host, root, done } = probeRoot(signal, 'position:fixed;inset:0;z-index:1;background:var(--background)');
    undraw = () => { undraw = null; done(); };
    const noop = () => {};
    const no = async () => false as const;
    flushSync(() => root.render(createElement(ChatScreen, {
      chatId: groupId, chatName: 'Testlauf Gruppe', chatAvatar: '', isGroup: true, roomId: groupId, onBack: noop,
      p2pStatus: 'disconnected', p2pError: null,
      sendP2PMessage: no, sendP2PFile: no, sendP2PEdit: no, sendP2PDelete: no, sendP2PChatClear: no,
      registerMessageHandler: noop, unregisterMessageHandler: noop, registerStatusHandler: noop, unregisterStatusHandler: noop,
      registerEditHandler: noop, unregisterEditHandler: noop, registerDeleteHandler: noop, unregisterDeleteHandler: noop,
      registerClearHandler: noop, unregisterClearHandler: noop,
      sendCallSignal: no, connectCallRoom: noop, registerCallSignalHandler: noop, unregisterCallSignalHandler: noop, setActiveCallRooms: noop,
      onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
    })));
    if (!await until(() => host.querySelectorAll('[data-msg-id]').length === from.length + 1)) {
      throw new Error(`der Gruppen-Chat zeigt ${host.querySelectorAll('[data-msg-id]').length} statt ${from.length + 1} Nachrichten`);
    }
    return host;
  };
  const message = (host: HTMLElement, id: string) => {
    const el = host.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(`${groupId}-${id}`)}"]`);
    if (!el) throw new Error(`die Nachricht „${id}" steht nicht im Chat`);
    return el;
  };
  const picture = (el: HTMLElement, who: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${CSS.escape(i18n.t('menschen.openProfile', { name: who }))}"]`);
  const nameButton = (el: HTMLElement, who: string) =>
    [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === who && !b.hasAttribute('aria-label'));
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.textContent?.includes(i18n.t('groupProfile.memberTitle')));

  let host: HTMLElement | null = null;
  try {
    saveGroupMembers(groupId, members);
    saveGroupMembers(otherGroup, [row(late, 'Name der anderen Gruppe')]);
    const wrote = saveHistory(groupId, [
      ...from.map(([id, senderDeviceId, senderLabel]) => line(id, { senderDeviceId, senderLabel })),
      line('own', { sender: 'me' }),
    ], { mirror: false });
    if (wrote.outcome !== 'written') throw new Error(`der Verlauf der Test-Gruppe wurde nicht gespeichert (${wrote.outcome})`);
  } catch (err) {
    end();
    throw err;
  }

  return {
    end,
    async names() {
      must(name(me.deviceId, 'falscher Name'), ownDisplayName(), 'das eigene Gerät');
      must(name(mia, ' Mia Testlauf '), 'Mia Testlauf', 'mitgereister Name');
      must(name(ben, ben), 'Ben Testlauf', 'mitgereist ist nur die Geräte-Kennung');
      must(name(ben), 'Ben Testlauf', 'mitgereist ist kein Name');
      must(name(late), unknown, 'niemand kennt einen Namen in dieser Gruppe');
      must(name(late, late), unknown, 'niemand kennt einen Namen, mitgereist ist die Geräte-Kennung');
      must(name(late, undefined, otherGroup), 'Name der anderen Gruppe', 'die Gruppe, in der der Name steht');
      // A contact this device already has: what I know wins over what travels.
      const known = loadContacts().find((c) => c.displayName && resolveKnownSenderName(c.deviceId) && resolveKnownSenderName(c.deviceId) !== c.alId);
      if (known) must(name(known.deviceId, 'fremder Name'), resolveKnownSenderName(known.deviceId)!, 'ein eigener Kontakt');
    },
    async chat() {
      host = await draw();
      const want: Record<string, string> = { mia: 'Mia Testlauf', ben: 'Ben Testlauf', gone: 'Gerd Testlauf', late: unknown };
      for (const [id, deviceId] of from) {
        const el = message(host, id);
        if (!el.textContent?.includes(want[id])) throw new Error(`über der Nachricht „${id}" steht nicht „${want[id]}", sondern „${el.textContent}"`);
        const shown = `${el.textContent} ${[...el.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')).join(' ')}`;
        if (shown.includes(deviceId)) throw new Error(`bei „${want[id]}" steht die Geräte-Kennung`);
        const pic = picture(el, want[id]);
        if (id === 'gone' || id === 'late') {
          if (pic) throw new Error(`„${want[id]}" ist nicht in der Gruppe, das Bild lässt sich trotzdem antippen`);
          continue;
        }
        if (!pic) throw new Error(`neben der Nachricht von „${want[id]}" steht kein Bild zum Antippen`);
        const box = pic.getBoundingClientRect();
        if (box.width < 44 || box.height < 44) throw new Error(`das Bild neben „${want[id]}" ist nur ${Math.round(box.width)} × ${Math.round(box.height)} px groß`);
      }
      const own = message(host, 'own');
      if (own.querySelector(`button[aria-label="${CSS.escape(i18n.t('menschen.openProfile', { name: ownDisplayName() }))}"]`)) throw new Error('neben der eigenen Nachricht steht ein Bild');
    },
    async open() {
      if (!host) throw new Error('der Gruppen-Chat steht nicht');
      const el = message(host, 'ben');
      for (const [what, button] of [['das Bild', picture(el, 'Ben Testlauf')], ['den Namen', nameButton(el, 'Ben Testlauf')]] as const) {
        if (!button) throw new Error(`„${what}" fehlt an der Nachricht`);
        // A finger's press first: the name tells a tap from a long press by it.
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        button.click();
        if (!await until(() => !!dialog()?.textContent?.includes('Ben Testlauf'))) throw new Error(`ein Tippen auf ${what} öffnet das Fenster des Mitglieds nicht`);
        dialog()!.querySelector<HTMLButtonElement>(`button[aria-label="${CSS.escape(i18n.t('common.cancel'))}"]`)?.click();
        if (!await until(() => !dialog())) throw new Error('das Fenster des Mitglieds geht nicht wieder zu');
      }
      message(host, 'ben');
    },
    async later() {
      if (!host) throw new Error('der Gruppen-Chat steht nicht');
      const now = host;
      saveGroupMembers(groupId, [...members, row(late, 'Lea Testlauf')]);
      if (!await until(() => !!message(now, 'late').textContent?.includes('Lea Testlauf'))) {
        throw new Error(`ein später gelernter Name steht nicht an der alten Nachricht, dort steht „${message(now, 'late').textContent}"`);
      }
      if (!picture(message(now, 'late'), 'Lea Testlauf')) throw new Error('das Bild des neuen Mitglieds lässt sich nicht antippen');
    },
  };
}
