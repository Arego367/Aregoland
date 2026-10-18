// 3400t — the rules of a house's public page, on the house's own node (card
// 6.73, 6.67). Aras 3400q: a public page lies only with the founder's node,
// never with us. These are the same rules the signaling server applied while
// it still held pages (`SITE_BLOCKS`, `sanitizeSiteBlockPayload`, the feed
// checks and `buildIcs` in signaling-server/server.js) — copied, not shared:
// the daemon is built on its own (daemon/Dockerfile) and the server's copies
// go with step 3400v, when no page lies there any more.
//
// What a founder sends is rebuilt field by field here; nothing he sends goes
// out as it came.

export const POST_ID_FORM = /^post-(?:[0-9a-z]{1,16}|[0-9a-f]{32})$/;
export const DOWNLOAD_ENTRY_ID_FORM = /^scdl-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const SITE_BLOCKS = new Map([
  // Kopfzeile: trägt nur, ob die Mitglieder-Zahl dasteht. Kein Eintrag = aus.
  ['kopf',              { felder: {}, maxEintraege: 0 }],
  // Pflicht — eine Seite unter unserer Domain ohne Verantwortlichen gibt es
  // nicht (§ 5 DDG). `enabled` wird für diesen Baustein serverseitig erzwungen.
  // `ustid` trägt seit 1435 nicht nur eine Nummer, sondern die ANGABE zur
  // Umsatzsteuer — und die ist bei den meisten kleinen Häusern ein Satz statt
  // einer Nummer („Kleinunternehmer nach § 19 UStG — keine
  // Umsatzsteuer-Identifikationsnummer", 74 Zeichen). Mit den früheren 60 wäre
  // genau die häufigste Angabe mitten im Wort gekappt worden.
  ['impressum',         { felder: { name: 200, address: 400, contact: 300, vertretung: 200, register: 200, ustid: 200 }, maxEintraege: 0 }],
  // 3312o (card 0.1.102): „Zur App" — ein reiner Schalter wie Termine/Dateien.
  // Text und Ziel des Knopfs stehen fest im Leser, darum gibt es nichts, womit
  // ein Haus den Knopf woandershin zeigen lassen könnte.
  ['app',               { felder: {}, maxEintraege: 0 }],
  ['willkommen',        { felder: { heading: 120, text: 2_000 }, maxEintraege: 0 }],
  // 3312o: die einzige Stelle, an der eine Adresse ein Link wird — Text bleibt
  // überall sonst Text (Aras, 3312k). Nur `https:`, geprüft beim Schreiben
  // (`siteLinksGueltig`) und beim Lesen (`sanitizeSiteBlockPayload`).
  ['links',             { felder: { title: 120, url: 2_000 }, maxEintraege: 12 }],
  // 3312x: `kopf` sind Felder des Bausteins NEBEN der Liste — die Überschrift
  // (leer = „Was wir machen", wie bisher). Sie allein ist kein Inhalt.
  ['angebot',           { felder: { title: 120, text: 400 }, maxEintraege: 12, kopf: { heading: 120 } }],
  // 3312ab (card 0.1.102 piece 5): „Haus beitreten" — der einzige Weg von außen
  // in ein Haus ist seine Einladung. `invite` nimmt NUR unsere eigene Form
  // (`siteEinladungGueltig`), sonst würde der Baustein ein freier Link.
  ['beitreten',         { felder: { heading: 120, text: 2_000, invite: 200 }, maxEintraege: 0 }],
  ['kontakt',           { felder: { address: 400, phone: 60, email: 120, hours: 400 }, maxEintraege: 0 }],
  ['news',              { felder: { title: 200, text: 2_000, date: 20 }, maxEintraege: 20 }],
  // Termine und Dateien tragen KEINEN eigenen Inhalt — der kommt aus dem Haus
  // über `calendar-broadcast` und `downloads-broadcast`. Hier steht nur der
  // Schalter: ob sie auch auf der Webseite erscheinen. Ohne diese beiden
  // Einträge hätte der Gründer keinen Weg, sie einzuschalten, und die Seite
  // zeigte sie nie (P16 gilt auch für sie — nichts ist von allein an).
  ['termine',           { felder: {}, maxEintraege: 0 }],
  ['dateien',           { felder: {}, maxEintraege: 0 }],
  // Die drei Rechtstexte sind EIN Baustein-Typ in drei Fächern, aber je ein
  // eigener Eintrag — sonst müsste ein Push alle drei tragen und der Rumpf
  // würde dreimal so groß.
  ['recht:datenschutz', { felder: { text: 20_000 }, maxEintraege: 0 }],
  ['recht:agb',         { felder: { text: 20_000 }, maxEintraege: 0 }],
  ['recht:widerruf',    { felder: { text: 20_000 }, maxEintraege: 0 }],
]);

export function siteLinkUrlGueltig(url) {
  if (typeof url !== 'string' || url.length > 2_000) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password;
}

export function siteEinladungGueltig(url) {
  return typeof url === 'string' && /^https:\/\/app\.aregoland\.eu\/\?invite=[A-HJ-NP-Z2-9]{6}$/.test(url);
}

const SITE_OFFEN_BLOCKS = new Set(['willkommen', 'links', 'angebot', 'beitreten', 'kontakt', 'news', 'termine', 'dateien']);

export function sanitizeSiteBlockPayload(blockId, roh) {
  const spec = SITE_BLOCKS.get(blockId);
  if (!spec) return null;
  const quelle = (roh && typeof roh === 'object' && !Array.isArray(roh)) ? roh : {};
  const felder = Object.entries(spec.felder);

  if (spec.maxEintraege > 0) {
    const rohListe = Array.isArray(quelle.items) ? quelle.items.slice(0, spec.maxEintraege) : [];
    const items = [];
    for (const eintrag of rohListe) {
      if (!eintrag || typeof eintrag !== 'object' || Array.isArray(eintrag)) continue;
      const sauber = {};
      let hatInhalt = false;
      for (const [feld, max] of felder) {
        const wert = typeof eintrag[feld] === 'string' ? eintrag[feld].slice(0, max) : '';
        sauber[feld] = wert;
        if (wert) hatInhalt = true;
      }
      // Ein durchweg leerer Eintrag ist kein Eintrag — er stünde sonst als
      // leere Karte auf der Seite.
      if (!hatInhalt) continue;
      // 3312o: ein Link ohne gültige Adresse oder ohne Titel geht nie hinaus —
      // auch nicht aus einer Zeile, die vor einer Regeländerung geschrieben wurde.
      if (blockId === 'links') {
        sauber.url = sauber.url.trim();
        if (!sauber.title.trim() || !siteLinkUrlGueltig(sauber.url)) continue;
      }
      items.push(sauber);
    }
    const ergebnis = { items };
    for (const [feld, max] of Object.entries(spec.kopf ?? {})) {
      ergebnis[feld] = typeof quelle[feld] === 'string' ? quelle[feld].slice(0, max) : '';
    }
    if (SITE_OFFEN_BLOCKS.has(blockId) && typeof quelle.open === 'boolean') ergebnis.open = quelle.open;
    return ergebnis;
  }

  const sauber = {};
  for (const [feld, max] of felder) {
    sauber[feld] = typeof quelle[feld] === 'string' ? quelle[feld].slice(0, max) : '';
  }
  // 3312ab: eine Einladung, die nicht unsere Form hat, geht nie hinaus — auch
  // nicht aus einer Zeile, die an der Schreib-Prüfung vorbei in die Tabelle kam.
  if (blockId === 'beitreten' && !siteEinladungGueltig(sauber.invite)) sauber.invite = '';
  // 3312az: „oben offen" — nur ein Wahrheitswert, nur bei den Bausteinen, die es kennen.
  if (SITE_OFFEN_BLOCKS.has(blockId) && typeof quelle.open === 'boolean') sauber.open = quelle.open;
  return sauber;
}

export function siteBlockHatInhalt(blockId, sauber) {
  const spec = SITE_BLOCKS.get(blockId);
  if (!spec || !sauber) return false;
  if (spec.maxEintraege > 0) return Array.isArray(sauber.items) && sauber.items.length > 0;
  return Object.keys(spec.felder).some((feld) => String(sauber[feld] ?? '').trim() !== '');
}

export function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function foldIcsLine(line) {
  // Erste Zeile: max 75 Oktette. Folgezeilen: max 74 Oktette + führendes Space.
  // Wir falten an Zeichen- (Code-Point-)Grenzen, nicht an Byte-Grenzen, damit
  // Mehr-Oktett-Zeichen (ä/ö/ü/ß=2, €=3, Emoji=4) nie mittendrin zerschnitten
  // werden (RFC 5545 3.1: nicht mitten in einer Mehr-Oktett-Sequenz falten).
  if (Buffer.byteLength(line, 'utf8') <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  let max = 75; // erste Zeile 75, danach 74 (+ führendes Space = 75)
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (curBytes + chBytes > max) {
      out.push(cur);
      cur = ch;
      curBytes = chBytes;
      max = 74;
    } else {
      cur += ch;
      curBytes += chBytes;
    }
  }
  if (cur) out.push(cur);
  return out.map((seg, i) => (i === 0 ? seg : ' ' + seg)).join('\r\n');
}

// Wandelt YYYY-MM-DD + optional HH:mm in iCalendar-Form: Floating-Time
// („FORM #1: DATE WITH LOCAL TIME" laut RFC 5545 3.3.5) — kein Z-Suffix,
// kein TZID. Empfänger interpretiert die Uhrzeit als Wand-Uhr in seiner
// lokalen Zone. Gleiche Konvention wie der bestehende client-seitige
// .ics-Export aus 5.42 (`dateTimeBasic`/`dateBasic`). Ganztägige Werte
// kommen als reines Datum zurück und werden mit `VALUE=DATE` markiert.
function toIcsDateTime(dateStr, timeStr) {
  // 2944c #15: auch alte Zeilen aus der Zeit vor der Eingangsprüfung — ein
  // unmögliches Datum / eine kaputte Uhrzeit lässt diesen Termin aus, statt
  // einen ungültigen DTSTART in den Feed zu schreiben.
  if (!isValidFeedDate(dateStr)) return null;
  if (timeStr && !isValidFeedTime(timeStr)) return null;
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  if (!y || !m || !d) return null;
  const pad = n => n.toString().padStart(2, '0');
  const dateValue = `${y.toString().padStart(4, '0')}${pad(m)}${pad(d)}`;
  if (!timeStr) {
    return { value: dateValue, allDay: true };
  }
  const [hh, mm] = String(timeStr).split(':').map(n => Number(n));
  const value = `${dateValue}T${pad(hh || 0)}${pad(mm || 0)}00`;
  return { value, allDay: false };
}

// Datum + N Tage als YYYYMMDD (UTC-Arithmetik, nur Tages-Granularität).
function addDaysBasic(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const pad = n => n.toString().padStart(2, '0');
  return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
}

// Endzeit aus Startzeit + N Minuten — gibt YYYYMMDDTHHMMSS zurück; Übergänge
// über die Tagesgrenze rollen das Datum mit.
function addMinutesBasic(dateStr, timeStr, minutes) {
  const [y, m, d] = String(dateStr).split('-').map(n => Number(n));
  const [hh, mm] = String(timeStr).split(':').map(n => Number(n));
  // UTC-Arithmetik reicht, weil wir Floating-Time emittieren und nur
  // die Wand-Uhr-Werte verschieben wollen.
  const start = new Date(Date.UTC(y, m - 1, d, hh || 0, mm || 0, 0));
  const end = new Date(start.getTime() + minutes * 60 * 1000);
  const pad = n => n.toString().padStart(2, '0');
  return `${end.getUTCFullYear()}${pad(end.getUTCMonth() + 1)}${pad(end.getUTCDate())}T${pad(end.getUTCHours())}${pad(end.getUTCMinutes())}${pad(end.getUTCSeconds())}`;
}

// ── Form der Feed-Termine (2944c #15) ─────────────────────────────────────────
// Der Gründer-Schnappschuss (calendar-broadcast) landet unverändert im ICS-Feed
// für Drittanbieter-Apps. Strenge Clients verwerfen den GANZEN Feed an einem
// einzigen ungültigen DTSTART/RRULE — darum wird die Form beim Eingang und beim
// Ausliefern geprüft.

/** YYYY-MM-DD und ein wirklich existierender Kalendertag. */
export function isValidFeedDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1 || m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(2000, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** HH:mm (optional :ss), 00:00–23:59. */
export function isValidFeedTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value);
}

const RRULE_WEEKDAY = '(?:MO|TU|WE|TH|FR|SA|SU)';
const RRULE_INT_LIST = (lo, hi, signed) => (value) => value.split(',').every((p) => {
  if (!(signed ? /^[+-]?\d{1,3}$/ : /^\d{1,2}$/).test(p)) return false;
  const n = Math.abs(Number(p));
  return n >= lo && n <= hi && !(signed && n === 0);
});
const RRULE_PART_CHECK = {
  FREQ: (v) => /^(SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(v),
  UNTIL: (v) => /^\d{8}(T\d{6}Z?)?$/.test(v) && isValidFeedDate(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`),
  COUNT: (v) => /^\d{1,4}$/.test(v) && Number(v) >= 1,
  INTERVAL: (v) => /^\d{1,4}$/.test(v) && Number(v) >= 1,
  BYSECOND: RRULE_INT_LIST(0, 60, false),
  BYMINUTE: RRULE_INT_LIST(0, 59, false),
  BYHOUR: RRULE_INT_LIST(0, 23, false),
  BYDAY: (v) => v.split(',').every((p) => {
    const m = new RegExp(`^([+-]?\\d{1,2})?${RRULE_WEEKDAY}$`).exec(p);
    if (!m) return false;
    if (m[1] === undefined) return true;
    const n = Math.abs(Number(m[1]));
    return n >= 1 && n <= 53;
  }),
  BYMONTHDAY: RRULE_INT_LIST(1, 31, true),
  BYYEARDAY: RRULE_INT_LIST(1, 366, true),
  BYWEEKNO: RRULE_INT_LIST(1, 53, true),
  BYMONTH: RRULE_INT_LIST(1, 12, false),
  BYSETPOS: RRULE_INT_LIST(1, 366, true),
  WKST: (v) => new RegExp(`^${RRULE_WEEKDAY}$`).test(v),
};

/**
 * Eine RRULE in RECUR-Form (RFC 5545 3.3.10) bringen, oder null, wenn sie das
 * nicht ist. Ein evtl. „RRULE:"-Präfix fällt weg, Namen werden groß geschrieben,
 * UNTIL=YYYY-MM-DD wird zu YYYYMMDD. Pflicht: genau ein FREQ; jeder Teil nur
 * einmal; COUNT und UNTIL nicht zusammen.
 */
export function normalizeFeedRrule(raw) {
  if (typeof raw !== 'string') return null;
  const body = raw.trim().replace(/^(?:RRULE:)+/i, '').toUpperCase();
  if (!body || body.length > 500) return null;
  const seen = new Map();
  for (const segment of body.split(';')) {
    if (!segment) continue;
    const eq = segment.indexOf('=');
    if (eq <= 0) return null;
    const key = segment.slice(0, eq);
    let value = segment.slice(eq + 1);
    if (key === 'UNTIL' && /^\d{4}-\d{2}-\d{2}$/.test(value)) value = value.replace(/-/g, '');
    const check = RRULE_PART_CHECK[key];
    if (!check || seen.has(key) || !value || !check(value)) return null;
    seen.set(key, value);
  }
  if (!seen.has('FREQ')) return null;
  if (seen.has('COUNT') && seen.has('UNTIL')) return null;
  return Array.from(seen, ([k, v]) => `${k}=${v}`).join(';');
}

export function buildIcs({ spaceId, spaceName, events }) {
  const lines = [];
  const push = (line) => lines.push(foldIcsLine(line));
  push('BEGIN:VCALENDAR');
  push('VERSION:2.0');
  push('PRODID:-//Aregoland//Space Calendar//DE');
  push('CALSCALE:GREGORIAN');
  push('METHOD:PUBLISH');
  push(`X-WR-CALNAME:${escapeIcsText(spaceName)}`);
  push(`X-WR-CALDESC:${escapeIcsText(`Aregoland-Haus ${spaceName}`)}`);
  const dtstamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  for (const ev of events) {
    const dt = toIcsDateTime(ev.event_date, ev.event_time);
    if (!dt) continue;
    push('BEGIN:VEVENT');
    push(`UID:${escapeIcsText(`${ev.post_id}@${spaceId}.aregoland`)}`);
    push(`DTSTAMP:${dtstamp}`);
    if (dt.allDay) {
      push(`DTSTART;VALUE=DATE:${dt.value}`);
      // Ganztags-DTEND: nächster Tag (RFC 5545 3.6.1: DTEND ist exklusiv).
      push(`DTEND;VALUE=DATE:${addDaysBasic(ev.event_date, 1)}`);
    } else {
      push(`DTSTART:${dt.value}`);
      let endValue = null;
      if (ev.event_end_time) {
        const endDt = toIcsDateTime(ev.event_date, ev.event_end_time);
        if (endDt && !endDt.allDay) {
          // Liegt die Endzeit (auf demselben Datum gebaut) vor der Startzeit,
          // ist das Ereignis über Mitternacht gelegt (z.B. 22:00–01:00) → das
          // Enddatum einen Tag vorrücken. Sonst läge DTEND zeitlich vor DTSTART
          // und verletzte RFC 5545 3.6.1 (DTEND muss >= DTSTART sein).
          if (endDt.value < dt.value) {
            const nextDay = addDaysBasic(ev.event_date, 1); // YYYYMMDD
            endValue = `${nextDay}${endDt.value.slice(endDt.value.indexOf('T'))}`;
          } else {
            endValue = endDt.value;
          }
        }
      }
      if (!endValue) {
        // Default-Dauer 1h, wenn kein Ende geliefert (gleiche Konvention wie
        // der client-seitige Space-Event-Export aus 5.42 / buildSpaceEventVevent).
        endValue = addMinutesBasic(ev.event_date, ev.event_time, 60);
      }
      push(`DTEND:${endValue}`);
    }
    push(`SUMMARY:${escapeIcsText(ev.title)}`);
    if (ev.description) push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
    if (ev.event_location) push(`LOCATION:${escapeIcsText(ev.event_location)}`);
    if (ev.rrule) {
      // RRULE ist RECUR-Typ, nicht TEXT — kein escapeIcsText (Semikolon/Komma
      // sind hier legitime Trenner). Zeilenumbrüche raus (sonst Injektion
      // zusätzlicher ICS-Zeilen) und ein evtl. mehrfaches „RRULE:"-Präfix
      // vollständig strippen, bevor wir genau eines voranstellen.
      // 2944c #15: dazu die RECUR-Grammatik (RFC 5545 3.3.10) — eine kaputte
      // Regel fällt weg, der Termin bleibt als Einzeltermin.
      const rrule = normalizeFeedRrule(String(ev.rrule).replace(/[\r\n]+/g, ''));
      if (rrule) push(`RRULE:${rrule}`);
    }
    if (ev.updated_at) {
      const stamp = new Date(ev.updated_at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      push(`LAST-MODIFIED:${stamp}`);
    }
    push('END:VEVENT');
  }
  push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
