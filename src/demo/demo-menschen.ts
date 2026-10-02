/**
 * Wer in der Demo vorkommt — und was aus dem Datenblatt über jeden feststeht
 * (Deckblatt 1703, Schritt AP).
 *
 * QUELLE IST DAS DATENBLATT `Doku/Designer/Familie-Wilkat.md`, und zwar seine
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
export type SichtId = "aras" | "karin" | "emma" | "mia";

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
 * Ein Mensch der Demo, gleich aus welcher Welt — Familie Wilkat hier, die
 * Leute aus `demo-stadt.ts` auf dev (2736an). Was ein Mensch IST, steht einmal;
 * was nur Familie Wilkat hat (ihre drei Gruppen), steht bei `DemoMensch`.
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
   * 16, 18 und nennen jeweils die Mindeststufe (`Rules/FSK-Levels.md`).
   * Emma ist 12 und liegt damit auf 12, Mia ist 7 und liegt auf 6 — zwei Stufen
   * an genau der Grenze, an der etwas umschlägt. Bis zur Berichtigung des
   * Datenblatts war Emma 11, also lagen beide auf 6.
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
   * **Leer wäre kein Fehler, sondern eine Lücke im Datenblatt.** Karin hatte
   * dort lange kein Gerät — ihre Sicht lief trotzdem, nur zeigte die App in
   * „Einstellungen → Geräte" ihren eigenen Rückfallnamen („Linux-PC",
   * gemessen). Erfunden wurde hier keiner; gemeldet, und der Designer hat
   * „Karins Handy" nachgetragen. Steht für einen Menschen wieder keins da,
   * bleibt die Liste wieder leer.
   */
  geraete: DemoGeraet[];
  /**
   * Taschengeld und Belohnungs-Punkte (Datenblatt) — `null` für Erwachsene.
   *
   * Der STAND liegt nirgends als Zahl, er wird aus dem Kassenbuch gerechnet.
   * Darum stehen hier die Stücke, aus denen er entsteht: Wochenbetrag, Zahl der
   * Gutschriften und die eine Ausgabe. Emma: 4×5,00 − 1,50 = 18,50 €.
   * Mia: 3×2,50 − 0,50 = 7,00 €.
   *
   * WARUM AM MENSCHEN und nicht in einer Liste daneben: Aus einer Kind-Sicht
   * steht nur EINE Kasse da. Hingen die Beträge an der Position in einer Liste,
   * zeigte Mias Sicht Emmas Taschengeld — dieselbe Zahl, falscher Mensch, und
   * auf dem Schirm sieht das völlig richtig aus.
   */
  taschengeld: { wochenCent: number; gutschriften: number; ausgabeCent: number } | null;
  /** Belohnungs-Punkte (Datenblatt) — `null` für Erwachsene. */
  belohnung: number | null;
}

/** Ein Mensch aus Familie Wilkat — die vier Sichten des Datenblatts. */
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
    id: "aras",
    firstName: "Aras",
    lastName: "Wilkat",
    birthday: "1988-03-14",
    alId: "AL-10024",
    mobile: "0171 3920042",
    landline: "030 23125447",
    email: "aras.wilkat@example.com",
    fskLevel: 18,
    verwalter: [],
    geraete: [
      { name: "Aras' Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
      { name: "Aras' Tablet", kind: "android", shell: "app", isMain: false, lastSeenDaysAgo: 1 },
    ],
    gruppen: ["familie", "klasse", "harz"],
    taschengeld: null,
    belohnung: null,
  },
  {
    id: "karin",
    firstName: "Karin",
    lastName: "Wilkat",
    birthday: "1958-02-02",
    alId: "AL-1017M",
    mobile: "0176 04069017",
    landline: null,
    email: "karin.wilkat@example.com",
    fskLevel: 18,
    verwalter: [],
    geraete: [
      { name: "Karins Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie", "harz"],
    taschengeld: null,
    belohnung: null,
  },
  {
    id: "emma",
    firstName: "Emma",
    lastName: "Wilkat",
    birthday: "2014-06-22",
    alId: "AL-102J8",
    mobile: "0172 9925904",
    landline: null,
    email: "emma.wilkat@example.com",
    fskLevel: 12,
    verwalter: ["aras"],
    geraete: [
      { name: "Emmas Handy", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie"],
    taschengeld: { wochenCent: 500, gutschriften: 4, ausgabeCent: 150 },
    belohnung: 12,
  },
  {
    id: "mia",
    firstName: "Mia",
    lastName: "Wilkat",
    birthday: "2018-11-09",
    alId: "AL-103RQ",
    // Mia hat keine Nummer — sie ist 7 und nutzt ein Tablet (Datenblatt).
    mobile: null,
    landline: null,
    email: null,
    fskLevel: 6,
    verwalter: ["aras"],
    geraete: [
      { name: "Mias Tablet", kind: "android", shell: "app", isMain: true, lastSeenDaysAgo: 0 },
    ],
    gruppen: ["familie"],
    taschengeld: { wochenCent: 250, gutschriften: 3, ausgabeCent: 50 },
    belohnung: 15,
  },
];

/** Die Sicht zu einer Kennung — oder `null`, wenn es sie nicht gibt. */
export function menschZuSicht(sicht: string): DemoMensch | null {
  return MENSCHEN.find((m) => m.id === sicht) ?? null;
}

export const voll = (m: DemoPerson): string => `${m.firstName} ${m.lastName}`;
