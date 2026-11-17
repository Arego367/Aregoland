// Wächter: „Anfragen erlauben" ist DER Schalter für Kontakt-Anfragen von
// Nicht-Kontakten (2952jn, Aras 2952je).
//
//  A. Die Annahme hört auf ihn: aus → eine Anfrage von jemandem, der nicht in
//     meinen Kontakten steht (etwa über eine Empfehlung), fällt still weg; an →
//     sie kommt durch. Ein bestehender Kontakt kommt immer durch.
//  B. Die Einstellung: ab einer selbst gewählten Stufe 12 bedienbar (kein
//     EUDI-Riegel mehr), darunter nicht. Die Stufe ist dieselbe wie am Server
//     (`contact:accept-unknown`).
//  C. Der Anruf eines Fremden behält seinen eigenen Riegel (EUDI-FSK 16).
//  E. 2943bv (Aras): Fremde sind standardmäßig AUS — Anfragen und Nachrichten,
//     ab 12 für jeden; unter 12 AN (der Verwalter-Weg beginnt hier). Ein vom
//     alten Server-Vorgabewert gespiegeltes „allow" wird einmal abgeräumt.
//
// Läuft als:  npx tsx tests/contact-request-switch.smoke.mjs

import { readFileSync } from 'fs';
import { stripText } from './harness/source-reader.mjs';
import { warnPoint } from './gate-warn-point.mjs';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ── localStorage-Attrappe, BEVOR die App-Module geladen werden ───────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const { shouldDropContactRequestFrom, strangerCallsAllowed } =
  await import('../src/app/lib/menschen-unknown.ts');
const { loadContactRequestPolicy } = await import('../src/app/lib/contact-request-policy.ts');
const { hasFskFor, FSK_REQUIRED } = await import('../src/app/lib/fsk-catalog.ts');
const { selfDeterminationLevel } = await import('../src/app/lib/child-lock.ts');
// 4456bw: the level is the core's.
const SELF_DETERMINATION_FSK = selfDeterminationLevel();

const ME = 'aaaa1111';
const FREUND = 'bbbb2222';      // mein Kontakt — er empfiehlt mir EMPFOHLEN
const EMPFOHLEN = 'cccc3333';   // über die Empfehlung, kein Kontakt

function welt({ policy, fsk } = {}) {
  store.clear();
  store.set('aregoland_identity', JSON.stringify({ deviceId: ME, publicKey: 'x' }));
  store.set('aregoland_contacts', JSON.stringify([
    { id: FREUND, name: 'Freund', categories: [], avatar: '', deviceId: FREUND },
  ]));
  if (policy) store.set('aregoland_contact_request_policy', policy);
  if (fsk) store.set('aregoland_fsk', JSON.stringify(fsk));
}
const selbst = (level) => ({ level, verified: level > 0, verifiedAt: null, method: level > 0 ? 'self' : null });

// ── A. Die Annahme ───────────────────────────────────────────────────────────
{
  welt();
  ok(loadContactRequestPolicy() === 'allow', 'A0 Vorgabe: ohne gespeicherten Stand steht der Schalter auf AN');
  ok(shouldDropContactRequestFrom(EMPFOHLEN) === false, 'A1 Vorgabe: die empfohlene Anfrage kommt durch');

  welt({ policy: 'allow' });
  ok(shouldDropContactRequestFrom(EMPFOHLEN) === false, 'A2 Schalter AN: die empfohlene Anfrage kommt durch');

  welt({ policy: 'block' });
  ok(shouldDropContactRequestFrom(EMPFOHLEN) === true, 'A3 Schalter AUS: die empfohlene Anfrage fällt weg');
  ok(shouldDropContactRequestFrom(FREUND) === false, 'A4 Schalter AUS: ein bestehender Kontakt kommt trotzdem durch');
  ok(shouldDropContactRequestFrom('') === true, 'A5 Schalter AUS: ohne Absender-Kennung fällt sie weg');
}

// Der Riegel sitzt im gemeinsamen Weg beider Anfrage-Arten (contact_request und
// Kopplung ohne Nachweis): `showContactRequest`, nach der Verwalter-Weiche
// (unter 12 entscheidet der Verwalter) und vor dem Ablegen in der Liste.
{
  const src = stripText(read('src/app/hooks/use-inbox-listener.ts'));
  const start = src.indexOf('const showContactRequest');
  const body = start >= 0 ? src.slice(start, src.indexOf('addContactRequest(', start) + 1) : '';
  warnPoint(start >= 0, 'A6 showContactRequest gefunden');
  const gate = body.indexOf('shouldDropContactRequestFrom(p.deviceId)');
  warnPoint(gate >= 0, 'A7 showContactRequest fragt den Schalter vor addContactRequest');
  warnPoint(gate > body.indexOf('isChildLocked()'), 'A8 … und erst nach der Verwalter-Weiche (Kind unter 12 unverändert)');
  const calls = src.match(/await showContactRequest\(/g) ?? [];
  warnPoint(calls.length >= 2, `A9 beide Wege (contact_request, sym_pairing ohne Nachweis) gehen durch showContactRequest (${calls.length})`);
}

// ── B. Die Einstellung ───────────────────────────────────────────────────────
{
  ok(FSK_REQUIRED['contact:accept-unknown'] === SELF_DETERMINATION_FSK,
    `B0 die Stufe des Schalters ist die der Selbstbestimmung (${FSK_REQUIRED['contact:accept-unknown']} = ${SELF_DETERMINATION_FSK})`);
  for (const level of [12, 16, 18]) {
    welt({ fsk: selbst(level) });
    ok(hasFskFor('contact:accept-unknown') === true, `B1 selbst gewählte Stufe ${level}: der Schalter ist bedienbar`);
  }
  for (const level of [0, 6]) {
    welt({ fsk: selbst(level) });
    ok(hasFskFor('contact:accept-unknown') === false, `B2 Stufe ${level}: der Schalter ist nicht bedienbar`);
  }
  welt();
  ok(hasFskFor('contact:accept-unknown') === false, 'B3 ohne Stufe: nicht bedienbar');

  const tab = stripText(read('src/app/components/settings/MenschenSettingsTab.tsx'));
  warnPoint(/requestSwitchAvailable\s*=\s*useMemo\(\(\)\s*=>\s*hasFskFor\("contact:accept-unknown"\)/.test(tab),
    'B4 der Schalter hängt an hasFskFor("contact:accept-unknown")');
  warnPoint(/checked=\{requestsAllowed\}/.test(tab), 'B5 der Schalter zeigt den echten Stand');
  warnPoint(/disabled=\{!requestSwitchAvailable\}/.test(tab), 'B6 gesperrt nur unter der Stufe, nicht am EUDI-Riegel');
}

// ── C. Der Anruf eines Fremden behält seinen Riegel ──────────────────────────
{
  welt({ policy: 'allow', fsk: selbst(16) });
  ok(strangerCallsAllowed() === false, 'C1 selbst gewählte 16 + Anfragen erlaubt: der Fremde klingelt trotzdem nicht');
  // 4936o: calls from strangers have their own switch — „Anfragen erlauben"
  // no longer opens them; „Anrufe von Unbekannten" does (with EUDI 16).
  welt({ policy: 'allow', fsk: { level: 16, verified: true, verifiedAt: null, method: 'eudi' } });
  ok(strangerCallsAllowed() === false, 'C2 EUDI-16 + Anfragen erlaubt allein: der Fremde klingelt nicht (4936o)');
  store.set('aregoland_unknown_call_policy', 'allow');
  ok(strangerCallsAllowed() === true, 'C3 EUDI-16 + Anrufe von Unbekannten erlaubt: der Fremd-Anruf ist freigeschaltet (Gegenprobe)');
  welt({ policy: 'block', fsk: selbst(16) });
  store.set('aregoland_unknown_call_policy', 'allow');
  ok(strangerCallsAllowed() === false, 'C4 selbst gewählte 16 + Anrufe erlaubt: ohne EUDI klingelt der Fremde nicht');
}

// ── D. Der Kinder-Reset nimmt einem Kind unter 12 nicht den Verwalter-Weg ──────
// „Auf sichere Einstellungen zurücksetzen" stellte die Anfrage-Sperre für jedes
// Kind-Konto auf AUS. Unter 12 gehen Anfragen an den Verwalter — die Sperre ließ
// den Server jede davon abweisen, und das Kind kam nicht zurück (Schalter dort
// verborgen). Ab 12 bleibt der Reset, wie er war.
{
  const posts = [];
  globalThis.window ??= globalThis;
  globalThis.dispatchEvent ??= () => true;
  globalThis.fetch = async (url) => { posts.push(String(url)); return { ok: true, status: 200, json: async () => ({}) }; };
  const { resetToSafeChildDefaults } = await import('../src/app/lib/child-safe-defaults.ts');

  welt({ policy: 'allow', fsk: { level: 6, verified: true, verifiedAt: null, method: 'parent' } });
  posts.length = 0;
  await resetToSafeChildDefaults();
  ok(loadContactRequestPolicy() === 'allow', 'D1 Reset bei Stufe 6: die Anfrage-Sperre bleibt AN (der Verwalter-Weg bleibt offen)');
  ok(!posts.some((u) => u.includes('/contact-request-policy')), 'D2 Reset bei Stufe 6: nichts geht an den Server-Schalter');

  welt({ policy: 'allow', fsk: selbst(12) });
  posts.length = 0;
  await resetToSafeChildDefaults();
  ok(loadContactRequestPolicy() === 'block', 'D3 Reset ab 12: Anfragen von Nicht-Kontakten sind aus (wie bisher)');
}

// ── E. Fremde standardmäßig aus (2943bv) ────────────────────────────────────
{
  const { loadUnknownPolicy, setUnknownPolicy } = await import('../src/app/lib/menschen-unknown.ts');
  const { dropMirroredRequestDefaultOnce } = await import('../src/app/lib/contact-request-policy.ts');
  for (const level of [12, 16, 18]) {
    welt({ fsk: selbst(level) });
    ok(loadContactRequestPolicy() === 'block', `E1 Stufe ${level}, nie gesetzt: Anfragen von Fremden sind AUS`);
    ok(loadUnknownPolicy() === 'block', `E2 Stufe ${level}, nie gesetzt: Nachrichten von Fremden sind AUS`);
    ok(shouldDropContactRequestFrom(EMPFOHLEN) === true, `E3 Stufe ${level}: die empfohlene Anfrage fällt weg`);
  }
  welt({ fsk: selbst(6) });
  ok(loadContactRequestPolicy() === 'allow', 'E4 Stufe 6, nie gesetzt: Anfragen AN (sie gehen an den Verwalter)');
  ok(loadUnknownPolicy() === 'allow', 'E5 Stufe 6, nie gesetzt: Nachrichten AN (der Fremde geht an den Verwalter)');

  welt({ fsk: selbst(16) });
  setUnknownPolicy('allow');
  ok(loadUnknownPolicy() === 'allow', 'E6 selbst eingeschaltet: die Wahl bleibt');

  welt({ policy: 'allow', fsk: selbst(16) });
  dropMirroredRequestDefaultOnce();
  ok(loadContactRequestPolicy() === 'block', 'E7 gespiegeltes altes „allow" wird einmal abgeräumt → Vorgabe AUS');
  store.set('aregoland_contact_request_policy', 'allow');
  dropMirroredRequestDefaultOnce();
  ok(loadContactRequestPolicy() === 'allow', 'E8 nur einmal: eine spätere eigene Wahl „allow" bleibt');

  welt({ policy: 'allow', fsk: selbst(16) });
  store.set('aregoland_contact_request_policy_push_pending', '1');
  dropMirroredRequestDefaultOnce();
  ok(loadContactRequestPolicy() === 'allow', 'E9 eine Wahl auf dem Weg zum Server (push pending) bleibt');

  const tab = stripText(read('src/app/components/settings/MenschenSettingsTab.tsx'));
  // 4936p: the page is groups of rows now; the messages switch stands under the same condition.
  warnPoint(/strangerSwitchesShown\s*=\s*!isChildAccount \|\| requestSwitchAvailable/.test(tab)
    && /strangerSwitchesShown && \(\s*<SwitchRow\s+label=\{t\('settings\.menschenPage\.messagesSwitch'\)\}/.test(tab),
    'E10 „Nachrichten von Unbekannten" ab 12 auch für Kind-Konten sichtbar, darunter nicht');
  // 4936aj: „Anrufe von Unbekannten" only while it can act (self-unlock).
  warnPoint(/strangerSwitchesShown && callsSwitchShown && \(\s*<SwitchRow\s+label=\{t\('settings\.menschenPage\.callsSwitch'\)\}/.test(tab)
    && /callsSwitchShown\s*=\s*useMemo\(\(\)\s*=>\s*canSelfUnlockReachability\(\)/.test(tab),
    'E11 „Anrufe von Unbekannten" steht nur, solange er wirken kann');
}

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot`);
  process.exit(1);
}
console.log('\nalle grün');
