/**
 * 6785 — every word of the house and group call's screen comes from the
 * language files. The real call screen is drawn with made-up people while the
 * app speaks Greek: whatever then still stands in Latin letters is a text
 * written into the code (or one the Greek file lacks). Read are the visible
 * words and what a screen reader or a tooltip says. Part of `calls.call-words`;
 * no call, no camera, nothing sent or stored — the chosen language stays as set.
 */

import { createElement, type ComponentProps } from 'react';
import { flushSync } from 'react-dom';
import i18n, { languageLoadFailed } from '@/i18n/i18n';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/** Its letters are not ours: a German word cannot hide in it. */
const LANGUAGE = 'el';
const ME = 'testlauf-call-words-me';
const PEOPLE: Readonly<Record<string, string>> = { 'testlauf-call-words-a': 'Άλφα', 'testlauf-call-words-b': 'Βήτα' };
const HOUSE = 'Δοκιμή';

type OverlayProps = ComponentProps<typeof import('@/app/components/SpaceCallOverlay').default>;

/** Draws the call screen in one state after the other and hands each to `look`. */
async function inGreek(signal: AbortSignal, run: (draw: (over: Partial<OverlayProps>, count: number) => HTMLElement) => void): Promise<void> {
  const { default: SpaceCallOverlay } = await import('@/app/components/SpaceCallOverlay');
  const before = i18n.language;
  const back = () => { if (i18n.language !== before) void i18n.changeLanguage(before); };
  signal.addEventListener('abort', back, { once: true });
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:400px;height:700px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  try {
    await i18n.changeLanguage(LANGUAGE);
    if (i18n.language !== LANGUAGE || languageLoadFailed(LANGUAGE)) throw new Error('die griechische Sprachdatei kam nicht — nichts geprüft');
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
  } finally {
    done();
    signal.removeEventListener('abort', back);
    if (i18n.language !== before) await i18n.changeLanguage(before);
  }
}

const SPOKEN = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'] as const;

/** Every text on the drawn screen, with where it stands. */
function wordsOf(host: HTMLElement): Array<readonly [where: string, text: string]> {
  const out: Array<readonly [string, string]> = [];
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) out.push(['Text', walk.currentNode.nodeValue ?? '']);
  for (const el of host.querySelectorAll('*')) {
    for (const name of SPOKEN) { const text = el.getAttribute(name); if (text) out.push([name, text]); }
  }
  return out;
}

/** Red on a word in Latin letters; two letters may be somebody's initials, except our „Du". */
function noFixedWord(state: string, host: HTMLElement): void {
  const words = wordsOf(host);
  if (!words.length) throw new Error(`${state}: das Anruf-Bild blieb leer`);
  const fixed = words.filter(([, text]) => /\p{Script=Latin}{3,}/u.test(text) || text.trim() === 'Du');
  if (fixed.length) throw new Error(`${state}: nicht übersetzt — ${[...new Set(fixed.map(([where, text]) => `${where} „${text.trim()}“`))].join(', ')}`);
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

/** The own small picture without a camera and with the camera off. */
export function checkOwnPictureWords(signal: AbortSignal): Promise<void> {
  return inGreek(signal, (draw) => {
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
