/**
 * Test-Helfer zu `group-chat-persist.spec.ts`. Liegt wie `chat-theme-roles.mount.ts`
 * bewusst unter tests/ (nicht src/) — der Vite-Dev-Server liefert und transformiert
 * es, so lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code
 * auf. Nur der Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Warum am ECHT gemounteten ChatScreen und nicht an `chats.ts`: die Speicher-
 * schicht konnte Gruppen immer schon (`isStorableRoom` lässt `group-…` durch).
 * Kaputt war der AUFRUFER — das Gate im ChatScreen. Ein Test gegen `chats.ts`
 * wäre grün gewesen, während der Verlauf verschwand.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ChatScreen from '@/app/components/ChatScreen';
import type { StoredMessage } from '@/app/lib/chats';
import i18n from '@/i18n/i18n';

const HISTORY_PREFIX = 'aregoland_msg_';

let deliver: ((msg: StoredMessage) => void) | null = null;
let root: Root | null = null;
let renderRoom: ((roomId: string, isGroup: boolean) => void) | null = null;

/** Der Verlauf, wie er WIRKLICH im Speicher liegt — nicht wie ihn React zeigt. */
export function readStored(roomId: string): StoredMessage[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_PREFIX + roomId) ?? '[]');
  } catch {
    return [];
  }
}

export function seedStored(roomId: string, messages: StoredMessage[]): void {
  localStorage.setItem(HISTORY_PREFIX + roomId, JSON.stringify(messages));
}

export function resetStored(roomId: string): void {
  localStorage.removeItem(HISTORY_PREFIX + roomId);
}

export async function mountChat(roomId: string, isGroup: boolean): Promise<boolean> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  unmountChat();

  const host = document.createElement('div');
  host.id = 'chat-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;';
  document.body.appendChild(host);

  const noop = () => {};
  const asyncNoop = async () => false as const;
  const propsFor = (rid: string, group: boolean) => ({
    chatId: group ? rid : 'AC-TEST-1', chatName: group ? 'Testgruppe' : 'Testkontakt',
    chatAvatar: '', isGroup: group, roomId: rid, onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: asyncNoop, sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: asyncNoop, sendP2PChatClear: asyncNoop,
    // Der Empfangs-Draht: App.tsx reicht dem offenen Chat hier seinen Handler an,
    // über den eine eintreffende P2P-Nachricht in den State geht. Genau der Pfad,
    // auf dem die Gruppen-Nachricht verschwand.
    registerMessageHandler: (h: (msg: StoredMessage) => void) => { deliver = h; },
    unregisterMessageHandler: () => { deliver = null; },
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: asyncNoop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
    showToast: noop,
  });

  const r = createRoot(host);
  root = r;
  renderRoom = (rid, group) => r.render(React.createElement(ChatScreen as never, propsFor(rid, group) as never));
  renderRoom(roomId, isGroup);
  await new Promise((res) => setTimeout(res, 400));
  return !!deliver;
}

/**
 * Chat-Wechsel wie in der App: App.tsx tauscht nur die Props derselben Instanz
 * (`currentScreen` bleibt `chatConversation`) — KEIN Remount, kein `key`. Genau
 * so passiert es beim Antippen eines Toasts einer anderen Unterhaltung.
 */
export async function switchRoom(roomId: string, isGroup: boolean): Promise<void> {
  if (!renderRoom) throw new Error('nicht gemountet');
  renderRoom(roomId, isGroup);
  await new Promise((r) => setTimeout(r, 400));
}

export function unmountChat(): void {
  root?.unmount();
  root = null;
  deliver = null;
  renderRoom = null;
  document.getElementById('chat-host')?.remove();
}

/** Stellt eine Nachricht zu, wie es der P2P-Empfang bei OFFENEM Chat tut. */
export async function deliverMessage(msg: StoredMessage): Promise<void> {
  if (!deliver) throw new Error('kein Message-Handler registriert');
  deliver(msg);
  await new Promise((r) => setTimeout(r, 300));
}

/** Schickt eine eigene Nachricht über die echte Schreibzeile ab. */
export async function typeAndSend(text: string): Promise<void> {
  const host = document.getElementById('chat-host')!;
  const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(textarea, text);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100));
  textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await new Promise((r) => setTimeout(r, 400));
}

/**
 * 896 — Senden und den Speicher SOFORT lesen, ohne der Seite dazwischen eine
 * Runde zu lassen.
 *
 * Der Punkt ist das Fehlen jedes `await` zwischen Enter und Lesen. React
 * verarbeitet ein Tastatur-Ereignis mit Vorrang und rendert noch im Ereignis
 * fertig — passive Effekte (`useEffect`, und damit der Persist-Effekt des
 * ChatScreen) laufen aber erst in einer SPÄTEREN Runde. Was hier im Speicher
 * steht, hat also der Sende-Pfad selbst geschrieben, nicht der Effekt.
 *
 * Genau darauf kommt es an: auf einem eingefrorenen Android-Hintergrund-WebView
 * kann diese spätere Runde ausbleiben (der Empfangspfad schreibt seit 455 aus
 * demselben Grund synchron). Ein Test mit `await` dazwischen wäre auch dann
 * grün, wenn allein der Effekt schriebe — er würde nichts prüfen.
 */
export async function sendAndReadStoreSameTick(text: string, roomId: string): Promise<StoredMessage[]> {
  const host = document.getElementById('chat-host')!;
  const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(textarea, text);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  // Das Eintippen darf sich Zeit lassen — es ist nicht der geprüfte Teil, und
  // ohne diese Runde stünde der Text womöglich noch nicht im State.
  await new Promise((r) => setTimeout(r, 100));
  // AB HIER kein Innehalten mehr: Enter und Lesen im selben Durchgang.
  textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  return readStored(roomId);
}

// Das Kopf-Menü und der Lösch-Dialog werden vom Spec über echte
// Playwright-Klicks bedient, nicht von hier aus: das Menü hört auf
// Pointer-Events, ein `.click()` aus dem Seiten-Kontext öffnet es gar nicht.
