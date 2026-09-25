// Wächter für die Lese-Gnadenfrist des Konto-Geheimnisses (Deckblatt 1531).
//
// ANLASS (Messung 1531a/b): Wird ein Gerät aus dem Konto entfernt, wechseln die
// verbleibenden Geräte auf ein frisches Konto-Geheimnis. Das alte bleibt als reine
// LESE-Gnadenfrist liegen (`aregoland_account_secret_prev`), damit Umschläge noch
// nicht rotierter Geschwister lesbar bleiben — gedacht als kurzes Übergangsfenster
// (685).
//
// Gemessen wurde: es war KEIN Fenster. `_prev` wurde nirgends gelöscht, nur von der
// nächsten Rotation überschrieben. Und genau dieses alte Geheimnis hat auch das
// ENTFERNTE Gerät noch — es konnte also auf unbegrenzte Zeit Umschläge schicken,
// die ein rotiertes Gerät annimmt. Das Entfernen machte die Tür also nur halb zu.
//
// Was dieser Lauf festnagelt (alles drei ist die Reparatur aus 1531):
//   1. Die Frist endet PRÄZISE, wenn die Rotation fertig ist (Pendenz leer).
//   2. Sie endet SPÄTESTENS nach 14 Tagen, auch wenn die Rotation nie fertig wird.
//   3. Der Bestätigungs-Text verspricht den übrigen Geräten kein „sofort" mehr
//      (S7) und der offene Wechsel hat eine sichtbare Stelle (S6).
//
// GEGENPROBEN (jede Behauptung hat eine Gegenrichtung, sonst misst der Lauf nur,
// dass etwas verschwindet): 13 Tage müssen HALTEN, ein noch offenes Ziel muss die
// Frist STEHEN LASSEN, und ein Bestandsgerät ohne Zeitstempel darf nicht mitten im
// Übergang seinen Schlüssel verlieren.
//
// Läuft als:  npx tsx tests/account-secret-grace.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

import { readFileSync } from 'fs';
import {
  getAccountSecret,
  setAccountSecret,
  getPrevAccountSecret,
  clearPrevAccountSecret,
  applyRotatedAccountSecret,
} from '../src/app/auth/account-secret.ts';
import {
  getPendingRotationTargets,
  handleRotationFrame,
} from '../src/app/auth/account-secret-rotation.ts';

const PREV = 'aregoland_account_secret_prev';
const PREV_AT = 'aregoland_account_secret_prev_at';
const PENDING = 'aregoland_account_secret_rotation_pending';
const DAY = 24 * 60 * 60_000;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  FEHLER  ${msg}`); }
}
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

/** Frisch aufsetzen: Konto-Geheimnis „alt", dann auf „neu" rotiert. */
function rotateFresh() {
  store.clear();
  setAccountSecret('SECRET-ALT');
  applyRotatedAccountSecret('SECRET-NEU', new Date().toISOString());
}

// ── 1. Die Frist entsteht überhaupt und trägt einen LOKALEN Stempel ──────────
{
  rotateFresh();
  ok(getAccountSecret() === 'SECRET-NEU', 'nach der Rotation gilt das neue Geheimnis');
  ok(getPrevAccountSecret() === 'SECRET-ALT', 'das alte steht als Lese-Gnadenfrist bereit');
  const at = Number(store.get(PREV_AT));
  ok(Number.isFinite(at) && Math.abs(Date.now() - at) < 10_000, 'der Stempel kommt von der LOKALEN Uhr, nicht vom Aussteller');
}

// ── 2. GEGENPROBE: 13 Tage müssen halten ─────────────────────────────────────
// Ohne diese Probe misst der Lauf nur, dass die Frist irgendwann verschwindet —
// eine Fassung, die `prev` sofort wegwirft, wäre genauso grün und würde jedem
// Geschwister mitten im Übergang den Schlüssel wegziehen.
{
  rotateFresh();
  store.set(PREV_AT, String(Date.now() - 13 * DAY));
  ok(getPrevAccountSecret() === 'SECRET-ALT', '13 Tage alt: die Gnadenfrist steht noch');
  ok(store.has(PREV), 'und sie liegt noch im Speicher');
}

// ── 3. Nach 14 Tagen ist sie weg — und zwar auch aus dem Speicher (R6) ───────
{
  rotateFresh();
  store.set(PREV_AT, String(Date.now() - 15 * DAY));
  ok(getPrevAccountSecret() === null, '15 Tage alt: die Gnadenfrist ist abgelaufen');
  ok(!store.has(PREV) && !store.has(PREV_AT), 'abgelaufen heißt weggeräumt, nicht nur verschwiegen');
}

// ── 4. Eine zurückgestellte Uhr verlängert die Frist nicht ───────────────────
// Ein Stempel in der Zukunft (Uhr sprang vor und wurde danach korrigiert) darf
// kein Freibrief sein. Er wird auf JETZT zurückgeholt — sonst liefe die Frist
// erst ab, wenn die echte Zeit den Stempel eingeholt hat, also praktisch nie.
// Das ist genau der Zustand, den 1531 abschafft; ihn über die Uhr wieder
// herstellen zu können, wäre dieselbe offene Tür mit einem Umweg davor.
{
  rotateFresh();
  store.set(PREV_AT, String(Date.now() + 400 * DAY));
  ok(getPrevAccountSecret() === 'SECRET-ALT', 'Zukunfts-Stempel: die Gnadenfrist geht nicht sofort verloren');
  const zurueckgeholt = Number(store.get(PREV_AT));
  ok(zurueckgeholt <= Date.now(), 'der Stempel ist auf jetzt zurückgeholt, liegt also nicht mehr in der Zukunft');
  // Und der Beweis, dass sie danach WIRKLICH abläuft — ohne diesen Schritt
  // behauptete der Fall oben nur, dass nichts verloren geht.
  store.set(PREV_AT, String(zurueckgeholt - 15 * DAY));
  ok(getPrevAccountSecret() === null, 'und 15 Tage nach dem zurückgeholten Stempel ist sie abgelaufen');
}

// ── 5. Bestandsgerät ohne Stempel: nicht wegwerfen, sondern ab jetzt zählen ──
// Wer vor 1531 rotiert hat, hat `_prev` ohne `_prev_at` liegen. Ein fehlender
// Stempel ist kein Grund, einem Geschwister mitten im Übergang den Schlüssel
// unter den Füßen wegzuziehen.
{
  rotateFresh();
  store.delete(PREV_AT);
  ok(getPrevAccountSecret() === 'SECRET-ALT', 'ohne Stempel bleibt die Gnadenfrist zunächst stehen');
  ok(store.has(PREV_AT), 'und bekommt ihren Stempel nachgetragen — sonst liefe sie wieder nie ab');
}

// ── 6. Der ausdrückliche Weg: die Frist beenden ──────────────────────────────
{
  rotateFresh();
  clearPrevAccountSecret();
  ok(getPrevAccountSecret() === null, 'clearPrevAccountSecret beendet die Gnadenfrist');
  ok(!store.has(PREV) && !store.has(PREV_AT), 'beide Schlüssel sind weg');
}

// ── 7. Die Rotation ist fertig → die Gnadenfrist endet MIT ihr ───────────────
// Das ist der eigentliche Befund aus 1531c: Quittiert das letzte Ziel, sendet kein
// eigenes Gerät mehr mit dem alten Geheimnis. Es dann noch anzunehmen, hieße genau
// dem entfernten Gerät die Tür offen zu lassen.
//
// Der Weg dorthin ist der echte: ein `ack`-Frame durch `handleRotationFrame`.
{
  rotateFresh();
  store.set('aregoland_identity', JSON.stringify({ deviceId: 'AC-EIGEN', displayName: '' }));
  const rotatedAt = new Date().toISOString();
  store.set(PENDING, JSON.stringify({ rotatedAt, targets: ['AC-ZIEL-1', 'AC-ZIEL-2'] }));

  // GEGENPROBE zuerst: das ERSTE ack darf die Frist NICHT beenden — ein Ziel steht
  // ja noch aus und sendet weiter mit dem alten Geheimnis.
  await handleRotationFrame(
    { _dsrot: 'ack', from: 'AC-ZIEL-1', to: 'AC-EIGEN', rotated_at: rotatedAt },
    'AC-ZIEL-1', () => {},
  );
  ok(getPendingRotationTargets().join() === 'AC-ZIEL-2', 'nach dem ersten ack steht noch ein Ziel offen');
  ok(getPrevAccountSecret() === 'SECRET-ALT', 'und die Gnadenfrist steht — das offene Ziel braucht sie');

  // Jetzt das letzte ack: erst hier ist die Rotation durch.
  await handleRotationFrame(
    { _dsrot: 'ack', from: 'AC-ZIEL-2', to: 'AC-EIGEN', rotated_at: rotatedAt },
    'AC-ZIEL-2', () => {},
  );
  ok(getPendingRotationTargets().length === 0, 'nach dem letzten ack ist die Pendenz leer');
  ok(getPrevAccountSecret() === null, 'und die Gnadenfrist endet MIT der Rotation, nicht erst nach 14 Tagen');
}

// ── 7b. Die Frist endet MITTEN in der Sitzung, nicht erst beim nächsten Start ─
// Befund des Testers (1531z/1531ae): `getPrevAccountSecret` hatte im ganzen Baum
// nur EINEN Aufrufer — `device-sync.start()`. Ein Ablauf, der nur dort geprüft
// wird, greift in einem offenen Tab überhaupt nicht: das abgeleitete Feld
// `prevKey` bleibt bis zum nächsten App-Start scharf. Genau die Sorte Riegel, die
// grün aussieht, wenn man mit Neustart misst.
//
// Hier wird ohne jedes Neu-Aufsetzen gemessen: derselbe Speicher, dieselbe
// geladene Modul-Instanz, nur die Uhr rückt vor.
{
  rotateFresh();
  ok(getPrevAccountSecret() === 'SECRET-ALT', 'Sitzung, Tag 0: die Gnadenfrist trägt');
  // Kein Neustart, kein erneutes Laden — nur der Stempel altert.
  store.set(PREV_AT, String(Date.now() - 15 * DAY));
  ok(getPrevAccountSecret() === null, 'dieselbe Sitzung, Tag 15: sie trägt NICHT mehr');
  ok(!store.has(PREV), 'und der Speicher ist im selben Zug abgeräumt');
}

// ── 7c. The use site asks BEFORE decrypting and drops the field ────────────
// The lines above measure the decision. Whether the sync also asks it where it
// USES the key was, until 2373c, read as source text: the question stood before
// `decryptEvent(this.prevKey` and `this.dropPrevKey()` stood in the no-branch.
// A no-branch that decrypted with the expired key anyway before dropping it
// (`event = await decryptEvent(this.prevKey, …); if (!event) this.dropPrevKey();`)
// kept all of that wording and stayed green (measured 1352h).
//
// Now the real frame handler `handleIncomingFrame` is CUT out of
// `device-sync.ts` and DRIVEN — no mesh, no WebRTC: its own
// `getPrevAccountSecret` (the real one, over this test's store), its own
// `dropPrevKey`, and a stand-in `decryptEvent` that opens an envelope only with
// the key it was sealed with. A sibling envelope sealed with the PREVIOUS
// secret must reach the handlers while the grace stands (counter-probe), and
// must NOT once it has expired — in the same session, the field dropped.
{
  const { cut, drive, importsFor, topConst } = await import('./harness/source-reader.mjs');
  const SYNC = 'src/app/lib/device-sync.ts';
  const frame = cut(SYNC, 'handleIncomingFrame');
  const drop = cut(SYNC, 'dropPrevKey');
  ok(!!frame.node && !!drop.node, 'the frame handler and `dropPrevKey` are found in device-sync.ts');
  const echt = await importsFor(SYNC, ['getPrevAccountSecret']);
  const NEU = { key: 'NEU' };
  const ALT = { key: 'ALT' };
  const decryptEvent = async (key, _iv, ciphertext) => (ciphertext === `sealed:${key?.key}` ? { type: 'probe' } : null);
  const handler = frame.node
    ? drive(frame.text, { ...echt, decryptEvent, SEEN_LIMIT: topConst(SYNC, 'SEEN_LIMIT') }, { name: SYNC }).value
    : null;
  const dropPrevKey = drop.node ? drive(drop.text, {}, { name: SYNC }).value : null;
  const sync = () => {
    const self = {
      key: NEU, prevKey: ALT, ownDeviceId: 'AC-EIGEN', seen: new Set(), received: [], failures: 0,
      rememberDevice() {}, markInitialSnapshotReceived() {}, sendAck() {}, noteDecryptSuccess() {},
      noteDecryptFailure() { this.failures++; },
      dropPrevKey,
    };
    self.handlers = [(ev) => self.received.push(ev)];
    return self;
  };
  let n = 0;
  const envelopeFromSibling = () => JSON.stringify({ id: `e-${++n}`, iv: 'iv', ciphertext: 'sealed:ALT', sender: 'AC-GESCHWISTER' });
  const run = async (self) => { try { await handler?.call(self, envelopeFromSibling(), 'AC-GESCHWISTER'); } catch (err) { console.error(err); } };

  rotateFresh();
  const inGrace = sync();
  await run(inGrace);
  ok(inGrace.received.length === 1 && inGrace.prevKey === ALT,
     'counter-probe: within the grace, a sibling envelope under the old secret reaches the handlers (driven)');

  rotateFresh();
  const expired = sync();
  store.set(PREV_AT, String(Date.now() - 15 * DAY));
  await run(expired);
  ok(expired.received.length === 0, 'grace expired in the session: the old secret opens NO envelope any more (driven)');
  ok(expired.failures === 1, '… it counts as undecryptable, like any foreign envelope');
  ok(expired.prevKey === null, 'and the field falls too — not only the store');
  await run(expired);
  ok(expired.received.length === 0, 'and the next envelope stays shut as well');
}

// ── 8. Der Bestätigungs-Text verspricht kein „sofort" mehr (S7) ──────────────
// Gemessen (1531a): sofort wechselt NUR das Gerät, an dem jemand steht. Bis 1531
// stand im Bestätigungs-Text „Deine übrigen Geräte wechseln sofort auf einen
// frischen Abgleich-Schlüssel" — ein Versprechen, das die App nicht einlöst.
{
  const de = JSON.parse(read('src/i18n/locales/de.json'));
  const txt = de.settings?.deviceRemoveConfirmOther ?? '';
  ok(!!txt, 'der Bestätigungs-Text existiert');
  // Der Satz über die ÜBRIGEN Geräte darf kein „sofort" tragen. Geprüft wird
  // genau dieser Satz, nicht der ganze Text: „Dieses Gerät hier wechselt sofort"
  // ist wahr und soll stehen bleiben dürfen.
  const uebrige = txt.split(/(?<=\.)\s+/).filter((s) => /übrige/i.test(s));
  ok(uebrige.length > 0, 'er sagt weiterhin etwas über die übrigen Geräte');
  ok(!uebrige.some((s) => /sofort/i.test(s)), 'aber er behauptet für sie kein „sofort" mehr');
}

// ── 9. Der offene Wechsel hat eine sichtbare Stelle (S6) ─────────────────────
// Gemessen (1531c): dass eine Rotation noch aussteht, kam in keiner Oberfläche vor.
// Ein herabgesetzter Sicherheits-Zustand ohne Anzeige ist genau das stille
// Herabstufen, das S6 verbietet.
{
  const de = JSON.parse(read('src/i18n/locales/de.json'));
  ok(!!de.settings?.deviceKeyRotationPendingTitle, 'die Karte für den offenen Wechsel hat einen Titel');
  ok(!!de.settings?.deviceKeyRotationPendingDesc, 'und einen Beschreibungstext');
  const tab = read('src/app/components/settings/CloudDeviceBackupTab.tsx');
  ok(tab.includes('getPendingRotationTargets'), 'die Geräte-Seite liest die offene Pendenz');
  ok(tab.includes('deviceKeyRotationPendingTitle'), 'und zeigt sie an');
  ok(tab.includes('ACCOUNT_SECRET_ROTATION_CHANGED_EVENT'), 'und hängt am Änderungs-Ereignis, damit sie von selbst wieder verschwindet');
}

console.log(failed ? `\n${failed} Prüfung(en) rot.` : '\nAlle Prüfungen grün.');
process.exit(failed ? 1 : 0);
