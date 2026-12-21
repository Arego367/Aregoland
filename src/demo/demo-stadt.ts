/**
 * Die Leute auf dev — eine zweite Welt für den Demo-Modus (Deckblatt 2736, Schritt AN).
 *
 * Aras (2736aj): „auf dev.aregoland.de profile anlegen, die brauchen wir
 * sowieso fürs testen, also jede menge Profile und Termine … das so aussehen
 * ob es echte menschen nutzen, gerne 20-50 davon … Tester wird die zum testen
 * nutzen. Dann kann Designer auch die abfotografieren." Und (2736ai): „die idee
 * ist dev.aregoland.de mit Demo zu verbinden."
 *
 * ── WAS DAS IST ────────────────────────────────────────────────────────────
 *
 * 32 erfundene Menschen in elf Kreisen — Familien, eine WG, ein Lauftreff, ein
 * Chor, ein Elternrat, Kleingärten, Kollegen, ein Spieleabend, ein Haus. Jeder
 * ist eine SICHT wie die Mustermanns: `?demo=<id>` startet die echte App als dieser
 * Mensch, mit seinen Kontakten, Kreisen, Terminen, Aufgaben und Listen. Es ist
 * dieselbe Demo — dieselbe Trennung (`demo-isolation.ts`), dieselbe Anlage
 * eines Menschen (`seedIch`/`seedKontakte` in `demo-data.ts`), dieselben
 * Bausteine für den Kreis (`demo-kreis.ts`). Neu ist nur diese Tabelle.
 *
 * ── NUR AUF DEV (`stadtFreigegeben`) ───────────────────────────────────────
 *
 * Die Mustermanns laufen überall, wo die App läuft; diese Leute nur auf
 * dev.aregoland.* und am eigenen Dev-Server (`http:` auf 127.0.0.1/localhost —
 * dort laufen die Prüfläufe). Auf der echten App fällt eine ihrer Kennungen wie
 * jeder unbekannte Wert auf Max zurück (`sichtAus` in `demo-boot.ts`): die
 * Welt gibt es dort schlicht nicht. Eine Tauri-Hülle läuft zwar auch auf
 * `localhost`, aber nie über `http:` — sie fällt nicht hinein.
 *
 * ── ZURÜCKSETZEN UND NEU FÜLLEN ────────────────────────────────────────────
 *
 * Gibt es hier nicht als Knopf, weil es nicht nötig ist: die Demo legt bei
 * JEDEM Laden alles neu an, im Arbeitsspeicher, und nimmt beim Schließen alles
 * wieder mit. Neu laden = frisch. Nichts davon erreicht den dev-Server, und die
 * nächtliche Leerung von dev (2650p) betrifft diese Leute darum auch nicht.
 *
 * ── WAS ERFUNDEN IST UND WAS NICHT ─────────────────────────────────────────
 *
 * Erfunden: Menschen, Namen, Kreise, Termine — alles, was ein Mensch in die App
 * EINTRÄGT. Nicht erfunden: was die App selbst zeigt und tut (Aras, 06.09.2026:
 * „nie etwas ausdenken, nur alles was belegt ist zeigen" — gemeint ist die
 * Oberfläche). Und nichts Echtes: kein Mensch, den es gibt, nichts aus einem
 * Nutzerkonto. Dieselbe Vorsorge wie beim Datenblatt der Mustermanns:
 *
 *   * Rufnummern aus den Drama Numbers der Bundesnetzagentur (Mitteilung
 *     148/2021) — die Blöcke `0171 39200 00–99` und `0176 040690 00–99`,
 *     dieselben wie in der Demo-Familie (früher `Doku/Designer`, 6247 gelöscht), ohne deren zwei.
 *   * E-Mail unter `example.com` (RFC 2606).
 *   * AL-IDs aus dem Vorrat (`AL_ID_VORRAT_DEMO` in
 *     `signaling-server/al-id-reserved-vorrat.js`): was im Bild steht, bekommt
 *     nie ein echter Mensch.
 *   * Keine Anschrift — es gibt dafür keine reservierten.
 *
 * Geprüft hat das alles ein Smoke: eindeutige Kennungen, Nummern im Block,
 * AL-ID im Vorrat, Verwalter erwachsen und in derselben Familie, jeder Mensch in
 * mindestens einem Kreis. Der Schnitt 2870a69d hat ihn gelöscht; seither hält
 * diese Zusagen kein Lauf mehr, nur die Absicht. Wer hier Daten ändert, prüft
 * die Nummern und AL-IDs von Hand gegen die Blöcke oben.
 *
 * ── DIE PERSPEKTIVE ────────────────────────────────────────────────────────
 *
 * Wie bei den Mustermanns eine Ableitung, keine Fassung je Mensch: ein Eintrag
 * nennt, WER beteiligt ist (`mit`, der Anleger eingeschlossen), und steht nur
 * bei diesen. Meine Kontakte sind, mit wem ich einen Kreis teile, dazu ein paar
 * Freundschaften (`FREUNDE`). Ein Kind steht nur in seiner Familie — und sieht
 * bei FSK 0/6 ohnehin nur Verwalter und Geschwister (`child-lock.ts`).
 */
import type { DemoPerson } from "./demo-menschen";
import { isPlaygroundHost } from "@/app/lib/playground-host";

/** Gibt es diese Welt hier? Nur auf dev und am eigenen Dev-Server. */
export function stadtFreigegeben(
  ort: { hostname: string; protocol: string } = typeof location !== "undefined"
    ? location
    : { hostname: "", protocol: "" },
): boolean {
  if (isPlaygroundHost(ort.hostname)) return true;
  return ort.protocol === "http:" && (ort.hostname === "127.0.0.1" || ort.hostname === "localhost");
}

// ── Die Menschen ───────────────────────────────────────────────────────────

const handy = (name: string, lastSeenDaysAgo = 0) =>
  ({ name, kind: "android", shell: "app", isMain: true, lastSeenDaysAgo }) as const;
const zweit = (name: string, lastSeenDaysAgo: number) =>
  ({ name, kind: "android", shell: "app", isMain: false, lastSeenDaysAgo }) as const;

/** Ein erwachsener Mensch — die Felder, die bei allen Erwachsenen gleich sind. */
function erwachsen(
  id: string,
  firstName: string,
  lastName: string,
  birthday: string,
  alId: string,
  mobile: string,
  geraete: DemoPerson["geraete"],
  email: string | null = `${id}.${lastName.toLowerCase().replace(/[^a-z]/g, "")}@example.com`,
): DemoPerson {
  return {
    id, firstName, lastName, birthday, alId, mobile, landline: null, email,
    fskLevel: 18, verwalter: [], geraete, taschengeld: null, belohnung: null,
  };
}

/**
 * Die Stufe aus dem Geburtsdatum — 0, 6, 12, 14, 16, 18, 21 (5022), jeweils die Mindeststufe
 * (`fsk-catalog.ts`). Gerechnet am Tag des Ladens aus dem Geburtsdatum,
 * das `geboren` am selben Tag rechnet — die Stufe bleibt also dieselbe.
 */
export function stufeAus(birthday: string, heute: Date = new Date()): number {
  const [j, m, t] = birthday.split("-").map(Number);
  let alter = heute.getFullYear() - j;
  if (heute.getMonth() + 1 < m || (heute.getMonth() + 1 === m && heute.getDate() < t)) alter--;
  return alter >= 21 ? 21 : alter >= 18 ? 18 : alter >= 16 ? 16 : alter >= 14 ? 14 : alter >= 12 ? 12 : alter >= 6 ? 6 : 0;
}

/**
 * Ein Geburtsdatum, an dem der Mensch HEUTE `alter` Jahre alt ist — Tag und
 * Monat fest, das Jahr gerechnet.
 *
 * Feste Jahre ließen die Welt altern, wie feste Termine die Mustermann-Demo
 * altern ließen (Kopf von `demo-kreis.ts`, Zeit): Defne wäre im März 2028
 * achtzehn und trüge noch Verwalter, ein Kind rutschte über die Grenze, an der
 * etwas umschlägt. So bleibt Paul 14 und Ella 9, wann immer die Demo lädt.
 */
export function geboren(alter: number, monatTag: string, heute: Date = new Date()): string {
  const [m, t] = monatTag.split("-").map(Number);
  const schonGewesen = heute.getMonth() + 1 > m || (heute.getMonth() + 1 === m && heute.getDate() >= t);
  return `${heute.getFullYear() - alter - (schonGewesen ? 0 : 1)}-${monatTag}`;
}

/** Ein Kind — verwaltet von `verwalter`, Stufe aus dem Geburtsdatum. */
function kind(
  id: string,
  firstName: string,
  lastName: string,
  birthday: string,
  alId: string,
  verwalter: string[],
  mobile: string | null,
  geraet: DemoPerson["geraete"][number],
  taschengeld: DemoPerson["taschengeld"],
  belohnung: number | null,
): DemoPerson {
  return {
    id, firstName, lastName, birthday, alId, mobile, landline: null, email: null,
    fskLevel: stufeAus(birthday), verwalter, geraete: [geraet], taschengeld, belohnung,
  };
}

export const STADT_MENSCHEN: DemoPerson[] = [
  // Familie Brandt
  erwachsen("jonas", "Jonas", "Brandt", geboren(41, "04-17"), "AL-12XM7", "0171 3920011",
    [handy("Jonas' Handy"), zweit("Jonas' Tablet", 2)]),
  erwachsen("leonie", "Leonie", "Brandt", geboren(39, "09-03"), "AL-185PX", "0171 3920012",
    [handy("Leonies Handy")]),
  kind("paul", "Paul", "Brandt", geboren(14, "02-11"), "AL-1Q8R1", ["jonas", "leonie"], "0171 3920013",
    handy("Pauls Handy"), { wochenCent: 1000, gutschriften: 5, ausgabeCent: 1250 }, 9),
  kind("ella", "Ella", "Brandt", geboren(9, "07-29"), "AL-15X1C", ["jonas", "leonie"], null,
    handy("Ellas Tablet"), { wochenCent: 300, gutschriften: 4, ausgabeCent: 150 }, 11),
  // Familie Yılmaz
  erwachsen("elif", "Elif", "Yılmaz", geboren(36, "01-23"), "AL-1B70G", "0171 3920021",
    [handy("Elifs Handy")], "elif.yilmaz@example.com"),
  erwachsen("kerem", "Kerem", "Yılmaz", geboren(38, "05-30"), "AL-119K6", "0171 3920022",
    [handy("Kerems Handy"), zweit("Kerems Tablet", 5)], "kerem.yilmaz@example.com"),
  kind("defne", "Defne", "Yılmaz", geboren(16, "03-14"), "AL-107VF", ["elif", "kerem"], "0171 3920023",
    handy("Defnes Handy"), null, null),
  // WG Lindenstraße
  erwachsen("marie", "Marie", "Schubert", geboren(24, "08-08"), "AL-1C272", "0171 3920031", [handy("Maries Handy")]),
  erwachsen("ben", "Ben", "Hartmann", geboren(25, "11-19"), "AL-1QV09", "0171 3920032", [handy("Bens Handy", 1)]),
  erwachsen("sofia", "Sofia", "Russo", geboren(23, "02-02"), "AL-122ZA", "0171 3920033", [handy("Sofias Handy")]),
  // Lauftreff, Projekt, Spieleabend
  erwachsen("hannah", "Hannah", "Krüger", geboren(31, "06-06"), "AL-17743", "0171 3920041",
    [handy("Hannahs Handy")], "hannah.krueger@example.com"),
  erwachsen("felix", "Felix", "Neumann", geboren(44, "10-10"), "AL-18CZ6", "0171 3920043", [handy("Felix' Handy", 1)]),
  erwachsen("anja", "Anja", "Vogel", geboren(51, "12-01"), "AL-1N5B9", "0171 3920044", [handy("Anjas Handy")]),
  erwachsen("lukas", "Lukas", "Becker", geboren(29, "03-27"), "AL-1YH59", "0171 3920045",
    [handy("Lukas' Handy"), zweit("Lukas' Tablet", 3)]),
  // Familie Lorenz
  erwachsen("gisela", "Gisela", "Lorenz", geboren(71, "05-05"), "AL-12BE2", "0176 04069021", [handy("Giselas Handy", 1)]),
  erwachsen("werner", "Werner", "Lorenz", geboren(74, "01-15"), "AL-1A3D1", "0176 04069022", [handy("Werners Handy", 2)]),
  erwachsen("sabrina", "Sabrina", "Kaiser", geboren(44, "06-24"), "AL-141CM", "0176 04069023", [handy("Sabrinas Handy")]),
  kind("finn", "Finn", "Kaiser", geboren(11, "09-12"), "AL-1NZ87", ["sabrina"], null,
    handy("Finns Tablet"), { wochenCent: 200, gutschriften: 6, ausgabeCent: 300 }, 7),
  // Chor, Kleingärten, Hausgemeinschaft
  erwachsen("petra", "Petra", "Schulz", geboren(58, "07-21"), "AL-105KH", "0176 04069031", [handy("Petras Handy")]),
  erwachsen("ingrid", "Ingrid", "Albers", geboren(66, "09-30"), "AL-1ZP04", "0176 04069032", [handy("Ingrids Handy", 1)]),
  erwachsen("karlheinz", "Karl-Heinz", "Otto", geboren(69, "04-04"), "AL-12D2T", "0176 04069033",
    [handy("Karl-Heinz' Handy", 3)], "karlheinz.otto@example.com"),
  erwachsen("mehmet", "Mehmet", "Arslan", geboren(54, "11-03"), "AL-10HE7", "0176 04069034", [handy("Mehmets Handy")]),
  erwachsen("ursula", "Ursula", "Franke", geboren(63, "03-08"), "AL-1ZN13", "0176 04069035", [handy("Ursulas Handy")]),
  // Elternrat
  erwachsen("nina", "Nina", "Weber", geboren(34, "12-12"), "AL-1E2P5", "0176 04069041", [handy("Ninas Handy")]),
  erwachsen("sven", "Sven", "Weber", geboren(37, "02-25"), "AL-13SM9", "0176 04069042", [handy("Svens Handy", 1)]),
  erwachsen("julia", "Julia", "Koch", geboren(33, "08-17"), "AL-11XJ7", "0176 04069043", [handy("Julias Handy")]),
  erwachsen("amir", "Amir", "Haddad", geboren(40, "06-18"), "AL-19S1R", "0176 04069044", [handy("Amirs Handy")]),
  // Kollegen, Spieleabend
  erwachsen("tim", "Tim", "Richter", geboren(34, "05-14"), "AL-1S821", "0176 04069051", [handy("Tims Handy")]),
  erwachsen("sarah", "Sarah", "Wagner", geboren(29, "10-22"), "AL-102JK", "0176 04069052", [handy("Sarahs Handy")]),
  erwachsen("jan", "Jan", "Meier", geboren(42, "01-09"), "AL-13R7M", "0176 04069053",
    [handy("Jans Handy"), zweit("Jans Tablet", 6)]),
  erwachsen("laura", "Laura", "Fischer", geboren(27, "04-28"), "AL-1948R", "0176 04069054", [handy("Lauras Handy")]),
  erwachsen("noah", "Noah", "Schmitt", geboren(25, "07-07"), "AL-1AE85", "0176 04069055", [handy("Noahs Handy", 1)]),
];

// ── Die Kreise ─────────────────────────────────────────────────────────────

export interface StadtKreis {
  id: string;
  name: string;
  /** Wer ihn gegründet hat — Besitzer der Gruppe, Anleger ihrer Einträge. */
  gruender: string;
  /** Alle Mitglieder, der Gründer eingeschlossen. */
  mitglieder: string[];
  /** Die eingeschalteten Bereiche (`GROUP_AREA_KEYS` in `group-areas.ts`). */
  bereiche: string[];
}

export const STADT_KREISE: StadtKreis[] = [
  { id: "brandt", name: "Familie Brandt", gruender: "jonas",
    mitglieder: ["jonas", "leonie", "paul", "ella"], bereiche: ["events", "tasks", "lists", "moments", "pinboard"] },
  { id: "yilmaz", name: "Familie Yılmaz", gruender: "elif",
    mitglieder: ["elif", "kerem", "defne"], bereiche: ["events", "tasks", "lists"] },
  { id: "wg", name: "WG Lindenstraße", gruender: "marie",
    mitglieder: ["marie", "ben", "sofia"], bereiche: ["tasks", "lists", "pinboard", "costs"] },
  { id: "lauf", name: "Lauftreff Stadtpark", gruender: "hannah",
    mitglieder: ["hannah", "jonas", "elif", "ben", "felix", "anja", "lukas"], bereiche: ["events", "polls"] },
  { id: "chor", name: "Chor Montagsklang", gruender: "anja",
    mitglieder: ["anja", "gisela", "werner", "petra", "ingrid", "karlheinz", "leonie"], bereiche: ["events", "pinboard", "bring"] },
  { id: "elternrat", name: "Elternrat Grundschule am Park", gruender: "nina",
    mitglieder: ["nina", "leonie", "sven", "julia", "amir"], bereiche: ["events", "tasks", "polls", "bring"] },
  { id: "garten", name: "Kleingärten Am Mühlbach", gruender: "werner",
    mitglieder: ["werner", "petra", "karlheinz", "felix", "mehmet", "ursula"], bereiche: ["events", "tasks", "bring", "costs"] },
  { id: "projekt", name: "Projekt Lichtblick", gruender: "jan",
    mitglieder: ["jan", "hannah", "lukas", "tim", "sarah"], bereiche: ["events", "tasks", "lists", "polls"] },
  { id: "spiele", name: "Spieleabend", gruender: "laura",
    mitglieder: ["laura", "marie", "sofia", "lukas", "tim", "noah"], bereiche: ["events", "polls", "bring", "costs"] },
  { id: "lorenz", name: "Familie Lorenz", gruender: "gisela",
    mitglieder: ["gisela", "werner", "sabrina", "finn"], bereiche: ["events", "moments", "pinboard"] },
  { id: "haus", name: "Hausgemeinschaft Nr. 14", gruender: "ursula",
    mitglieder: ["ursula", "mehmet", "ingrid", "amir", "julia", "kerem", "elif"], bereiche: ["pinboard", "polls", "bring"] },
];

/** Freundschaften über die Kreise hinaus — ein Paar heißt: beide kennen sich. */
export const FREUNDE: [string, string][] = [
  ["sarah", "laura"],
  ["jan", "felix"],
  ["nina", "sven"],
  ["sabrina", "leonie"],
  ["noah", "ben"],
  ["anja", "ursula"],
];

const kreis = (id: string): StadtKreis => {
  const k = STADT_KREISE.find((x) => x.id === id);
  if (!k) throw new Error(`demo_stadt_kreis:${id}`);
  return k;
};
/** Alle Mitglieder eines Kreises — für Einträge, die den ganzen Kreis angehen. */
const alle = (id: string): string[] => kreis(id).mitglieder;

// ── Die Einträge ───────────────────────────────────────────────────────────
//
// Zeiten relativ, nie als Datum: `wochentag` (0 = So … 6 = Sa) ist der nächste
// solche Tag ab heute, `inWochen` schiebt ihn weiter. Eine Serie beginnt
// `seitWochen` vor dem letzten solchen Tag und hat kein Ende — wie der
// Pizza-Abend der Mustermanns.

export interface StadtTermin {
  titel: string;
  von: string;
  /** Wer beteiligt ist, `von` eingeschlossen. */
  mit: string[];
  wochentag: number;
  inWochen?: number;
  zeit: string;
  /** 15min/30min/1h/2h/allday — oder Minuten, dann als eigene Dauer. */
  dauer: "15min" | "30min" | "1h" | "2h" | "allday" | number;
  farbe: "blue" | "purple" | "pink" | "green" | "orange" | "teal";
  /** Wöchentliche Serie: alle `serie` Wochen, seit `seitWochen` Wochen. */
  serie?: { alle: number; seitWochen: number };
  notiz?: string;
}

export const STADT_TERMINE: StadtTermin[] = [
  // Familie Brandt
  { titel: "Ella Turnen", von: "leonie", mit: ["leonie", "ella"], wochentag: 2, zeit: "16:00", dauer: "1h",
    farbe: "purple", serie: { alle: 1, seitWochen: 10 } },
  { titel: "Fußballtraining Paul", von: "jonas", mit: ["jonas", "leonie", "paul"], wochentag: 4, zeit: "17:30",
    dauer: 90, farbe: "green", serie: { alle: 1, seitWochen: 12 } },
  { titel: "Familienkino", von: "jonas", mit: alle("brandt"), wochentag: 5, zeit: "19:30", dauer: "2h",
    farbe: "orange", serie: { alle: 1, seitWochen: 6 } },
  { titel: "Zahnarzt Ella", von: "leonie", mit: ["leonie", "ella"], wochentag: 3, inWochen: 1, zeit: "08:30",
    dauer: "1h", farbe: "pink" },
  { titel: "Grillen bei Brandts", von: "jonas", mit: [...alle("brandt"), "sabrina", "finn"], wochentag: 6,
    inWochen: 1, zeit: "17:00", dauer: 240, farbe: "orange", notiz: "Finn bringt sein Fußballtor mit" },
  // Familie Yılmaz
  { titel: "Fahrstunde Defne", von: "kerem", mit: ["kerem", "defne"], wochentag: 3, zeit: "16:00", dauer: 90,
    farbe: "teal" },
  { titel: "Besuch bei Anneanne", von: "elif", mit: alle("yilmaz"), wochentag: 0, zeit: "12:00", dauer: "allday",
    farbe: "pink" },
  { titel: "Elterngespräch Schule", von: "elif", mit: ["elif", "kerem"], wochentag: 2, inWochen: 1, zeit: "18:00",
    dauer: "30min", farbe: "blue" },
  // Lauftreff
  { titel: "Lauftreff", von: "hannah", mit: alle("lauf"), wochentag: 2, zeit: "18:30", dauer: "1h", farbe: "green",
    serie: { alle: 1, seitWochen: 20 } },
  { titel: "Lange Runde am Fluss", von: "felix", mit: ["felix", "anja", "lukas", "hannah"], wochentag: 6,
    zeit: "09:00", dauer: "2h", farbe: "green" },
  { titel: "Stadtlauf 10 km", von: "hannah", mit: ["hannah", "jonas", "ben", "lukas"], wochentag: 0, inWochen: 3,
    zeit: "09:30", dauer: "allday", farbe: "teal", notiz: "Startnummern holt Hannah am Samstag" },
  // Chor
  { titel: "Chorprobe", von: "anja", mit: alle("chor"), wochentag: 1, zeit: "19:00", dauer: "2h", farbe: "purple",
    serie: { alle: 1, seitWochen: 30 } },
  { titel: "Konzert in der Stadtkirche", von: "anja", mit: alle("chor"), wochentag: 6, inWochen: 4, zeit: "17:00",
    dauer: "2h", farbe: "purple", notiz: "Einsingen 16 Uhr" },
  // Elternrat
  { titel: "Sitzung Elternrat", von: "nina", mit: alle("elternrat"), wochentag: 4, inWochen: 1, zeit: "19:30",
    dauer: "2h", farbe: "blue" },
  { titel: "Laternenfest", von: "nina", mit: alle("elternrat"), wochentag: 5, inWochen: 2, zeit: "17:00",
    dauer: 150, farbe: "orange" },
  // Kleingärten
  { titel: "Arbeitseinsatz", von: "werner", mit: alle("garten"), wochentag: 6, inWochen: 1, zeit: "10:00",
    dauer: 180, farbe: "green", notiz: "Hecke am Eingang, Laub, Wasser abstellen" },
  { titel: "Herbstfest im Garten", von: "werner", mit: alle("garten"), wochentag: 0, inWochen: 2, zeit: "14:00",
    dauer: 240, farbe: "orange" },
  // Projekt Lichtblick
  { titel: "Wochenstart", von: "jan", mit: alle("projekt"), wochentag: 1, zeit: "09:30", dauer: "30min",
    farbe: "blue", serie: { alle: 1, seitWochen: 8 } },
  { titel: "Kundentermin", von: "jan", mit: ["jan", "hannah", "sarah"], wochentag: 3, inWochen: 1, zeit: "10:00",
    dauer: "2h", farbe: "blue" },
  { titel: "Team-Mittagessen", von: "tim", mit: alle("projekt"), wochentag: 5, zeit: "12:30", dauer: "1h",
    farbe: "orange" },
  // Spieleabend
  { titel: "Spieleabend", von: "laura", mit: alle("spiele"), wochentag: 5, zeit: "19:30", dauer: 180,
    farbe: "teal", serie: { alle: 2, seitWochen: 16 } },
  // Familie Lorenz
  { titel: "Kaffee bei Oma und Opa", von: "gisela", mit: alle("lorenz"), wochentag: 0, zeit: "15:00", dauer: "2h",
    farbe: "pink", serie: { alle: 1, seitWochen: 26 } },
  { titel: "Arzttermin Werner", von: "sabrina", mit: ["sabrina", "werner"], wochentag: 2, inWochen: 1,
    zeit: "10:15", dauer: "1h", farbe: "blue", notiz: "Sabrina fährt" },
  // Nur für sich
  { titel: "Yoga", von: "anja", mit: ["anja"], wochentag: 3, zeit: "18:00", dauer: 75, farbe: "purple",
    serie: { alle: 1, seitWochen: 15 } },
  { titel: "Physiotherapie", von: "werner", mit: ["werner"], wochentag: 4, zeit: "11:00", dauer: "30min",
    farbe: "blue" },
  { titel: "Friseur", von: "gisela", mit: ["gisela"], wochentag: 3, zeit: "09:00", dauer: "1h", farbe: "pink" },
  { titel: "Klausur Statistik", von: "sofia", mit: ["sofia"], wochentag: 4, inWochen: 1, zeit: "10:00",
    dauer: "2h", farbe: "orange" },
  { titel: "Vorstellungsgespräch", von: "noah", mit: ["noah"], wochentag: 2, zeit: "14:00", dauer: "1h",
    farbe: "teal" },
  { titel: "Kino mit Sarah", von: "laura", mit: ["laura", "sarah"], wochentag: 4, zeit: "20:15", dauer: "2h",
    farbe: "pink" },
];

export interface StadtAufgabe {
  titel: string;
  von: string;
  /** Wer beteiligt ist, `von` eingeschlossen — nur `von` = eigene Aufgabe. */
  mit: string[];
  erledigt?: boolean;
  vorTagen: number;
  notiz?: string;
  /**
   * 4699al (card 0.1.119): the group it was made in — a group task carries
   * its group and its maker, so a member sees tasks of others in the group
   * (P138, P145) beside his own. A device only holds a task it is in
   * (`mit`): Leonie's Brandt tasks name Jonas so `?demo=jonas` shows them (4960d).
   */
  kreis?: string;
}

export const STADT_AUFGABEN: StadtAufgabe[] = [
  { titel: "Zimmer aufräumen", von: "leonie", mit: ["leonie", "jonas", "paul"], vorTagen: 3, kreis: "brandt" },
  { titel: "Hausaufgaben Mathe", von: "jonas", mit: ["jonas", "paul"], erledigt: true, vorTagen: 1, kreis: "brandt" },
  { titel: "Turnbeutel packen", von: "leonie", mit: ["leonie", "jonas", "ella"], vorTagen: 1, kreis: "brandt" },
  { titel: "Müll rausbringen", von: "jonas", mit: ["jonas", "paul"], vorTagen: 2, kreis: "brandt" },
  { titel: "Fahrradhelm suchen", von: "leonie", mit: ["leonie", "jonas", "ella"], erledigt: true, vorTagen: 2, kreis: "brandt" },
  { titel: "Kuchenrezept an Sabrina schicken", von: "leonie", mit: ["leonie", "sabrina"], vorTagen: 5 },
  { titel: "Theorieprüfung anmelden", von: "kerem", mit: ["kerem", "defne"], erledigt: true, vorTagen: 9 },
  { titel: "Fahrrad zur Werkstatt", von: "elif", mit: ["elif", "kerem"], vorTagen: 4 },
  { titel: "Bad putzen", von: "marie", mit: ["marie", "ben"], vorTagen: 2 },
  { titel: "Altglas wegbringen", von: "marie", mit: ["marie", "sofia"], erledigt: true, vorTagen: 3 },
  { titel: "Strom ablesen", von: "ben", mit: ["ben", "marie", "sofia"], vorTagen: 6 },
  { titel: "Flyer fürs Laternenfest drucken", von: "nina", mit: ["nina", "julia"], vorTagen: 4 },
  { titel: "Spendenliste prüfen", von: "nina", mit: ["nina", "amir"], erledigt: true, vorTagen: 8 },
  { titel: "Wasser abstellen vor dem Frost", von: "werner", mit: ["werner", "karlheinz"], vorTagen: 10 },
  { titel: "Laub am Eingang", von: "werner", mit: ["werner", "mehmet", "ursula"], vorTagen: 2 },
  { titel: "Präsentation fertig machen", von: "jan", mit: ["jan", "hannah"], vorTagen: 3 },
  { titel: "Angebot an den Kunden schicken", von: "jan", mit: ["jan", "sarah"], erledigt: true, vorTagen: 6 },
  { titel: "Testplan schreiben", von: "jan", mit: ["jan", "tim"], vorTagen: 2 },
  { titel: "Entwurf abstimmen", von: "sarah", mit: ["sarah", "lukas"], vorTagen: 1 },
  { titel: "Steuererklärung", von: "felix", mit: ["felix"], vorTagen: 20 },
  { titel: "Geschenk für Laura", von: "sarah", mit: ["sarah"], vorTagen: 4 },
  { titel: "Bewerbung abschicken", von: "noah", mit: ["noah"], erledigt: true, vorTagen: 7 },
  { titel: "Noten kopieren", von: "anja", mit: ["anja", "petra"], vorTagen: 5 },
];

export interface StadtListe {
  titel: string;
  von: string;
  mit: string[];
  eintraege: { titel: string; erledigt?: boolean; notiz?: string }[];
}

export const STADT_LISTEN: StadtListe[] = [
  { titel: "Einkaufen", von: "leonie", mit: alle("brandt"), eintraege: [
    { titel: "Haferflocken" }, { titel: "Bananen" }, { titel: "Brot" },
    { titel: "Milch", erledigt: true }, { titel: "Kakao", notiz: "Ella wünscht sich den mit Vanille" },
  ] },
  { titel: "Einkauf WG", von: "marie", mit: alle("wg"), eintraege: [
    { titel: "Hafermilch" }, { titel: "Spülmittel" }, { titel: "Kaffee", erledigt: true },
    { titel: "Toilettenpapier" }, { titel: "Tomaten" },
  ] },
  { titel: "Wochenende Ostsee", von: "elif", mit: alle("yilmaz"), eintraege: [
    { titel: "Badesachen" }, { titel: "Ladekabel", notiz: "zwei Stück" }, { titel: "Snacks für die Fahrt" },
  ] },
  { titel: "Offene Punkte", von: "jan", mit: alle("projekt"), eintraege: [
    { titel: "Zugänge für Sarah" }, { titel: "Termin Abnahme festlegen" },
    { titel: "Rechnung März", erledigt: true },
  ] },
];

export interface StadtPin {
  kreis: string;
  von: string;
  text: string;
  link?: string;
}

export const STADT_PINNWAND: StadtPin[] = [
  { kreis: "brandt", von: "leonie", text: "Notfallnummern — Kinderarzt, Oma und Opa" },
  { kreis: "brandt", von: "jonas", text: "Ferienplan Grundschule", link: "https://example.com/ferien" },
  { kreis: "wg", von: "marie", text: "Putzplan hängt am Kühlschrank" },
  { kreis: "wg", von: "sofia", text: "Paket für Ben liegt bei der Nachbarin unten" },
  { kreis: "chor", von: "anja", text: "Noten fürs Konzert liegen im Schrank im Gemeindehaus" },
  { kreis: "chor", von: "petra", text: "Probenplan bis Dezember", link: "https://example.com/probenplan" },
  { kreis: "lorenz", von: "gisela", text: "Weihnachten dieses Jahr bei uns" },
  { kreis: "haus", von: "ursula", text: "Das Hoftor schließt wieder nicht richtig" },
  { kreis: "haus", von: "mehmet", text: "Treppenhaus: Plan hängt im Flur" },
];

export interface StadtUmfrage {
  kreis: string;
  von: string;
  frage: string;
  optionen: string[];
  /** Wer wofür gestimmt hat — Index in `optionen`. Wer fehlt, hat nicht gestimmt. */
  stimmen: Record<string, number>;
}

export const STADT_UMFRAGEN: StadtUmfrage[] = [
  { kreis: "lauf", von: "hannah", frage: "Treffpunkt im Winter?", optionen: ["Parkplatz Nord", "Brunnen am Eingang", "Bleibt wie es ist"],
    stimmen: { hannah: 1, jonas: 1, elif: 0, ben: 2, felix: 1, anja: 0 } },
  { kreis: "elternrat", von: "nina", frage: "Wann machen wir den Flohmarkt?", optionen: ["Erster Samstag im Mai", "Letzter Samstag im April"],
    stimmen: { nina: 0, leonie: 0, sven: 1, julia: 0 } },
  { kreis: "projekt", von: "tim", frage: "Teamevent im November?", optionen: ["Bowling", "Escape Room", "Kochkurs"],
    stimmen: { tim: 1, jan: 2, hannah: 1, lukas: 1, sarah: 2 } },
  { kreis: "spiele", von: "laura", frage: "Was spielen wir als Nächstes?", optionen: ["Kartenspiel", "Quiz-Abend", "Etwas Neues"],
    stimmen: { laura: 2, marie: 1, sofia: 2, noah: 0, tim: 2 } },
  { kreis: "haus", von: "ursula", frage: "Hoffest im Frühjahr?", optionen: ["Ja, gerne", "Lieber im Sommer", "Mir egal"],
    stimmen: { ursula: 0, mehmet: 0, ingrid: 0, amir: 1, julia: 0, elif: 2 } },
];

export interface StadtMitbringliste {
  kreis: string;
  von: string;
  titel: string;
  /** `wer` = wer es beansprucht hat; ohne = noch offen. */
  eintraege: { was: string; wer?: string }[];
}

export const STADT_MITBRINGEN: StadtMitbringliste[] = [
  { kreis: "chor", von: "anja", titel: "Wer bringt was — Probentag", eintraege: [
    { was: "Kaffee", wer: "gisela" }, { was: "Kuchen", wer: "petra" }, { was: "Notenständer", wer: "karlheinz" },
    { was: "Wasser" },
  ] },
  { kreis: "elternrat", von: "nina", titel: "Laternenfest", eintraege: [
    { was: "Punsch", wer: "julia" }, { was: "Waffeleisen", wer: "amir" }, { was: "Becher" }, { was: "Laternenstäbe" },
  ] },
  { kreis: "garten", von: "werner", titel: "Herbstfest", eintraege: [
    { was: "Grill", wer: "felix" }, { was: "Salate", wer: "ursula" }, { was: "Getränke", wer: "mehmet" },
    { was: "Kuchen" },
  ] },
  { kreis: "spiele", von: "laura", titel: "Snacks", eintraege: [
    { was: "Chips", wer: "noah" }, { was: "Getränke", wer: "laura" }, { was: "Obst" },
  ] },
  { kreis: "haus", von: "ursula", titel: "Hoffest", eintraege: [
    { was: "Bierbänke", wer: "mehmet" }, { was: "Kuchen", wer: "ingrid" }, { was: "Musikbox" },
  ] },
];

export interface StadtAusgabe {
  kreis: string;
  notiz: string;
  /** In Cent, ganzzahlig — und durch die Zahl der Mitglieder teilbar, damit kein Restcent bleibt. */
  cent: number;
  zahler: string;
  vorTagen: number;
}

export const STADT_AUSGABEN: StadtAusgabe[] = [
  { kreis: "wg", notiz: "Wocheneinkauf", cent: 6420, zahler: "marie", vorTagen: 3 },
  { kreis: "wg", notiz: "Internet", cent: 3990, zahler: "ben", vorTagen: 12 },
  { kreis: "wg", notiz: "Putzmittel", cent: 1260, zahler: "sofia", vorTagen: 6 },
  { kreis: "garten", notiz: "Rasenmäher", cent: 24000, zahler: "werner", vorTagen: 20 },
  { kreis: "garten", notiz: "Saatgut", cent: 4800, zahler: "petra", vorTagen: 9 },
  { kreis: "spiele", notiz: "Pizza", cent: 7200, zahler: "lukas", vorTagen: 14 },
];

// ── The house (5527ce) ─────────────────────────────────────────────────────
//
// One invented house of this world, „TSV Lindenau“ (designer order 5527ce,
// Aras Q1820): founder Felix, admin Hannah, every adult of the table a member,
// no child (the house keeps its start level, no child-protection path). The
// ?demo=1 visitor (Max Mustermann) joins as a plain member, on dev only
// (5527cr). Times are minutes before the start, like the circles' entries.

export interface StadtHausNachricht { von: string; text: string; vorMinuten: number }
export interface StadtHausKanal {
  name: string;
  /** The global channel of the house (founder/admin write, everyone reads). */
  global?: boolean;
  /** Read and write only for founder and admin. */
  vorstand?: boolean;
  nachrichten: StadtHausNachricht[];
}
export interface StadtHausRaum { name: string; mitglieder: string[]; vorstand?: boolean }
export interface StadtHausBeitrag {
  von: string; titel: string; text: string; art: "announcement" | "news";
  angeheftet?: boolean; inTagen?: number; vorTagen: number; gefaellt: string[];
}
export interface StadtHausTermin {
  titel: string; wochentag: number; zeit: string; dauer: "1h" | "2h" | "custom"; minuten?: number; ort: string;
  woechentlich?: boolean; inWochen?: number;
}
export interface StadtHausAufgabe { titel: string; von: string; fuer: string[] }
export interface StadtHausWunsch {
  von: string; text: string; vorTagen: number;
  stimmen: Record<string, "ja" | "egal" | "nein">;
  antwort?: { von: string; status: "angenommen" | "geplant"; text: string };
}

export const STADT_HAUS = {
  name: "TSV Lindenau",
  beschreibung: "Fußball, Laufen und Turnen im Stadtteil",
  gruender: "felix",
  admins: ["hannah"],
  kanaele: [
    { name: "Global", global: true, nachrichten: [
      { von: "felix", text: "Willkommen im TSV Lindenau! Hier stehen alle Neuigkeiten aus dem Verein.", vorMinuten: 6 * 24 * 60 },
      { von: "hannah", text: "Training ab nächster Woche wieder Dienstag und Donnerstag um 18 Uhr auf dem Kunstrasen.", vorMinuten: 4 * 24 * 60 },
      { von: "felix", text: "Im Vereinsheim liegt eine blaue Trainingsjacke, Größe M. Wem gehört sie?", vorMinuten: 2 * 24 * 60 },
      { von: "hannah", text: "Das Sommerfest ist am Samstag in vier Wochen. Wer hilft beim Aufbau?", vorMinuten: 26 * 60 },
      { von: "felix", text: "Die Helferliste hängt ab morgen im Vereinsheim, Eintragen geht auch hier in den Aufgaben.", vorMinuten: 20 * 60 },
      { von: "hannah", text: "Danke an alle, die am Samstag den Platz abgezogen haben!", vorMinuten: 90 },
    ] },
    { name: "Laufgruppe", nachrichten: [
      { von: "hannah", text: "Sonntag 9 Uhr am Parkeingang, 10 km ruhiges Tempo.", vorMinuten: 3 * 24 * 60 },
      { von: "lukas", text: "Bin dabei, ich bringe Wasser mit.", vorMinuten: 3 * 24 * 60 - 45 },
      { von: "anja", text: "Ich laufe die kurze Runde mit, 5 km.", vorMinuten: 2 * 24 * 60 },
      { von: "hannah", text: "Super, dann teilen wir uns an der Brücke.", vorMinuten: 2 * 24 * 60 - 30 },
    ] },
    { name: "Vorstand", vorstand: true, nachrichten: [
      { von: "felix", text: "Einladung zur Jahreshauptversammlung geht nächste Woche raus.", vorMinuten: 5 * 24 * 60 },
      { von: "hannah", text: "Kassenbericht ist fertig, ich schicke ihn vorher rum.", vorMinuten: 4 * 24 * 60 },
    ] },
  ] as StadtHausKanal[],
  raeume: [
    { name: "Fußball", mitglieder: ["felix", "jonas", "kerem", "ben", "tim", "mehmet"] },
    { name: "Laufen", mitglieder: ["hannah", "lukas", "anja", "elif"] },
    { name: "Vorstand", mitglieder: ["felix", "hannah"], vorstand: true },
  ] as StadtHausRaum[],
  // News: `inTagen` names a date in the text („{datum}“), counted from today.
  beitraege: [
    { von: "felix", titel: "Jahreshauptversammlung", text: "Die Jahreshauptversammlung ist am {datum} um 19 Uhr im Vereinsheim. Die Tagesordnung kommt mit der Einladung.",
      art: "announcement", angeheftet: true, inTagen: 21, vorTagen: 2, gefaellt: ["hannah", "jonas", "elif", "kerem"] },
    { von: "hannah", titel: "Neue Trikots sind da", text: "Die neuen Trikots können ab Dienstag beim Training abgeholt werden.",
      art: "news", vorTagen: 5, gefaellt: ["felix", "ben", "tim", "mehmet", "lukas"] },
    { von: "felix", titel: "Sommerfest – Helfer gesucht", text: "Für das Sommerfest suchen wir Helfer für Aufbau, Grill und Kuchen. Tragt euch in den Aufgaben ein.",
      art: "news", vorTagen: 1, gefaellt: ["hannah", "anja"] },
  ] as StadtHausBeitrag[],
  // Events: a weekday (0 = Sunday), from its next date on weekly, or once in some weeks.
  termine: [
    { titel: "Training", wochentag: 2, zeit: "18:00", dauer: "2h", ort: "Kunstrasen", woechentlich: true },
    { titel: "Training", wochentag: 4, zeit: "18:00", dauer: "2h", ort: "Kunstrasen", woechentlich: true },
    { titel: "Sommerfest", wochentag: 6, zeit: "14:00", dauer: "custom", minuten: 360, ort: "Vereinsgelände", inWochen: 4 },
  ] as StadtHausTermin[],
  aufgaben: [
    { titel: "Getränke fürs Sommerfest", von: "felix", fuer: ["jonas"] },
    { titel: "Platz abziehen", von: "hannah", fuer: [] },
  ] as StadtHausAufgabe[],
  // Wishes: votes per person; `antwort` is the house's answer (a verdict by `von`).
  wuensche: [
    { von: "jonas", text: "Flutlicht am Kunstrasen", vorTagen: 12,
      stimmen: { felix: "ja", kerem: "ja", ben: "ja", tim: "ja", mehmet: "egal", anja: "nein" },
      antwort: { von: "hannah", status: "geplant", text: "Wir haben beim Bezirk angefragt. Die Antwort kommt bis zur Jahreshauptversammlung." } },
    { von: "lukas", text: "Lauftreff auch samstags", vorTagen: 6,
      stimmen: { hannah: "ja", anja: "ja", elif: "egal", jonas: "nein" } },
  ] as StadtHausWunsch[],
};

/** The house's members: every adult of the table (no guardian, no child). */
export function hausMitglieder(): string[] {
  return STADT_MENSCHEN.filter((m) => m.verwalter.length === 0).map((m) => m.id);
}

// ── Abfragen ───────────────────────────────────────────────────────────────

export function stadtMensch(id: string): DemoPerson | null {
  return STADT_MENSCHEN.find((m) => m.id === id) ?? null;
}

/**
 * Wen ich kenne: wer mit mir in einem Kreis ist, dazu meine Freundschaften.
 * In der Reihenfolge der Tabelle — die Menschen-Liste sortiert ohnehin selbst.
 */
export function kontakteVon(id: string): DemoPerson[] {
  const ids = new Set<string>();
  for (const k of STADT_KREISE) if (k.mitglieder.includes(id)) k.mitglieder.forEach((m) => ids.add(m));
  for (const [a, b] of FREUNDE) {
    if (a === id) ids.add(b);
    if (b === id) ids.add(a);
  }
  ids.delete(id);
  return STADT_MENSCHEN.filter((m) => ids.has(m.id));
}
