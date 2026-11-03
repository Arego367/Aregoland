/**
 * Aregoland — where „An wen senden?" lives (cover sheet 4317). Rendered once
 * by the App.
 *
 * Two ways in:
 *   • a request from a screen (lib/send-to-chat-request.ts): a Wolke file's
 *     „In Chat senden", a phone-gallery tile;
 *   • „Teilen" → „Aregoland" from another app: the native share inbox
 *     (lib/native/device-gallery-bridge.ts) holds the copied files; as soon as
 *     something waits there and the app is unlocked, the dialog opens with the
 *     files on top (copy bar, one error line per file) and „In die Wolke
 *     legen" as the second button. No folder „Empfangen" (Aras 4317x).
 * A chosen chat: its files are handed over (lib/chat-file-handoff.ts), the App
 * opens the chat, and the chat sends them as a normal attachment. A share's
 * files leave the inbox when they were sent, laid into the Wolke or cancelled —
 * nothing stays behind in the app's storage.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import SendToChatDialog, { type SendFileRow } from '@/app/components/SendToChatDialog';
import CloudPlaceDialog from '@/app/components/CloudPlaceDialog';
import { buildSendTargets, chatIdOfTarget, type SendTarget } from '@/app/lib/send-targets';
import { loadPersistedChats } from '@/app/lib/chats';
import { loadContacts } from '@/app/auth/contacts';
import { handOffFilesToChat } from '@/app/lib/chat-file-handoff';
import { SEND_TO_CHAT_EVENT, type SendToChatRequest } from '@/app/lib/send-to-chat-request';
import {
  addSharedFilesListener, isDeviceGalleryAvailable, listSharedFiles, removeSharedFile, sharedFileAsFile,
  type SharedFile,
} from '@/app/lib/native/device-gallery-bridge';
import { showAppToast } from '@/app/lib/app-toast';

export interface SendToChatHostProps {
  /** A lock (PIN, account, update) covers the screen: nothing opens until it is gone. */
  locked: boolean;
  /** Open the chat with this target (an existing chat, or a contact's first one). */
  onOpenChat: (target: SendTarget) => void;
}

export default function SendToChatHost({ locked, onOpenChat }: SendToChatHostProps) {
  const { t } = useTranslation();
  const [request, setRequest] = useState<SendToChatRequest | null>(null);
  const [shared, setShared] = useState<SharedFile[]>([]);
  const [place, setPlace] = useState<null | { load: () => Promise<File[]>; fromShare: boolean }>(null);
  const [busy, setBusy] = useState(false);
  const [targetsVersion, setTargetsVersion] = useState(0);

  // Requests from the screens.
  useEffect(() => {
    const onRequest = (e: Event) => {
      const detail = (e as CustomEvent<SendToChatRequest>).detail;
      if (detail && typeof detail.load === 'function') {
        setTargetsVersion((v) => v + 1);
        setRequest(detail);
      }
    };
    window.addEventListener(SEND_TO_CHAT_EVENT, onRequest);
    return () => window.removeEventListener(SEND_TO_CHAT_EVENT, onRequest);
  }, []);

  // The share inbox: read at start and whenever it changes.
  const refreshShared = useCallback(async () => {
    if (!isDeviceGalleryAvailable()) return;
    const list = await listSharedFiles();
    setShared(list);
    if (list.length > 0) setTargetsVersion((v) => v + 1);
  }, []);
  useEffect(() => {
    if (!isDeviceGalleryAvailable()) return;
    void refreshShared();
    const off = addSharedFilesListener(() => void refreshShared());
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshShared(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { off(); document.removeEventListener('visibilitychange', onVisible); };
  }, [refreshShared]);

  const targets = useMemo<SendTarget[]>(() => {
    void targetsVersion;
    try {
      return buildSendTargets(loadPersistedChats(), loadContacts());
    } catch {
      return [];
    }
  }, [targetsVersion]);

  const sharedName = useCallback((f: SharedFile) => f.name
    || (f.text ? t('cloud.sendToChat.sharedTextName') : t('cloud.sendToChat.unnamedFile')), [t]);

  const sharedRows = useMemo<SendFileRow[]>(() => shared.map((f) => ({
    key: f.id,
    name: sharedName(f),
    sizeBytes: f.sizeBytes,
    copiedBytes: f.copiedBytes,
    state: f.state,
    error: f.state === 'failed'
      ? t(f.error === 'no_space' ? 'cloud.sendToChat.failedNoSpace'
        : f.error === 'too_many' ? 'cloud.sendToChat.failedTooMany'
          : 'cloud.sendToChat.failedUnreadable')
      : undefined,
  })), [shared, sharedName, t]);

  const loadShared = useCallback(async (): Promise<File[]> => {
    const out: File[] = [];
    for (const f of shared) {
      if (f.state !== 'ready') continue;
      const file = await sharedFileAsFile(f, sharedName(f));
      if (file) out.push(file);
    }
    if (out.length === 0) throw new Error(t('cloud.sendToChat.failedUnreadable'));
    return out;
  }, [shared, sharedName, t]);

  /** Empty the inbox — the share is done (sent, laid in, or cancelled). */
  const clearShared = useCallback(async () => {
    const ids = shared.map((f) => f.id);
    setShared([]);
    for (const id of ids) {
      try { await removeSharedFile(id); } catch { /* the next list shows it again */ }
    }
  }, [shared]);

  const pick = useCallback(async (target: SendTarget, load: () => Promise<File[]>, after: () => Promise<void> | void) => {
    setBusy(true);
    try {
      const files = await load();
      handOffFilesToChat(chatIdOfTarget(target), files);
      await after();
      onOpenChat(target);
    } catch (err) {
      showAppToast({ text: err instanceof Error ? err.message : t('cloud.sendToChat.failedUnreadable'), type: 'danger' });
    } finally {
      setBusy(false);
    }
  }, [onOpenChat, t]);

  const shareOpen = !locked && shared.length > 0 && !place && !request;
  const readyCount = shared.filter((f) => f.state !== 'failed').length;
  const shareSubtitle = shared.length === 1
    ? sharedName(shared[0])
    : t('cloud.sendToChat.countFiles', { count: readyCount || shared.length });

  return (
    <>
      {request && !locked && (
        <SendToChatDialog
          open
          subtitle={request.subtitle}
          targets={targets}
          busy={busy}
          onPick={(target) => void pick(target, request.load, () => setRequest(null))}
          onCancel={() => setRequest(null)}
        />
      )}
      {shareOpen && (
        <SendToChatDialog
          open
          subtitle={shareSubtitle}
          files={sharedRows}
          targets={targets}
          busy={busy}
          onPick={(target) => void pick(target, loadShared, clearShared)}
          onToCloud={() => setPlace({ load: loadShared, fromShare: true })}
          onCancel={() => void clearShared()}
        />
      )}
      {place && !locked && (
        <CloudPlaceDialog
          open
          loadFiles={place.load}
          onClose={() => setPlace(null)}
          onDone={(count, folderName) => {
            const fromShare = place.fromShare;
            setPlace(null);
            if (fromShare) void clearShared();
            showAppToast({ text: t('cloud.place.done', { count, folder: folderName }), type: 'success' });
          }}
        />
      )}
    </>
  );
}
