/**
 * Faelle des UI-Standard-Pruefers — Bereich CHAT (Modul-Deckblatt 913).
 *
 * Gemessen werden die ECHTEN Menues und Dialoge des Chat-Schirms, je mit einem
 * vorbereiteten Zustand, der die Oberflaeche fuellt (ein leerer Chat hat keine
 * Nachricht, an der ein Halte-Menue haengen koennte). Der Grund-Bestand kommt
 * aus `ui-standard-audit.base.ts` — hier steht nur, was DIESEN Bereich betrifft.
 * Ablauf und Regeln: `ui-standard-audit.suite.ts`.
 */
import React from 'react';

import ChatScreen from '@/app/components/ChatScreen';

import { makeCaseApi, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

/**
 * Die Pair-Room dieses Chats. Die beiden Kennungen stehen SORTIERT und mit
 * Doppelpunkt dazwischen — genau so bildet die App sie (`auth/share.ts`), und
 * genau daran erkennt der Verlaufs-Speicher, dass der Raum ueberhaupt
 * speicherbar ist (`chats.ts` → `isStorableRoom`). Mit einer frei erfundenen
 * Kennung ohne Doppelpunkt liefert `loadHistory` stumm eine leere Liste, und der
 * Chat stuende ohne Nachricht da.
 */
const CHAT_ROOM = 'AL-TEST-ANNA-0002:AL-TEST-SELBST-0001';

/**
 * Ein kurzer Verlauf. Kurz mit Absicht: der Einhaeng-Punkt hat keine feste Hoehe,
 * der Schirm waechst also mit seinem Inhalt. Ein langer Verlauf schoebe die
 * Nachricht, die gehalten wird, unter den Fensterrand — das Halte-Menue haengt
 * sich an den Druckpunkt und stuende dann ausserhalb des gemessenen Fensters.
 *
 * Gehalten wird eine Nachricht der GEGENSEITE (`them`): nur an einer fremden
 * Nachricht steht „Nachricht melden" im Menue, und damit ist das die einzige
 * Fassung, die alle drei Farb-Rollen zeigt — normal (Antworten, Kopieren),
 * Warnung (Melden) und Gefahr (die beiden Loeschen-Eintraege).
 */
const VERLAUF = [
  {
    id: 'chat-msg-1',
    text: 'Hallo! Kommst du morgen mit auf den Markt?',
    sender: 'them',
    timestamp: '09:12',
    status: 'read',
    type: 'text',
  },
  {
    id: 'chat-msg-2',
    text: 'Ich bringe die Koerbe mit, dann brauchen wir keine Tueten zu kaufen.',
    sender: 'them',
    timestamp: '09:13',
    status: 'read',
    type: 'text',
  },
  {
    id: 'chat-msg-3',
    text: 'Gerne — treffen wir uns um zehn am Brunnen?',
    sender: 'me',
    timestamp: '09:20',
    status: 'delivered',
    type: 'text',
  },
];

function seedVerlauf(): void {
  localStorage.setItem(`aregoland_msg_${CHAT_ROOM}`, JSON.stringify(VERLAUF));
}

/**
 * Der Chat-Schirm mit allem, was er zum Aufbau verlangt.
 *
 * Das ist der Grund, warum dieser Bereich so lange liegen blieb: der Schirm
 * nimmt rund fuenfzehn Eigenschaften, und ein gutes Dutzend davon sind
 * P2P-Rueckrufe, die er in seinen Effekten SOFORT aufruft
 * (`registerMessageHandler(handler)` und die neun Geschwister). Fehlt auch nur
 * einer, bricht der Aufbau mit „is not a function" ab und es steht gar nichts
 * da — kein Knopf, kein Menue, nichts zu messen.
 *
 * Die Sende-Wege geben brav ein Ergebnis zurueck, obwohl kein Fall etwas sendet:
 * ein `undefined` aus einem `await` waere ein stiller Sonderfall, den der Schirm
 * nie zu sehen bekommen soll.
 */
function chatScreenProps() {
  return {
    ...NAV,
    chatId: 'AL-TEST-ANNA-0002',
    chatName: 'Anna Bergmann',
    chatAvatar: '',
    isGroup: false,
    roomId: CHAT_ROOM,
    chatLockReason: null,
    p2pStatus: 'connected',
    p2pError: null,
    // Ohne diesen Rueckruf fehlt „Kontakt loeschen" im Kopf-Menue — der Eintrag
    // haengt daran, dass es ueberhaupt jemanden gibt, der loeschen kann.
    onDeleteContact: NOOP,
    onLastMessage: NOOP,
    showToast: NOOP,
    onChatCleared: NOOP,
    sendP2PMessage: async () => 'delivered',
    sendP2PFile: async () => true,
    sendP2PEdit: async () => true,
    sendP2PDelete: async () => true,
    sendP2PChatClear: async () => 'delivered',
    registerMessageHandler: NOOP,
    unregisterMessageHandler: NOOP,
    registerStatusHandler: NOOP,
    unregisterStatusHandler: NOOP,
    registerEditHandler: NOOP,
    unregisterEditHandler: NOOP,
    registerDeleteHandler: NOOP,
    unregisterDeleteHandler: NOOP,
    registerClearHandler: NOOP,
    unregisterClearHandler: NOOP,
    sendCallSignal: async () => true,
    connectCallRoom: NOOP,
    registerCallSignalHandler: NOOP,
    unregisterCallSignalHandler: NOOP,
    setActiveCallRooms: NOOP,
    getCallChannelSecurity: () => 'verified',
    getRoomP2PStatus: () => 'connected',
    isCallPathReady: () => true,
    deepLinkMessageId: null,
    onDeepLinkConsumed: NOOP,
  };
}

/** Der Schirm im Normalfall — die Eigenschaften oben, unveraendert. */
function chatScreen() {
  return React.createElement(ChatScreen, chatScreenProps() as never);
}

export const CASES: AuditCases = {
  // ── Ansichten ─────────────────────────────────────────────────────────────
  /**
   * Der Chat selbst: Kopf mit Sicherheits-Zustand, die Blasen beider Seiten,
   * die Eingabe-Leiste mit Anhang-, Emoji- und Sende-Knopf. Bis 1172 stand
   * davon nichts in einer Messung — der Bereich kannte nur seine sechs
   * Portal-Faelle, und die messen alle nur, was UEBER dem Chat liegt.
   *
   * Beide Blasen-Rollen sind drin (eigene und fremde): sie tragen
   * verschiedene Flaechen, ein Kontrast-Fehler steckt darum immer nur in einer
   * von beiden.
   */
  'chat/verlauf': {
    deck: '913',
    modus: 'ansicht',
    render: chatScreen,
    seed: seedVerlauf,
  },
  /**
   * Derselbe Schirm mit angefangener Antwort: die Antwort-Leiste ueber dem
   * Eingabefeld samt Verwerfen-Kreuz. Gibt es nur in diesem Zustand.
   */
  'chat/antwort-angefangen': {
    deck: '913',
    modus: 'ansicht',
    open: [{ hold: '[data-msg-id="chat-msg-2"] > div' }, '[role="menuitem"]:has-text("Antworten")'],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /**
   * Der leere Chat — was man beim ersten Oeffnen sieht. Eigene Oberflaeche
   * (Hinweis statt Blasen) und darum ein eigener Fall.
   */
  'chat/leer': {
    deck: '913',
    modus: 'ansicht',
    render: chatScreen,
    seed: () => {
      localStorage.removeItem(`aregoland_msg_${CHAT_ROOM}`);
    },
  },
  /**
   * Der gesperrte Chat: statt der Eingabe-Leiste steht dort ein Grund. Der
   * haeufigste Fall ist die FSK-Sperre — und der Text ist das Einzige, was der
   * Nutzer dann noch sieht, also muss gerade er lesbar sein.
   */
  'chat/gesperrt': {
    deck: '913',
    modus: 'ansicht',
    render: () =>
      React.createElement(ChatScreen, {
        ...chatScreenProps(),
        chatLockReason: 'Dieser Chat ist gesperrt, solange dein Alter nicht bestaetigt ist.',
      } as never),
    seed: seedVerlauf,
  },

  // ── Portal-Ebenen ─────────────────────────────────────────────────────────
  /**
   * Das Halte-Menue an der Nachricht. Der einzige Fall des Pruefers, der nicht
   * ueber einen Klick aufgeht: gedrueckt und GEHALTEN (`{ hold }`, siehe
   * `ui-standard-audit.suite.ts`).
   *
   * Der Auswahl-Pfad greift das Kind des Nachrichten-Knotens, nicht den Knoten
   * selbst: `data-msg-id` sitzt auf der aeusseren Zeile (die nur ausrichtet),
   * der Halte-Ausloeser ist die Blase darin.
   */
  'chat/halte-menue': {
    deck: '913',
    open: [{ hold: '[data-msg-id="chat-msg-2"] > div' }],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /** Das Anhang-Menue am Plus-Knopf. Symbol-Knopf ohne Text. */
  'chat/anhang-menue': {
    deck: '913',
    open: ['[aria-label="Anhang hinzufügen"]'],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /**
   * Das Kopf-Menue des Chats. Der Standard-Kopf (0.1.1) haengt es an den
   * Profil-Avatar; die Chat-eigenen Eintraege stehen unter dem Trennstrich.
   */
  'chat/kopf-menue': {
    deck: '913',
    open: ['[aria-label="Menü"]'],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /** Kopf-Menue → „Chatverlauf löschen". Sicherheitsabfrage mit drei Knoepfen. */
  'chat/verlauf-loeschen': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Chatverlauf löschen")'],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /** Kopf-Menue → „Kontakt löschen". Sicherheitsabfrage. */
  'chat/kontakt-loeschen': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Kontakt löschen")'],
    render: chatScreen,
    seed: seedVerlauf,
  },
  /**
   * Kopf-Menue → „Kontakt melden". Der einzige Chat-Dialog mit einem Feld darin
   * (mehrzeiliges Textfeld, 0.1.37).
   */
  'chat/melden': {
    deck: '913',
    open: ['[aria-label="Menü"]', '[role="menuitem"]:has-text("Kontakt melden")'],
    render: chatScreen,
    seed: seedVerlauf,
  },
};

export const { mountCase, caseTrigger, caseModus, caseIds, unmountCase } = makeCaseApi(CASES);
