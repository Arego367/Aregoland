import { Check } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { Task, TaskPhoto } from "@/app/types";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { ownShareableName, resolvePeerLabel } from "@/app/lib/app-helpers";
import { yearIfOther } from "@/app/lib/date-field-format";
import { parseTaskOccurrenceId, taskDoneBy } from "@/app/lib/tasks";

/**
 * The pieces every task card shares (card 0.1.119, 4698): the photo strip on
 * top and the line „Person · Fälligkeit" under the title. Alltag, a group's
 * card, its tasks page and the house draw their cards from these.
 */

/**
 * The three card buttons in the template's size (12 px, narrow padding) — one
 * row at 360 px; narrower, the row wraps (`flex-wrap`) and the words stay whole
 * (6582cl: the house's card shrank them to „Anneh / men" instead).
 */
export const CARD_BUTTON = "px-2.5 text-xs";

/** All photos side by side, one strip as wide as the card. */
export function TaskPhotoStrip({ photos }: { photos: readonly TaskPhoto[] }) {
  return (
    <div className="flex gap-1 h-24" aria-hidden="true">
      {photos.map((p) => <StripPhoto key={p.attachmentId} attachmentId={p.attachmentId} />)}
    </div>
  );
}

function StripPhoto({ attachmentId }: { attachmentId: string }) {
  const { url } = useAttachmentDataUrl(attachmentId);
  return url
    ? <img src={url} alt="" className="flex-1 min-w-0 h-full object-cover" />
    : <span className="flex-1 min-w-0 h-full bg-surface-2" />;
}

/** „Sa., 14.11." in the app's language (a plain YYYY-MM-DD, read as a local day), with the year when it is not this one. */
export function shortDueDate(iso: string, lang: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const day = new Date(y, m - 1, d);
  return day.toLocaleDateString(lang, { weekday: "short", day: "2-digit", month: "2-digit", ...yearIfOther(day) });
}

/** A round initial, as the people stand on a card. */
export function PersonBubble({ name }: { name: string }) {
  const letter = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <span aria-hidden="true" className="w-6 h-6 text-[10px] rounded-full flex items-center justify-center font-bold shrink-0 bg-accent-soft text-accent">
      {letter}
    </span>
  );
}

/**
 * The line under the title: who does it · when it is due, and an optional tag.
 * Too narrow, only the name gives way („Leonie Br… +3 · So., 26.12.2027",
 * 6582bc): how many more and the date are always read whole. The tag goes to
 * the next line when it does not fit beside them.
 */
export function PersonDueLine({ names, dueDate, tag }: { names: readonly string[]; dueDate?: string; tag?: string }) {
  const { t, i18n } = useTranslation();
  const first = names[0] ?? "";
  const more = names.length > 1 ? t("day.taskPeopleMore", { name: "", count: names.length - 1 }).trim() : "";
  const due = dueDate ? shortDueDate(dueDate, i18n.language) : "";
  if (!first && !due && !tag) return null;
  const tail = `${more && ` ${more}`}${first && due && " · "}${due}`;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs text-fg-muted min-w-0">
      <span className="flex items-center gap-2 min-w-0 max-w-full">
        {first && <PersonBubble name={first} />}
        <span className="flex min-w-0">
          <span className="truncate">{first}</span>
          {tail && <span className="shrink-0 whitespace-pre">{tail}</span>}
        </span>
      </span>
      {tag && (
        <span className="text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-surface-2 text-fg-muted shrink-0">{tag}</span>
      )}
    </span>
  );
}

/**
 * A personal or group task's people: the invited ones, others first; a task
 * without anybody invited is my own.
 */
export function TaskPersonLine({ task, myDeviceId, ownIds, dueDate }: {
  task: Task;
  myDeviceId: string;
  ownIds: Set<string>;
  dueDate?: string;
}) {
  const members = task.invitedMembers ?? [];
  const mine = (id: string) => id === myDeviceId || ownIds.has(id);
  const names = members.length
    ? [...members.filter((m) => !mine(m.deviceId)), ...members.filter((m) => mine(m.deviceId))].map((m) => String(m.name))
    : [String(ownShareableName())];
  return <PersonDueLine names={names} dueDate={dueDate} />;
}

/**
 * „Lea hat erledigt" (6659l): who else of the group did this task — of a
 * series on this card's day only. Under the person line, for everybody who
 * sees the card; it wraps. Nobody else yet, or called off: no line.
 */
export function TaskDoneByLine({ item, myDeviceId, ownIds }: { item: Task; myDeviceId: string; ownIds: Set<string> }) {
  const { t } = useTranslation();
  if (item.cancelledAt) return null;
  const people = taskDoneBy(item, parseTaskOccurrenceId(item.id)?.date, { deviceId: myDeviceId, own: ownIds });
  if (people.length === 0) return null;
  const name = (i: number) => resolvePeerLabel(people[i].id, people[i].name);
  return (
    <span className="flex items-start gap-1 mt-1 text-xs font-semibold text-fg">
      <Check size={14} aria-hidden="true" className="shrink-0 mt-px text-accent" />
      <span className="min-w-0 break-words">
        {people.length === 1
          ? t("day.taskDoneByOne", { name: name(0) })
          : people.length === 2
            ? t("day.taskDoneByTwo", { name: name(0), other: name(1) })
            : t("day.taskDoneByMore", { name: name(0), count: people.length - 1 })}
      </span>
    </span>
  );
}
