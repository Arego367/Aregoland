/**
 * Eigener .ics-Zerleger (Aufgabe 992c) — RFC 5545
 *
 * Zerlegt eine iCalendar-Datei in ihre Termine. Ersetzt die frühere
 * Fremd-Bibliothek `ical.js`; die Zuordnung auf unser Termin-Modell macht wie
 * bisher `ics-import.ts`.
 *
 * Nachgebaut ist NUR, was der Kalender wirklich auswertet: `VEVENT` mit
 * `DTSTART`, `DTEND`/`DURATION`, `UID`, `SUMMARY`, `DESCRIPTION`, `LOCATION`,
 * `RRULE` und `EXDATE`. Alles andere (Aufgaben, Journale, Alarme, Freibusy,
 * Zeitzonen-Definitionen) wird überlesen — was der Kalender nicht anzeigt, muss
 * auch nicht gelesen werden.
 *
 * ZEITZONEN: `TZID` wird bewusst ignoriert, alle Zeiten gelten als Ortszeit
 * (Wand-Uhr-Werte, so wie sie in der Datei stehen). Das ist genau das Verhalten
 * von vorher — die frühere Fassung hat es auch so gemacht und im Kopf vermerkt.
 *
 * FREMDE DATEI = UNGEPRÜFTE EINGABE. Eine .ics-Datei kommt von außen (Google,
 * Outlook, Apple, irgendein Server). Darum:
 *  • Der Zerleger wirft nie an einer kaputten Zeile — er überspringt sie.
 *  • Es gibt harte Obergrenzen für Zeilen, Termine und Verschachtelung, damit
 *    keine noch so böse Datei die App zum Stehen bringt.
 *  • Es wird nichts nachgeladen und nichts ausgeführt — reines Textlesen.
 */

/** Ein Datum-/Zeit-Wert, wie er in der Datei steht (Wand-Uhr, ohne Zeitzone). */
export type IcsTime = {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** `true` = reines Datum ohne Uhrzeit (Ganztags-Termin). */
  isDate: boolean;
};

export type IcsEvent = {
  uid?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: IcsTime;
  end?: IcsTime;
  /** Roher Wert der Wiederhol-Regel, z.B. `FREQ=WEEKLY;INTERVAL=1`. */
  rrule?: string;
  /** Ausnahme-Termine, als Datums-Werte. */
  exdates: IcsTime[];
};

// Obergrenzen gegen bösartige oder kaputte Dateien. Ein echter Jahres-Export
// bleibt weit darunter; die Datei-Größe deckelt zusätzlich der Aufrufer.
const MAX_LINES = 200_000;
const MAX_EVENTS = 5_000;
const MAX_EXDATES_PER_EVENT = 2_000;

/**
 * Gefaltete Zeilen wieder zusammensetzen (RFC 5545 §3.1): eine Zeile, die mit
 * einem Leerzeichen oder Tabulator beginnt, gehört an die vorige. Lange Werte
 * werden von allen Kalender-Programmen so umgebrochen — ohne diesen Schritt
 * zerfällt jede lange Beschreibung in Bruchstücke.
 */
function unfold(text: string): string[] {
  // Zeilenenden vereinheitlichen; die Datei kann CRLF, LF oder CR benutzen.
  const raw = text.split(/\r\n|\n|\r/);
  const out: string[] = [];
  for (const line of raw) {
    if (out.length >= MAX_LINES) break;
    if (line.length > 0 && (line[0] === " " || line[0] === "\t") && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out;
}

type IcsLine = { name: string; params: Map<string, string>; value: string };

/**
 * Eine Zeile zerlegen: `NAME;PARAM=WERT;PARAM2="mit;Semikolon":WERT`.
 *
 * Der Doppelpunkt trennt Kopf und Wert — aber nur der ERSTE außerhalb von
 * Anführungszeichen. Ein Parameter darf in Anführungszeichen selbst Doppelpunkte
 * und Semikolons enthalten (typisch bei `TZID="Europe/Berlin"`), und ein Wert
 * enthält fast immer welche (`mailto:…`, `https://…`).
 */
function parseLine(line: string): IcsLine | null {
  let colon = -1;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) { colon = i; break; }
  }
  if (colon < 0) return null;

  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);

  // Kopf an Semikolons trennen — wieder nur außerhalb von Anführungszeichen.
  const parts: string[] = [];
  let current = "";
  quoted = false;
  for (let i = 0; i < head.length; i++) {
    const c = head[i];
    if (c === '"') { quoted = !quoted; current += c; }
    else if (c === ";" && !quoted) { parts.push(current); current = ""; }
    else current += c;
  }
  parts.push(current);

  const name = (parts[0] || "").trim().toUpperCase();
  if (!name) return null;

  const params = new Map<string, string>();
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf("=");
    if (eq < 0) continue;
    const key = parts[i].slice(0, eq).trim().toUpperCase();
    let val = parts[i].slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) val = val.slice(1, -1);
    if (key) params.set(key, val);
  }
  return { name, params, value };
}

/**
 * Maskierungen in Text-Werten auflösen (RFC 5545 §3.3.11): `\n`/`\N` ist ein
 * Zeilenumbruch, `\\`, `\,` und `\;` stehen für sich selbst. Ein einzelner
 * Rückstrich vor etwas anderem bleibt stehen, statt das Zeichen zu schlucken.
 */
function unescapeText(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    if (value[i] !== "\\") { out += value[i]; continue; }
    const next = value[i + 1];
    if (next === undefined) { out += "\\"; break; }
    i++;
    if (next === "n" || next === "N") out += "\n";
    else if (next === "\\" || next === "," || next === ";") out += next;
    else out += next; // unbekannte Maskierung: Zeichen behalten, nicht raten
  }
  return out;
}

/**
 * Datum bzw. Datum-Zeit lesen: `20260811`, `20260811T101500` oder
 * `20260811T101500Z`. Das abschließende `Z` (also UTC) wird wie jede Zeitzone
 * ignoriert — siehe Kopf-Hinweis.
 *
 * `null` bei allem, was nicht passt; der Aufrufer lässt das Feld dann weg.
 */
export function parseIcsTime(value: string, forceDate = false): IcsTime | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/.exec(v);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const hasTime = m[4] !== undefined && !forceDate;
  const hour = hasTime ? Number(m[4]) : 0;
  const minute = hasTime ? Number(m[5]) : 0;
  const second = hasTime ? Number(m[6]) : 0;
  if (hour > 23 || minute > 59 || second > 60) return null; // 60 = Schaltsekunde

  return { year, month, day, hour, minute, second, isDate: !hasTime };
}

/** Wert der Dauer (`PT1H30M`, `P2D`, `P1W`) in Sekunden; `null` wenn unlesbar. */
export function parseIcsDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, sign, weeks, days, hours, minutes, seconds] = m;
  if (!weeks && !days && !hours && !minutes && !seconds) return null;
  const total =
    Number(weeks || 0) * 604800 +
    Number(days || 0) * 86400 +
    Number(hours || 0) * 3600 +
    Number(minutes || 0) * 60 +
    Number(seconds || 0);
  return sign === "-" ? -total : total;
}

/** Zeit plus Sekunden — über echte Datums-Rechnung, damit Monatswechsel stimmen. */
function addSeconds(time: IcsTime, seconds: number): IcsTime {
  const d = new Date(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  d.setTime(d.getTime() + seconds * 1000);
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes(),
    second: d.getSeconds(),
    isDate: time.isDate,
  };
}

/**
 * Alle `VEVENT`-Blöcke einer .ics-Datei lesen.
 *
 * Wirft nur, wenn der Text erkennbar KEINE iCalendar-Datei ist (kein einziges
 * `BEGIN:VCALENDAR`/`BEGIN:VEVENT`) — dann soll der Aufrufer seinen Fehler
 * zeigen. Eine echte Datei mit ein paar kaputten Zeilen wird gelesen, die
 * kaputten Zeilen werden übersprungen.
 */
export function parseIcsEvents(text: string): IcsEvent[] {
  const lines = unfold(text);

  const events: IcsEvent[] = [];
  let sawCalendarMarker = false;
  let current: IcsEvent | null = null;
  /** Tiefe INNERHALB eines VEVENT (VALARM & Co. werden übersprungen). */
  let nestedDepth = 0;

  for (const line of lines) {
    if (line.length === 0) continue;
    const parsed = parseLine(line);
    if (!parsed) continue; // kaputte Zeile — überspringen, nicht abbrechen
    const { name, params, value } = parsed;

    if (name === "BEGIN") {
      const block = value.trim().toUpperCase();
      if (block === "VCALENDAR" || block === "VEVENT") sawCalendarMarker = true;
      if (current) {
        nestedDepth++; // z.B. VALARM in einem VEVENT
      } else if (block === "VEVENT" && events.length < MAX_EVENTS) {
        current = { exdates: [] };
      }
      continue;
    }

    if (name === "END") {
      const block = value.trim().toUpperCase();
      if (current && nestedDepth > 0) {
        nestedDepth--;
      } else if (current && block === "VEVENT") {
        events.push(current);
        current = null;
      }
      continue;
    }

    // Nur Felder direkt im VEVENT lesen — nicht die eines VALARM darin
    // (dessen DESCRIPTION würde sonst die des Termins überschreiben).
    if (!current || nestedDepth > 0) continue;

    switch (name) {
      case "UID":
        current.uid = unescapeText(value);
        break;
      case "SUMMARY":
        current.summary = unescapeText(value);
        break;
      case "DESCRIPTION":
        current.description = unescapeText(value);
        break;
      case "LOCATION":
        current.location = unescapeText(value);
        break;
      case "DTSTART": {
        const t = parseIcsTime(value, params.get("VALUE")?.toUpperCase() === "DATE");
        if (t) current.start = t;
        break;
      }
      case "DTEND": {
        const t = parseIcsTime(value, params.get("VALUE")?.toUpperCase() === "DATE");
        if (t) current.end = t;
        break;
      }
      case "DURATION": {
        // Nur merken. Umgerechnet wird erst am Ende: DTEND hat Vorrang, und die
        // Reihenfolge der Zeilen ist nicht vorgeschrieben — DTSTART kann noch
        // kommen.
        const secs = parseIcsDuration(value);
        if (secs !== null && secs >= 0) {
          (current as IcsEvent & { durationSeconds?: number }).durationSeconds = secs;
        }
        break;
      }
      case "RRULE":
        // Roh übernehmen — der Kalender reicht die Regel unverändert weiter.
        if (value.trim()) current.rrule = value.trim();
        break;
      case "EXDATE": {
        const forceDate = params.get("VALUE")?.toUpperCase() === "DATE";
        // Mehrere Werte je Zeile sind erlaubt (kommagetrennt), und es darf
        // mehrere EXDATE-Zeilen geben — beides wird gesammelt.
        for (const part of value.split(",")) {
          if (current.exdates.length >= MAX_EXDATES_PER_EVENT) break;
          const t = parseIcsTime(part, forceDate);
          if (t) current.exdates.push(t);
        }
        break;
      }
      default:
        break; // alles andere geht uns nichts an
    }
  }

  if (!sawCalendarMarker) throw new Error("Keine iCalendar-Datei");

  // DURATION nachziehen: erst jetzt steht DTSTART sicher fest (die Reihenfolge
  // der Zeilen ist nicht vorgeschrieben) und DTEND hat Vorrang.
  for (const ev of events) {
    const withDuration = ev as IcsEvent & { durationSeconds?: number };
    if (!ev.end && ev.start && typeof withDuration.durationSeconds === "number") {
      ev.end = addSeconds(ev.start, withDuration.durationSeconds);
    }
    delete withDuration.durationSeconds;
  }

  return events;
}
