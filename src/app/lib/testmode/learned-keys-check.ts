/**
 * 6930 (card 2 2.5.20): what this device learned about other people does not
 * stay for good. Made-up people in the real store, in one synchronous moment;
 * the text that lay there before is put back, nothing is sent.
 */
import { getLearnedIdentityKey, getLearnedIdentityName, LEARNED_IDENTITY_KEYS_KEY, tidyLearnedKeys } from '@/app/lib/learned-identity-keys';
import { CONTACT_REQUESTS_KEY } from '@/app/lib/contact-requests';
import { dropLocal, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';

const DAY_MS = 86_400_000;
const JWK = { kty: 'EC', crv: 'P-256', x: 'testlauf', y: 'testlauf' };
const [GONE, FRESH, ASKED] = ['0000000000000000006930a1', '0000000000000000006930b2', '0000000000000000006930c3'];

function putBack(key: LocalKey, before: string | null): void {
  if (before === null) dropLocal(key);
  else writeLocal(key, before);
}

/** Lays the three people beside what is there, tidies, and hands over what is left of them. */
export function learnedKeysTidied(): { gone: boolean; fresh: boolean; asked: boolean; again: boolean } {
  const [learned, requests] = [readLocal(LEARNED_IDENTITY_KEYS_KEY), readLocal(CONTACT_REQUESTS_KEY)];
  const known = (id: string) => getLearnedIdentityKey(id) !== null && getLearnedIdentityName(id) === 'Testlauf';
  const lay = (days: Record<string, number>) => {
    const people = Object.entries(days).map(([id, d]) => [id, { jwk: JWK, name: 'Testlauf', ts: Date.now() - d * DAY_MS, sealJwk: JWK, sealAt: 1 }]);
    const text = JSON.stringify({ ...JSON.parse(readLocal(LEARNED_IDENTITY_KEYS_KEY) || '{}'), ...Object.fromEntries(people) });
    if (!writeLocal(LEARNED_IDENTITY_KEYS_KEY, text)) throw new Error('die gelernten Schlüssel ließen sich nicht ablegen');
  };
  try {
    lay({ [GONE]: 31, [FRESH]: 29, [ASKED]: 31 });
    const waiting = JSON.parse(requests || '[]') as unknown[];
    writeLocal(CONTACT_REQUESTS_KEY, JSON.stringify([...waiting, { deviceId: ASKED, displayName: 'Testlauf' }]));
    tidyLearnedKeys();
    const out = { gone: !known(GONE), fresh: known(FRESH), asked: known(ASKED), again: false };
    // The request is answered: its person stays another 30 days, not for good.
    putBack(CONTACT_REQUESTS_KEY, requests);
    tidyLearnedKeys();
    const stays = known(ASKED);
    lay({ [ASKED]: 31 });
    tidyLearnedKeys();
    out.again = stays && !known(ASKED);
    return out;
  } finally {
    putBack(CONTACT_REQUESTS_KEY, requests);
    putBack(LEARNED_IDENTITY_KEYS_KEY, learned);
  }
}
