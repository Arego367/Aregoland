/**
 * Die beiden Pflicht-Seiten tragen ihre Angaben — Impressum (§ 5 DDG) und
 * Datenschutzerklärung (Art. 13 DSGVO). Deckblatt 1420, Card 6.10.
 *
 * Warum es diesen Lauf gibt: Bis 1420 stand an der Stelle des Verantwortlichen
 * ein Platzhalter („[Name und Anschrift werden vor dem öffentlichen Launch
 * ergänzt.]"), und ein Impressum gab es überhaupt nicht. Beides ist jetzt da —
 * und die Erklärung liegt in ZWEI unabhängigen Fassungen, die dasselbe sagen
 * müssen: die statische Datei für `aregoland.eu/datenschutz` und der Wortschatz
 * der App (`spaces.officialPrivacy*`). Wer nur eine anfasst, lässt die andere
 * falsch stehen, und das fällt niemandem auf.
 *
 * Der Deploy-Health-Check prüft, dass die Seiten LIVE ausgeliefert werden. Was
 * er nicht sieht, ist die App-Fassung — und dass nirgends wieder ein Platzhalter
 * steht. Genau das steht hier, und es läuft ohne Server und ohne Browser.
 *
 * Lauf: `npx tsx tests/rechts-seiten.smoke.mjs`
 */
import { readFileSync, readdirSync } from 'node:fs';

let ok = 0, gefallen = 0;
const pruefe = (bedingung, was) => {
  if (bedingung) { ok++; console.log(`✓ ${was}`); }
  else { gefallen++; console.log(`✗ ${was}`); }
};

/** Was in JEDER Fassung stehen muss. Anschrift aus 1342bx/1420l. */
const PFLICHT = ['Aras Wilkat', 'Lärchenweg 2', '51570 Windeck', 'Deutschland'];
/** Ein Platzhalter in eckigen Klammern, der auf „kommt später" hinweist. */
const PLATZHALTER = /\[[^\]]*(ergänzt|added|hinzugefügt|später|Launch)[^\]]*\]/i;

// ── Die statischen Seiten ────────────────────────────────────────────────────
for (const [datei, marke] of [
  ['public/impressum.html', 'Angaben gemäß § 5 DDG'],
  ['public/datenschutz.html', 'Verantwortlicher'],
]) {
  const text = readFileSync(datei, 'utf-8');
  pruefe(text.includes(marke), `${datei} trägt seine Überschrift („${marke}")`);
  for (const teil of PFLICHT) pruefe(text.includes(teil), `${datei} nennt „${teil}"`);
  pruefe(text.includes('info@aregoland.de'), `${datei} nennt die Kontakt-Adresse`);
  pruefe(!PLATZHALTER.test(text), `${datei} trägt keinen Platzhalter mehr`);
  // Ein Impressum, das Suchmaschinen nicht finden dürfen, erfüllt seinen Zweck
  // nicht — die Seite darf sich also nicht selbst auf noindex stellen.
  pruefe(!/noindex/i.test(text), `${datei} sperrt sich nicht vor Suchmaschinen aus`);
}

// ── Die App-Fassung: alle 27 Sprachen ────────────────────────────────────────
const ordner = 'src/i18n/locales';
const sprachen = readdirSync(ordner).filter((n) => n.endsWith('.json'));
pruefe(sprachen.length === 27, `27 Sprachdateien gefunden (${sprachen.length})`);

const ohneAnschrift = [], mitPlatzhalter = [], ohneKontakt = [], altSchluessel = [];
for (const name of sprachen) {
  const roh = readFileSync(`${ordner}/${name}`, 'utf-8');
  const s = JSON.parse(roh).spaces ?? {};
  // Eine Anschrift wird nicht übersetzt — sie muss in JEDER Sprache stehen.
  if (!PFLICHT.every((t) => (s.officialPrivacyS1P2 ?? '').includes(t))) ohneAnschrift.push(name);
  if (s.officialPrivacyS1P3Contact !== 'info@aregoland.de') ohneKontakt.push(name);
  if ('officialPrivacyS1P3Placeholder' in s) altSchluessel.push(name);
  // Der Platzhalter darf in KEINER Sprache stehenbleiben: eine Aussage, die weg
  // muss, gilt sofort für alle 27 (KZ Inhalt.md).
  //
  // Geprüft wird Wert für Wert, NICHT die Rohdatei: `[...]` steht in JSON auch
  // um jede Liste, und ein Muster über den Rohtext spannt dann vom
  // Listen-Anfang bis zur schließenden Klammer — die erste Fassung schlug
  // genau so bei `securityFaqItems` an, wo gar kein Platzhalter steht.
  const werte = [];
  (function sammle(o) {
    if (typeof o === 'string') werte.push(o);
    else if (Array.isArray(o)) o.forEach(sammle);
    else if (o && typeof o === 'object') Object.values(o).forEach(sammle);
  })(JSON.parse(roh));
  if (werte.some((w) => PLATZHALTER.test(w))) mitPlatzhalter.push(name);
}
pruefe(ohneAnschrift.length === 0, `Anschrift steht in allen 27 Sprachen${ohneAnschrift.length ? ' — fehlt in: ' + ohneAnschrift.join(', ') : ''}`);
pruefe(ohneKontakt.length === 0, `Kontakt-Adresse steht in allen 27 Sprachen${ohneKontakt.length ? ' — fehlt in: ' + ohneKontakt.join(', ') : ''}`);
pruefe(altSchluessel.length === 0, `der alte Platzhalter-Schlüssel ist überall weg${altSchluessel.length ? ' — noch da in: ' + altSchluessel.join(', ') : ''}`);
pruefe(mitPlatzhalter.length === 0, `kein Platzhalter mehr in den Sprachdateien${mitPlatzhalter.length ? ' — noch da in: ' + mitPlatzhalter.join(', ') : ''}`);

// ── The whole privacy text stands in every language (2786c) ─────────────────
// The consent at onboarding is given to THIS text, in the person's language.
// 2729bg added section 11 and the new hosting paragraph in de only, so in 26
// languages the build filled them in German: a person consented to a text
// they may not read. Every privacy key de.json carries must stand, non-empty,
// in every locale — and no locale may keep a privacy key de.json dropped
// (a removed statement goes in all 27 at once). The words after the link may
// be empty where a language ends the sentence with it (ru).
const dePrivacy = Object.keys(JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces)
  .filter((k) => k.startsWith('officialPrivacy'));
const component = readFileSync('src/app/components/PrivacyPolicy.tsx', 'utf-8');
const calledKeys = [...new Set(component.match(/officialPrivacy\w+/g) ?? [])];
const notInDe = calledKeys.filter((k) => !dePrivacy.includes(k));
pruefe(notInDe.length === 0, `every privacy key PrivacyPolicy.tsx calls stands in de.json${notInDe.length ? ' — missing: ' + notInDe.join(', ') : ''}`);
const gaps = [], stale = [];
for (const name of sprachen) {
  const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
  const missing = dePrivacy.filter((k) => typeof s[k] !== 'string' || (!s[k].trim() && k !== 'officialPrivacyS9P1Post'));
  if (missing.length) gaps.push(`${name}: ${missing.join(', ')}`);
  const extra = Object.keys(s).filter((k) => k.startsWith('officialPrivacy') && !dePrivacy.includes(k));
  if (extra.length) stale.push(`${name}: ${extra.join(', ')}`);
}
pruefe(gaps.length === 0, `all ${dePrivacy.length} privacy keys stand in all 27 languages${gaps.length ? ' — missing in ' + gaps.join('; ') : ''}`);
pruefe(stale.length === 0, `no language keeps a privacy key de.json dropped${stale.length ? ' — ' + stale.join('; ') : ''}`);

// ── Section 11 names the support model (3395) ───────────────────────────────
// Until 3395 section 11 said the support AI ran on our own computer, read only
// the text and never the attachments — while every request went to Claude
// (Anthropic, USA) with its images and diagnostics. Both versions now name it,
// in every language, and the dropped claims stand nowhere.
const ohneAnbieter = [];
for (const name of sprachen) {
  const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
  if (!['Claude', 'Anthropic PBC'].every((t) => (s.officialPrivacyS11P4 ?? '').includes(t)) || !(s.officialPrivacyS11P4c ?? '').includes('Claude')) ohneAnbieter.push(name);
}
pruefe(ohneAnbieter.length === 0, `§11 names Claude/Anthropic PBC and keeps reports from it in all 27 languages${ohneAnbieter.length ? ' — not in: ' + ohneAnbieter.join(', ') : ''}`);
{
  const html = readFileSync('public/datenschutz.html', 'utf-8').replace(/\s+/g, ' ');
  const de = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces;
  for (const k of ['officialPrivacyS11P4', 'officialPrivacyS11P4c', 'officialPrivacyS11P4f', 'officialPrivacyS11P4g', 'officialPrivacyS10P2']) pruefe(html.includes(de[k]), `datenschutz.html carries ${k} word for word`);
  // 3400by: the page lies on the node, not with us — no 182-day rest, no own-address imprint.
  pruefe(!de.officialPrivacyS4P3.includes('182') && !html.includes('182 Tage ruht') && !de.officialPrivacyS10P2.includes('Haus-Adresse') && html.split('Actalis').length - 1 === de.officialPrivacyS7Li3.split('Actalis').length - 1 && !html.includes("Let's Encrypt"), '§4/§7/§10 no longer place the house page or its address with us (the node\'s CA Actalis only at the node, §7 — 5607/5760)');
  const weg = ['eigenen Rechner von Aregoland', 'kein externer KI-Anbieter', 'nicht deine Anhänge', 'Deine Anhänge sieht nur unser Team'];
  pruefe(weg.every((w) => !html.includes(w) && !de.officialPrivacyS11P4.includes(w)), '§11 no longer says „own computer", „no external AI provider" or „not your attachments"');
  // 3504o — since 3504i there is no sender block, since 3504h the support answers nothing (SUPPORT_ANTWORTET=false).
  pruefe(!de.officialPrivacyS11P4f.includes('Sperren wir') && !html.includes('Sperren wir einen Absender'), '§11 names no sender block any more (3504i)');
  pruefe(de.officialPrivacyS11P4.includes('Zurzeit geht keine Antwort in die App zurück') && !de.officialPrivacyS11P4.startsWith('Wer dein Anliegen liest: Den Entwurf'), '§11 says that for now no answer goes back into the app (3504h)');
}

// ── Sections 5 and 7 name every outside service (3397) ──────────────────────
// Until 3397 section 5 named only FCM (Android) and APNs „(geplant)" and said
// the browser delivered without a third party, while the server sends to the
// push services of Google, Mozilla, Microsoft and Apple; section 7 said nothing
// else went out, while Open-Meteo and a house's node get data (Let's Encrypt for
// an own house address left with that address in 3400eo).
// Each name stands in every language; the static page carries the German word
// for word; the dropped claims stand nowhere.
const ohneDienst = [];
for (const name of sprachen) {
  const d = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8'));
  const s = d.spaces ?? {};
  const fehlt = [
    ['officialPrivacyS5P1', ['FCM', 'APNs', 'Google', 'Microsoft', 'Mozilla', 'Apple']],
    ['officialPrivacyS5P2', ['Data Privacy Framework']],
    ['officialPrivacyS7Li1', ['Open-Meteo']],
    // 3428: Kochen asks Wikibooks from the device, and a link is read from the device.
    ['officialPrivacyS7Li4', ['Wikibooks', 'Wikimedia', 'IP']],
    ['officialPrivacyS7Li5', ['IP']],
    // 3526: the GPS town comes from the phone's own lookup (Google on most Android phones).
    ['officialPrivacyS7Li6', ['GPS', 'Google', '2']],
    // 3400du: a member's node serves the house page (sees IP), keeps page reports
    // 90 days and channel posts 7 days. 3400dt: reports from our own house's page
    // (aregoland.eu) lie on our server 90 days, read by people, never an AI.
    // 5607: the node installer's certificates (node's name and IP), asked by the node's operator — name the CA honestly.
    // 5760 (Aras question 1300): the CA is Actalis (Italy, EU) since the installer switched; Let's Encrypt/ISRG must not stand there any more (helfer round 5760y).
    ['officialPrivacyS7Li3', ['IP', '90', '7', 'Actalis']],
    ['officialPrivacyS4P3', ['aregoland.eu', '90', 'Claude']],
    // 4387: the call relays (our coturn) see the IP during a connection and keep none.
    ['officialPrivacyS2P2Relay', ['STUN/TURN', 'app.aregoland.eu', 'relay.aregoland.eu', 'IP']],
    // 3400by: a report from a house's page to us, without an account — 90 days, never an AI.
    ['officialPrivacyS11P4g', ['Claude', '90']],
  ].filter(([k, namen]) => !namen.every((n) => (s[k] ?? '').includes(n))).map(([k]) => k);
  // 5760: the old CA stands nowhere in §7 after the installer's switch to Actalis.
  if (/Let.s Encrypt|ISRG/.test(s.officialPrivacyS7Li3 ?? '')) fehlt.push('officialPrivacyS7Li3 still names Let\'s Encrypt');
  // 5760ae (Aras question 1308): the operator's own Actalis customer account is named — Actalis stands in the CA
  // sentence, the "learns" clause and the account sentence (at least four times), and the account sentence comes
  // right before the closing "the operator requests this" sentence.
  if (((s.officialPrivacyS7Li3 ?? '').match(/Actalis/g) ?? []).length < 4) fehlt.push('officialPrivacyS7Li3 lacks the Actalis account sentence');
  // 5760bj: after the account sentence (the last „Actalis") comes the own-provider sentence, naming the EU in every
  // language (EU/ЕС/ΕΕ/UE/ES/EÚ/ЄС/EL…/الاتحاد الأوروبي) — without it nothing there names the EU.
  if (!/EU|ЕС|ΕΕ|UE|ES|EÚ|ЄС|EL|الاتحاد الأوروبي/.test((s.officialPrivacyS7Li3 ?? '').split('Actalis').pop())) fehlt.push('officialPrivacyS7Li3 lacks the own-provider sentence');
  if (fehlt.length) ohneDienst.push(`${name}: ${fehlt.join(', ')}`);
}
pruefe(ohneDienst.length === 0, `§5/§7 name the push services and Open-Meteo in all 27 languages${ohneDienst.length ? ' — not in ' + ohneDienst.join('; ') : ''}`);
{
  const html = readFileSync('public/datenschutz.html', 'utf-8').replace(/\s+/g, ' ');
  const d = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8'));
  const de = d.spaces;
  // 3510co (Aras Q355): from the moment a node gets the house's keys, §7 says it reads.
  // 5760bj (Aras question 1316): Actalis is only the default; an operator's own provider is the operator's responsibility.
  pruefe(de.officialPrivacyS7Li3.includes('Zertifikate, wenn der Betreiber nichts anderes wählt, bei Actalis (Italien, Daten in der EU)')
    && de.officialPrivacyS7Li3.includes('Wählt der Betreiber stattdessen einen anderen Anbieter, auch einen außerhalb der EU, erfährt dieser dasselbe; diese Wahl und was der Anbieter mit den Daten macht, verantwortet der Betreiber, nicht wir. Das beantragt der Betreiber'),
    '§7 says Actalis is the default and an own provider is the operator\'s responsibility (5760bj)');
  // 5760ae (Aras question 1308): the node's operator opens an own Actalis customer account; we learn nothing of it.
  pruefe(de.officialPrivacyS7Li3.includes('Dafür legt der Betreiber des Knotens bei Actalis ein eigenes Kundenkonto an; Actalis kennt den Knoten damit als dessen Kunden, wir erfahren davon nichts. Wählt der Betreiber stattdessen')
    && de.officialPrivacyS7Li3.endsWith('Das beantragt der Betreiber des Knotens von dessen Rechner aus, nicht wir.'),
    '§7 names the operator\'s own Actalis customer account, before the own-provider sentence and the operator\'s request sentence (5760ae/5760bj)');
  pruefe(de.officialPrivacyS7Li3.includes('Sie arbeiten für den Gründer nur für dieses Haus und können alles im Haus lesen.'),
    '§7 says that a house\'s node works for the founder for this house only and can read everything in it');
  // 4897u (Datenschutz-Runde 5712a): since 5523a–5686a every member's app holds a direct line to the node for all
  // house traffic and every call's setup (5657a/5658a), so §7 names the node's view of IP, device and times for that,
  // and the size rule (from seven) only for picture and sound.
  pruefe(de.officialPrivacyS7Li3.includes('verbinden sich mit ihrer App direkt mit diesem Knoten')
    && de.officialPrivacyS7Li3.includes('der Aufbau jedes Anrufs im Haus')
    && de.officialPrivacyS7Li3.includes('über den Vermittlungsserver des Knotens statt über unseren; wird ein Anruf größer (in der Regel ab sieben Teilnehmern), laufen sie ganz über den Knoten.')
    && de.officialPrivacyS7Li3.includes('in dem er ganz auf den Knoten wechselt.')
    && !de.officialPrivacyS7Li3.includes('laufen auch Bild und Ton über den Knoten')
    && de.officialPrivacyS7Li3.includes('sieht der Knoten trotzdem technisch seine IP-Adresse')
    && !de.officialPrivacyS7Li3.includes('läuft er über einen solchen Knoten'),
    '§7 names the node\'s view of IP, device and times for all house traffic, the size rule only for picture and sound');
  for (const k of ['officialPrivacyS2P2Relay', 'officialPrivacyS2P3', 'officialPrivacyS4P3', 'officialPrivacyS5P1', 'officialPrivacyS5P2', 'officialPrivacyS5P3', 'officialPrivacyS7P2', 'officialPrivacyS7Li1', 'officialPrivacyS7Li3', 'officialPrivacyS7Li4', 'officialPrivacyS7Li5', 'officialPrivacyS7Li6']) pruefe(html.includes(de[k]), `datenschutz.html carries ${k} word for word`);
  // 597ey: the extension's own part — what its package does, word for word on the static page.
  pruefe(['officialPrivacyS6ExtTitle', 'officialPrivacyS6ExtP1', 'officialPrivacyS6ExtP2', 'officialPrivacyS6ExtP3'].every((k) => typeof de[k] === 'string' && html.includes(de[k])), 'datenschutz.html carries the extension section word for word');
  pruefe(['600 000', '15 Minuten', 'nur lesen', 'schickt sie nichts', 'zustimmst', 'öffentlichen Schlüssel', 'löscht der Server'].every((w) => (de.officialPrivacyS6ExtP1 + de.officialPrivacyS6ExtP2 + de.officialPrivacyS6ExtP3).includes(w)),
    'the extension section names the PIN seal, the 15-minute lock, read-only, nothing sent from pages, passkeys only on consent, what the server keeps and its deletion');
  // 597dh: the vault and the browser extension — the store listings point here.
  pruefe(html.includes(de.officialPrivacyS6P3), 'datenschutz.html carries officialPrivacyS6P3 word for word');
  pruefe(['Tresor', 'Browser-Erweiterung', 'Ende-zu-Ende', 'schickt sie nichts'].every((w) => de.officialPrivacyS6P3.includes(w)),
    '§6 names the vault, the extension, end-to-end and that the extension sends nothing from the page');
  // 3401: the house's storage provider, and that nothing loads before a tap.
  pruefe(html.includes(de.officialPrivacyS7P3), 'datenschutz.html carries officialPrivacyS7P3 word for word');
  pruefe(['Speicher-Anbieter', 'antippst', 'IP-Adresse'].every((w) => de.officialPrivacyS7P3.includes(w)),
    '§7 names the house storage provider, the tap and the IP address');
  const weg = ['(geplant)', 'ohne Drittanbieter-Dienst'];
  pruefe(weg.every((w) => !html.includes(w) && !de.officialPrivacyS5P1.includes(w)), '§5 no longer says APNs is „geplant" or the browser needs no third party');
  pruefe(!/EU-gehostet/.test(d.weather.sourceNote), 'the weather footer no longer claims Open-Meteo is EU-hosted');
}

// ── No section on our presences on the platforms (5214) ──────────────────────
// 3631 added „Aregoland in sozialen Netzwerken" (the six presences, their
// figures, Meta's and later Google's joint controllership). Aras removed it
// (5214x „Beides entfernen"): it is gone from the app in every language and
// from the static page, and CC no longer reads YouTube's figures.
{
  const html = readFileSync('public/datenschutz.html', 'utf-8');
  pruefe(!/sozialen Netzwerken|page_controller_addendum/.test(html), 'datenschutz.html no longer carries the social-media section');
  const mit = [];
  for (const name of sprachen) {
    const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
    if (Object.keys(s).some((k) => k.startsWith('officialPrivacyS7Social'))) mit.push(name);
  }
  pruefe(mit.length === 0, `no language keeps a key of the social-media section${mit.length ? ' — still in ' + mit.join(', ') : ''}`);
  const komp = readFileSync('src/app/components/PrivacyPolicy.tsx', 'utf-8');
  pruefe(!komp.includes('officialPrivacyS7Social'), 'the app statement no longer shows the social-media section');
}

// ── What lies readable on our server is named (3398b) ───────────────────────
// §2/§4/§10/§12 said the server holds no content and names only in the person
// directory and the imprint — false for the public house page, the short code
// and the founder-transfer request. The exceptions paragraph stands in both
// versions, and the old „only where you gave them yourself" sentence is gone.
{
  const html = readFileSync('public/datenschutz.html', 'utf-8').replace(/\s+/g, ' ');
  const de = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces;
  // 3400by: the page itself lies on the house's node. 3791: its calendar too —
  // nothing of it lies readable with us any more.
  pruefe(['Kalender zum Abonnieren', 'Knoten des Hauses', 'Kurzcode', 'Haus zu übertragen'].every((w) => de.officialPrivacyS4P3.includes(w) && html.includes(w)),
    '§4 names the page and its calendar on the node, the short code and the founder-transfer request in app and static page');
  pruefe(!de.officialPrivacyS4P3.includes('unserem Server, und jeder kann sie abonnieren') && !html.includes('unserem Server, und jeder kann sie abonnieren'),
    '§4 no longer says the calendar subscription lies on our server (3791)');
  const weg = 'Namen und Anschriften liegen nur dort bei uns, wo du sie uns selbst gegeben hast';
  pruefe(!html.includes(weg) && !de.officialPrivacyS10P2.includes(weg), '§10 no longer says names lie only where you gave them yourself');
  const ohneVerweis = sprachen.filter((name) => {
    const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
    return !/4/.test(s.officialPrivacyS2P2 ?? '') || !/4/.test(s.officialPrivacyS10P1 ?? '') || !/4/.test(s.officialPrivacyDevP2 ?? '');
  });
  pruefe(ohneVerweis.length === 0, `§2, §10 and §12 point to the exceptions in section 4 in every language${ohneVerweis.length ? ' — not in ' + ohneVerweis.join(', ') : ''}`);
  // 4307c: three Nest requests stay outside the sealed envelope (health,
  // GET /nest/recovery, /nest/rotate) — §3 names them, or "every request" lies.
  pruefe(['Rettungs-Tresor', 'EUDI-Nachweis', 'öffentlicher Schlüssel', 'Version'].every((w) => de.officialPrivacyS3P2.includes(w) && html.includes(w)),
    '§3 names the plain Nest requests (version, rescue vault, key hand-over) in app and static page');
  const ohneNestAusnahme = sprachen.filter((name) => !/EUDI/.test(JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS3P2 ?? ''));
  pruefe(ohneNestAusnahme.length === 0, `§3 names the plain Nest requests in every language${ohneNestAusnahme.length ? ' — not in ' + ohneNestAusnahme.join(', ') : ''}`);
  // 4307k: the Nest keeps files, names and synced data only locked (4307h/i/j)
  // — §4 says what its host can still read, §7 names a provider the owner picks.
  pruefe(['nur verschlossen', 'wie viele Dateien und Einträge', 'Aufnahmeort'].every((w) => de.officialPrivacyS4P4?.includes(w) && html.includes(w)),
    '§4 says the own Nest holds everything only locked, what its host still reads, and why folder files keep their photo details — app and static page');
  pruefe(['Speicher-Anbieter (S3)', 'IP-Adressen, über die deine Geräte das Nest erreichen'].every((w) => de.officialPrivacyS7Li7?.includes(w) && html.includes(w)),
    '§7 names the Nest at a provider the owner chooses (rented server, S3) — app and static page');
  // 5213: §7 names the own-cloud providers the user connects (WebDAV, NextCloud,
  // own S3, Google Drive), what they get, bookmarks unencrypted, Google's transfer.
  pruefe(['Google Drive', 'WebDAV', 'Lesezeichen-Modus', 'unser Server bekommt sie nicht', 'Data Privacy Framework'].every((w) => de.officialPrivacyS7Li8?.includes(w) && html.includes(w)),
    '§7 names the own cloud providers, what they get and the Google Drive transfer — app and static page');
  const ohneEigeneCloud = sprachen.filter((name) => !/Google Drive/.test(JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS7Li8 ?? ''));
  pruefe(ohneEigeneCloud.length === 0, `§7 names the own cloud providers in every language${ohneEigeneCloud.length ? ' — not in ' + ohneEigeneCloud.join(', ') : ''}`);
  pruefe(!de.officialPrivacyS3P2.includes('liegen dort offen') && !html.includes('liegen auf dem Nest offen'), '§3 says nothing of files lying open on the Nest');
  const ohneNestRuhe = sprachen.filter((name) => {
    const s = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces ?? {};
    return !/Nest/.test(s.officialPrivacyS4P4 ?? '') || !/S3/.test(s.officialPrivacyS7Li7 ?? '');
  });
  // 4354b: what my Nest reads of a packet it carries for me (target, sender
  // device, size, time), and that a contact's own Nest may keep my packet readable.
  pruefe(['an welches Gerät und von welchem deiner Geräte', 'Hat dein Kontakt ein eigenes Nest', 'von selbst löscht dein Nest nichts davon'].every((w) => de.officialPrivacyS4P5?.includes(w) && html.includes(w)),
    '§4 says what my Nest reads of a carried packet and that a contact\'s Nest may keep it — app and static page');
  // 5145: mail at my Nest (and at a contact's) is read only while it is taken in and kept only locked.
  pruefe(['lesen kann dein Nest sie nur, während es sie annimmt', 'mit einem Schlüssel, den nur deine Geräte haben', 'auch sein Nest liest sie nur, während es sie annimmt'].every((w) => de.officialPrivacyS4P5?.includes(w) && html.includes(w))
    && !de.officialPrivacyS4P5.includes('so lange ist sie für dein Nest'),
    '§4 says mail lies at the Nest only locked — app and static page');
  // 5815: mail none of my devices took in 60 days is no longer deleted — it stays locked as a found item.
  pruefe(['holt keines sie in 60 Tagen ab, bleibt sie verschlossen als Fundsache liegen', 'weggeworfen wird nichts'].every((w) => de.officialPrivacyS4P5?.includes(w) && html.includes(w))
    && !de.officialPrivacyS4P5.includes('höchstens 60 Tage') && !html.includes('höchstens 60 Tage'),
    '§4 says mail nobody collects in 60 days stays as a found item, never thrown away — app and static page');
  const mitPostFrist = sprachen.filter((name) => !/60[^;;؛·]*—/.test(JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS4P5 ?? ''));
  pruefe(mitPostFrist.length === 0, `§4 keeps uncollected mail past 60 days in every language${mitPostFrist.length ? ' — not in ' + mitPostFrist.join(', ') : ''}`);
  // 5594e: a place on someone else's Nest — the host's machine, what the host sees, the child's narrower place, 30 days.
  pruefe(['Platz auf dem Nest eines anderen', 'dein verschlossener Wiederherstellungs-Tresor', 'er gehört weder uns noch dir', 'nur der Tag', 'über unsere Weiterleitung', 'noch 30 Tage lesen'].every((w) => de.officialPrivacyS4P6?.includes(w) && html.includes(w)),
    '§4 names the guest place on another person\'s Nest, the host\'s view and the child\'s place — app and static page');
  // 5810d: the host can also read the account identifier the place signs in with at our server
  // (kept while the place exists) — in plain words, never the internal name.
  pruefe(['die Kennung lesen, unter der unser Server dein Konto kennt', 'als Speicher deines Kontos an', 'solange dein Platz besteht, und wird gelöscht, wenn er endet'].every((w) => de.officialPrivacyS4P6?.includes(w) && html.includes(w)),
    '§4 says the host can read the guest\'s account identifier, kept while the place exists — app and static page');
  const ohneGastKennung = sprachen.filter((name) => {
    const text = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS4P6 ?? '';
    return text.split(/(?<=\.)\s+/).length < 7 || /eudi|hash/i.test(text);
  });
  pruefe(ohneGastKennung.length === 0, `§4 names the guest's account identifier in every language, without internal names${ohneGastKennung.length ? ' — not in ' + ohneGastKennung.join(', ') : ''}`);
  // 5356ay: the sealed recovery copy at Aregoland — what it holds (5931f: also profiles, guardians, the account key), sealed so we cannot open it,
  // the EU Wallet + 24 h wait with „Nein“ on own devices, 30 days of request times, kept until deletion.
  pruefe(['Kopie deiner Konto-Rettung', 'das Geheimnis deines Kontos, die Adressen deines Nests, deine getrennten Profile, bei einem Kinderkonto seine Verwalter', 'die nur du hast, wir nicht', 'Jede Kopie ist gleich groß', 'frühestens 24 Stunden danach', 'ein „Nein“ hält sie zurück', '30 Tage lang, wann eine Kopie angefragt wurde', 'oder dein Konto gelöscht wird'].every((w) => de.officialPrivacyS4P1f?.includes(w) && html.includes(w)),
    '§4 names the sealed recovery copy, its wait and how long it stays — app and static page');
  // 5912: the deletion page names the recovery copy, its removal mark and its requests with the
  // same deadlines as §4 S4P1f — the shared sentences must stand word for word in both.
  {
    const loeschen = readFileSync('public/konto-loeschen.html', 'utf-8').replace(/\s+/g, ' ');
    const gemeinsam = ['Kopie deiner Konto-Rettung', 'die nur du hast, wir nicht', 'Jede Kopie ist gleich groß', '30 Tage lang, wann eine Kopie angefragt wurde', 'Die Kopie bleibt bei uns, bis eine neue sie ersetzt oder dein Konto gelöscht wird. Dann wird sie gelöscht.'];
    pruefe(gemeinsam.every((w) => de.officialPrivacyS4P1f?.includes(w) && loeschen.includes(w))
      && ['Rettung entfernen', 'Rettung hinterlegen', 'Anfragen nach dieser Kopie'].every((w) => loeschen.includes(w)),
      'deletion page names the recovery copy, its removal mark and its requests with the deadlines of §4 S4P1f');
  }
  // 6054: the Nest's pairing code has no time limit (5927i/k) — the server row lives as long as the
  // Nest keeps laying it. The deletion page must say so and name the sealed name block, never only „5 Minuten".
  {
    const loeschen = readFileSync('public/konto-loeschen.html', 'utf-8').replace(/\s+/g, ' ');
    pruefe(['Kopplungscode deines Nests', 'Namens-Block', 'hat keine feste Frist', 'Beim Einlösen ist er sofort weg', 'spätestens 5 Minuten später gelöscht'].every((w) => loeschen.includes(w)),
      'deletion page names the Nest pairing code with its name block and its real deadline (no fixed limit)');
    pruefe(!/Kurzcodes fürs Verbinden zweier eigener Geräte<\/td> <td>5 Minuten; beim Einlösen sofort weg<\/td>/.test(loeschen) && loeschen.includes('unser Server kennt — er könnte ihn also öffnen'),
      'deletion page: the old 5-minute-only short-code row is gone, the name block is named as openable by our server');
    const nestSatz = ['Koppelst du ein Nest', 'so bei uns, dass unser Server sie öffnen könnte — ohne feste Frist, solange das Nest auf deine App wartet', 'spätestens 5 Minuten, nachdem das Nest gekoppelt ist oder nicht mehr läuft'];
    pruefe(nestSatz.every((w) => de.officialPrivacyS4P3?.includes(w) && html.includes(w)),
      '§4 names the Nest pairing code as readable, without a fixed deadline — app and static page');
    const ohneNestCode = sprachen.filter((name) => !/Nest|عش/.test(JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS4P3 ?? ''));
    pruefe(ohneNestCode.length === 0, `§4 names the Nest pairing code in every language${ohneNestCode.length ? ' — not in ' + ohneNestCode.join(', ') : ''}`);
  }
  const ohneRettungsKopie = sprachen.filter((name) => {
    const text = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS4P1f ?? '';
    return text.split(/(?<=\.)\s+/).length < 7 || !/7/.test(text) || !/24/.test(text) || !/30/.test(text) || /eudi|hash|AES|ECDH/i.test(text);
  });
  pruefe(ohneRettungsKopie.length === 0, `§4 names the sealed recovery copy in every language, without internal names${ohneRettungsKopie.length ? ' — not in ' + ohneRettungsKopie.join(', ') : ''}`);
  const ohneGastPlatz = sprachen.filter((name) => !/Nest/.test(JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyS4P6 ?? ''));
  pruefe(ohneGastPlatz.length === 0, `§4 names the guest place in every language${ohneGastPlatz.length ? ' — not in ' + ohneGastPlatz.join(', ') : ''}`);
  pruefe(ohneNestRuhe.length === 0, `§4 and §7 name the locked Nest in every language${ohneNestRuhe.length ? ' — not in ' + ohneNestRuhe.join(', ') : ''}`);
  // 5355c: the Nest keeps its own operating lines for 14 days; they leave only on the owner's tap
  // „Diagnose jetzt senden", with the AL-ID, never automatically — §12 next to sending something yourself.
  pruefe(['Dein Nest merkt sich auf sich selbst für 14 Tage einfache Betriebsangaben', 'ohne Adressen, Namen oder Inhalte', 'nur, wenn du selbst „Diagnose jetzt senden“ tippst', 'zusammen mit deiner AL-ID an uns und nie automatisch'].every((w) => de.officialPrivacyDevP3?.includes(w) && html.includes(w)),
    '§12 says the Nest keeps its diagnostics on itself and sends them only on the tap — app and static page');
  const ohneNestDiagnose = sprachen.filter((name) => {
    const text = JSON.parse(readFileSync(`${ordner}/${name}`, 'utf-8')).spaces?.officialPrivacyDevP3 ?? '';
    return !/14/.test(text) || !/AL-ID/.test(text) || !/Nest|عش/.test(text);
  });
  pruefe(ohneNestDiagnose.length === 0, `§12 names the Nest's diagnostics in every language${ohneNestDiagnose.length ? ' — not in ' + ohneNestDiagnose.join(', ') : ''}`);
}

// ── Und beide Fassungen müssen dieselbe Anschrift tragen ─────────────────────
const statisch = readFileSync('public/datenschutz.html', 'utf-8');
const appFassung = JSON.parse(readFileSync(`${ordner}/de.json`, 'utf-8')).spaces.officialPrivacyS1P2;
pruefe(
  appFassung.split('\n').every((zeile) => statisch.includes(zeile.trim())),
  'App-Fassung und statische Seite nennen dieselbe Anschrift',
);

console.log(`\n${ok} ok, ${gefallen} fehlgeschlagen`);
if (gefallen) { console.log('ROT'); process.exit(1); }
console.log('ALLE CHECKS BESTANDEN ✓');
