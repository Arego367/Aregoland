/**
 * Symbol + Farbton je Datenart der Neuverbinden-Abfrage (Kachel aus der
 * 8er-Palette, 0.1.11). Steht eine Zeile für ein ganzes Modul, trägt sie dessen
 * Symbol und Ton (0.1.71). Geteilt von der Frage (`RestoreChoiceDialog`) und dem
 * Ort, an dem die Wahl danach steht (`HeldBackCard`, 0.1.72) — dieselben Zeilen
 * sehen an beiden Stellen gleich aus.
 *
 * `hint`: die Zeile hält mehrere Arten, die ihr Titel nicht alle nennt — dann
 * sagt `restore.groupHint.<id>` darunter, was mitgeht. Keine Zeile darf mehr
 * wegwerfen, als dasteht (**P14**).
 */

import {
  CalendarDays,
  CheckSquare,
  Cloud,
  Globe2,
  MessageSquare,
  NotebookPen,
  Package,
  PiggyBank,
  Users,
  Vault,
} from "lucide-react";
import CircleOfPeople from "@/app/components/icons/CircleOfPeople";

export type RestoreTone = "amber" | "green" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "pink";

export const GROUP_LOOK: Record<string, { icon: typeof Users; tone: RestoreTone; hint?: true }> = {
  people: { icon: Users, tone: "pink" },
  chats: { icon: MessageSquare, tone: "indigo" },
  calendar: { icon: CalendarDays, tone: "violet" },
  tasks: { icon: CheckSquare, tone: "amber", hint: true },
  diary: { icon: NotebookPen, tone: "pink" },
  passwords: { icon: Vault, tone: "indigo" },
  money: { icon: PiggyBank, tone: "green" },
  cloud: { icon: Cloud, tone: "cyan" },
  world: { icon: Globe2, tone: "teal" },
  circles: { icon: CircleOfPeople, tone: "blue", hint: true },
  other: { icon: Package, tone: "teal", hint: true },
};

/**
 * 0.1.71 on a subset (0.1.72): the order of the full question has the tone
 * doubling resolved, a subset of it can put two tiles of one tone side by side
 * again. Where a row of another tone is left further down, it is pulled between
 * them; where none is left, the doubling is suffered — 0.1.71 decides the
 * order, not the colours.
 */
export function spreadTones<T extends { id: string }>(rows: T[]): T[] {
  const out = [...rows];
  const tone = (row: T) => GROUP_LOOK[row.id]?.tone;
  for (let i = 1; i < out.length; i++) {
    if (tone(out[i]) !== tone(out[i - 1])) continue;
    const j = out.findIndex((row, k) => k > i && tone(row) !== tone(out[i]));
    if (j < 0) break;
    const [pulled] = out.splice(j, 1);
    out.splice(i, 0, pulled);
  }
  return out;
}
