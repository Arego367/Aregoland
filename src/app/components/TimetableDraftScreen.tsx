/**
 * Stundenplan im Kreis — DREI ENTWÜRFE zum Ansehen (Deckblatt 1327).
 *
 * Das hier ist KEIN gebauter Bereich, sondern eine Entscheidungs-Vorlage: Aras
 * sieht sich drei Ansichten desselben Gruppen-Bereichs an und sagt, welche es
 * wird. Erst danach wird der echte Bereich gebaut.
 *
 * Was das für den Code bedeutet:
 *  - **Nur Dummy-Daten.** Nichts wird gelesen, nichts geschrieben, nichts
 *    gesendet. Was der Betrachter hier umstellt, lebt in React-State und ist
 *    beim Schließen weg — kein localStorage, kein P2P, kein Server.
 *  - **Kein Anschluss ans Bereichs-Register (11.17).** Kein `GroupAreaKey`,
 *    kein Aufräum-Pfad. Der Behälter ist ein gelöster Fall; hier geht es allein
 *    um das Innere.
 *  - **Erreichbar nur über `?entwurf=stundenplan`.** Wer den Link nicht hat,
 *    sieht nichts davon — der Entwurf steht in keinem Menü und in keiner Liste.
 *
 * **Warum die Texte hier hart auf Deutsch stehen und nicht in `de.json`:** Sie
 * sind Wegwerf-Wortlaut. Zwei der drei Entwürfe fallen weg, und der dritte wird
 * beim echten Bau neu formuliert; in `de.json` würden sie den Sprachen-Loop mit
 * 26 Übersetzungen von Text belasten, den es dann nicht mehr gibt, und
 * `deadkeys.mjs` fände sofort die Schlüssel der verworfenen Entwürfe. Der
 * Wortlaut, der den Entwurf gewinnt, zieht beim echten Bau nach `de.json` um.
 *
 * Bausteine ausschließlich aus `0 App Modul.md` 0.1 (**P3**): `FullScreenDialog`
 * (0.1.8), `Tabs` (0.1.35), `ChoicePills` (0.1.15), `CollapsibleSection`
 * (0.1.36), `Badge` (0.1.39), `NoticeBox` (0.1.12), `Button` (0.1.7),
 * `TextField` (0.1.37), `AddEntryButton` (0.1.49), `AdaptiveSheet` (0.1.8).
 *
 * **R5:** Das Bild trägt einen echten Namen statt „Foto" (für die Sprachausgabe
 * ist ein Stundenplan-Foto sonst stumm), und die Schluss-Zeiten stehen überall
 * als Text daneben — genau dafür hat der dritte Entwurf seine Zeiten-Zeile.
 */
import { useMemo, useState } from "react";
import { CalendarDays, EyeOff, Image as ImageIcon, Pencil } from "lucide-react";
import { FullScreenDialog, AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Tabs from "@/app/components/Tabs";
import ChoicePills from "@/app/components/ChoicePills";
import CollapsibleSection from "@/app/components/CollapsibleSection";
import Badge from "@/app/components/Badge";
import NoticeBox from "@/app/components/NoticeBox";
import Button from "@/app/components/Button";
import TextField from "@/app/components/TextField";
import AddEntryButton from "@/app/components/AddEntryButton";

// ── Begriffe ────────────────────────────────────────────────────────────────

/** Welcher der drei Entwürfe gerade gezeigt wird. */
type DraftVariant = "day" | "week" | "photo";

/** Woher der Plan kommt. Drei Quellen, EIN Plan — Aras' „ersetzbar". */
type SourceKey = "self" | "photo" | "space";

/** Wechselwoche. Ein Plan ohne Wechselwochen kennt nur „A". */
type WeekKey = "A" | "B";

/** Eine Stunde im Plan. */
interface Lesson {
  from: string;
  to: string;
  subject: string;
  /** Nur bei Quelle „aus Haus": das Haus kennt Raum und Lehrkraft. */
  room?: string;
  teacher?: string;
  /** Nur bei Quelle „aus Haus": Ausfall/Vertretung reisen mit (6.40). */
  status?: "cancelled" | "substitution";
  /** Bei Vertretung: wer statt wem, und welches Fach daraus wird. */
  substituteTeacher?: string;
  substituteSubject?: string;
}

/** Ein Kind mit seinem Plan. */
interface ChildPlan {
  key: string;
  name: string;
  /** Klasse + Schule — steht als Herkunft am Plan. */
  klasse: string;
  schule: string;
  /** Hat der Plan Wechselwochen? Die Hälfte der echten Pläne hat sie. */
  wechselwochen: boolean;
  /** Je Wechselwoche die fünf Wochentage (Index 0 = Montag). */
  weeks: Record<WeekKey, Lesson[][]>;
  /** Was an dem Wochentag mitmuss (Index 0 = Montag). Nur Entwurf 1 zeigt es. */
  mitnehmen: string[][];
  /** Wann das Kind an dem Wochentag Schluss hat — vom Menschen selbst gefüllt. */
  schluss: string[];
  /** Welche Quellen für dieses Kind schon etwas hinterlegt haben. */
  quellen: Record<SourceKey, { seit: string; was: string }>;
  /** Auf welcher Quelle der Plan beim Öffnen steht. */
  startQuelle: SourceKey;
}

const WOCHENTAGE = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag"];
const WOCHENTAGE_KURZ = ["Mo", "Di", "Mi", "Do", "Fr"];

// Die sechs Stunden-Fenster einer Grundschul-/Unterstufen-Woche. Ein Plan füllt
// davon so viele, wie der Tag lang ist.
const SLOTS: { from: string; to: string }[] = [
  { from: "08:00", to: "08:45" },
  { from: "08:45", to: "09:30" },
  { from: "09:50", to: "10:35" },
  { from: "10:35", to: "11:20" },
  { from: "11:40", to: "12:25" },
  { from: "12:30", to: "13:15" },
];

/** Aus einer Fächer-Reihe die Stunden mit ihren Zeiten bauen. */
function tag(...faecher: string[]): Lesson[] {
  return faecher.map((subject, i) => ({ from: SLOTS[i].from, to: SLOTS[i].to, subject }));
}

// ── Dummy-Daten ─────────────────────────────────────────────────────────────
//
// Zwei Kinder, absichtlich verschieden gebaut: Mila hat Wechselwochen und einen
// Plan, den ihre Schule als Haus liefert; Jonas hat weder das eine noch das
// andere. So sieht Aras beide Fälle, ohne umzuschalten.

const RAEUME: Record<string, { room: string; teacher: string }> = {
  Deutsch: { room: "R 12", teacher: "Fr. Berg" },
  Mathe: { room: "R 12", teacher: "Fr. Berg" },
  Sachunterricht: { room: "R 12", teacher: "Hr. Kral" },
  Englisch: { room: "R 07", teacher: "Fr. Osei" },
  Sport: { room: "Turnhalle", teacher: "Hr. Kral" },
  Schwimmen: { room: "Hallenbad", teacher: "Hr. Kral" },
  Musik: { room: "R 03", teacher: "Fr. Lang" },
  Kunst: { room: "R 05", teacher: "Fr. Lang" },
  Religion: { room: "R 09", teacher: "Fr. Osei" },
  Biologie: { room: "R 21", teacher: "Hr. Roth" },
  Physik: { room: "R 24", teacher: "Fr. Neu" },
  Geschichte: { room: "R 18", teacher: "Hr. Bode" },
};

const KINDER: ChildPlan[] = [
  {
    key: "mila",
    name: "Mila",
    klasse: "Klasse 3b",
    schule: "Grundschule Nord",
    wechselwochen: true,
    weeks: {
      A: [
        tag("Deutsch", "Mathe", "Sachunterricht", "Sport", "Musik", "Kunst"),
        tag("Mathe", "Deutsch", "Englisch", "Sachunterricht", "Religion"),
        tag("Deutsch", "Mathe", "Schwimmen", "Schwimmen", "Sachunterricht"),
        tag("Mathe", "Deutsch", "Kunst", "Kunst", "Englisch"),
        tag("Deutsch", "Mathe", "Sachunterricht", "Sport"),
      ],
      B: [
        tag("Deutsch", "Mathe", "Sachunterricht", "Sport", "Musik", "Religion"),
        tag("Mathe", "Deutsch", "Englisch", "Sachunterricht", "Musik"),
        tag("Deutsch", "Mathe", "Sport", "Sport", "Sachunterricht"),
        tag("Mathe", "Deutsch", "Musik", "Kunst", "Englisch"),
        tag("Deutsch", "Mathe", "Englisch", "Sport"),
      ],
    },
    mitnehmen: [
      ["Sportsachen"],
      [],
      ["Schwimmzeug", "Handtuch"],
      ["Malkittel"],
      ["Sportsachen", "Lesebuch"],
    ],
    schluss: ["13:15", "12:25", "12:25", "12:25", "11:20"],
    quellen: {
      space: { seit: "heute früh", was: "Grundschule Nord" },
      photo: { seit: "12. August", was: "Foto vom Elternbrief" },
      self: { seit: "3. August", was: "von dir eingetragen" },
    },
    startQuelle: "space",
  },
  {
    key: "jonas",
    name: "Jonas",
    klasse: "Klasse 6a",
    schule: "Gesamtschule Süd",
    wechselwochen: false,
    weeks: {
      A: [
        tag("Mathe", "Deutsch", "Biologie", "Biologie", "Englisch", "Englisch"),
        tag("Englisch", "Mathe", "Deutsch", "Geschichte", "Sport", "Sport"),
        tag("Deutsch", "Mathe", "Kunst", "Kunst", "Physik"),
        tag("Mathe", "Englisch", "Geschichte", "Biologie", "Deutsch", "Sport"),
        tag("Deutsch", "Englisch", "Mathe", "Musik"),
      ],
      B: [],
    },
    mitnehmen: [[], ["Sportsachen"], [], ["Sportsachen"], ["Instrument"]],
    schluss: ["13:15", "13:15", "12:25", "13:15", "11:20"],
    quellen: {
      photo: { seit: "18. August", was: "Foto vom Aushang" },
      self: { seit: "20. August", was: "von dir eingetragen" },
      space: { seit: "noch nichts", was: "Gesamtschule Süd hat kein Haus" },
    },
    startQuelle: "photo",
  },
];

const QUELLE_KURZ: Record<SourceKey, string> = {
  self: "Selbst",
  photo: "Bild",
  space: "Aus Haus",
};

const QUELLE_LANG: Record<SourceKey, string> = {
  self: "Selbst eingetragen",
  photo: "Bild",
  space: "Aus dem Haus",
};

// ── Das Dummy-Foto ──────────────────────────────────────────────────────────
//
// Ein gezeichnetes Blatt statt eines echten Fotos: es soll wie der abfoto-
// grafierte Zettel aussehen, den Eltern von der Schule bekommen, und darf dabei
// keine Datei mitschleppen. Leicht schief und auf Papierfarbe, damit es sich vom
// gezeichneten Raster des zweiten Entwurfs unterscheidet — sonst sähe „Bild"
// aus wie „selbst eingetragen".
function planFoto(child: ChildPlan, woche: WeekKey): string {
  const gezeigt = child.wechselwochen ? woche : "A";
  const zeilen = SLOTS.map((slot, i) => {
    const zellen = WOCHENTAGE_KURZ.map((_, d) => {
      const stunde = child.weeks[gezeigt][d]?.[i];
      return stunde ? stunde.subject.slice(0, 4) : "";
    });
    return { slot, zellen };
  });
  const zellBreite = 96;
  const zeilHoehe = 44;
  // Die Zeit-Spalte laeuft von x=30 bis x0 — 80 px, damit „08:00" in Georgia 17
  // hineinpasst statt ueber die Linien zu ragen. Und y0 laesst dem Kopf (Schule,
  // Klasse, Schuljahr) seine zwei Zeilen: bei y0=96 sass die Wochentag-Zeile
  // (deren Kasten bei y0 - zeilHoehe beginnt) mitten im Untertitel.
  const x0 = 110;
  const y0 = 136;
  const breite = x0 + zellBreite * 5 + 30;
  const hoehe = y0 + zeilHoehe * SLOTS.length + 40;
  const linien: string[] = [];
  for (let i = 0; i <= SLOTS.length; i++) {
    const y = y0 + i * zeilHoehe;
    linien.push(`<line x1="30" y1="${y}" x2="${x0 + zellBreite * 5}" y2="${y}" />`);
  }
  for (let d = 0; d <= 5; d++) {
    const x = x0 + d * zellBreite;
    linien.push(`<line x1="${x}" y1="${y0 - zeilHoehe}" x2="${x}" y2="${y0 + zeilHoehe * SLOTS.length}" />`);
  }
  linien.push(`<line x1="30" y1="${y0 - zeilHoehe}" x2="30" y2="${y0 + zeilHoehe * SLOTS.length}" />`);
  linien.push(`<line x1="30" y1="${y0 - zeilHoehe}" x2="${x0 + zellBreite * 5}" y2="${y0 - zeilHoehe}" />`);

  const kopf = WOCHENTAGE_KURZ.map(
    (d, i) => `<text x="${x0 + i * zellBreite + zellBreite / 2}" y="${y0 - 14}" text-anchor="middle" font-weight="700">${d}</text>`,
  ).join("");

  const inhalt = zeilen
    .map(({ slot, zellen }, i) => {
      const y = y0 + i * zeilHoehe + 28;
      const stunde = `<text x="${(30 + x0) / 2}" y="${y}" text-anchor="middle" font-size="17">${slot.from}</text>`;
      const faecher = zellen
        .map((c, d) => (c ? `<text x="${x0 + d * zellBreite + zellBreite / 2}" y="${y}" text-anchor="middle">${c}.</text>` : ""))
        .join("");
      return stunde + faecher;
    })
    .join("");

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${breite} ${hoehe}" width="${breite}" height="${hoehe}">` +
    `<rect width="${breite}" height="${hoehe}" fill="#e9e4d8"/>` +
    `<g transform="rotate(-0.8 ${breite / 2} ${hoehe / 2})">` +
    `<rect x="10" y="10" width="${breite - 20}" height="${hoehe - 20}" fill="#f7f3e8" stroke="#cdc6b4" stroke-width="2"/>` +
    `<g font-family="Georgia, serif" font-size="20" fill="#2f2b25">` +
    `<text x="30" y="46" font-weight="700" font-size="23">${child.schule} — ${child.klasse}</text>` +
    `<text x="30" y="70" font-size="16" fill="#6b6459">Stundenplan · Schuljahr 2026/27${child.wechselwochen ? ` · Woche ${gezeigt}` : ""}</text>` +
    kopf +
    inhalt +
    `</g>` +
    `<g stroke="#8d8578" stroke-width="1.4" fill="none">${linien.join("")}</g>` +
    `</g></svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// ── Kleine Helfer ───────────────────────────────────────────────────────────

/** Wochentag von heute als Index 0–4. Am Wochenende der kommende Montag. */
function heuteIndex(): { index: number; wochenende: boolean } {
  const wd = new Date().getDay(); // 0 = Sonntag
  if (wd === 0 || wd === 6) return { index: 0, wochenende: true };
  return { index: wd - 1, wochenende: false };
}

/**
 * Die Stunden eines Tages in der gewählten Quelle.
 *
 * Nur die Haus-Quelle trägt Raum, Lehrkraft und den Ausfall/die Vertretung —
 * selbst eingetragen weiß der Mensch das ohnehin, und ein Bild kann es nicht
 * sagen. Der Ausfall sitzt auf dem HEUTIGEN Tag, damit er zu sehen ist, egal
 * wann der Entwurf geöffnet wird.
 */
function stundenFuer(child: ChildPlan, quelle: SourceKey, woche: WeekKey, tagIdx: number, heute: number): Lesson[] {
  const basis = child.weeks[child.wechselwochen ? woche : "A"][tagIdx] ?? [];
  if (quelle !== "space") return basis;
  return basis.map((l, i) => {
    const extra = RAEUME[l.subject];
    const mit: Lesson = { ...l, room: extra?.room, teacher: extra?.teacher };
    if (tagIdx !== heute) return mit;
    if (i === 0) return { ...mit, status: "cancelled" };
    if (i === 2) {
      // Die Vertretung muss eine ANDERE Lehrkraft sein als die reguläre — sonst
      // stünde am Schildchen „Vertretung" derselbe Name wie sonst auch, und der
      // Fall wäre am Bild nicht zu erkennen.
      const regulaer = extra?.teacher;
      return {
        ...mit,
        status: "substitution",
        substituteTeacher: regulaer === "Fr. Osei" ? "Hr. Bode" : "Fr. Osei",
        substituteSubject: l.subject === "Schwimmen" ? "Sport" : l.subject,
      };
    }
    return mit;
  });
}

/**
 * Welche Quelle WIRKLICH auf dem Schirm landet.
 *
 * Genau hier sitzt Aras' „ersetzbar": Eine Quelle anzutippen, von der noch
 * nichts da ist (Jonas' Schule hat kein Haus), darf den Plan nicht leerräumen —
 * es steht weiter das, was zuletzt da war. Die Zeile darunter sagt beides: dass
 * von der gewählten Quelle nichts kommt, und was solange einspringt (**P14** —
 * ein „geht nicht" ohne Grund ist keine Antwort).
 *
 * Reihenfolge des Einspringens: erst das, womit der Plan aufgemacht hat, sonst
 * die erste Quelle, die überhaupt etwas hat.
 */
function wirksameQuelle(child: ChildPlan, quelle: SourceKey): SourceKey {
  const hat = (q: SourceKey) => child.quellen[q].seit !== "noch nichts";
  if (hat(quelle)) return quelle;
  if (hat(child.startQuelle)) return child.startQuelle;
  return (["photo", "self", "space"] as SourceKey[]).find(hat) ?? quelle;
}

/** „08:00–13:15" für einen Tag; leer, wenn der Tag keine Stunden hat. */
function spanne(stunden: Lesson[]): string {
  if (stunden.length === 0) return "";
  return `${stunden[0].from}–${stunden[stunden.length - 1].to}`;
}

// ── Bausteine, die alle drei Entwürfe teilen ────────────────────────────────

/** Kopfzeile des Bereichs — wie jeder andere Gruppen-Bereich (11.18/11.19). */
function BereichsKopf() {
  return (
    <div className="flex items-center justify-between gap-2">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-fg-muted">
        <CalendarDays size={13} aria-hidden="true" /> Stundenplan
      </h4>
      <button
        type="button"
        aria-label="Stundenplan in dieser Gruppe für mich ausblenden"
        className="shrink-0 -my-2.5 w-11 h-11 flex items-center justify-center rounded-lg text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <EyeOff size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Die Quellen-Zeile: drei kurze Pillen plus der Satz darunter, der sagt, was
 * gerade gilt und was beim Umschalten liegen bleibt.
 *
 * Kurze Beschriftungen sind Pflicht, nicht Geschmack: drei gleich breite Pillen
 * haben auf 375 px je ~110 px, „selbst eingetragen" braucht mehr (0.1.15). Der
 * volle Wortlaut steht darum als Text darunter — dieselbe Trennung, die 0.1.15
 * für den Zusage-Stand vorschreibt.
 */
function QuellenZeile({ child, quelle, zeigt, onChange }: {
  child: ChildPlan;
  /** Was angetippt ist. */
  quelle: SourceKey;
  /** Was daraufhin wirklich zu sehen ist — weicht ab, wenn `quelle` leer ist. */
  zeigt: SourceKey;
  onChange: (q: SourceKey) => void;
}) {
  const andere = (["self", "photo", "space"] as SourceKey[])
    .filter((q) => q !== quelle && q !== zeigt && child.quellen[q].seit !== "noch nichts")
    .map((q) => `${QUELLE_LANG[q]} (${child.quellen[q].seit})`);
  const aktiv = child.quellen[quelle];
  const leer = aktiv.seit === "noch nichts";
  const einspringer = zeigt !== quelle ? child.quellen[zeigt] : null;
  return (
    <div className="space-y-1.5">
      <ChoicePills<SourceKey>
        options={[
          { value: "self", label: QUELLE_KURZ.self },
          { value: "photo", label: QUELLE_KURZ.photo },
          { value: "space", label: QUELLE_KURZ.space },
        ]}
        value={quelle}
        onChange={onChange}
        ariaLabel={`Woher der Stundenplan von ${child.name} kommt`}
      />
      <p className="text-[11px] leading-relaxed text-fg-muted">
        {leer ? (
          <>
            Von hier kommt noch nichts: {aktiv.was}.
            {einspringer && (
              <> Solange steht weiter: {QUELLE_LANG[zeigt]} ({einspringer.seit}).</>
            )}
          </>
        ) : (
          <>
            {QUELLE_LANG[quelle]}
            {quelle === "space" ? ` „${aktiv.was}"` : ""} · {aktiv.seit}
            {quelle === "space" ? " · Ausfall und Vertretung kommen mit." : "."}
          </>
        )}
        {andere.length > 0 && <> Liegen bleibt: {andere.join(", ")} — ein Umschalten wirft nichts weg.</>}
      </p>
    </div>
  );
}

/** Der A/B-Schalter. Steht nur an einem Plan, der Wechselwochen hat. */
function WochenSchalter({ child, woche, onChange }: {
  child: ChildPlan;
  woche: WeekKey;
  onChange: (w: WeekKey) => void;
}) {
  if (!child.wechselwochen) return null;
  return (
    <ChoicePills<WeekKey>
      options={[
        { value: "A", label: "Woche A" },
        { value: "B", label: "Woche B" },
      ]}
      value={woche}
      onChange={onChange}
      ariaLabel={`Wechselwoche im Stundenplan von ${child.name}`}
    />
  );
}

/** Eine Stunde als Zeile — mit Ausfall/Vertretung, wenn das Haus sie meldet. */
function StundenZeile({ lesson }: { lesson: Lesson }) {
  const faellt = lesson.status === "cancelled";
  const vertretung = lesson.status === "substitution";
  return (
    <li className="flex items-baseline gap-2.5 py-1">
      <span className="shrink-0 w-[6.5rem] tabular-nums text-[11px] text-fg-muted">
        {lesson.from}–{lesson.to}
      </span>
      {/* Das Schildchen steht direkt hinter dem Fach, nicht am Zeilen-Ende: auf
          375 px bricht die Zeile, und am Ende stehend zerschnitt es „R 12 ·
          Fr. Osei" mittendrin — man las „R 12 · [Vertretung] Fr. Osei". */}
      <span className="min-w-0 flex-1">
        <span className={`text-sm ${faellt ? "text-fg-muted line-through" : "text-fg"}`}>
          {vertretung && lesson.substituteSubject !== lesson.subject ? lesson.substituteSubject : lesson.subject}
        </span>
        {faellt && <span className="ms-2 align-middle"><Badge tone="danger">fällt aus</Badge></span>}
        {vertretung && <span className="ms-2 align-middle"><Badge tone="amber">Vertretung</Badge></span>}
        {(lesson.room || lesson.teacher) && !faellt && (
          <span className="ms-2 text-[11px] text-fg-muted whitespace-nowrap">
            {[lesson.room, vertretung ? lesson.substituteTeacher : lesson.teacher].filter(Boolean).join(" · ")}
          </span>
        )}
      </span>
    </li>
  );
}

/** Das Wochen-Raster — der Zettel am Kühlschrank. */
function WochenRaster({ child, quelle, woche, heute }: {
  child: ChildPlan;
  quelle: SourceKey;
  woche: WeekKey;
  heute: number;
}) {
  const tage = WOCHENTAGE_KURZ.map((_, d) => stundenFuer(child, quelle, woche, d, heute));
  const maxStunden = Math.max(...tage.map((t) => t.length), 1);
  return (
    <table className="w-full table-fixed border-collapse text-center">
      <caption className="sr-only">
        Stundenplan von {child.name}, {child.wechselwochen ? `Woche ${woche}, ` : ""}Montag bis Freitag
      </caption>
      <thead>
        <tr>
          {WOCHENTAGE_KURZ.map((d, i) => (
            <th
              key={d}
              scope="col"
              className={`pb-1 text-[11px] font-bold ${i === heute ? "text-accent" : "text-fg-muted"}`}
            >
              <abbr title={WOCHENTAGE[i]} className="no-underline">{d}</abbr>
              {i === heute && <span className="sr-only"> (heute)</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: maxStunden }, (_, zeile) => (
          <tr key={zeile}>
            {tage.map((stunden, d) => {
              const l = stunden[zeile];
              const faellt = l?.status === "cancelled";
              return (
                <td
                  key={d}
                  className={`border border-line px-0.5 py-1.5 align-middle ${d === heute ? "bg-accent-soft" : ""}`}
                >
                  {l ? (
                    <>
                      <span className={`block truncate text-[11px] ${faellt ? "text-fg-muted line-through" : "text-fg"}`}>
                        {l.status === "substitution" && l.substituteSubject !== l.subject ? l.substituteSubject : l.subject}
                      </span>
                      {faellt && <span className="block text-[10px] font-semibold text-danger">fällt aus</span>}
                      {l.status === "substitution" && <span className="block text-[10px] font-semibold text-warning">Vertretung</span>}
                    </>
                  ) : (
                    <span className="block text-[11px] text-fg-muted" aria-hidden="true">–</span>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Das Bild des Plans — mit echtem Namen (R5) und Antippen für gross. */
function PlanBild({ child, woche, onGross, className }: {
  child: ChildPlan;
  woche: WeekKey;
  onGross: () => void;
  className?: string;
}) {
  const alt = `Stundenplan von ${child.name}, ${child.klasse} an der ${child.schule}${
    child.wechselwochen ? `, Woche ${woche}` : ""
  } — abfotografiert, ${child.quellen.photo.seit}`;
  return (
    <button
      type="button"
      onClick={onGross}
      aria-label={`${alt}. Antippen zeigt das Bild gross.`}
      className={`block w-full rounded-lg border border-line overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${className ?? ""}`}
    >
      <img src={planFoto(child, woche)} alt="" className="w-full h-auto object-contain" />
    </button>
  );
}

// ── Entwurf 1: Tag zuerst ───────────────────────────────────────────────────

function EntwurfTagZuerst({ child, quelle, woche, heute, wochenende, onGross, onEintragen }: {
  child: ChildPlan;
  quelle: SourceKey;
  woche: WeekKey;
  heute: number;
  wochenende: boolean;
  onGross: () => void;
  onEintragen: () => void;
}) {
  const [wocheOffen, setWocheOffen] = useState(false);
  const heutigeStunden = stundenFuer(child, quelle, woche, heute, heute);
  const morgenIdx = heute >= 4 ? 0 : heute + 1;
  const morgenStunden = stundenFuer(child, quelle, woche, morgenIdx, heute);
  const heuteLabel = wochenende ? WOCHENTAGE[heute] : `Heute · ${WOCHENTAGE_KURZ[heute]}`;
  const morgenLabel = wochenende || morgenIdx === 0 ? WOCHENTAGE[morgenIdx] : "Morgen";
  const bildQuelle = quelle === "photo";
  const schluss = child.schluss[heute];
  const mit = child.mitnehmen[heute];
  const morgenMit = child.mitnehmen[morgenIdx];

  return (
    <div className="space-y-3">
      {wochenende && (
        <p className="text-[11px] text-fg-muted">Wochenende — das hier ist der nächste Schultag.</p>
      )}

      <div>
        <p className="text-lg font-bold leading-tight text-fg">
          {heuteLabel} · {bildQuelle ? `bis ${schluss}` : spanne(heutigeStunden) || "schulfrei"}
        </p>
        {bildQuelle ? (
          <p className="mt-1 text-xs text-fg-muted">
            Die Fächer stehen im Bild — unten unter „Ganze Woche" aufklappen. Die Schluss-Zeit hast du selbst eingetragen.
          </p>
        ) : (
          <ul className="mt-1.5 divide-y divide-line">
            {heutigeStunden.map((l, i) => (
              <StundenZeile key={i} lesson={l} />
            ))}
          </ul>
        )}
      </div>

      {/* „Was muss mit" — NUR in diesem Entwurf, damit Aras vergleichen kann. */}
      <div className="rounded-xl bg-surface-2 border border-line px-3 py-2">
        <p className="text-[11px] font-bold uppercase tracking-wide text-fg-muted">Was muss mit</p>
        {mit.length > 0 ? (
          <div className="mt-1 flex flex-wrap gap-1.5">
            {mit.map((s) => (
              <Badge key={s} tone="accent">{s}</Badge>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-xs text-fg-muted">Heute nichts Besonderes.</p>
        )}
      </div>

      {/* Morgen steht klein darunter — MIT dem, was mitmuss. Das ist die Frage,
          die abends wirklich ansteht („was muss morgen mit"); ohne sie zeigte
          die Zeile nur Fächer, die man erst am Morgen braucht. */}
      <p className="text-xs text-fg-muted">
        <span className="font-semibold text-fg">{morgenLabel}</span>
        {" · "}
        {bildQuelle
          ? `bis ${child.schluss[morgenIdx]}`
          : morgenStunden.length > 0
            ? `${spanne(morgenStunden)} · ${morgenStunden.map((l) => l.subject).join(", ")}`
            : "schulfrei"}
        {morgenMit.length > 0 && (
          <>
            {" · "}
            <span className="text-fg">mit: {morgenMit.join(", ")}</span>
          </>
        )}
      </p>

      <CollapsibleSection
        variant="inline"
        title="Ganze Woche"
        summary={child.wechselwochen ? `Woche ${woche}` : undefined}
        isOpen={wocheOffen}
        onToggle={() => setWocheOffen((o) => !o)}
      >
        <div className="pt-2">
          {bildQuelle ? (
            <PlanBild child={child} woche={woche} onGross={onGross} />
          ) : (
            <WochenRaster child={child} quelle={quelle} woche={woche} heute={heute} />
          )}
        </div>
      </CollapsibleSection>

      {quelle === "self" && <AddEntryButton label="Stunde eintragen" onClick={onEintragen} />}
    </div>
  );
}

// ── Entwurf 2: Woche zuerst ─────────────────────────────────────────────────

function EntwurfWocheZuerst({ child, quelle, woche, heute, wochenende, onGross, onEintragen }: {
  child: ChildPlan;
  quelle: SourceKey;
  woche: WeekKey;
  heute: number;
  wochenende: boolean;
  onGross: () => void;
  onEintragen: () => void;
}) {
  const heutigeStunden = stundenFuer(child, quelle, woche, heute, heute);
  const ausfall = heutigeStunden.some((l) => l.status === "cancelled");
  return (
    <div className="space-y-2.5">
      <p className="text-xs">
        <span className="font-semibold text-fg">
          {wochenende ? `${WOCHENTAGE[heute]} bis ${child.schluss[heute]}` : `Heute bis ${child.schluss[heute]}`}
        </span>
        {ausfall && <span className="ms-2 text-danger">· erste Stunde fällt aus</span>}
      </p>

      {quelle === "photo" ? (
        <PlanBild child={child} woche={woche} onGross={onGross} />
      ) : (
        <WochenRaster child={child} quelle={quelle} woche={woche} heute={heute} />
      )}

      {quelle === "self" && <AddEntryButton label="Stunde eintragen" onClick={onEintragen} />}
    </div>
  );
}

// ── Entwurf 3: Nur das Bild ─────────────────────────────────────────────────

function EntwurfNurBild({ child, quelle, woche, heute, onGross, onZeiten }: {
  child: ChildPlan;
  quelle: SourceKey;
  woche: WeekKey;
  heute: number;
  onGross: () => void;
  onZeiten: () => void;
}) {
  const stunden = stundenFuer(child, quelle, woche, heute, heute);
  return (
    <div className="space-y-2.5">
      {/* Die Zeiten-Zeile ist der ganze Text dieses Entwurfs — und der Grund,
          warum er für die Sprachausgabe überhaupt etwas hergibt (R5). */}
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs leading-relaxed text-fg">
          <span className="font-semibold">Schluss:</span>{" "}
          {WOCHENTAGE_KURZ.map((d, i) => `${d} ${child.schluss[i]}`).join(" · ")}
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={onZeiten}
          aria-label="Schluss-Zeiten von Montag bis Freitag ändern"
          className="shrink-0"
        >
          <Pencil size={14} aria-hidden="true" />
        </Button>
      </div>

      {quelle === "photo" ? (
        <PlanBild child={child} woche={woche} onGross={onGross} />
      ) : quelle === "space" ? (
        <ul className="divide-y divide-line rounded-lg border border-line px-3 py-1">
          {stunden.map((l, i) => (
            <StundenZeile key={i} lesson={l} />
          ))}
        </ul>
      ) : (
        <NoticeBox tone="info" icon={<ImageIcon size={14} />}>
          Selbst eingetragen heißt hier: nur die Schluss-Zeiten oben. Mehr trägt dieser Entwurf nicht —
          kein Raster, keine einzelnen Stunden.
        </NoticeBox>
      )}
    </div>
  );
}

// ── Die Blätter zum Eintragen (leben nur, solange der Entwurf offen ist) ────

function StundeEintragenBlatt({ child, onClose, onSave }: {
  child: ChildPlan;
  onClose: () => void;
  onSave: (l: Lesson) => void;
}) {
  const [fach, setFach] = useState("");
  const [von, setVon] = useState("08:00");
  const [bis, setBis] = useState("08:45");
  const kannSpeichern = fach.trim().length > 0 && von < bis;
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel="Stunde eintragen" layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">Stunde eintragen</DialogTitle>
        <p className="text-xs text-fg-muted">
          Entwurf: die Stunde erscheint gleich im Plan von {child.name} und ist beim Schließen wieder weg.
        </p>
        <TextField value={fach} onChange={setFach} maxLength={40} placeholder="Fach" ariaLabel="Fach" autoFocus />
        {/* `min-w-0` ist Pflicht, nicht Geschmack: der Baustein bringt `w-full`
            mit, und zwei `flex-1`-Felder ohne das schieben sich auf 375 px
            gegenseitig aus dem Blatt (0.1.37). Sichtbar beschriftet statt nur
            `ariaLabel` — sonst stehen da zwei gleich aussehende Uhrzeiten und
            niemand sieht, welche der Beginn ist. */}
        <div className="flex gap-2">
          <TextField form="time" value={von} onChange={setVon} label="Beginn" className="flex-1 min-w-0" />
          <TextField form="time" value={bis} onChange={setBis} label="Ende" className="flex-1 min-w-0" />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button
            onClick={() => { onSave({ from: von, to: bis, subject: fach.trim() }); onClose(); }}
            disabled={!kannSpeichern}
            className="flex-1"
          >
            Eintragen
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

function ZeitenBlatt({ zeiten, onClose, onSave }: {
  zeiten: string[];
  onClose: () => void;
  onSave: (z: string[]) => void;
}) {
  const [werte, setWerte] = useState(zeiten);
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel="Schluss-Zeiten ändern" layer="stacked">
      <div className="p-4 space-y-3">
        <DialogTitle className="text-base font-bold text-fg">Schluss-Zeiten</DialogTitle>
        <p className="text-xs text-fg-muted">
          Entwurf: die Zeiten gelten, solange der Entwurf offen ist, und sind danach wieder weg.
        </p>
        {WOCHENTAGE.map((tagName, i) => (
          <div key={tagName} className="flex items-center gap-3">
            <span className="w-24 shrink-0 text-sm text-fg">{tagName}</span>
            <TextField
              form="time"
              value={werte[i]}
              onChange={(v) => setWerte((alt) => alt.map((w, j) => (j === i ? v : w)))}
              ariaLabel={`Schluss am ${tagName}`}
              className="flex-1"
            />
          </div>
        ))}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">Abbrechen</Button>
          <Button onClick={() => { onSave(werte); onClose(); }} className="flex-1">Übernehmen</Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

// ── Die Hülle ───────────────────────────────────────────────────────────────

const ENTWUERFE: { value: DraftVariant; label: string; erklaerung: string }[] = [
  {
    value: "day",
    label: "Tag zuerst",
    erklaerung:
      "Der heutige Tag gross, morgen klein darunter, die Woche hinter dem Aufklapp. Als einziger Entwurf mit der Zeile „Was muss mit“.",
  },
  {
    value: "week",
    label: "Woche zuerst",
    erklaerung: "Das Raster wie der Zettel am Kühlschrank, heute markiert, darüber nur die Schluss-Zeit.",
  },
  {
    value: "photo",
    label: "Nur das Bild",
    erklaerung: "Der Plan IST das Foto. Darüber die Schluss-Zeiten als Text. Kein Raster, kein Eintragen.",
  },
];

export default function TimetableDraftScreen({ onClose }: { onClose: () => void }) {
  const [entwurf, setEntwurf] = useState<DraftVariant>("day");
  const [kindKey, setKindKey] = useState(KINDER[0].key);
  // Die Quelle und die Wechselwoche hängen am KIND, nicht am Entwurf: wer den
  // Entwurf wechselt, soll dieselbe Lage in der anderen Ansicht sehen.
  const [quellen, setQuellen] = useState<Record<string, SourceKey>>(
    () => Object.fromEntries(KINDER.map((k) => [k.key, k.startQuelle])),
  );
  const [wochen, setWochen] = useState<Record<string, WeekKey>>(
    () => Object.fromEntries(KINDER.map((k) => [k.key, "A" as WeekKey])),
  );
  // Selbst eingetragene Zusatz-Stunden und geänderte Schluss-Zeiten — nur im
  // Speicher dieser Ansicht, damit der Entwurf klickbar ist, ohne etwas
  // anzulegen.
  const [eigene, setEigene] = useState<Record<string, Lesson[]>>({});
  const [zeiten, setZeiten] = useState<Record<string, string[]>>({});
  const [eintragen, setEintragen] = useState(false);
  const [zeitenBlatt, setZeitenBlatt] = useState(false);
  const [grossesBild, setGrossesBild] = useState(false);

  const { index: heute, wochenende } = useMemo(() => heuteIndex(), []);
  const basisKind = KINDER.find((k) => k.key === kindKey) ?? KINDER[0];
  const woche = wochen[basisKind.key] ?? "A";
  // `quelle` ist das Angetippte, `zeigt` das Gezeigte. Die drei Ansichten
  // bekommen `zeigt` — sonst stünde bei einer leeren Quelle eine leere Seite,
  // und genau das soll hier ja NICHT passieren (siehe `wirksameQuelle`).
  const quelle = quellen[basisKind.key] ?? basisKind.startQuelle;
  const zeigt = wirksameQuelle(basisKind, quelle);

  // Das Kind mit dem, was in dieser Sitzung dazugekommen ist.
  const kind: ChildPlan = useMemo(() => {
    const dazu = eigene[basisKind.key] ?? [];
    const eigeneZeiten = zeiten[basisKind.key];
    if (dazu.length === 0 && !eigeneZeiten) return basisKind;
    const wochenNeu: Record<WeekKey, Lesson[][]> = { A: [], B: [] };
    for (const w of ["A", "B"] as WeekKey[]) {
      wochenNeu[w] = basisKind.weeks[w].map((t, d) =>
        d === heute ? [...t, ...dazu].sort((a, b) => a.from.localeCompare(b.from)) : t,
      );
    }
    return { ...basisKind, weeks: wochenNeu, schluss: eigeneZeiten ?? basisKind.schluss };
  }, [basisKind, eigene, zeiten, heute]);

  const setQuelle = (q: SourceKey) => setQuellen((alt) => ({ ...alt, [basisKind.key]: q }));
  const setWoche = (w: WeekKey) => setWochen((alt) => ({ ...alt, [basisKind.key]: w }));

  const aktiv = ENTWUERFE.find((e) => e.value === entwurf) ?? ENTWUERFE[0];

  return (
    <FullScreenDialog open onClose={onClose} title="Stundenplan — drei Entwürfe" padding="compact">
      <div className="space-y-3">
        <NoticeBox tone="accent" icon={<CalendarDays size={14} />}>
          <strong className="font-semibold">Entwurf, nichts davon ist gebaut.</strong> Die Kinder, die Fächer und das
          Bild sind erfunden; nichts wird gespeichert und nichts verlässt dieses Gerät. Sag, welche der drei Ansichten
          es werden soll — danach wird sie gebaut.
        </NoticeBox>

        <Tabs<DraftVariant>
          value={entwurf}
          onChange={setEntwurf}
          options={ENTWUERFE.map((e) => ({ value: e.value, label: e.label }))}
          ariaLabel="Welchen Entwurf ansehen"
        />
        <p className="text-xs leading-relaxed text-fg-muted">{aktiv.erklaerung}</p>

        {/* Die nachgestellte Gruppen-Karte: so säße der Bereich im Kreis. */}
        <div className="rounded-2xl border border-line bg-surface overflow-hidden">
          <div className="px-3 py-2.5 border-b border-line">
            <p className="text-sm font-bold text-fg">Familie Wilkat</p>
            <p className="text-[11px] text-fg-muted">4 Menschen · Gruppe im Kreis</p>
          </div>

          <div className="px-3 py-2.5 space-y-3">
            <BereichsKopf />

            <ChoicePills
              options={KINDER.map((k) => ({ value: k.key, label: k.name }))}
              value={kindKey}
              onChange={setKindKey}
              ariaLabel="Wessen Stundenplan"
            />

            <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 space-y-3">
              <div>
                <p className="text-xs font-semibold text-fg">
                  {kind.name} · {kind.klasse}
                </p>
                <p className="text-[11px] text-fg-muted">{kind.schule}</p>
              </div>

              <QuellenZeile child={kind} quelle={quelle} zeigt={zeigt} onChange={setQuelle} />
              <WochenSchalter child={kind} woche={woche} onChange={setWoche} />

              {entwurf === "day" && (
                <EntwurfTagZuerst
                  child={kind}
                  quelle={zeigt}
                  woche={woche}
                  heute={heute}
                  wochenende={wochenende}
                  onGross={() => setGrossesBild(true)}
                  onEintragen={() => setEintragen(true)}
                />
              )}
              {entwurf === "week" && (
                <EntwurfWocheZuerst
                  child={kind}
                  quelle={zeigt}
                  woche={woche}
                  heute={heute}
                  wochenende={wochenende}
                  onGross={() => setGrossesBild(true)}
                  onEintragen={() => setEintragen(true)}
                />
              )}
              {entwurf === "photo" && (
                <EntwurfNurBild
                  child={kind}
                  quelle={zeigt}
                  woche={woche}
                  heute={heute}
                  onGross={() => setGrossesBild(true)}
                  onZeiten={() => setZeitenBlatt(true)}
                />
              )}
            </div>
          </div>
        </div>

        <NoticeBox tone="info">
          Ein PDF zeigt die App nirgends, mit Absicht. Der Weg dafür ist ein Foto oder ein Bildschirmfoto davon —
          darum heißt die Quelle „Bild" und nicht „PDF".
        </NoticeBox>
      </div>

      {eintragen && (
        <StundeEintragenBlatt
          child={kind}
          onClose={() => setEintragen(false)}
          onSave={(l) => setEigene((alt) => ({ ...alt, [basisKind.key]: [...(alt[basisKind.key] ?? []), l] }))}
        />
      )}

      {zeitenBlatt && (
        <ZeitenBlatt
          zeiten={kind.schluss}
          onClose={() => setZeitenBlatt(false)}
          onSave={(z) => setZeiten((alt) => ({ ...alt, [basisKind.key]: z }))}
        />
      )}

      {grossesBild && (
        <FullScreenDialog
          open
          onClose={() => setGrossesBild(false)}
          layer="stacked"
          padding="compact"
          title={`Stundenplan ${kind.name}`}
        >
          <img
            src={planFoto(kind, woche)}
            alt={`Stundenplan von ${kind.name}, ${kind.klasse} an der ${kind.schule}${
              kind.wechselwochen ? `, Woche ${woche}` : ""
            } — abfotografiert, ${kind.quellen.photo.seit}`}
            className="w-full h-auto rounded-lg border border-line object-contain"
          />
        </FullScreenDialog>
      )}
    </FullScreenDialog>
  );
}
