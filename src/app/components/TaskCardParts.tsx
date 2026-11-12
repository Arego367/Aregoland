import { useTranslation } from "@/i18n/react";
import type { Task, TaskPhoto } from "@/app/types";
import { useAttachmentDataUrl } from "@/app/hooks/use-chat-media";
import { ownShareableName } from "@/app/lib/app-helpers";

/**
 * The pieces every task card shares (card 0.1.119, 4698): the photo strip on
 * top and the line „Person · Fälligkeit" under the title. Alltag, a group's
 * card, its tasks page and the house draw their cards from these.
 */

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

/** „Sa., 14.11." in the app's language (a plain YYYY-MM-DD, read as a local day). */
export function shortDueDate(iso: string, lang: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang, { weekday: "short", day: "2-digit", month: "2-digit" });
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

/** The line under the title: who does it · when it is due, and an optional tag. */
export function PersonDueLine({ names, dueDate, tag }: { names: readonly string[]; dueDate?: string; tag?: string }) {
  const { t, i18n } = useTranslation();
  const first = names[0] ?? "";
  const who = names.length > 1 ? t("day.taskPeopleMore", { name: first, count: names.length - 1 }) : first;
  const due = dueDate ? shortDueDate(dueDate, i18n.language) : "";
  if (!who && !due && !tag) return null;
  return (
    <span className="flex items-center gap-2 mt-1 text-xs text-fg-muted min-w-0">
      {first && <PersonBubble name={first} />}
      <span className="truncate">{[who, due].filter(Boolean).join(" · ")}</span>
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
