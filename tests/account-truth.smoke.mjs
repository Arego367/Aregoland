// Die Wahrheit ueber das eigene Konto holt man, man laesst sie sich nicht sagen
// (Aufgabe 1301, Schritt B).
//
// DER BEFUND (gemessen, 1298 Schritt C). Vier Inbox-Zweige nahmen eine Aussage
// ueber das eigene Konto aus dem Rumpf einer Nachricht, die jeder in den offenen
// Relay-Raum `inbox:<Geraete-ID>` legen kann. Eine ROHE Verbindung ohne jede
// Anmeldung loeschte damit ein fremdes Konto unwiederbringlich (S4, gegen Aras'
// Massstab aus 1131q), hob die Stufe eines Kindes auf 18 (R1) und loeste es von
// seinen Verwaltern (R2).
//
// `account-truth.ts` ist der Ersatz: der Rahmen ist nur noch ein Weckruf, die
// Wahrheit kommt ueber den zweiten Kanal (`/whoami` ueber HTTPS, mit
// Eigentuemer-Nachweis in der Adresse). Dieselbe Bauform, die `device_revoked`
// und `device_suspended` seit 685/1159 haben.
//
// WARUM DAS EINEN EIGENEN LAUF WERT IST. An genau einer Zeile haengt jetzt, ob
// ein Geraet sich loescht. Gaebe `askAccountTruth` bei einem NETZ-FEHLER
// `deleted` zurueck, haetten wir statt des alten Lochs eine Fern-Loeschung
// gebaut, die jeder durch Stoeren der Leitung ausloest — schlimmer als vorher,
// und niemandem faellt es auf, weil der gute Fall gruen bleibt. Abschnitt 3 ist
// deshalb der Kern dieses Laufs: JEDE Unsicherheit muss `unknown` ergeben.
//
// WAS ER NICHT DECKT: die Verdrahtung in `use-inbox-listener.ts` — dass die vier
// Zweige diese Funktion wirklich fragen und ihrem Urteil folgen. Das misst der
// Tester am echten Aufbau (1301f); hier laeuft die Funktion selbst.
//
// GEMESSEN gegen 923673ad plus Umbau, je 5 Laeufe, heil davor und danach gruen,
// Dateien nach dem Rueckbau byteweise gleich:
//
//   A0   Eigentuemer-Nachweis aus der Adresse genommen   -> 5/5 rot  @ 0a
//   A1   410 gilt nicht mehr als Loeschung               -> 5/5 rot  @ 1a
//   A2   feste Stufe statt der aus der Antwort           -> 5/5 rot  @ 1b
//   A3   AL-ID faellt weg                                -> 5/5 rot  @ 1c
//   A4   AL-ID wird erfunden, wenn keine kommt           -> 5/5 rot  @ 1d
//   A5   Stufen-Pruefung ausgebaut                       -> 5/5 rot  @ 2a
//   A6   der Fang-Zweig meldet 'deleted'                 -> 5/5 rot  @ 3a
//   A7   jede Nicht-200-Antwort meldet 'deleted'         -> 5/5 rot  @ 3a
//   A8-A12 galten der frueheren fremden Stufe (`askFskOf`); seit 1276 fragt
//        der Verwalter sein EIGENES Konto (`askChildStillLinked`), Abschnitt 4.
//   AG   DURCHGEHENDE UMBENENNUNG beider Exporte samt
//        Import dieses Laufs                             -> 0/5 rot  (gruen, wie es
//        sein muss: ein Umbau ohne Schaden darf das Gate nicht anhalten)
//
// A6 UND A7 SIND DER GRUND FUER DIESEN LAUF. Beide bauen aus dem geschlossenen
// Loch eine Fern-Loeschung, die jeder durch Stoeren der Leitung ausloest — und
// beide lassen den guten Fall gruen. Ohne Abschnitt 3 faellt das niemandem auf.
//
// A12 IST DER GRUND, WARUM DIESE TABELLE NICHT BLOSS DEKO IST. Im ersten Anlauf
// war er 0/5 rot, und das war kein Befund am Riegel, sondern am HALT: er las nur
// den Rueckgabewert, und der war zufaellig auch ohne Riegel `null` (die Buehne
// stand noch auf einer Muell-Antwort aus dem Halt davor). Erst der Halt, der den
// AUFRUF zaehlt statt des Ergebnisses, sieht den Unterschied.
//
// WAS KEINEN EIGENEN MUTANTEN HAT: Halt 3b (der echte Grabstein kommt trotzdem
// durch). Er ist die Gegenrichtung zu Abschnitt 3 und faellt zusammen mit 1a —
// derselbe Riegel, zwei Blickrichtungen. Ein eigener Mutant dafuer waere
// derselbe wie A1.
//
// GRUEN GESEHEN, WO DAS GATE LAEUFT: auf der Gate-Maschine (Node v22.23.2) in
// einer eigenen Buehne unter /var/tmp. Hier laeuft Node v22.22.1.
//
// Lauf: npx tsx tests/account-truth.smoke.mjs

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };

const { askAccountTruth, askChildStillLinked, askGuardianStillLinked, askOwnGuardianConfirmed, askUntilAnswered } = await import('../src/app/lib/account-truth.ts');

let rot = 0;
const gefallen = [];
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++; gefallen.push(name);
  console.error(`  FEHLT ${name}: ${sagt}`);
}

// ── Die Buehne: eine echte Software-Identitaet, damit `buildWhoamiUrl` wirklich
// signiert. Ohne echten Schluessel faellt sie still auf die nackte Adresse
// zurueck — der Lauf haette den Eigentuemer-Nachweis dann gar nicht messen
// koennen und waere trotzdem gruen gewesen.
const paar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const identity = {
  deviceId: 'AC-TE-ST-19-01',
  keyType: 'jwk',
  privateKeyJwk: await crypto.subtle.exportKey('jwk', paar.privateKey),
  publicKeyJwk: await crypto.subtle.exportKey('jwk', paar.publicKey),
};

// 2955 (E): the proof travels in a POST body, no longer in the address.
// The page base the app resolves the address against:
globalThis.location = { href: 'https://app.example/' };
let gefragt = [];
let koerper = [];
function antworte(spec) {
  gefragt = [];
  koerper = [];
  globalThis.fetch = async (input) => {
    const isReq = typeof Request !== 'undefined' && input instanceof Request;
    const url = isReq ? new URL(input.url).pathname + new URL(input.url).search : String(input);
    gefragt.push(url);
    koerper.push(isReq && input.method === 'POST' ? JSON.parse(await input.clone().text()) : null);
    if (typeof spec === 'function') return spec(url);
    return spec;
  };
}
const jsonAntwort = (status, body) => {
  const r = {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  };
  r.clone = () => r; // isAccountDeletedAnswer reads a clone
  return r;
};

// ── Abschnitt 0: Die Buehne steht ───────────────────────────────────────────
// Ohne diesen Anker sagt Abschnitt 1 nichts: eine Adresse ohne Signatur wuerde
// jeden Inhalts-Halt darunter unveraendert bestehen.
antworte(jsonAntwort(200, { fsk_stufe: 6 }));
await askAccountTruth(identity);
halt('0a die Adresse traegt den Eigentuemer-Nachweis',
  gefragt.length === 1 && gefragt[0] === '/whoami/AC-TE-ST-19-01' && !!koerper[0]?.sig && !!koerper[0]?.ts,
  `gefragt wurde: ${gefragt[0] ?? '(nichts)'} — ohne sig/ts gibt der Server die eigene AL-ID nicht heraus (1245), und dieser Lauf misst den Nachweis gar nicht`);

// ── Abschnitt 1: Was der Server sagt, kommt an ──────────────────────────────
antworte(jsonAntwort(410, { error: 'account_deleted' }));
halt('1a 410 heisst geloescht', (await askAccountTruth(identity)).status === 'deleted',
  'ein echter Grabstein (410) wurde nicht als Loeschung erkannt — dann erfaehrt das Geraet nie, dass sein Konto weg ist');

antworte(jsonAntwort(200, { fsk_stufe: 12 }));
const t1 = await askAccountTruth(identity);
halt('1b die Stufe kommt aus der Antwort', t1.status === 'ok' && t1.fsk === 12,
  `erwartet ok/12, bekommen ${JSON.stringify(t1)} — dann hinge die Stufe wieder am Rahmen`);

antworte(jsonAntwort(200, { fsk_stufe: 18, al_id: 'AL-AB-CD-EF-12' }));
const t2 = await askAccountTruth(identity);
halt('1c die AL-ID kommt mit, wenn der Server sie gibt', t2.status === 'ok' && t2.alId === 'AL-AB-CD-EF-12',
  `erwartet alId, bekommen ${JSON.stringify(t2)}`);

antworte(jsonAntwort(200, { fsk_stufe: 18 }));
const t3 = await askAccountTruth(identity);
halt('1d ohne AL-ID in der Antwort bleibt sie leer', t3.status === 'ok' && t3.alId === undefined,
  `erwartet keine alId, bekommen ${JSON.stringify(t3)} — ein erfundener Wert waere schlimmer als keiner`);

// 2941h: Der Zwangstausch-Grund kommt aus DIESER Antwort, nicht mehr aus dem
// relayfaehigen auth_ok.
const meldung = { word: 'FUCK', at: '2026-10-01T00:00:00.000Z', kind: 'blocked' };
antworte(jsonAntwort(200, { fsk_stufe: 18, al_id: 'AL-AB-CD-EF-12', al_id_forced: meldung }));
const t4 = await askAccountTruth(identity);
halt('1e der Zwangstausch-Grund kommt mit, wenn der Server ihn gibt',
  t4.status === 'ok' && t4.alIdForced?.word === 'FUCK' && t4.alId === 'AL-AB-CD-EF-12',
  `erwartet alIdForced, bekommen ${JSON.stringify(t4)}`);
halt('1f ohne Grund in der Antwort bleibt er leer', t3.status === 'ok' && t3.alIdForced === undefined,
  `erwartet kein alIdForced, bekommen ${JSON.stringify(t3)}`);

// ── Abschnitt 2: Muell ist kein Wert ────────────────────────────────────────
// Der Server gibt 0/6/12/14/16/18/21 (5022). Alles andere ist kaputt und darf nicht als Stufe
// durchgehen — eine 99 oder ein "18" als Text waere sonst eine Stufe, die es
// nicht gibt, und `applyAccountFsk` bekaeme sie ungeprueft.
for (const kaputt of [13, 99, -1, '18', null, undefined, NaN, {}]) {
  antworte(jsonAntwort(200, { fsk_stufe: kaputt }));
  const t = await askAccountTruth(identity);
  halt(`2a Stufe ${JSON.stringify(kaputt)} wird verworfen`, t.status === 'unknown',
    `${JSON.stringify(kaputt)} kam als Stufe durch: ${JSON.stringify(t)}`);
}

// ── Abschnitt 3: UNSICHERHEIT LOESCHT NIE ───────────────────────────────────
// Der Kern. Jeder Fehlschlag muss `unknown` sein — niemals `deleted`. Sonst ist
// aus dem Loch eine Fern-Loeschung geworden, die jeder durch Stoeren der Leitung
// ausloest, und der gute Fall bleibt dabei gruen.
const unsicher = [
  ['Netz weg', () => { throw new Error('network down'); }],
  ['Server-Fehler 500', () => jsonAntwort(500, {})],
  ['Konto unbekannt 404', () => jsonAntwort(404, { error: 'not_found' })],
  ['Antwort unlesbar', () => ({ status: 200, ok: true, json: async () => { throw new Error('kein JSON'); } })],
  ['Antwort leer', () => jsonAntwort(200, null)],
  ['Antwort ist Text', () => jsonAntwort(200, 'account_deleted')],
  // 2941bj: a 410 without the server's own body (proxy, captive portal) proves nothing.
  ['nackte 410 (Proxy)', () => jsonAntwort(410, {})],
  ['410 mit fremdem Text', () => jsonAntwort(410, { error: 'gone' })],
];
for (const [was, spec] of unsicher) {
  antworte(spec);
  const t = await askAccountTruth(identity);
  halt(`3a ${was} loescht nicht`, t.status === 'unknown',
    `bei „${was}" kam ${t.status} heraus — alles ausser 'unknown' ist hier eine Waffe`);
}

// Und die Gegenrichtung dazu, damit Abschnitt 3 nicht durch ein pauschales
// „immer unknown" bestanden wird: der ECHTE Grabstein muss weiter durchkommen.
antworte(jsonAntwort(410, { error: 'account_deleted' }));
halt('3b der echte Grabstein kommt trotzdem durch', (await askAccountTruth(identity)).status === 'deleted',
  'nach dem Haerten kommt auch die echte Loeschung nicht mehr an — ein Riegel, der alles zumacht, ist keiner');
// 2942d: a bare 410 (proxy/CDN, no tombstone body) proves nothing.
antworte(jsonAntwort(410, {}));
halt('3c 410 ohne Grabstein-Rumpf loescht nicht', (await askAccountTruth(identity)).status === 'unknown',
  'ein 410 eines Proxys ohne error=account_deleted wurde als Loeschung gelesen');

// ── Abschnitt 4: Steht das Kind noch unter mir? (der Verwalter fragt, 1276) ─
// Bis 1276 fragte der Verwalter die Stufe des Kindes ohne Nachweis ab. Die gibt
// der Server nur noch dem Eigentuemer (R4); gefragt wird das EIGENE Konto, und
// gelesen wird, ob das Kind noch in `linked_children` steht.
antworte(jsonAntwort(200, { linked_children: [{ child_id: 'AC-KI-ND-00-02' }] }));
halt('4a Kind fehlt in der Liste -> beendet', (await askChildStillLinked(identity, 'AC-KI-ND-00-01')) === false,
  'das Ende der Verknuepfung kommt nicht an — dann bliebe das Profil nach jedem echten child_detached stehen');
halt('4b gefragt wird das EIGENE Konto, mit Nachweis',
  gefragt.length === 1 && gefragt[0] === '/whoami/AC-TE-ST-19-01' && !!koerper[0]?.sig,
  `gefragt wurde: ${gefragt[0]} — ohne Nachweis kommt keine Liste, und nach der Kennung des Kindes wird nicht gefragt`);
antworte(jsonAntwort(200, { linked_children: [{ child_id: 'AC-KI-ND-00-01' }] }));
halt('4c Kind steht noch in der Liste -> nicht beendet', (await askChildStillLinked(identity, 'AC-KI-ND-00-01')) === true,
  'ein gefaelschter Rahmen raeumte ein verknuepftes Kind vom Geraet');
// 4d: Ohne Nachweis fehlt die Liste — das ist KEIN „nicht mehr drin". Sonst
// raeumte ein abgebrochenes Signieren jedes Kind, fuer das ein Rahmen kommt.
const unklar = [
  ['Netz weg', () => { throw new Error('network down'); }],
  ['Server-Fehler 500', () => jsonAntwort(500, {})],
  ['Antwort ohne Liste (kein Nachweis)', () => jsonAntwort(200, { device_id: 'AC-TE-ST-19-01' })],
  ['Liste ist kein Feld', () => jsonAntwort(200, { linked_children: 'leer' })],
  ['Antwort unlesbar', () => ({ status: 200, ok: true, json: async () => { throw new Error('kein JSON'); } })],
];
for (const [was, spec] of unklar) {
  antworte(spec);
  const t = await askChildStillLinked(identity, 'AC-KI-ND-00-01');
  halt(`4d ${was} ist keine Aussage`, t === null, `bei „${was}" kam ${JSON.stringify(t)} heraus — nur null laesst alles stehen`);
}
// 4e misst den AUFRUF, nicht nur das Ergebnis (siehe A12 oben).
antworte(jsonAntwort(200, { linked_children: [] }));
const ohneKennung = await askChildStillLinked(identity, '');
halt('4e ohne Kennung wird nicht gefragt', ohneKennung === null && gefragt.length === 0,
  `Rueckgabe ${JSON.stringify(ohneKennung)}, Anfragen ${JSON.stringify(gefragt)}`);

// ── Abschnitt 5: Steht dieser Verwalter noch ueber mir? (das Kind fragt, 2941g)
// child_linked/child_unlinked kommen ueber den offenen Inbox-Raum. Das Kind
// glaubt dem Rumpf nicht mehr, sondern liest `guardian_1`/`guardian_2` aus der
// Antwort auf sein EIGENES, nachgewiesenes /whoami.
antworte(jsonAntwort(200, { guardian_1: 'AC-VE-RW-00-01', guardian_2: null }));
halt('5a Verwalter steht in Platz 1 -> verknuepft', (await askGuardianStillLinked(identity, 'AC-VE-RW-00-01')) === true,
  'ein echter Verwalter wurde nicht erkannt — dann kaeme child_linked nie an');
halt('5b gefragt wird das EIGENE Konto, mit Nachweis',
  gefragt.length === 1 && gefragt[0] === '/whoami/AC-TE-ST-19-01' && !!koerper[0]?.sig, // 2955: proof in the POST body
  `gefragt wurde: ${gefragt[0]} — ohne Nachweis gibt der Server die Plaetze nicht heraus`);
antworte(jsonAntwort(200, { guardian_1: null, guardian_2: 'AC-VE-RW-00-01' }));
halt('5c Platz 2 zaehlt genauso', (await askGuardianStillLinked(identity, 'AC-VE-RW-00-01')) === true, 'Platz 2 wurde uebersehen');
antworte(jsonAntwort(200, { guardian_1: 'AC-VE-RW-00-09', guardian_2: null }));
halt('5d anderer Verwalter eingetragen -> dieser nicht mehr', (await askGuardianStillLinked(identity, 'AC-VE-RW-00-01')) === false,
  'ein echtes Loesen kaeme nicht an — der Verwalter bliebe auf dem Kind-Geraet stehen');
antworte(jsonAntwort(404, { error: 'not_found' }));
halt('5e keine Zeile beim Server (Geraet aus dem Konto genommen) -> nicht mehr', (await askGuardianStillLinked(identity, 'AC-VE-RW-00-01')) === false,
  'ein vom Verwalter entferntes Geraet behielte ihn bis zum naechsten auth_ok');
const unklar5 = [
  ['Netz weg', () => { throw new Error('network down'); }],
  ['Server-Fehler 500', () => jsonAntwort(500, {})],
  ['Antwort ohne Plaetze (kein Nachweis)', () => jsonAntwort(200, { fsk_stufe: 6 })],
  ['nur ein Platz in der Antwort', () => jsonAntwort(200, { guardian_1: null })],
  ['Platz ist kein Text', () => jsonAntwort(200, { guardian_1: { id: 'x' }, guardian_2: null })],
  ['Antwort unlesbar', () => ({ status: 200, ok: true, json: async () => { throw new Error('kein JSON'); } })],
];
for (const [was, spec] of unklar5) {
  antworte(spec);
  const t = await askGuardianStillLinked(identity, 'AC-VE-RW-00-01');
  halt(`5f ${was} ist keine Aussage`, t === null, `bei „${was}" kam ${JSON.stringify(t)} heraus — nur null laesst alles stehen`);
}
antworte(jsonAntwort(200, { guardian_1: null, guardian_2: null }));
const ohneVerwalter = await askGuardianStillLinked(identity, '');
halt('5g ohne Kennung wird nicht gefragt', ohneVerwalter === null && gefragt.length === 0,
  `Rueckgabe ${JSON.stringify(ohneVerwalter)}, Anfragen ${JSON.stringify(gefragt)}`);

// ── Abschnitt 6: Die Verwalter-Seite gleich nach dem eigenen „Bestätigen" (2955cf)
// Der Kinder-Cache fuellt sich erst aus dem naechsten /whoami (2958bt); child_linked
// kommt davor. Ohne die Frage ans eigene Konto ging die Karte des Verwalters nie
// ans Kind — es kannte seinen Verwalter nicht und las „Verknuepft mit Unbekannt".
{
  const { readFileSync } = await import('node:fs');
  const listener = readFileSync(new URL('../src/app/hooks/use-inbox-listener.ts', import.meta.url), 'utf8');
  const actions = readFileSync(new URL('../src/app/hooks/use-child-actions.ts', import.meta.url), 'utf8');
  const zweig = listener.slice(listener.indexOf("if (msg.type === 'child_linked')"), listener.indexOf("if (msg.type === 'child_link_request')"));
  halt('6a Verwalter-Seite fragt das eigene Konto, wenn der Cache das Kind noch nicht kennt',
    /msg\.role === 'parent'[^\n]*!isMyChild\(msg\.child_id\)/.test(zweig) && /askUntilAnswered\(\(\) => askChildStillLinked\(id, childId\)\)\) === true/.test(zweig)
      && /serverConfirmedChild: true/.test(zweig),
    'child_linked (role parent) geht ohne Server-Frage an handleChildLinked — die Karte des Verwalters bleibt beim Kind aus');
  halt('6b die Uebergabe der eigenen Karte zaehlt das vom Konto bestaetigte Kind',
    /serverConfirmedChild === true && id === msg\.child_id/.test(actions) && /\? myChild\(msg\.child_id\)/.test(actions),
    'zielIstBekannt fragt nur den Cache — direkt nach dem Bestaetigen geht kein contact_reverse hinaus');
}

// ── Abschnitt 7: Ist mein Verwalter bestaetigt? — gleich nach dem Verknuepfen (2955ec)
// setKindStatus loescht `guardian_confirmed`; bis zum naechsten auth_ok wies das
// Kind jede Freigabe als `guardian_not_confirmed` ab (der eingefuegte Kontakt kam
// erst nach einem Neuladen). Jetzt fragt das Kind sein eigenes Konto sofort.
antworte(jsonAntwort(200, { is_child: true, guardian_confirmed: true, guardian_1: 'AC-VE-RW-00-01', guardian_2: null }));
halt('7a bestaetigt -> true, gefragt mit Nachweis',
  (await askOwnGuardianConfirmed(identity)) === true && gefragt[0] === '/whoami/AC-TE-ST-19-01' && !!koerper[0]?.sig,
  'die Bestaetigung wurde nicht aus dem eigenen, nachgewiesenen /whoami gelesen');
antworte(jsonAntwort(200, { is_child: true, guardian_confirmed: false }));
halt('7b unbestaetigt -> false', (await askOwnGuardianConfirmed(identity)) === false, 'ein unbestaetigter Verwalter galt als bestaetigt');
for (const [was, spec] of [
  ['Antwort ohne Nachweis (Feld fehlt)', () => jsonAntwort(200, { fsk_stufe: 6 })],
  ['Server-Fehler 500', () => jsonAntwort(500, {})],
  ['Netz weg', () => { throw new Error('network down'); }],
]) {
  antworte(spec);
  const t = await askOwnGuardianConfirmed(identity);
  halt(`7c ${was} ist keine Aussage`, t === null, `bei „${was}" kam ${JSON.stringify(t)} heraus`);
}
{
  const { readFileSync } = await import('node:fs');
  const actions = readFileSync(new URL('../src/app/hooks/use-child-actions.ts', import.meta.url), 'utf8');
  const zweig = actions.slice(actions.indexOf('setKindStatus(msg.parent_id);'), actions.indexOf("console.warn('[834] child_linked-Verwalter ohne bezeugten Anker verworfen:'"));
  halt('7d nach dem Verknuepfen wird die Bestaetigung geholt und das Gehaltene nachgefragt',
    /askOwnGuardianConfirmed\(me\)/.test(zweig) && /setVerwalterConfirmed\(confirmed\)/.test(zweig)
      && /child_pull_guardian_settings/.test(zweig),
    'handleChildLinked (Kind) laesst guardian_confirmed bis zum naechsten auth_ok leer — jede Freigabe dazwischen wird abgewiesen');
}

// ── Abschnitt 8: Keine Antwort ist kein Nein — direkt am Verknuepfen (2955fa)
// Beide Seiten fragen ihr /whoami in derselben Sekunde; ein 429 der Bremse
// liess `child_linked` fallen, das Kind blieb auf dem Geraet unverknuepft.
{
  const antworten = [null, null, true];
  let gefragtN = 0;
  const r = await askUntilAnswered(async () => antworten[gefragtN++] ?? null, [1, 1, 1]);
  halt('8a null wird erneut gefragt, bis eine Antwort kommt', r === true && gefragtN === 3, `Ergebnis ${r} nach ${gefragtN} Fragen`);
  let n2 = 0;
  const nein = await askUntilAnswered(async () => { n2++; return false; }, [1, 1, 1]);
  halt('8b ein klares Nein wird nicht wiederholt', nein === false && n2 === 1, `Ergebnis ${nein} nach ${n2} Fragen`);
  let n3 = 0;
  const nie = await askUntilAnswered(async () => { n3++; return null; }, [1, 1]);
  halt('8c bleibt es still, endet das Fragen', nie === null && n3 === 3, `Ergebnis ${nie} nach ${n3} Fragen`);
  const { readFileSync } = await import('node:fs');
  const listener = readFileSync(new URL('../src/app/hooks/use-inbox-listener.ts', import.meta.url), 'utf8');
  halt('8d die Kind-Seite von child_linked fragt erneut statt zu verwerfen',
    /askUntilAnswered\(\(\) => askGuardianStillLinked\(id, parentId\)\)/.test(listener),
    'child_linked (role child) verwirft beim ersten 429');
}

// ── Abschnitt 9: Eine Leitung, die schweigt, haelt niemanden fest (3809) ─────
// Auf dem iPhone stand die ganze HTTP-Leitung still; ein fetch ohne Frist kam
// nie zurueck, und jeder Aufrufer wartete mit. Nach der Frist ist es `unknown`.
{
  let abgebrochen = false;
  globalThis.fetch = (_input, init) => new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => { abgebrochen = true; reject(new Error('aborted')); });
  });
  const start = Date.now();
  const still = await Promise.race([
    askAccountTruth(identity, 50),
    new Promise((resolve) => setTimeout(() => resolve('haengt'), 2000)),
  ]);
  halt('9a eine haengende Anfrage endet nach der Frist als unknown',
    still?.status === 'unknown' && abgebrochen && Date.now() - start < 1500,
    `Ergebnis ${JSON.stringify(still)}, abgebrochen ${abgebrochen} — ohne Frist haengt jeder Aufrufer, solange die Leitung schweigt`);
}

console.log();
if (rot) {
  console.error(`✗ account-truth: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`);
  process.exit(1);
}
console.log('✓ account-truth: Unsicherheit loescht nie, und die echte Loeschung kommt trotzdem an.');
