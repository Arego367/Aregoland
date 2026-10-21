// Wächter 3509d: der Anrufer erfährt, bei wem sein Gruppen-Anruf nicht klingelt.
//
// Ein Mitglied, das nicht mein Kontakt ist, verwirft mein Klingeln still (11.12,
// `shouldDropIncomingFrom`). Vorher sah der Anrufer davon nichts — und wurde gar
// kein Gerät aufgelöst, kam aus `startGroupCall` `null` („läuft") ohne Overlay.
//
// Läuft als:  npx tsx tests/group-call-reach.smoke.mjs

import { readFileSync } from 'fs';
import { stripText } from './harness/source-reader.mjs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const ME = 'aaaa1111';
const FREUND = 'bbbb2222';
const FREMD = 'cccc3333';
const FREMD2 = 'dddd4444';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, publicKey: 'x' }));
store.set('aregoland_contacts', JSON.stringify([
  { id: FREUND, name: 'Freund', categories: [], avatar: '', deviceId: FREUND },
]));

const { groupMembersNotContacts, groupCallReachNotice } = await import('../src/app/lib/group-call-reach.ts');
const t = (k, o) => (o && 'count' in o ? `${k}:${o.count}` : k);

// ── 1. Die Rechnung — echt gefahren ──────────────────────────────────────────
{
  const r = groupMembersNotContacts([ME, FREUND, FREMD, FREMD2, FREMD], ME);
  ok(r.others === 3, `ich selbst und Doppelte zählen nicht mit (${r.others} andere)`);
  ok(r.notContacts.length === 2 && r.notContacts.includes(FREMD) && r.notContacts.includes(FREMD2), 'die zwei Nicht-Kontakte werden genannt');
  ok(!r.notContacts.includes(FREUND), 'der Kontakt nicht');
  ok(groupCallReachNotice(r, t) === 'groupCall.notContacts:2', 'teilweise: der Satz mit der Zahl');
}
{
  const r = groupMembersNotContacts([ME, FREMD], ME);
  ok(groupCallReachNotice(r, t) === 'groupCall.noContacts', 'niemand ist Kontakt: der eigene Satz');
}
{
  const r = groupMembersNotContacts([ME, FREUND], ME);
  ok(groupCallReachNotice(r, t) === null, 'alle sind Kontakte: kein Hinweis');
}

// ── 2. Der Anruf-Start fragt es und schweigt nicht mehr ──────────────────────
{
  const app = stripText(readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8'));
  ok(!/ziele\.length === 0\)\s*\{\s*klingelFanout\.close\(\);\s*return null;/.test(app), 'keine Ziele gibt nicht mehr still null zurück');
  ok(/ziele\.length === 0\)\s*\{\s*klingelFanout\.close\(\);\s*return i18n\.t\("groupCall\.noTargets"\)/.test(app), 'keine Ziele sagt den Grund');
  ok(/setGroupCallNotice\(reachNotice\)/.test(app) && /callNotice=\{groupCallNotice\}/.test(app), 'der Hinweis geht ins Anruf-Bild');
  const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
  for (const k of ['noTargets', 'notContacts_one', 'notContacts_other', 'noContacts']) ok(typeof de.groupCall?.[k] === 'string', `de: groupCall.${k} steht`);
}

if (failed) { console.error(`\n${failed} Fehler`); process.exit(1); }
console.log('\nalles grün');
