// Wächter: ein abgelöstes Gerät fällt SOFORT aus der geteilten Geräte-Liste
// (Deckblatt 1531, Befund 1531s).
//
// ANLASS: Die geteilte Liste (`getAccountRoster`) wurde nur EINMAL PRO APP-START
// geräumt — `pruneUnlinked` hängt hinter dem Einmal-Riegel in
// `initAccountDevices`, und `removeOtherDevice` rief danach bloß `refresh()`, was
// die Anzeige setzt und sonst nichts. Bis zum nächsten Start stand ein soeben
// entferntes Gerät also weiter drin.
//
// WARUM DAS WEH TUT und nicht bloß unordentlich ist: beim KIND ist genau diese
// Liste die Quelle für `guardianRecipients`. Solange das entfernte Gerät dort
// steht, versiegelt das Kind seine Kinderschutz-Meldungen weiter für dieses Gerät
// — und es öffnet sie. Das hängt NICHT am Abgleich-Schlüssel; die Rotation aus
// 1531c schließt diesen Weg nicht mit. Es sind zwei verschiedene Listen: die
// Peer-Liste des Abgleichs kommt aus der Server-Registry und schrumpft sofort,
// diese hier nicht (1531y).
//
// Der Mensch hat den Widerruf ausgelöst und die App hat ihn bestätigt; bis dahin
// blieb der FREIERE Zustand stehen (**P16**: im Zweifel bleibt der sichere).
//
// DER TEILEN-STEMPEL IST DER TEIL, AN DEM ALLES HÄNGT: käme die geschrumpfte
// Liste mit GLEICHEM Stempel, wiese die LWW sie ab und das entfernte Gerät bliebe
// beim Kind Empfänger (gemessen, 1531s). Darum steht er hier als eigene Prüfung.
//
// Läuft als:  npx tsx tests/device-roster-forget.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = globalThis.Event;

import { cut, drive, spy, settle } from './harness/source-reader.mjs';
import { getAccountRoster, getShareUpdatedAt, forgetAccountDevice } from '../src/app/lib/account-devices.ts';

const ROSTER = 'aregoland_account_devices';
const SELF = 'AC-SELBST';
const WEG = 'AC-ENTFERNT';
const BLEIBT = 'AC-GESCHWISTER';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  FEHLER  ${msg}`); }
}

/** Konto mit drei Geräten aufsetzen: dieses hier, ein Geschwister, ein zu entfernendes. */
function setup() {
  store.clear();
  store.set('aregoland_identity', JSON.stringify({
    deviceId: SELF, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    keyType: 'jwk', displayName: '', createdAt: '2026-01-01T00:00:00.000Z',
  }));
  const eintrag = (deviceId) => ({
    deviceId, publicKeyJwk: {}, isMain: false, updatedAt: '2026-01-01T00:00:00.000Z',
  });
  store.set(ROSTER, JSON.stringify({
    [SELF]: eintrag(SELF), [BLEIBT]: eintrag(BLEIBT), [WEG]: eintrag(WEG),
  }));
}
const ids = () => getAccountRoster().map((d) => d.deviceId).sort();

// ── 1. Das abgelöste Gerät ist sofort draußen ────────────────────────────────
{
  setup();
  ok(ids().join() === [SELF, BLEIBT, WEG].sort().join(), 'Ausgangslage: drei Geräte in der Liste');
  ok(forgetAccountDevice(WEG) === true, 'das abgelöste Gerät wird genommen');
  ok(!ids().includes(WEG), 'und steht sofort nicht mehr drin — ohne App-Neustart');
}

// ── 2. GEGENPROBE: die echten Geschwister bleiben ────────────────────────────
// Ohne sie misst der Lauf nur, dass die Liste kleiner wird. Eine Fassung, die die
// ganze Liste leert, wäre genauso grün — und würde beim Kind ALLE Verwalter-Geräte
// aus `guardianRecipients` werfen. Das wäre schlimmer als das offene Fenster (R1).
{
  ok(ids().includes(BLEIBT), 'das echte Geschwister steht weiter drin');
  ok(ids().includes(SELF), 'und dieses Gerät selbst auch');
}

// ── 3. Der Teilen-Stempel steigt — sonst weist die LWW die kleinere Liste ab ──
{
  setup();
  const vorher = getShareUpdatedAt();
  ok(!!vorher, 'vorher steht ein Teilen-Stempel');
  forgetAccountDevice(WEG);
  const nachher = getShareUpdatedAt();
  ok(nachher > vorher, 'nach dem Entfernen ist er neuer — die geschrumpfte Liste überholt die alte');
}

// ── 3b. Auch ZWEI Änderungen in derselben Millisekunde steigen ───────────────
// Das ist der Fall, der die Zeile oben allein nicht abdeckt: `nowIso()` hat
// Millisekunden-Auflösung, zwei Änderungen im selben Tick bekämen sonst denselben
// Stempel — und die zweite, kleinere Liste würde von der LWW abgewiesen. Hier
// laufen die Aufrufe unmittelbar hintereinander, treffen also praktisch sicher
// dieselbe Millisekunde.
{
  setup();
  const a = getShareUpdatedAt();
  forgetAccountDevice(WEG);
  const b = getShareUpdatedAt();
  forgetAccountDevice(BLEIBT);
  const c = getShareUpdatedAt();
  ok(b > a && c > b, 'der Stempel steigt bei jeder Änderung STRENG, auch im selben Tick');
}

// ── 4. Sich selbst nimmt es nie aus der Liste ────────────────────────────────
// Ein Gerät, das sich selbst vergisst, verschwindet aus der Liste, die es an seine
// Geschwister verteilt — und trüge sich damit selbst aus dem eigenen Konto aus.
{
  setup();
  ok(forgetAccountDevice(SELF) === false, 'das eigene Gerät wird abgewiesen');
  ok(ids().includes(SELF), 'und steht unverändert in der Liste');
}

// ── 5. Nichts zu tun heißt nichts anfassen ───────────────────────────────────
// Ein unbekannter Name darf weder die Liste noch den Stempel bewegen: ein
// grundlos angehobener Stempel schickt bei jedem Aufruf eine Liste durchs Konto.
{
  setup();
  const vorher = getShareUpdatedAt();
  ok(forgetAccountDevice('AC-GIBT-ES-NICHT') === false, 'ein unbekanntes Gerät ergibt „nichts getan"');
  ok(forgetAccountDevice('') === false, 'eine leere Kennung ebenso');
  ok(getShareUpdatedAt() === vorher, 'und der Teilen-Stempel steht still');
  ok(ids().length === 3, 'die Liste ist unverändert');
}

// ── 6. The remove path in the UI really calls it ─────────────────────────────
// The lines above measure the function. Whether the remove path uses it is
// measured by DRIVING the real `removeOtherDevice`, cut out of
// CloudDeviceBackupTab.tsx (2373c): the real `forgetAccountDevice` runs behind a
// spy, and the roster is read afterwards. A commented-out call, an `if (false)`
// around it or a local shadow of the name keeps the wording and turns this red.
// Held narrowly: the call comes AFTER the unlink; when the unlink fails, the
// function leaves before it and the device stays (it is still linked).
{
  const TAB = 'src/app/components/settings/CloudDeviceBackupTab.tsx';
  const fn = cut(TAB, 'removeOtherDevice');
  ok(!!fn.text, 'removeOtherDevice is found in the tab');
  const run = async (unlink) => {
    setup();
    const log = [];
    const scope = {
      setBusyId: () => {}, setError: () => {}, setCertPromptOpen: () => {},
      t: (k) => k, deviceLabel: (id) => id, noteDeviceRemoved: () => {},
      refresh: async () => {},
      reportDeviceRevoked: async () => true,
      unlinkDevice: spy('unlinkDevice', unlink, log),
      forgetAccountDevice: spy('forgetAccountDevice', forgetAccountDevice, log),
      beginAccountSecretRotation: async () => ({ keyRotated: false }),
      requiresTouchToSign: () => false, loadIdentity: () => null,
    };
    const { value } = drive(fn.text, scope, { log, name: TAB });
    await value({ deviceId: WEG });
    await settle();
    return log.filter((e) => e.call).map((e) => e.name);
  };
  const calls = await run(async () => [{ deviceId: SELF }, { deviceId: BLEIBT }]);
  ok(calls.includes('unlinkDevice'), 'counter-probe: the driven path unlinks (it really runs)');
  ok(calls.includes('forgetAccountDevice'), 'and calls forgetAccountDevice');
  ok(!ids().includes(WEG) && ids().includes(BLEIBT), 'and the removed device is out of the shared roster right after, the sibling stays');
  ok(calls.indexOf('unlinkDevice') < calls.indexOf('forgetAccountDevice'), 'and that AFTER the unlink, not before');
  const failedCalls = await run(async () => { throw new Error('server down'); });
  ok(failedCalls.includes('unlinkDevice') && !failedCalls.includes('forgetAccountDevice') && ids().includes(WEG),
    'a failed unlink leaves the device in the roster (the forget stands behind it)');
}

// ── 7. Eine Uhr, die zurückspringt oder steht, sperrt kein neues Gerät aus ────
// (Deckblatt 1666.) Abschnitt 3b trifft dieselbe Millisekunde nur „praktisch
// sicher" — und er misst gar nicht, was eine ZURÜCKGESTELLTE Uhr tut
// (NTP-Korrektur, Ruhezustand, Hand-Korrektur). Dort liefert `nowIso()` einen
// Wert UNTER dem stehenden Stempel. Käme die Liste mit diesem Stempel beim
// Empfänger an, wiese `saveContactRoster` sie ab (kleiner → `false`; gleich →
// `upgradeAttestation`, das die Liste nicht erweitert): das neue Gerät stünde
// weder in der rohen Liste noch im Beleg, und seit 1650 heißt das: kein
// Weckruf, kein Anruf, kein Klingeln. Still — keine Seite sieht etwas.
//
// Darum hier mit GESTELLTER Uhr und über den ganzen Weg: das Gerät kommt über
// den echten Topf (`mergeDevice`) dazu, gesendet wird mit
// `buildMyDeviceRosterMessage`, empfangen mit `handleIncomingDeviceRoster` —
// echte Schlüssel, echte Beglaubigung, keine Nachbildung der Prüfung.
//
// Gegenproben vor dem Eintragen, je 3 Läufe, gezählt nur in diesem Abschnitt:
//   Stempel = reine Uhrzeit (Stand vor 1531aa)       → 8 rot (beide Uhren)
//   nur Gleichheit vorgerückt (`!==` statt `>`)       → 4 rot (nur „zurückgestellt")
//   Empfänger ohne LWW-Riegel (Replay-Schutz weg)     → 2 rot (die Gegenrichtung)
// Die zweite ist die, die 3b nur fängt, solange alle drei Aufrufe dieselbe
// Millisekunde treffen — sie rückt vor und fällt dann wieder auf die Uhr zurück.
{
  const { attestedAccount } = await import('./harness/attested-roster.mjs');
  const { handleIncomingDeviceRoster, buildMyDeviceRosterMessage } = await import('../src/app/lib/device-roster-share.ts');
  const { getContactDevices, getAttestedContactDevices } = await import('../src/app/lib/contact-device-rosters.ts');
  const { initAccountDevices } = await import('../src/app/lib/account-devices.ts');
  const { applySyncState } = await import('../src/app/lib/sync-engine.ts');
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');

  const RealDate = Date;
  let clock = null;
  globalThis.Date = class extends RealDate {
    constructor(...a) { if (a.length === 0 && clock !== null) super(clock); else super(...a); }
    static now() { return clock !== null ? clock : RealDate.now(); }
  };
  const swap = (world) => { store.clear(); for (const [k, v] of world) store.set(k, v); };
  const T0 = RealDate.parse('2026-06-01T12:00:00.000Z');
  const me = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const meId = await deriveDeviceIdFromJwk(me.publicKeyJwk);

  /** Ein Durchlauf: Liste [Anker] geteilt, Uhr gestellt, Zweitgerät kommt dazu, neu geteilt. */
  async function lauf(uhrDanach) {
    clock = T0;
    const { main, second } = await attestedAccount();
    const roster = JSON.parse(store.get(ROSTER));
    const zweit = roster[second.deviceId];
    delete roster[second.deviceId];
    store.set(ROSTER, JSON.stringify(roster));
    store.delete('aregoland_account_devices_share_at'); // der ECHTE erste Stempel
    store.delete('aregoland_account_devices_share_sig');
    const erste = await buildMyDeviceRosterMessage();
    const sender = new Map(store);

    swap([
      ['aregoland_identity', JSON.stringify({ deviceId: meId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' })],
      ['aregoland_contacts', JSON.stringify([{ deviceId: main.deviceId, displayName: 'Anna', addedAt: '2026-01-01T00:00:00.000Z' }])],
    ]);
    const ersteAn = await handleIncomingDeviceRoster(main.deviceId, erste);
    const empfaenger = new Map(store);

    swap(sender);
    clock = uhrDanach;
    initAccountDevices();
    await applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { account_device: [{ ...zweit, updatedAt: new Date().toISOString() }] }, ts: new Date().toISOString() }, 'p2p');
    const zweite = await buildMyDeviceRosterMessage();

    swap(empfaenger);
    const zweiteAn = await handleIncomingDeviceRoster(main.deviceId, zweite);
    const roh = getContactDevices(main.deviceId).map((d) => d.deviceId);
    const belegt = getAttestedContactDevices(main.deviceId).map((d) => d.deviceId);
    // Replay-Schutz bleibt: die alte, kürzere Liste noch einmal eingespielt.
    const replayAn = await handleIncomingDeviceRoster(main.deviceId, erste);
    const rohNachReplay = getContactDevices(main.deviceId).map((d) => d.deviceId);
    return { erste, zweite, ersteAn, zweiteAn, roh, belegt, replayAn, rohNachReplay, second };
  }

  for (const [name, uhr] of [['zurückgestellt', T0 - 3_600_000], ['stehengeblieben', T0]]) {
    const r = await lauf(uhr);
    ok(r.ersteAn && r.erste.devices.length === 1 && !!r.erste.rosterAttestation,
      `Uhr ${name}: Vorbedingung — die erste, beglaubigte Liste mit einem Gerät liegt beim Empfänger`);
    ok(r.zweite.devices.length === 2 && !!r.zweite.rosterAttestation,
      `Uhr ${name}: Vorbedingung — das Zweitgerät kam über den Topf dazu, die zweite Liste ist beglaubigt`);
    ok(RealDate.parse(r.zweite.updatedAt) > RealDate.parse(r.erste.updatedAt),
      `Uhr ${name}: der Teilen-Stempel steigt trotzdem streng`);
    ok(r.zweiteAn && r.roh.includes(r.second.deviceId),
      `Uhr ${name}: das neue Gerät steht beim Empfänger in der rohen Liste`);
    ok(r.belegt.includes(r.second.deviceId),
      `Uhr ${name}: und im Beleg — also durch die drei Türen erreichbar`);
    ok(r.replayAn === false && r.rohNachReplay.includes(r.second.deviceId),
      `Uhr ${name}: GEGENRICHTUNG — die alte Liste noch einmal eingespielt überschreibt die neue nicht`);
  }

  // GEGENPROBE, dass der Aufbau den Schaden überhaupt kennt: eine Uhr, die
  // VORWÄRTS läuft, muss genauso durchkommen. Wäre sie rot, mäße der Abschnitt
  // einen kaputten Aufbau statt der Uhr.
  {
    const r = await lauf(T0 + 60_000);
    ok(r.zweiteAn && r.belegt.includes(r.second.deviceId),
      'Uhr vorwärts: Kontrolle — das neue Gerät kommt an, der Aufbau trägt');
  }
  globalThis.Date = RealDate;
}

console.log(failed ? `\n${failed} Prüfung(en) rot.` : '\nAlle Prüfungen grün.');
process.exit(failed ? 1 : 0);
