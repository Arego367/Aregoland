/**
 * The cards of the page „Neue Aufgabe“ (3694): glyph, tone and name of each.
 * One table for the page itself (`TaskEditorModal`) and for the card in
 * Einstellungen → Alltag that switches them on and off — both show the same
 * glyph and the same name for a card.
 */
import {
  AlignLeft,
  Bell,
  CalendarDays,
  Clock,
  Flag,
  Hourglass,
  ListChecks,
  Palette,
  Repeat,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import type { PaletteTone } from "@/app/lib/palette-color";
import type { TaskFormCardKey } from "@/app/lib/day-layout";

export const TASK_FORM_CARDS: Record<TaskFormCardKey, { icon: LucideIcon; tone: PaletteTone; nameKey: string }> = {
  dueDate: { icon: CalendarDays, tone: "amber", nameKey: "day.taskCard.dueDate" },
  priority: { icon: Flag, tone: "pink", nameKey: "day.taskCard.priority" },
  timeBlock: { icon: Clock, tone: "violet", nameKey: "day.taskCard.timeBlock" },
  list: { icon: ListChecks, tone: "green", nameKey: "day.taskCard.list" },
  description: { icon: AlignLeft, tone: "cyan", nameKey: "day.taskCard.description" },
  color: { icon: Palette, tone: "indigo", nameKey: "day.taskCard.color" },
  reminder: { icon: Bell, tone: "amber", nameKey: "day.taskCard.reminder" },
  recurrence: { icon: Repeat, tone: "teal", nameKey: "day.taskCard.recurrence" },
  waitsOn: { icon: Hourglass, tone: "violet", nameKey: "day.editorTrigger" },
  invite: { icon: UserPlus, tone: "blue", nameKey: "day.editorAddMembers" },
};
