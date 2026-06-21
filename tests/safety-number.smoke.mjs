// 531c — Unit-Smoke für den Sicherheitsnummern-Algorithmus (`safety-number.ts`).
//
// Hintergrund: Die SICHTBARE Sicherheitsnummer-Prüfung wurde aus der Oberfläche
// entfernt (454cn — die Arego-ID = Schlüssel-Fingerabdruck garantiert die
// Echtheit ohnehin). Der ALGORITHMUS bleibt aber LIVE und sicherheitsrelevant:
// `call-security.ts` (`resolveCallSecurity`) nutzt `computeSafetyNumber`, um den
// fail-closed-Pfad zu treiben (eine geänderte Nummer blockt Senden/Verbinden).
// Der alte UI-Runtime-Test (`tests/safety-number.spec.ts`, gelöscht) prüfte die
// entfernte Oberfläche; dieser Node-Smoke prüft stattdessen die drei
// kryptografischen Kerneigenschaften direkt: Symmetrie, Determinismus,
// MITM-Divergenz — plus Format/QR-Roundtrip.
//
// Lauf:  npx tsx tests/safety-number.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};

const {
  computeSafetyNumber,
  formatSafetyNumber,
  encodeSafetyNumberQr,
  parseSafetyNumberQr,
} = await import('../src/app/lib/safety-number.ts');

// Drei frische P-256-Schlüssel: ich, die Gegenseite, ein Angreifer (MITM).
async function pubJwk() {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
  );
  return await crypto.subtle.exportKey('jwk', kp.publicKey);
}
const me = await pubJwk();
const peer = await pubJwk();
const attacker = await pubJwk();

// 1) Form: 60 Ziffern.
const sn = await computeSafetyNumber(me, peer);
expect('Sicherheitsnummer hat 60 Ziffern', /^[0-9]{60}$/.test(sn), true);

// 2) Symmetrie: beide Seiten berechnen denselben Wert, egal wer wen ansieht.
const snReversed = await computeSafetyNumber(peer, me);
expect('Symmetrie: compute(me,peer) === compute(peer,me)', snReversed, sn);

// 3) Determinismus: gleiche Schlüssel → gleiche Nummer (stabil über Aufrufe).
const snAgain = await computeSafetyNumber(me, peer);
expect('Determinismus: erneuter Aufruf liefert dieselbe Nummer', snAgain, sn);

// 4) MITM-Divergenz: sitzt ein Dritter dazwischen, sieht jede Seite dessen
//    Schlüssel statt den der echten Gegenseite → die Nummern weichen ab.
const snWithAttacker = await computeSafetyNumber(me, attacker);
expect('MITM: Angreifer-Schlüssel ergibt ABWEICHENDE Nummer', snWithAttacker !== sn, true);

// 5) Anzeige-Format: 12 Fünfergruppen, durch Leerzeichen getrennt.
const formatted = formatSafetyNumber(sn);
expect('Format: 12 Fünfergruppen', formatted.split(' ').length, 12);
expect('Format: jede Gruppe 5 Ziffern', formatted.split(' ').every((g) => /^[0-9]{5}$/.test(g)), true);

// 6) QR-Roundtrip + Abgrenzung gegen Fremd-QRs.
expect('QR-Roundtrip liest dieselbe Nummer', parseSafetyNumberQr(encodeSafetyNumberQr(sn)), sn);
expect('QR-Parser weist Fremd-QR ab', parseSafetyNumberQr('AREGO-CONTACT:abc'), null);

console.log(failed ? '\nTESTS FEHLGESCHLAGEN' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
