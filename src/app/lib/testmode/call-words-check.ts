/**
 * 6785 — every word of the house and group call's screen comes from the
 * language files. The real call screen is drawn with made-up people while the
 * app speaks Greek: whatever then still stands in Latin letters is a text
 * written into the code (or one the Greek file lacks). Read are the visible
 * words and what a screen reader or a tooltip says. With them the line a chat's
 * row, a toast and a quote show for a picture and a voice message. Part of `calls.call-words`;
 * no call, no camera, nothing sent or stored — the chosen language stays as set.
 */

import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { messagePreview, quotedText, VOICE_STORED_TEXT } from '@/app/lib/message-preview';
import { drawnInGreek, noFixedWord, wordsOf } from '@/app/lib/testmode/greek-words';

const ME = 'testlauf-call-words-me';
const PEOPLE: Readonly<Record<string, string>> = { 'testlauf-call-words-a': 'Άλφα', 'testlauf-call-words-b': 'Βήτα' };
const HOUSE = 'Δοκιμή';

type OverlayProps = ComponentProps<typeof import('@/app/components/SpaceCallOverlay').default>;

/** Draws the call screen in one state after the other and hands each to `look`. */
async function inGreek(signal: AbortSignal, run: (draw: (over: Partial<OverlayProps>, count: number) => HTMLElement) => void): Promise<void> {
  const { default: SpaceCallOverlay } = await import('@/app/components/SpaceCallOverlay');
  await drawnInGreek(signal, ({ host, root }) => {
    const nothing = () => {};
    let n = 0;
    run((over, count) => {
      const props: OverlayProps = {
        callState: 'active', activeSince: Date.now(), mediaType: 'video', spaceName: HOUSE,
        participants: Object.keys(PEOPLE).slice(0, count).map((deviceId) => ({ deviceId, stream: null, screenStream: null })),
        localStream: null, localScreenStream: null, moderatorIds: [ME, Object.keys(PEOPLE)[0]], myDeviceId: ME, isScreenSharing: false,
        getDisplayName: (id: string) => PEOPLE[id] ?? HOUSE, readAudioLevels: async () => new Map<string, number>(),
        onLeave: nothing, onToggleMic: () => false, onToggleCamera: () => false, onSwitchCamera: nothing,
        onToggleScreenShare: nothing, onMuteRemote: nothing, onKick: nothing, onAddParticipant: nothing,
        guestIds: [Object.keys(PEOPLE)[1]],
        ...over,
      };
      flushSync(() => root.render(createElement(SpaceCallOverlay, { ...props, key: n++ })));
      return host;
    });
  });
}

/** The others' tiles as a moderator sees them, with a guest among them, in a video and a voice call. */
export function checkTileWords(signal: AbortSignal): Promise<void> {
  return inGreek(signal, (draw) => {
    for (const mediaType of ['video', 'audio'] as const) {
      const state = mediaType === 'video' ? 'Videoanruf zu dritt' : 'Sprachanruf zu dritt';
      const host = draw({ mediaType }, 2);
      for (const key of ['spaceCall.muteParticipant', 'spaceCall.removeParticipant']) {
        const word = i18n.t(key);
        const buttons = [...host.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === word && b.title === word);
        if (buttons.length !== 2) throw new Error(`${state}: ${buttons.length} statt 2 Knöpfe heißen „${word}“ (${key})`);
      }
      noFixedWord(state, host);
    }
  });
}

/** A picture and a voice message in a chat's row and in a quote; their stored text is a file name, a German word. */
function checkMessageLines(signal: AbortSignal): Promise<void> {
  return drawnInGreek(signal, ({ draw }) => {
    const lines = [messagePreview({ type: 'image', text: 'pruef.png', fileName: 'pruef.png' }), messagePreview({ type: 'audio', text: VOICE_STORED_TEXT }), quotedText(VOICE_STORED_TEXT)];
    noFixedWord('Zeile im Chat für Bild und Sprachnachricht', draw(lines.map((line, i) => createElement('p', { key: i }, line))));
  });
}

/** The own small picture without a camera and with the camera off, and a chat's line for a picture and a voice message. */
export async function checkOwnPictureWords(signal: AbortSignal): Promise<void> {
  await checkMessageLines(signal);
  await inGreek(signal, (draw) => {
    for (const [state, key, over] of [
      ['zu zweit ohne Kamera', 'call.noCamera', {}],
      ['zu zweit, Kamera aus', 'call.cameraOff', { onSetCamera: async () => false }],
    ] as const) {
      const host = draw(over, 1);
      if (!wordsOf(host).some(([where, text]) => where === 'Text' && text === i18n.t(key))) throw new Error(`${state}: „${i18n.t(key)}“ steht nicht im eigenen Bild`);
      noFixedWord(state, host);
    }
  });
}
