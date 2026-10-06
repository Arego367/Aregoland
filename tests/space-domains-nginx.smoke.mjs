#!/usr/bin/env node
// Der Ausliefer-Abgleich für mitgebrachte Haus-Adressen (Deckblatt 1545, M).
//
// WAS HIER ZUGESICHERT WIRD — und was ausdrücklich NICHT:
//
// Zugesichert ist das Verhalten UNSERES Skripts `deploy/space-domains/
// space-domains.sh`: welche Dateien es schreibt, was darin steht, was es
// wegräumt, wann es zurückdreht und wann es lieber gar nichts tut. Das sind
// Aussagen über unseren Code, und die halten unabhängig davon, welche
// nginx-Fassung auf der Maschine liegt.
//
// NICHT zugesichert ist, dass nginx die erzeugte Datei annimmt — hier ist
// nginx gar nicht installiert (gemessen 02.09.2026: `command -v nginx` leer,
// ebenso certbot). Beide laufen darum als Attrappe. Das ist keine Lücke, die
// man wegdefiniert: der echte Parser läuft auf dem App-Server, und zwar als
// `nginx -t` VOR jedem Reload — genau der Griff, den Punkt 6 hier misst. Was
// eine Attrappe nicht kann, macht dort die Maschine.
//
// Der Angriff, gegen den die Hauptsache steht: ein erzeugter Block, der mehr
// Namen einfängt als seinen eigenen. Er bekäme jede Anfrage an einen Namen,
// der auf keinen anderen Block passt — also unsere eigenen Adressen, sobald
// dort etwas nicht stimmt. Punkt 2 misst das an der Form (`server_name`, kein
// `default_server`, kein Platzhalter), Punkt 7 an der Include-Zeile.

import { spawn } from 'child_process';
import { createServer } from 'http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Wie in `antrag-kennung.smoke.mjs` (1554): der Pfad wird vom Skript-Ort aus
// aufgelöst, nicht vom Arbeitsverzeichnis — das Gate ruft aus der Repo-Wurzel.
const SKRIPT = resolve(__dirname, '..', 'deploy', 'space-domains', 'space-domains.sh');
const VORLAGEN = resolve(__dirname, '..', 'deploy', 'space-domains');
const NGINX_CONF = resolve(__dirname, '..', 'deploy', 'nginx', 'aregoland.conf');

let ok = 0, schlecht = 0;
function check(bedingung, text) {
  if (bedingung) { ok++; console.log(`✓ ${text}`); }
  else { schlecht++; console.log(`✗ ${text}`); }
}

const sand = mkdtempSync(join(tmpdir(), 'space-domains-'));
const CONF_DIR = join(sand, 'conf.d');
const LIVE_DIR = join(sand, 'letsencrypt-live');
const BIN = join(sand, 'bin');
mkdirSync(CONF_DIR, { recursive: true });
mkdirSync(LIVE_DIR, { recursive: true });
mkdirSync(BIN, { recursive: true });

const NGINX_LOG = join(sand, 'nginx-aufrufe.log');
const NGINX_SCHALTER = join(sand, 'nginx-lehnt-ab');
const CERTBOT_LOG = join(sand, 'certbot-aufrufe.log');
const CERTBOT_SCHALTER = join(sand, 'certbot-scheitert');
const RELOAD_LOG = join(sand, 'reload.log');
const STATE_DIR = join(sand, 'state');
const WEBROOT = join(sand, 'webroot');
mkdirSync(join(WEBROOT, '.well-known', 'acme-challenge'), { recursive: true });

// Attrappe nginx: schreibt mit, dass sie gerufen wurde, und lehnt ab, sobald
// der Schalter liegt. Ohne das Mitschreiben wäre jeder grüne Punkt unten
// wertlos — er könnte auch heißen, dass gar nichts geprüft wurde.
writeFileSync(join(BIN, 'nginx'), `#!/bin/bash
echo "$@" >> ${NGINX_LOG}
[ -e ${NGINX_SCHALTER} ] && exit 1
exit 0
`);
chmodSync(join(BIN, 'nginx'), 0o755);

// Attrappe certbot: legt das Zertifikat an, wo das Skript es sucht.
writeFileSync(join(BIN, 'certbot'), `#!/bin/bash
echo "$@" >> ${CERTBOT_LOG}
[ -e ${CERTBOT_SCHALTER} ] && exit 1
if [ "$1" = "delete" ]; then
  N=""
  while [ $# -gt 0 ]; do case "$1" in --cert-name) N="$2"; shift 2 ;; *) shift ;; esac; done
  [ -n "$N" ] && rm -rf "${LIVE_DIR}/$N"
  exit 0
fi
D=""
while [ $# -gt 0 ]; do case "$1" in -d) D="$2"; shift 2 ;; *) shift ;; esac; done
[ -n "$D" ] || exit 1
mkdir -p "${LIVE_DIR}/$D" && echo cert > "${LIVE_DIR}/$D/fullchain.pem" && echo key > "${LIVE_DIR}/$D/privkey.pem"
exit 0
`);
chmodSync(join(BIN, 'certbot'), 0o755);

// ── Ein winziger Server, der die Ziel-Liste liefert ─────────────────────────
// Der echte Weg wird gefahren, nicht abgekürzt: das Skript holt seine Liste
// über HTTP mit Bearer-Token, genau wie auf dem App-Server.
const TOKEN = 'smoke-admin-token';
let ziele = [];
let antwortModus = 'normal';   // 'normal' | 'kaputt' | 'fremd' | 'kaputt-mit-kopf'
const gemeldet = [];
const unbekannt = new Set();   // Adressen, die der Server nicht mehr kennt
let acmeKaputt = false;        // simuliert: unser Port-80-Block ist nicht mehr Default-Server
let acmeHostGesehen = null;
let letzterAuthKopf = null;

const srv = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/.well-known/')) { /* kein Token: das geht an nginx, nicht an die API */ }
  else letzterAuthKopf = req.headers.authorization || null;
  if (!url.pathname.startsWith('/.well-known/') && req.headers.authorization !== `Bearer ${TOKEN}`) {
    res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"error":"forbidden"}'); return;
  }
  if (req.method === 'GET' && url.pathname === '/admin/space-domains') {
    if (antwortModus === 'kaputt') { res.writeHead(500); res.end('{"error":"ziel_liste_fehlgeschlagen"}'); return; }
    if (antwortModus === 'kaputt-mit-kopf') {
      // Ein Fehler-Status mit einem Rumpf, der die Kopfzeile trotzdem trägt.
      // Nur die HTTP-Status-Prüfung kann das noch fangen — ohne diesen Fall
      // verdeckt die Kopfzeilen-Prüfung sie, und Punkt 5 misst nur einen der
      // beiden Riegel, während er zwei zu messen scheint.
      res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('# space-domains v1\n'); return;
    }
    if (antwortModus === 'fremd') {
      // Eine 200-Antwort, die NICHT von diesem Endpunkt kommt — die
      // Anmeldeseite eines Proxys, ein Umleitungs-Hinweis. Sie darf nicht als
      // „keine Ziele" durchgehen.
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html>Bitte anmelden</html>'); return;
    }
    const zeilen = ziele.map((z) => `${z.domain}\t${z.slug}\t${z.live}`);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(`# space-domains v1\n${zeilen.join('\n')}${zeilen.length ? '\n' : ''}`);
    return;
  }
  if (url.pathname.startsWith('/.well-known/acme-challenge/')) {
    // Der Selbsttest des Abgleichs. Beantwortet wird aus der ECHTEN Probe-Datei
    // im Webroot — sonst prüfte der Punkt nur, ob irgendein Server 200 sagt.
    if (acmeKaputt) { res.writeHead(404); res.end(); return; }
    const name = url.pathname.split('/').pop();
    const datei = join(WEBROOT, '.well-known', 'acme-challenge', name);
    if (!existsSync(datei)) { res.writeHead(404); res.end(); return; }
    acmeHostGesehen = req.headers.host || null;
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(readFileSync(datei, 'utf-8'));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/admin/space-domain-live') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let m = null;
      try { m = JSON.parse(body); gemeldet.push(m); } catch { gemeldet.push({ kaputt: body }); }
      // `404` heißt: der Server kennt die Adresse gar nicht mehr — endgültig weg.
      // `200` heißt: sie gehört dem Haus weiter und ruht nur. Daran hängt, ob
      // auch das Zertifikat abgeräumt wird.
      if (m && unbekannt.has(m.domain)) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"not_claimed"}'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
    });
    return;
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const API = `http://127.0.0.1:${srv.address().port}`;

// ASYNCHRON, und das ist kein Stilfrage: der Server oben läuft im SELBEN
// Prozess. Mit `spawnSync` steht die Ereignis-Schleife still, solange das
// Skript läuft — es bekäme nie eine Antwort und meldete „HTTP 000". Der
// Prüflauf hätte sich damit seine eigene Vorbedingung zerlegt.
function lauf(befehl = 'abgleichen', extra = {}) {
  return new Promise((fertig) => {
    const kind = spawn('bash', [SKRIPT, befehl], {
      env: {
        ...process.env,
        PATH: `${BIN}:${process.env.PATH}`,
        AREGOLAND_SD_CONF_DIR: CONF_DIR,
        AREGOLAND_SD_VORLAGEN: VORLAGEN,
        AREGOLAND_SD_API: API,
        AREGOLAND_SD_TOKEN: TOKEN,
        AREGOLAND_SD_NGINX: join(BIN, 'nginx'),
        AREGOLAND_SD_CERTBOT: join(BIN, 'certbot'),
        AREGOLAND_SD_LIVE_DIR: LIVE_DIR,
        AREGOLAND_SD_STATE: STATE_DIR,
        AREGOLAND_SD_WEBROOT: WEBROOT,
        AREGOLAND_SD_SELBSTTEST: API,
        AREGOLAND_SD_RELOAD: `echo reload >> ${RELOAD_LOG}`,
        ...extra,
      },
      encoding: 'utf-8',
    });
    let aus = '', err = '';
    kind.stdout.on('data', (d) => { aus += d; });
    kind.stderr.on('data', (d) => { err += d; });
    kind.on('close', (status) => fertig({ status, stdout: aus, stderr: err }));
  });
}
const confs = () => readdirSync(CONF_DIR).filter((f) => f.endsWith('.conf')).sort();
const lies = (d) => (existsSync(join(CONF_DIR, `${d}.conf`)) ? readFileSync(join(CONF_DIR, `${d}.conf`), 'utf-8') : '');
// Ein fehlendes Protokoll heißt „wurde nie gerufen" — das ist ein ERGEBNIS und
// muss als roter Punkt herauskommen, nicht als Absturz. Beim Mutanten „nginx -t
// weglassen" starb der Lauf sonst genau hier und verschluckte die Punkte 6 bis
// 8: er sagte, dass etwas kaputt ist, aber nicht was.
const liesLog = (pfad) => (existsSync(pfad) ? readFileSync(pfad, 'utf-8') : '');
const zeilen = (pfad) => liesLog(pfad).split('\n').filter(Boolean).length;

console.log('\n── 1. Aus nachgewiesen wird ausgeliefert ──────────────────────');
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: false }];
let r = await lauf();
check(r.status === 0, `1a der Abgleich läuft durch (status ${r.status})`);
check(confs().join(',') === 'meinverein.de.conf', `1b genau eine Datei entsteht (${confs().join(',') || 'keine'})`);
check(existsSync(join(LIVE_DIR, 'meinverein.de', 'fullchain.pem')), '1c ein EIGENES Zertifikat wurde geholt');
check(liesLog(CERTBOT_LOG).includes('--cert-name meinverein.de'),
  '1d und zwar unter eigenem Namen, nicht an unsere Liste angehängt');
// Gemeint sind die `-d`-Namen, für die das Zertifikat ausgestellt wird — die
// ACME-Kontaktadresse (`-m`) trägt naturgemäß unseren Namen und sagt nichts
// darüber, welche Namen im Zertifikat landen.
const certArgs = liesLog(CERTBOT_LOG).trim().split(/\s+/);
const certNamen = certArgs.filter((_, i) => certArgs[i - 1] === '-d');
check(certNamen.length === 1 && certNamen[0] === 'meinverein.de',
  `1e das Zertifikat trägt GENAU einen Namen, den der Adresse (${certNamen.join(',') || 'keinen'})`);
check(lies('meinverein.de').includes('listen 443'), '1f der volle Block steht (Port 443)');
check(lies('meinverein.de').includes('/etc/letsencrypt/live/meinverein.de/fullchain.pem'),
  '1g mit dem eigenen Zertifikat, nicht mit unserem');
check(gemeldet.some((m) => m.domain === 'meinverein.de' && m.live === true),
  '1h und der Server erfährt, dass wirklich ausgeliefert wird');

console.log('\n── 2. Der Block fängt NUR seinen eigenen Namen ────────────────');
// Kommentare zuerst weg: nginx liest sie nicht, und die Vorlage SCHREIBT das
// Wort `default_server` in einem Kommentar hin (als Warnung, es nie zu setzen).
// Eine Suche über die rohe Datei fände genau diese Warnung und hielte sie für
// den Fehler, vor dem sie warnt.
const ohneKommentar = (t) => t.replace(/^\s*#.*$/gm, '');
const block = ohneKommentar(lies('meinverein.de'));
const namen = [...block.matchAll(/^\s*server_name\s+([^;]+);/gm)].map((m) => m[1].trim());
// Seit 1545ah GENAU EIN server-Block, nur 443. Port 80 erledigt der Block, den
// es ohnehin gibt — gemessen, siehe Punkt 9.
check(namen.length === 1 && namen[0] === 'meinverein.de',
  `2a genau ein server_name, und er ist die Adresse (${namen.join(' | ')})`);
check((block.match(/^\s*server\s*\{/gm) || []).length === 1 && !/listen\s+80/.test(block),
  '2a2 und genau ein server-Block, ohne Port 80');
check(!/default_server/.test(block), '2b kein default_server — er würde jeden unbekannten Namen einfangen');
// Gegenprobe zu 2b: eine Prüfung, die nie anschlägt, misst nichts. Dieselbe
// Kette gegen einen Block, der es WIRKLICH enthält, muss ihn finden.
check(/default_server/.test(ohneKommentar('# kein default_server hier\n    listen 443 ssl default_server;')),
  '2b* Gegenprobe: dieselbe Prüfung findet ein echtes default_server sehr wohl');
check(!/default_server/.test(ohneKommentar('# Kein `default_server`, kein Platzhalter.')),
  '2b** und ein bloßer Kommentar löst sie nicht aus');
check(!namen.some((n) => n.includes('_') || n.includes('*') || n.includes(' ')),
  '2c kein Platzhalter und kein zweiter Name in der Zeile');
const unsere = ['aregoland.de', 'aregoland.eu', 'aregoland.com', 'app.aregoland.eu', 'dev.aregoland.eu', 'www.aregoland.de'];
const namensListe = namen.flatMap((z) => z.split(/\s+/));
check(!unsere.some((n) => namensListe.includes(n)),
  `2d keiner unserer eigenen Namen steht darin (${namensListe.join(',')})`);
check(block.includes('set $aregoland_wurzel_haus "al-h-1002x";'),
  '2e das Haus wird über seine AL-H-ID-Adresse gezeigt');
check(block.includes('proxy_pass http://$aregoland_signaling_backend'), '2f die Haus-Daten kommen vom Signaling');
check(block.includes('try_files /impressum.html'), '2g das Impressum ist erreichbar (§ 5 DDG)');
check(block.includes('try_files /nutzungsbedingungen.html'), '2g die Nutzungsbedingungen sind erreichbar (DSA Art. 14)');
check(block.includes('public-theme\\.js') && block.includes('favicon\\.ico'),
  '2h Dateien der Seite (Farbschema, Symbol) werden ausgeliefert');
// 2961h: Unbekanntes bekommt ein echtes 404 mit der 404-Seite — nicht mehr
// jede Datei des Bau-Ordners und kein Rückfall auf die Haus-Seite.
check(/location \/ \{\s*return 404;\s*\}/.test(block) && block.includes('error_page 404 /404.html;'),
  '2h2 unbekannte Pfade antworten mit 404 und der 404-Seite');
check(!block.includes('try_files $uri'),
  '2h3 kein `try_files $uri` mehr — App-Dateien (version.json, /bundles/) bleiben draußen');
check(!block.includes('__DOMAIN__') && !block.includes('__SLUG__'),
  '2i keine Platzhalter blieben stehen');

console.log('\n── 3. Ohne Zertifikat wird NICHT ausgeliefert ─────────────────');
writeFileSync(CERTBOT_SCHALTER, 'x');
ziele.push({ domain: 'zweiterverein.de', slug: 'al-h-1003y', live: false });
r = await lauf();
check(r.status === 0, `3a ein gescheiterter Zertifikats-Versuch hält den ganzen Lauf nicht auf (status ${r.status})`);
// Kein Zertifikat, also gar kein Block. Ein halber Block wäre ein Zustand, den
// niemand geprüft hat; und der Besucher bekommt vom vorhandenen Port-80-Block
// ohnehin dieselbe Antwort wie ohne uns.
check(!existsSync(join(CONF_DIR, 'zweiterverein.de.conf')),
  '3b für die Adresse ohne Zertifikat entsteht gar kein Block');
check(!gemeldet.some((m) => m.domain === 'zweiterverein.de' && m.live === true),
  '3c und der Server bekommt kein „ausgeliefert" gemeldet');
check(lies('meinverein.de').includes('listen 443'), '3d die andere Adresse bleibt unberührt stehen');

// 3e/3f — nach einem Fehlversuch wird GEWARTET. Ohne Bremse klopfte eine
// Adresse, die nie auflöst, viermal pro Stunde bei der Zertifikats-Stelle an —
// für immer. Genau davor warnt der Auftrag: niemand soll uns an die
// Ausstellungs-Grenzen fahren.
const certVorher = zeilen(CERTBOT_LOG);
r = await lauf('abgleichen', { AREGOLAND_SD_WARTE: '3600' });
check(zeilen(CERTBOT_LOG) === certVorher,
  '3e ein zweiter Lauf kurz danach klopft NICHT erneut an');
// Gegenprobe: mit abgelaufener Wartezeit versucht er es sehr wohl wieder —
// sonst hieße 3e nur „certbot wird nie mehr gerufen", und das wäre schlimmer.
r = await lauf('abgleichen', { AREGOLAND_SD_WARTE: '0' });
check(zeilen(CERTBOT_LOG) > certVorher,
  '3f Gegenprobe: ist die Wartezeit um, versucht er es wieder');
rmSync(CERTBOT_SCHALTER);

console.log('\n── 4. Was von der Liste fällt, fällt vom Netz (R6) ────────────');
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: true }];
gemeldet.length = 0;
r = await lauf();
check(!existsSync(join(CONF_DIR, 'zweiterverein.de.conf')),
  '4a die nie ausgelieferte Adresse hat auch nichts hinterlassen');
// Gemeldet wird hier NICHTS für sie, und das ist richtig: es stand nie etwas,
// also fällt auch nichts weg. Ihr „steht nicht" ging schon in Punkt 3 hinaus,
// als der Zertifikats-Versuch scheiterte.
check(!gemeldet.some((m) => m.domain === 'zweiterverein.de'),
  '4b für sie geht nichts hinaus — es stand nie etwas, das wegfallen könnte');
check(existsSync(join(CONF_DIR, 'meinverein.de.conf')), '4c die verbliebene steht weiter');
// 4d/4e — das Zertifikat bleibt, solange die Adresse dem Haus weiter gehört
// (der Server antwortet 200 = ruht nur). Ein weggeworfenes Zertifikat kostete
// beim Aufwachen eine neue Ausstellung; ein Haus, das mehrfach ruht und
// aufwacht, führe damit an die Ausstellungs-Grenzen.
check(existsSync(join(LIVE_DIR, 'zweiterverein.de')) === false,
  '4d (zweiterverein.de hatte nie eines — Stufe 1 blieb)');
ziele = [];
gemeldet.length = 0;
r = await lauf();
check(existsSync(join(LIVE_DIR, 'meinverein.de', 'fullchain.pem')),
  '4e ruhend behält die Adresse ihr Zertifikat');
check(!existsSync(join(CONF_DIR, 'meinverein.de.conf')), '4f ausgeliefert wird trotzdem nichts mehr');
// Hier zählt die Meldung sehr wohl: diese Adresse WAR ausgeliefert. Fiele sie
// still weg, stünde sie in den Einstellungen des Gründers weiter als „steht",
// während sie es nicht tut.
check(gemeldet.some((m) => m.domain === 'meinverein.de' && m.live === false),
  '4f2 und der Server erfährt, dass dort nichts mehr steht');
// 4g — endgültig weg (der Server kennt sie nicht mehr): dann geht auch das
// Zertifikat. Ein certbot-Zertifikat läuft NICHT von selbst aus, der
// Erneuerungs-Timer hält es am Leben — für eine Adresse, die uns nichts mehr
// angeht, ist das Datenhaltung ohne Zweck (R6).
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: false }];
await lauf();
check(existsSync(join(LIVE_DIR, 'meinverein.de', 'fullchain.pem')), '4g sie ist wieder da');
unbekannt.add('meinverein.de');
ziele = [];
await lauf();
check(!existsSync(join(LIVE_DIR, 'meinverein.de')),
  '4h endgültig weg räumt auch das Zertifikat ab (R6)');
unbekannt.delete('meinverein.de');
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: false }];
await lauf();
check(existsSync(join(CONF_DIR, 'meinverein.de.conf')) && lies('meinverein.de').includes('listen 443'),
  '4i und danach lässt sie sich wieder aufbauen (Gegenprobe: 4h hat nichts kaputtgemacht)');

console.log('\n── 5. Keine Antwort ist ein Nein (S10) ────────────────────────');
const vorher = confs().join(',');
antwortModus = 'kaputt';
r = await lauf();
check(r.status !== 0, `5a ein Fehler beim Holen der Liste ist ein Fehler (status ${r.status})`);
check(confs().join(',') === vorher, '5b und es wird NICHTS geändert — keine Seite fällt vom Netz');
antwortModus = 'fremd';
r = await lauf();
check(r.status !== 0, `5c eine fremde 200-Antwort zählt nicht als leere Liste (status ${r.status})`);
check(confs().join(',') === vorher, '5d auch dann bleibt alles stehen');
antwortModus = 'kaputt-mit-kopf';
r = await lauf();
check(r.status !== 0, `5e ein Fehler-Status zählt auch dann, wenn der Rumpf richtig aussieht (status ${r.status})`);
check(confs().join(',') === vorher, '5f und auch dann bleibt alles stehen');
antwortModus = 'normal';

console.log('\n── 6. Eine abgelehnte Konfiguration wird zurückgedreht (P16) ───');
const nginxVorher = zeilen(NGINX_LOG);
const reloadVorher = zeilen(RELOAD_LOG);
writeFileSync(NGINX_SCHALTER, 'x');
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: true },
         { domain: 'dritterverein.de', slug: 'al-h-1004z', live: false }];
r = await lauf();
check(r.status !== 0, `6a ein abgelehntes nginx -t lässt den Lauf scheitern (status ${r.status})`);
check(!existsSync(join(CONF_DIR, 'dritterverein.de.conf')),
  '6b die neue Datei ist zurückgenommen, nicht liegengelassen');
check(existsSync(join(CONF_DIR, 'meinverein.de.conf')) && lies('meinverein.de').includes('listen 443'),
  '6c und der Stand davor steht wieder');
check(zeilen(NGINX_LOG) > nginxVorher,
  '6d Gegenprobe: nginx -t wurde wirklich gerufen (sonst misst Punkt 6 nichts)');
const reloadNachher = zeilen(RELOAD_LOG);
check(reloadNachher === reloadVorher, '6e und kein Reload lief auf einer abgelehnten Konfiguration');
rmSync(NGINX_SCHALTER);

console.log('\n── 7. Die Include-Zeile steht ganz am Ende (Default-Server) ────');
const konf = readFileSync(NGINX_CONF, 'utf-8');
const includeZeile = 'include /etc/nginx/conf.d/space-domains/*.conf;';
check(konf.includes(includeZeile), '7a die erzeugten Blöcke werden überhaupt eingehängt');
const restNachInclude = konf.slice(konf.indexOf(includeZeile) + includeZeile.length);
check(!/^\s*server\s*\{/m.test(restNachInclude),
  '7b nach der Zeile kommt kein eigener server-Block mehr — unsere stehen alle davor');
const ersterServer = konf.search(/^server\s*\{/m);
check(ersterServer >= 0 && ersterServer < konf.indexOf(includeZeile),
  '7c der ERSTE server-Block der Datei ist unserer, nicht ein erzeugter');
const vorlageNamen = [...ohneKommentar(readFileSync(join(VORLAGEN, 'seite.conf.vorlage'), 'utf-8'))
  .matchAll(/^\s*server_name\s+([^;]+);/gm)].map((m) => m[1].trim());
check(vorlageNamen.length === 1 && vorlageNamen[0] === '__DOMAIN__',
  `7d die Vorlage trägt als server_name nur den Platzhalter (${vorlageNamen.join(' | ')})`);

console.log('\n── 8. Der Zugang wird wirklich verlangt ───────────────────────');
letzterAuthKopf = null;
r = await lauf('abgleichen', { AREGOLAND_SD_TOKEN: 'falsches-token' });
check(r.status !== 0, `8a mit falschem Token ändert der Abgleich nichts (status ${r.status})`);
check(letzterAuthKopf === 'Bearer falsches-token',
  '8b Gegenprobe: das Token ging wirklich mit — geprüft hat der Server, nicht das Skript');
check(confs().includes('meinverein.de.conf'), '8c und der Bestand steht unverändert');

console.log('\n── 9. Der Selbsttest an der ACME-Erreichbarkeit (S12) ─────────');
// Der erzeugte Block trägt seit 1545ah kein Port 80 mehr — Ausstellung UND
// Erneuerung hängen damit daran, dass unser Port-80-Block der Default-Server
// bleibt. Eine dort später eingeschobene conf.d-Datei kippte beides, sichtbar
// erst 90 Tage später an einem abgelaufenen Zertifikat. Ein Satz in der Doku
// wäre eine Bitte und kein Schutz — also wird es gemessen.
acmeHostGesehen = null;
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: true },
         { domain: 'neuerverein.de', slug: 'al-h-1005a', live: false }];
r = await lauf();
check(acmeHostGesehen === 'acme-probe.invalid',
  `9a der Selbsttest fragt unter einem FREMDEN Namen (${acmeHostGesehen}) — der Weg einer Kundenadresse`);
check(existsSync(join(CONF_DIR, 'neuerverein.de.conf')), '9b bei erreichbarer Prüfung läuft alles normal');
check(readdirSync(join(WEBROOT, '.well-known', 'acme-challenge')).length === 0,
  '9c und die Probe-Datei ist wieder weg');

// Jetzt kaputt: unser Block ist nicht mehr Default-Server.
acmeKaputt = true;
// Eine WIRKLICH neue Adresse. `dritterverein.de` hat aus Punkt 6 noch ein
// Zertifikat (dort wurde nur der Block zurückgedreht) — mit Zertifikat ist die
// ACME-Erreichbarkeit richtigerweise egal, und der Punkt hätte nichts gemessen.
ziele.push({ domain: 'vierterverein.de', slug: 'al-h-1006b', live: false });
check(!existsSync(join(LIVE_DIR, 'vierterverein.de')),
  '9d0 Vorbedingung: diese Adresse hat wirklich noch kein Zertifikat');
const certVor9 = zeilen(CERTBOT_LOG);
r = await lauf();
check(zeilen(CERTBOT_LOG) === certVor9,
  '9d ist die Prüfung nicht erreichbar, wird gar nicht erst bei der Zertifikats-Stelle angeklopft');
check(!existsSync(join(CONF_DIR, 'vierterverein.de.conf')),
  '9e und die neue Adresse bekommt keinen Block');
check(/ACME-Prüfung erreicht uns für fremde Namen NICHT/.test(r.stderr),
  '9f gemeldet wird es laut — aus 90 Tagen still wird eine Viertelstunde laut');
check(existsSync(join(CONF_DIR, 'meinverein.de.conf')) && existsSync(join(LIVE_DIR, 'meinverein.de')),
  '9g bestehende Adressen bleiben unangetastet — abräumen wäre hier die falsche Reaktion');
// Kein Warte-Merker: der Fehler liegt bei UNS, also soll der nächste Lauf sofort
// wieder greifen und nicht erst in sechs Stunden.
check(!existsSync(join(STATE_DIR, 'fehlversuch-vierterverein.de')),
  '9h und kein Warte-Merker — repariert heißt sofort wieder, nicht in sechs Stunden');

acmeKaputt = false;
r = await lauf();
check(existsSync(join(CONF_DIR, 'vierterverein.de.conf')),
  '9i Gegenprobe: ist die Prüfung wieder da, geht es sofort weiter (9d misst also sie)');

console.log('\n── 10. Neu geladen wird nur, wenn sich etwas geändert hat ────');
// Der Takt läuft viertelstündlich, und solange kein Haus eine eigene Adresse
// nachgewiesen hat, ändert JEDER Lauf nichts. Ohne diese Unterscheidung bekäme
// nginx 96-mal am Tag einen Reload für nichts — beim ersten echten Lauf auf dem
// App-Server so gemessen (02.09.2026, 21:29:54 „Reloading… Reloaded" bei null
// Adressen).
ziele = [];
await lauf();                       // erst alles abräumen, damit der Stand steht
let rl = zeilen(RELOAD_LOG);
r = await lauf();
check(zeilen(RELOAD_LOG) === rl, '10a ein Lauf ohne Änderung lädt nicht neu');
check(r.status === 0, `10b und er gilt trotzdem als geglückt (status ${r.status})`);
check(/nichts zu ändern/.test(r.stdout), '10c er sagt es auch, statt still zu sein');

// Gegenprobe: eine echte Änderung MUSS neu laden — sonst hieße 10a nur
// „es wird nie neu geladen", und das wäre schlimmer als zu oft.
ziele = [{ domain: 'meinverein.de', slug: 'al-h-1002x', live: false }];
rl = zeilen(RELOAD_LOG);
await lauf();
check(zeilen(RELOAD_LOG) > rl, '10d Gegenprobe: eine neue Adresse lädt sehr wohl neu');
// Und derselbe Stand noch einmal: jetzt ist nichts mehr zu tun.
rl = zeilen(RELOAD_LOG);
await lauf();
check(zeilen(RELOAD_LOG) === rl,
  '10e derselbe Stand ein zweites Mal lädt nicht noch einmal (die Datei wird nur bei Unterschied geschrieben)');
// Und das Entfernen zählt ebenfalls als Änderung.
ziele = [];
rl = zeilen(RELOAD_LOG);
await lauf();
check(zeilen(RELOAD_LOG) > rl, '10f und das Entfernen einer Adresse ebenso');

srv.close();
rmSync(sand, { recursive: true, force: true });
console.log(`\n${ok} ok, ${schlecht} fehlgeschlagen`);
if (schlecht > 0) { console.log('CHECKS FEHLGESCHLAGEN ✗'); process.exit(1); }
console.log('ALLE CHECKS BESTANDEN ✓');
