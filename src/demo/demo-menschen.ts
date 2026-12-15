/**
 * Wer in der Demo vorkommt — und was aus dem Datenblatt über jeden feststeht
 * (Deckblatt 1703, Schritt AP).
 *
 * QUELLE IST DAS DATENBLATT der Demo-Familie (früher `Doku/Designer`, 6247 gelöscht), und zwar seine
 * Abschnitte „Die Personen", „Kontaktdaten", „Geräte" und „Gruppen". Was dort
 * steht, steht hier; was dort nicht steht, steht hier auch nicht — auch dann
 * nicht, wenn die Oberfläche eine Lücke sichtbar macht.
 *
 * ── WARUM EINE TABELLE UND NICHT VIER SEEDS ────────────────────────────────
 *
 * Aras will die Demo aus jeder der vier Sichten sehen (1703ao: „wenn ich aus
 * Oma sicht gehe, soll ich das aus Oma sehen"). Vier getrennte Aufbauten wären
 * vier Fassungen derselben Welt, die auseinanderlaufen, sobald jemand eine
 * davon anfasst — und die drei anderen fielen niemandem auf. Hier steht die
 * Welt EINMAL, und die Sicht ist nur die Frage, wer davon „ich" ist.
 *
 * Daraus folgt alles Weitere von selbst: Wer meine Kontakte sind (alle
 * anderen), wen ich verwalte (wer mich als Verwalter nennt), wer mich verwaltet
 * (mein Eintrag), in welchen Gruppen ich bin (meine Liste). Nichts davon wird
 * je Sicht entschieden.
 */

/** Die vier Sichten des Datenblatts. */
export type SichtId = "max" | "maria" | "lea" | "lina";

/**
 * „Noch kein Konto" — ein frisches Gerät, wie es aus dem Laden kommt.
 *
 * Steht HIER und nicht beim Einstieg, obwohl es kein Mensch ist: Es ist eine
 * SICHT, und wer die Liste der Sichten braucht, braucht sie vollständig. Läge
 * sie an zwei Orten, fehlte sie irgendwann an einem.
 */
export const SICHT_NEU = "neu";

export interface DemoGeraet {
  name: string;
  kind: "android";
  shell: "app";
  isMain: boolean;
  lastSeenDaysAgo: number;
}

/**
 * Ein Mensch der Demo, gleich aus welcher Welt — Familie Mustermann hier, die
 * Leute aus `demo-stadt.ts` auf dev (2736an). Was ein Mensch IST, steht einmal;
 * was nur Familie Mustermann hat (ihre drei Gruppen), steht bei `DemoMensch`.
 */
export interface DemoPerson {
  id: string;
  firstName: string;
  lastName: string;
  birthday: string;
  alId: string;
  mobile: string | null;
  landline: string | null;
  email: string | null;
  /**
   * Aus dem GEBURTSDATUM abgeleitet, nicht gewählt: die Stufen sind 0, 6, 12,
   * 16, 18 und nennen jeweils die Mindeststufe (`fsk-catalog.ts`).
   * Lea ist 12 und liegt damit auf 12, Lina ist 7 und liegt auf 6 — zwei Stufen
   * an genau der Grenze, an der etwas umschlägt. Bis zur Berichtigung des
   * Datenblatts war Lea 11, also lagen beide auf 6.
   */
  fskLevel: number;
  /**
   * Wer dieses Konto verwaltet. Leer = erwachsen, niemand verwaltet es.
   *
   * Für den Verwalter heißt das zweierlei, und beides wird gebraucht: ein
   * Kontakt UND eine Zeile im Verwalter-Verzeichnis (`guardian-children.ts`,
   * eine Zeile je GERÄT des Kindes). Für das Kind selbst heißt es `is_child`
   * plus `guardians` in der eigenen Identität — ohne beides gäbe es die
   * Kind-Sicht im Kreis gar nicht.
   */
  verwalter: string[];
  /**
   * Die Geräte aus dem Abschnitt „Geräte" — in der Reihenfolge des
   * Datenblatts, das erste ist das Hauptgerät.
   *
   * **Leer wäre kein Fehler, sondern eine Lücke im Datenblatt.** Maria hatte
   * dort lange kein Gerät — ihre Sicht lief trotzdem, nur zeigte die App in
   * „Einstellungen → Geräte" ihren eigenen Rückfallnamen („Linux-PC",
   * gemessen). Erfunden wurde hier keiner; gemeldet, und der Designer hat
   * „Marias Handy" nachgetragen. Steht für einen Menschen wieder keins da,
   * bleibt die Liste wieder leer.
   */
  geraete: DemoGeraet[];
  /**
   * Taschengeld und Belohnungs-Punkte (Datenblatt) — `null` für Erwachsene.
   *
   * Der STAND liegt nirgends als Zahl, er wird aus dem Kassenbuch gerechnet.
   * Darum stehen hier die Stücke, aus denen er entsteht: Wochenbetrag, Zahl der
   * Gutschriften und die eine Ausgabe. Lea: 4×5,00 − 1,50 = 18,50 €.
   * Lina: 3×2,50 − 0,50 = 7,00 €.
   *
   * WARUM AM MENSCHEN und nicht in einer Liste daneben: Aus einer Kind-Sicht
   * steht nur EINE Kasse da. Hingen die Beträge an der Position in einer Liste,
   * zeigte Linas Sicht Leas Taschengeld — dieselbe Zahl, falscher Mensch, und
   * auf dem Schirm sieht das völlig richtig aus.
   */
  taschengeld: { wochenCent: number; gutschriften: number; ausgabeCent: number } | null;
  /** Belohnungs-Punkte (Datenblatt) — `null` für Erwachsene. */
  belohnung: number | null;
}

/** Ein Mensch aus Familie Mustermann — die vier Sichten des Datenblatts. */
export interface DemoMensch extends DemoPerson {
  id: SichtId;
  verwalter: SichtId[];
  /** In welchen Gruppen die Person Mitglied ist (Datenblatt, „Gruppen"). */
  gruppen: GruppenId[];
}

/** Die drei Gruppen des Datenblatts. */
export type GruppenId = "familie" | "klasse" | "harz";

export const MENSCHEN: DemoMensch[] = [
  {
    id: "max",
    firstName: "Max",
    lastName: "Mustermann",
    birthday: "1985-05-20",
    alId: "AL-10024",
    mobile: "0171 3920090",
    landline: "030 23125447",
    email: "max.mustermann@example.com",
    fskLevel: 18,
    verwalter: [],
    geraete: [
      { name: "Max' Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
      { name: "Max' Tablet", kind: "android", shell: "app", isMain: false, lastSeenDaysAgo: 1 },
    ],
    gruppen: ["familie", "klasse", "harz"],
    taschengeld: null,
    belohnung: null,
  },
  {
    id: "maria",
    firstName: "Maria",
    lastName: "Musterfrau",
    birthday: "1960-08-12",
    alId: "AL-1017M",
    mobile: "0176 04069090",
    landline: null,
    email: "maria.musterfrau@example.com",
    fskLevel: 18,
    verwalter: [],
    geraete: [
      { name: "Marias Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie", "harz"],
    taschengeld: null,
    belohnung: null,
  },
  {
    id: "lea",
    firstName: "Lea",
    lastName: "Mustermann",
    birthday: "2014-04-10",
    alId: "AL-102J8",
    mobile: "0171 3920091",
    landline: null,
    email: "lea.mustermann@example.com",
    fskLevel: 12,
    verwalter: ["max"],
    geraete: [
      { name: "Leas Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie"],
    taschengeld: { wochenCent: 500, gutschriften: 4, ausgabeCent: 150 },
    belohnung: 12,
  },
  {
    id: "lina",
    firstName: "Lina",
    lastName: "Mustermann",
    birthday: "2018-09-03",
    alId: "AL-103RQ",
    // Lina hat keine Nummer — sie ist 7 und nutzt ein Tablet (Datenblatt).
    mobile: null,
    landline: null,
    email: null,
    fskLevel: 6,
    verwalter: ["max"],
    geraete: [
      { name: "Linas Tablet", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie"],
    taschengeld: { wochenCent: 250, gutschriften: 3, ausgabeCent: 50 },
    belohnung: 15,
  },
];

export const voll = (m: DemoPerson): string => `${m.firstName} ${m.lastName}`;
