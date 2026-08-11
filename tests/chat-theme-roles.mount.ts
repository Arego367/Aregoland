/**
 * Test-Helfer zu `chat-theme-roles.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so
 * lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 * Nur der Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ChatScreen from '@/app/components/ChatScreen';
import { applyTheme, loadTheme } from '@/app/lib/theme';
import i18n from '@/i18n/i18n';

export interface ChatProbe {
  mounted: boolean;
  htmlBgC: string;
  messagesBg: string | null;
  composerBg: string | null;
  rootBg: string | null;
  grayClasses: string[];
}

export async function mountChatForTest(bgTint: string): Promise<ChatProbe> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  applyTheme({ ...loadTheme(), bgTint: bgTint as never });

  document.getElementById('chat-host')?.remove();
  const host = document.createElement('div');
  host.id = 'chat-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;';
  document.body.appendChild(host);

  const noop = () => {};
  const asyncNoop = async () => false as const;
  const props = {
    chatId: 'AC-TEST-1', chatName: 'Testkontakt', chatAvatar: '', isGroup: false,
    roomId: 'AC-TEST-1:AC-TEST-2', onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: asyncNoop, sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: asyncNoop, sendP2PChatClear: asyncNoop,
    registerMessageHandler: noop, unregisterMessageHandler: noop,
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: asyncNoop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
    showToast: noop,
  };

  createRoot(host).render(React.createElement(ChatScreen as never, props as never));
  await new Promise((r) => setTimeout(r, 400));

  const bg = (el: Element | null | undefined) => (el ? getComputedStyle(el).backgroundColor : null);
  const scroller = [...host.querySelectorAll('div')].find(
    (d) => d.className.includes('overflow-y-auto') && d.className.includes('flex-1'),
  );
  const composer = host.querySelector('textarea')?.closest('div');

  return {
    mounted: !!scroller,
    htmlBgC: getComputedStyle(document.documentElement).getPropertyValue('--bg-c').trim(),
    messagesBg: bg(scroller),
    composerBg: bg(composer),
    rootBg: bg(host.firstElementChild),
    // Harte Grau-Klassen im gerenderten Rumpf. `ImageWithFallback` (der
    // Avatar-Platzhalter) bringt sein eigenes `bg-gray-100` mit — fremder
    // Baustein, nicht Teil dieses Screens, darum an seiner Signatur erkannt
    // und ausgenommen.
    grayClasses: [...host.querySelectorAll('*')]
      .filter((el) => typeof el.className === 'string')
      .filter((el) => !/inline-block bg-gray-100 text-center align-middle/.test(el.className as string))
      .flatMap((el) => (el.className as string).split(/\s+/))
      .filter((c) => /^(bg|text|border)-gray-\d{2,3}(\/\d+)?$/.test(c)),
  };
}
