/**
 * 6825 (cards 6.9, 0.26) — a house count of one reads in the singular: „1 Raum",
 * „1 Kanal", never „1 Räume". `rooms` draws the real „Meine Räume" tab
 * off-screen with one room and one channel, then with two of each. `words`
 * looks up every count text of the house in German and English: the form for
 * one is there and is another text than the one for two.
 * A made-up house; nothing of the person's is read, stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { loadLocaleFromBundle } from '@/i18n/locale-loader';
import MyRoomsTab from '@/app/components/spaces/MyRoomsTab';
import type { Room, Space } from '@/app/lib/spaces-domain';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const ME = 'testlauf-ich';

const COUNT_TEXTS = [
  'roomCount', 'channelCount', 'bookingTemplateCount', 'bookingRequestsPendingAria',
  'timetableLessonCount', 'roomSubTrialRemaining', 'roomSubGraceWarn', 'roomSubSuspendedWarn',
  'roomSubBannerGraceDesc', 'roomSubBannerSuspendedFounder', 'roomSubOverlayDesc',
] as const;

export type HouseCountsStep = 'rooms' | 'words';

export async function checkHouseCounts(step: HouseCountsStep, signal: AbortSignal): Promise<void> {
  if (step === 'words') return words();
  drawn(signal, 1);
  drawn(signal, 2);
}

function drawn(signal: AbortSignal, n: number): void {
  const rooms = Array.from({ length: n }, (_, i) => ({
    id: `testlauf-raum-${i}`, spaceId: 'testlauf-haus', name: `Prüf-Raum ${i}`, creatorId: ME, memberIds: [],
    channels: Array.from({ length: n }, (_c, c) => ({ id: `testlauf-kanal-${i}-${c}`, name: `Prüf-Kanal ${c}` })),
    createdAt: new Date(0).toISOString(),
  })) as unknown as Room[];
  const house = { id: 'testlauf-haus', name: 'Prüf-Haus', members: [], rooms } as unknown as Space;
  const nothing = () => {};
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
  try {
    flushSync(() => root.render(createElement(MyRoomsTab, {
      selectedSpace: house, myDeviceId: ME, setActiveTab: nothing, setOpenRoom: nothing, openRoomMembers: nothing,
    })));
    const texts = [...host.querySelectorAll('span')].map((s) => s.textContent?.trim());
    for (const key of ['spaces.roomCount', 'spaces.channelCount']) {
      const want = i18n.t(key, { count: n });
      if (!texts.includes(want)) throw new Error(`bei ${n} steht nirgends „${want}“, sondern: ${texts.join(' | ')}`);
    }
  } finally { done(); }
}

async function words(): Promise<void> {
  for (const lng of ['de', 'en']) {
    const spaces = ((await loadLocaleFromBundle(lng)).spaces ?? {}) as Record<string, unknown>;
    for (const key of COUNT_TEXTS) {
      const one = spaces[`${key}_one`];
      const more = spaces[`${key}_other`] ?? spaces[key];
      if (typeof one !== 'string' || typeof more !== 'string') throw new Error(`${lng}: spaces.${key} hat keine eigene Form für eins`);
      if (one === more) throw new Error(`${lng}: spaces.${key} sagt bei eins dasselbe wie bei zwei („${one}“)`);
    }
  }
}
