/**
 * 7027 — a house keeps the AL-H-ID the anchor's answer brings, whatever else is
 * stored in the same moment (scenario `house.web-events`, step `page`, card
 * 6.73). The id is the short name of the house's public page: a founder's
 * device that lost it had no page to give its node. A made-up house in this
 * device's own list; nothing leaves the device.
 */
import { keepAnchorAnswer, keepOnHouse } from '@/app/lib/house-keep';
import { loadSpaces, saveSpaces } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';

const HOUSE = 'testlauf-anker';
const AL_ID = 'AL-H-TEST7027';

export async function checkAnchorAnswerKept(me: string): Promise<void> {
  const now = () => loadSpaces().find((s) => s.id === HOUSE);
  try {
    layMadeUpHouse({ id: HOUSE, me, role: 'founder', founder: me });
    if (!keepAnchorAnswer(HOUSE, { autoRenew: true }, AL_ID)) throw new Error('die Antwort des Servers wurde am Haus nicht abgelegt');
    // In the same moment, as the node's grant does it: another field of the same house.
    saveSpaces(loadSpaces().map((s) => (s.id === HOUSE ? { ...s, nodeGrants: [] } : s)));
    keepAnchorAnswer(HOUSE, { autoRenew: false }, null);
    keepOnHouse(HOUSE, { description: 'Testlauf' });
    // The open house screen writes after its next render — it must not bring back the older house.
    await new Promise((r) => setTimeout(r, 600));
    const kept = now();
    if (kept?.alId !== AL_ID) throw new Error(`die Kennung des Hauses ging verloren (${kept?.alId ?? 'keine'}) — die Webseite hätte keinen Namen`);
    if (kept.autoRenew !== false || kept.description !== 'Testlauf') throw new Error('eine spätere Änderung am Haus ging verloren');
  } finally {
    dropMadeUpHouse(HOUSE);
  }
}
