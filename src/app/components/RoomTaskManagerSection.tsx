import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import {
  FileText,
  Image as ImageIcon,
  Repeat,
  CalendarDays,
} from "lucide-react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import AddEntryButton from "./AddEntryButton";
import TextField from "./TextField";
import {
  loadRoomTasks,
  loadRoomTaskComments,
  addRoomTask,
  updateRoomTask,
  removeRoomTask,
  addRoomTaskComment,
  completeRoomTaskOccurrence,
  fanOutRoomTaskUpsert,
  loadRoomMemberIds,
  isRewardActiveForSpace,
  awardRoomTaskCompletion,
  roomTaskPhotoContainer,
  roomTaskFullRecipients,
  loadRoomTaskOwn,
  setRoomTaskOwn,
  type RoomTaskInput,
  type RoomTaskPatch,
} from "@/app/lib/room-tasks";
import {
  downloadRoomTaskAttachment,
  deleteRoomTaskAttachment,
  isImageAttachment,
  isPdfAttachment,
  AttachmentBridgeUnavailableError,
  AttachmentFolderMissingError,
  AttachmentPlatformGoneError,
} from "@/app/lib/room-task-attachments";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import RoomTaskTemplatesSection from "./RoomTaskTemplatesSection";
import TaskEditorModal, { type TaskEditorPatch, type ContactPickerEntry } from "./TaskEditorModal";
import { snoozeActions } from "./DayView";
import { CARD_BUTTON, PersonDueLine, TaskPhotoStrip } from "./TaskCardParts";
import { storeAndSendTaskPhotos } from "./task-photos";
import { roomTaskCommentIds } from "@/app/lib/room-task-devices";
import { houseTaskFields, houseTaskOwn } from "./house-task-split";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
import { loadTasks, loadTaskLists } from "@/app/lib/tasks";
import { loadTimeBlocksRaw } from "@/app/lib/block-dnd";
import { persistTimeBlockList, TIME_BLOCKS_CHANGED_EVENT } from "@/app/lib/time-blocks-store";
import { TimeBlockEditor } from "./TimeBlockEditor";
import { AnimatePresence } from "@/app/components/ui/motion";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import AppMenu from "./AppMenu";
import CollapsibleSection from "./CollapsibleSection";
import type { Task } from "@/app/types";
import { resolvePeerName } from "@/app/lib/app-helpers";
import { PageCard, AlltagStagePills } from "./GroupTasksArea";
import { houseTaskStage, setHouseTaskStage, TASK_PLACES_EVENT, type AlltagStage } from "@/app/lib/task-places";
import type {
  RoomTask,
  RoomTaskAttachment,
  RoomTaskComment,
  RoomTaskStatus,
} from "@/app/types";

// ── RoomTaskManagerSection ──────────────────────────────────────────────────
//
// Inline-Sektion für den Aufgaben-Tab im Räume-Screen (1158b). Folgt dem
// Manager-Pattern aus 5.43 (`EntityManagerRow` + gestrichelter Add-Button +
// zweistufiger Trash + Akkordeon-Aufklapp), nutzt aber **keine** Sheet-Hülle —
// die Sektion lebt direkt im Tab-Body (ohne Modal-Overlay). Storage und Sync
// kommen aus der Foundation 1158a (`room-tasks.ts`, `room-task-pending.ts`).

export interface RoomTaskManagerSectionProps {
  spaceId: string;
  /** 4698: the house's name, for „Nur Mitglieder von …" above its people. */
  spaceName: string;
  myDeviceId: string;
  /** 7167: every id of mine in this house — a task is the person's, not the one device's. */
  myIds: ReadonlySet<string>;
  /**
   * Mitglieder mit Anzeigenamen und Rolle. Rolle wird vom Aufgaben-Vorlagen-
   * Editor (1177) gebraucht, um Default-Assignee-Rollen anzubieten und beim
   * Anwenden die Vorauswahl zu treffen.
   */
  members: Array<{ deviceId: string; displayName: string; role: string }>;
  /** Aufgabe 1177: Custom-Rollen-Namen des Raums — fließen in den Default-Rollen-Picker der Vorlagen. */
  customRoleNames: string[];
  /** Darf der aktuelle Nutzer Aufgaben anlegen? Aus `createAllowed` (Foundation). */
  canCreate: boolean;
  /**
   * 1171a: Vorraum-Sicht — Rolle des Betrachters. Gäste sehen nur Aufgaben mit
   * `public === true`. Founder/Admin sehen alles, Custom-Rollen default ebenfalls
   * alles (Aufgaben haben kein eigenes Read-Permission-System).
   */
  viewerRole?: string;
}

function formatDateTime(iso: string, locale: string): string {
  try {
    return new Date(iso).toLocaleString(locale, {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function RoomTaskManagerSection({
  spaceId,
  spaceName,
  myDeviceId,
  myIds,
  members,
  customRoleNames,
  canCreate,
  viewerRole,
}: RoomTaskManagerSectionProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  const [tasks, setTasks] = useState<RoomTask[]>(() => loadRoomTasks(spaceId));
  const [comments, setComments] = useState<RoomTaskComment[]>(() =>
    loadRoomTaskComments(spaceId),
  );

  const refresh = useCallback(() => {
    setTasks(loadRoomTasks(spaceId));
    setComments(loadRoomTaskComments(spaceId));
  }, [spaceId]);

  useEffect(() => {
    refresh();
  }, [refresh, spaceId]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ spaceId: string }>).detail;
      if (!detail?.spaceId || detail.spaceId === spaceId) refresh();
    };
    window.addEventListener("aregoland:room-tasks-changed", handler);
    return () => window.removeEventListener("aregoland:room-tasks-changed", handler);
  }, [spaceId, refresh]);

  const memberMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.deviceId, m.displayName);
    return map;
  }, [members]);

  // 1158f — Verknüpfte Kinder lokal (aus `auth_ok`-Cache). Reaktiv auf
  // Verwalter-Eltern-Updates, damit der „für [Kind]"-Marker und das
  // Action-Lock direkt nach der Verknüpfung greifen.
  const [linkedChildrenVersion, setLinkedChildrenVersion] = useState(0);
  useEffect(() => {
    const refresh = () => setLinkedChildrenVersion((v) => v + 1);
    window.addEventListener("aregoland-linked-children-updated", refresh);
    return () => window.removeEventListener("aregoland-linked-children-updated", refresh);
  }, []);
  const myChildIdToName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of loadLinkedChildren()) map.set(c.childId, c.displayName);
    return map;
    // linkedChildrenVersion ist die Reaktions-Quelle — der Cache liegt im
    // localStorage und ändert sich beim `aregoland-linked-children-updated`-Event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedChildrenVersion]);

  /**
   * Fan-Out für non-upsert Pakete (`remove`, `comment`) — die enthalten
   * keinen Nachweis, deshalb gehen sie an alle Mitglieder. Für `upsert`
   * nutzen wir `fanOutRoomTaskUpsert` (visibility-aware Split, 1158e).
   */
  const fanOutFlat = useCallback(
    (kind: "remove" | "comment", msg: unknown, commentIds?: string[]) => {
      const recipients = loadRoomMemberIds(spaceId);
      window.dispatchEvent(
        new CustomEvent(`aregoland-send-room-task-${kind}`, {
          detail: { msg, recipientDeviceIds: recipients, commentIds },
        }),
      );
    },
    [spaceId],
  );

  // 1172c: Belohnungs-Feature im aktuellen Raum aktiv? Heuristik (Familien-
  // Raum oder mindestens ein markiertes Kind) lebt in `room-tasks.ts`. Wir
  // re-rechnen bei jedem Render — der Lookup ist localStorage-billig, und das
  // Feature kann sich live ändern, wenn ein Verwalter ein Kind markiert.
  const [rewardActiveBump, setRewardActiveBump] = useState(0);
  const rewardActive = useMemo(() => {
    void rewardActiveBump;
    return isRewardActiveForSpace(spaceId);
  }, [spaceId, rewardActiveBump]);
  useEffect(() => {
    const refreshRewardFlag = () => setRewardActiveBump((b) => b + 1);
    window.addEventListener("aregoland:spaces-changed", refreshRewardFlag);
    return () => window.removeEventListener("aregoland:spaces-changed", refreshRewardFlag);
  }, []);

  // 4698 (0.1.119): one window „Neue Aufgabe" for every kind — here only the
  // house's members, all preselected. The house's own form (with proof, tags
  // and „Auch für Gäste sichtbar") is gone; old records keep those fields.
  const [editor, setEditor] = useState<{ roomTaskId: string | null; initial: Task | null } | null>(null);
  const otherMembers = useMemo(() => members.filter((m) => m.deviceId && !myIds.has(m.deviceId)), [members, myIds]);
  // The id the house knows me by: what a new task, sub-task or comment names.
  const myMemberId = members.find((m) => myIds.has(m.deviceId))?.deviceId ?? myDeviceId;

  // 4454bv (P160): the Zeitblock stands in „Weitere Angaben" like a group
  // task's — also on a device without a block yet, where „Zeitblock anlegen"
  // opens the block editor on top, as the calendar's task editor does (5.58).
  // The blocks follow the store, also what another device sends.
  const [timeBlocks, setTimeBlocks] = useState(loadTimeBlocksRaw);
  useEffect(() => {
    const reload = () => setTimeBlocks(loadTimeBlocksRaw());
    window.addEventListener(TIME_BLOCKS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(TIME_BLOCKS_CHANGED_EVENT, reload);
  }, []);
  const [blockEditorOpen, setBlockEditorOpen] = useState(false);
  const blockCreatedRef = useRef<((blockId: string) => void) | null>(null);
  const lastCreatedBlockRef = useRef<string | null>(null);
  const openTimeBlockCreator = useCallback((onCreated: (blockId: string) => void) => {
    blockCreatedRef.current = onCreated;
    lastCreatedBlockRef.current = null;
    setBlockEditorOpen(true);
  }, []);
  // The editor reports the whole list; the first new block is the one just
  // made. Removed again in the same go, the task's pick is taken back.
  const handleBlockEditorSave = useCallback((next: typeof timeBlocks) => {
    const known = new Set(timeBlocks.map((b) => b.id));
    const fresh = next.find((b) => !known.has(b.id));
    persistTimeBlockList(next);
    setTimeBlocks(loadTimeBlocksRaw());
    if (!blockCreatedRef.current) return;
    if (fresh) {
      lastCreatedBlockRef.current = fresh.id;
      blockCreatedRef.current(fresh.id);
    } else if (lastCreatedBlockRef.current && !next.some((b) => b.id === lastCreatedBlockRef.current)) {
      lastCreatedBlockRef.current = null;
      blockCreatedRef.current("");
    }
  }, [timeBlocks]);
  const contacts: ContactPickerEntry[] = useMemo(
    () => otherMembers.map((m) => ({ deviceId: m.deviceId, displayName: resolvePeerName(m.deviceId, m.displayName), label: m.displayName })),
    [otherMembers],
  );
  const asTask = (task: RoomTask): Task => ({
    id: task.id,
    title: task.title,
    description: task.description,
    dueDate: task.dueDate,
    recurrence: task.recurrence,
    // 4894: what „Weitere Angaben" holds for a house task.
    reminders: task.reminders,
    priority: task.priority,
    color: task.color,
    requiresApproval: task.requiresApproval,
    photos: task.photos,
    parentTaskId: task.parentTaskId,
    // 4894u: the own list, time block and „Wartet auf …" of this device.
    ...loadRoomTaskOwn(spaceId)[task.id],
    status: task.status === "done" || task.status === "rejected" ? "done" : "open",
    createdAt: task.createdAt,
    invitedBy: myDeviceId,
    invitedMembers: task.assignedTo.map((id) => ({
      deviceId: myIds.has(id) ? myDeviceId : id, // the editor asks for this device
      name: resolvePeerName(id, memberMap.get(id)),
      status: "open" as const,
      updatedAt: task.updatedAt ?? task.createdAt,
    })),
  });

  const handleSave = useCallback(
    (roomTaskId: string | null, patch: TaskEditorPatch) => {
      const others = patch.invitedMemberIds ?? [];
      const assignedTo = others.length > 0 && patch.includeSelf !== false ? [...others, myMemberId] : others;
      const rewardPoints = rewardActive && (patch.rewardPoints ?? 0) > 0
        ? Math.max(1, Math.floor(patch.rewardPoints ?? 0))
        : undefined;
      if (roomTaskId) {
        const updated = updateRoomTask(spaceId, roomTaskId, {
          title: patch.title,
          description: patch.description,
          assignedTo,
          dueDate: patch.dueDate,
          recurrence: patch.recurrence,
          rewardPoints,
          ...houseTaskFields(patch),
        });
        if (updated) {
          fanOutRoomTaskUpsert(spaceId, updated);
          sendHousePhotos(spaceId, updated, patch, myDeviceId);
          setRoomTaskOwn(spaceId, updated.id, houseTaskOwn(patch));
        }
      } else {
        const input: RoomTaskInput = {
          title: patch.title,
          description: patch.description,
          assignedTo,
          dueDate: patch.dueDate,
          // CEO 4698v: no new proof can be asked for; tags and guest
          // visibility are no longer written.
          proofRequired: false,
          proofVisibility: "requester_and_assignee",
          tags: [],
          createdBy: myMemberId,
          recurrence: patch.recurrence,
          rewardPoints,
          ...houseTaskFields(patch),
        };
        const created = addRoomTask(spaceId, input);
        fanOutRoomTaskUpsert(spaceId, created);
        sendHousePhotos(spaceId, created, patch, myDeviceId);
        setRoomTaskOwn(spaceId, created.id, houseTaskOwn(patch));
      }
      setEditor(null);
      refresh();
    },
    [spaceId, myDeviceId, myMemberId, rewardActive, refresh],
  );

  /** 4894: a sub-task under a house task — its people and its visibility. */
  const handleAddSubtask = useCallback(
    (parentId: string, title: string) => {
      const parent = tasks.find((x) => x.id === parentId);
      if (!parent || parent.parentTaskId) return;
      const created = addRoomTask(spaceId, {
        title,
        assignedTo: parent.assignedTo,
        proofRequired: false,
        proofVisibility: "requester_and_assignee",
        tags: [],
        createdBy: myMemberId,
        parentTaskId: parent.id,
        visibleToAll: parent.visibleToAll !== false,
      });
      fanOutRoomTaskUpsert(spaceId, created);
      refresh();
    },
    [spaceId, tasks, myMemberId, refresh],
  );

  const handleUpdate = useCallback(
    (taskId: string, patch: RoomTaskPatch) => {
      const updated = updateRoomTask(spaceId, taskId, patch);
      if (!updated) return;
      fanOutRoomTaskUpsert(spaceId, updated);
      refresh();
    },
    [spaceId, refresh],
  );

  /**
   * 1172b — Status-Wechsel mit Recurrence-Vorrücken. Bei `done` auf einer
   * Aufgabe mit `recurrence` rückt `completeRoomTaskOccurrence` das `dueDate`
   * auf das nächste Vorkommen und setzt den Status zurück auf `open`. Ohne
   * Wiederholung bleibt der klassische Update-Pfad.
   */
  const handleStatusChange = useCallback(
    (taskId: string, status: RoomTaskStatus) => {
      if (status === "done") {
        const prev = tasks.find((t) => t.id === taskId);
        const result = completeRoomTaskOccurrence(spaceId, taskId);
        if (!result) return;
        fanOutRoomTaskUpsert(spaceId, result.task);
        // 1172c / 6.34a: points only for a child assignee, once per occurrence.
        if (result.awarded && prev?.rewardPoints && prev.assignedTo.length > 0) {
          awardRoomTaskCompletion(spaceId, prev.assignedTo, prev.rewardPoints, result.occurrenceId);
        }
        // Beim Vorrücken auf das nächste Vorkommen ist der alte Nachweis hinfällig.
        if (result.advanced && prev?.proofAttachment) {
          deleteRoomTaskAttachment(prev.proofAttachment).catch((err) => {
            console.warn("[RoomTaskAttachment] recurrence-advance cleanup failed:", err);
          });
        }
        refresh();
        return;
      }
      handleUpdate(taskId, { status });
    },
    [spaceId, tasks, handleUpdate, refresh],
  );

  const handleDelete = useCallback(
    async (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      // Blob im Haus-Speicher mit löschen (Best-Effort).
      if (task?.proofAttachment) {
        try {
          await deleteRoomTaskAttachment(task.proofAttachment);
        } catch (err) {
          console.warn("[RoomTaskAttachment] delete failed:", err);
        }
      }
      // 4894: a task goes with its sub-tasks (5.34) and its photos.
      for (const id of [taskId, ...tasks.filter((t) => t.parentTaskId === taskId).map((t) => t.id)]) {
        const commentIds = roomTaskCommentIds(spaceId, id);
        removeRoomTask(spaceId, id);
        fanOutFlat("remove", {
          _t: "room_task_remove",
          spaceId,
          taskId: id,
          removedAt: new Date().toISOString(),
        }, commentIds);
        void deleteAttachmentsForGroup(roomTaskPhotoContainer(spaceId, id), "task").catch(() => {});
        setRoomTaskOwn(spaceId, id, {});
      }
      setEditor(null);
      refresh();
    },
    [spaceId, tasks, fanOutFlat, refresh],
  );

  const handleAddComment = useCallback(
    (taskId: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const comment = addRoomTaskComment(spaceId, {
        roomTaskId: taskId,
        authorId: myMemberId,
        text: trimmed,
      });
      fanOutFlat("comment", { _t: "room_task_comment", spaceId, comment });
      refresh();
    },
    [spaceId, myMemberId, fanOutFlat, refresh],
  );

  const sortedTasks = useMemo(() => {
    // 1171a: Vorraum-Filter — Gäste sehen nur öffentliche Aufgaben.
    const visible = viewerRole === "guest"
      ? tasks.filter(t => t.public === true)
      : tasks;
    const sorted = [...visible].sort((a, b) => {
      const aDone = a.status === "done" || a.status === "rejected";
      const bDone = b.status === "done" || b.status === "rejected";
      if (aDone !== bDone) return aDone ? 1 : -1;
      const aDue = a.dueDate ?? "￿";
      const bDue = b.dueDate ?? "￿";
      if (aDue !== bDue) return aDue.localeCompare(bDue);
      return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    });
    // 4894: a sub-task stands right under its task (one whose task is not
    // here stands on its own).
    const ids = new Set(sorted.map((t) => t.id));
    const top = sorted.filter((t) => !t.parentTaskId || !ids.has(t.parentTaskId));
    return top.flatMap((t) => [t, ...sorted.filter((c) => c.parentTaskId === t.id)]);
  }, [tasks, viewerRole]);

  // 6.34a: Zähler aus derselben gast-gefilterten Liste wie die Anzeige.
  const openCount = sortedTasks.filter(
    (x) => x.status === "open" || x.status === "in_progress",
  ).length;
  const totalCount = sortedTasks.length;
  const editingTask = editor?.roomTaskId ? tasks.find((x) => x.id === editor.roomTaskId) : undefined;

  return (
    <div className="space-y-3">
      {/* Header mit Counter */}
      <div className="px-1 text-xs text-fg-muted font-medium">
        {t("spaces.roomTasks.counter", { open: openCount, total: totalCount })}
      </div>

      {/* Liste — the one task card (0.1.119) */}
      <div className="space-y-2">
        {sortedTasks.length === 0 && (
          <div className="text-center text-sm text-fg-muted py-6">
            {t("spaces.roomTasks.empty")}
          </div>
        )}
        {sortedTasks.map((task) => (
          <div key={task.id} className={task.parentTaskId && tasks.some((p) => p.id === task.parentTaskId) ? "ps-6" : undefined}>
          <HouseTaskCard
            task={task}
            comments={comments
              .filter((c) => c.roomTaskId === task.id)
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))}
            memberMap={memberMap}
            myDeviceId={myDeviceId}
            myIds={myIds}
            myChildIdToName={myChildIdToName}
            locale={locale}
            rewardActive={rewardActive}
            onOpen={myIds.has(task.createdBy) ? () => setEditor({ roomTaskId: task.id, initial: asTask(task) }) : undefined}
            onStatusChange={(status, comment) => {
              handleStatusChange(task.id, status);
              if (comment && comment.trim()) handleAddComment(task.id, comment);
            }}
            onLater={(until) => handleUpdate(task.id, { dueDate: until })}
            onAddComment={(text) => handleAddComment(task.id, text)}
            onReport={(on) => handleUpdate(task.id, on ? { reportedAt: new Date().toISOString() } : { reportedAt: undefined })}
          />
          </div>
        ))}
      </div>

      {/* + Aufgabe (nur für Berechtigte) */}
      {canCreate && (
        <AddEntryButton
          label={t("spaces.roomTasks.add")}
          onClick={() => setEditor({ roomTaskId: null, initial: null })}
        />
      )}

      {editor && (
        <TaskEditorModal
          initial={editor.initial}
          defaultInvitedMemberIds={otherMembers.map((m) => m.deviceId)}
          defaultIncludeSelf
          peopleHint={t("day.peopleFromGroup", { name: spaceName })}
          house={{ rewardActive, rewardPoints: editingTask?.rewardPoints ?? 0, name: spaceName, visibleToAll: editingTask?.visibleToAll }}
          myDeviceId={myDeviceId}
          contacts={contacts}
          samePerson={samePersonById}
          onSave={(patch) => handleSave(editor.roomTaskId, patch)}
          onSaveAsNew={canCreate ? (patch) => handleSave(null, patch) : undefined}
          // 4894: sub-tasks of a house task, made and opened here.
          allTasks={[...tasks.map(asTask), ...loadTasks()]}
          // 4894u: the own Liste, Zeitblock and „Wartet auf …" pick from this device's.
          lists={loadTaskLists()}
          timeBlocks={timeBlocks}
          onCreateTimeBlock={openTimeBlockCreator}
          calendarEvents={loadCalendarEvents()}
          onAddSubtask={editor.roomTaskId ? (title) => handleAddSubtask(editor.roomTaskId!, title) : undefined}
          onOpenSubtask={(sub) => setEditor({ roomTaskId: sub.id, initial: sub })}
          onDelete={editor.roomTaskId ? () => void handleDelete(editor.roomTaskId!) : undefined}
          onClose={() => setEditor(null)}
        />
      )}
      <AnimatePresence>
        {blockEditorOpen && (
          <TimeBlockEditor
            blocks={timeBlocks}
            onSave={handleBlockEditorSave}
            layer="stacked"
            onClose={() => {
              blockCreatedRef.current = null;
              lastCreatedBlockRef.current = null;
              setBlockEditorOpen(false);
            }}
          />
        )}
      </AnimatePresence>

      {/* Aufgabe 1177: Vorlagen-Sektion — wiederverwendbare Aufgaben-Sets. */}
      <RoomTaskTemplatesSection
        spaceId={spaceId}
        myDeviceId={myDeviceId}
        members={members}
        customRoleNames={customRoleNames}
        canManage={canCreate}
      />

      {/* 4698 (0.1.119): house tasks stand only here in the house; whether
          they also reach my Alltag is my stage, set at the bottom. */}
      <HouseAlltagCard spaceId={spaceId} />
    </div>
  );
}

/**
 * 4894: a house task's photos after the task — stored here (new ones) and
 * sent as attachments of its container to whoever gets the task whole.
 */
function sendHousePhotos(spaceId: string, task: RoomTask, patch: TaskEditorPatch, myDeviceId: string) {
  if (!patch.photos?.length) return;
  const to = roomTaskFullRecipients(spaceId, task).filter((id) => id !== myDeviceId);
  storeAndSendTaskPhotos({ id: roomTaskPhotoContainer(spaceId, task.id) } as Task, patch.photos, to, myDeviceId);
}

/** House members are one id each — two ids are the same person only when equal. */
const samePersonById = (a: string, b: string) => a === b;

/**
 * A house task as the one task card (0.1.119, 4698): an old proof photo as the
 * strip on top (CEO 4698v — read-only, its old visibility: a restricted one
 * reaches only its creator and assignees), the title, „Person · Fälligkeit"
 * with the state as a small tag, and the buttons — while open „Annehmen ·
 * Verschieben · Ablehnen", once taken „Erledigt · Verschieben · Ablehnen",
 * once done „Wieder öffnen". Only its creator taps it open to edit.
 */
export function HouseTaskCard({
  task,
  comments,
  memberMap,
  myDeviceId,
  myIds,
  myChildIdToName,
  locale,
  rewardActive,
  onOpen,
  onStatusChange,
  onLater,
  onAddComment,
  onReport,
}: {
  task: RoomTask;
  comments: RoomTaskComment[];
  memberMap: Map<string, string>;
  myDeviceId: string;
  myIds: ReadonlySet<string>;
  myChildIdToName: Map<string, string>;
  locale: string;
  rewardActive: boolean;
  onOpen?: () => void;
  onStatusChange: (status: RoomTaskStatus, comment?: string) => void;
  onLater: (until: string) => void;
  onAddComment: (text: string) => void;
  /**
   * 4894 („Erledigung muss ich bestätigen"): an assignee reports done
   * (`true`) or takes the report back; the creator declines (`false`).
   */
  onReport: (reported: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const isAssignee = task.assignedTo.some((id) => myIds.has(id));
  const isCreator = myIds.has(task.createdBy);
  // 1158f — a guardian sees the „für [Kind]" mark and no buttons for the child's task.
  const childNames = task.assignedTo.map((id) => myChildIdToName.get(id)).filter((n): n is string => !!n);
  const finished = task.status === "done" || task.status === "rejected";
  // 4894: where the creator confirms, an assignee's done is a report; the
  // creator doing it himself needs no confirmation.
  const needsConfirm = !!task.requiresApproval && !isCreator;
  const reported = !!task.reportedAt && !finished;
  const stateLabel: Record<RoomTaskStatus, string> = {
    open: t("spaces.roomTasks.statusOpen"),
    in_progress: t("spaces.roomTasks.statusInProgress"),
    done: t("spaces.roomTasks.statusDone"),
    rejected: t("spaces.roomTasks.statusRejected"),
  };
  const names = [
    ...task.assignedTo.filter((id) => !myIds.has(id)),
    ...task.assignedTo.filter((id) => myIds.has(id)),
  ].map((id) => memberMap.get(id) ?? id);
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const laterFrom = task.dueDate && task.dueDate > todayIso ? task.dueDate : todayIso;

  const head = (
    <>
      <span className={`text-sm font-semibold flex items-center gap-1.5 min-w-0 ${finished ? "line-through text-fg-muted" : "text-fg"}`}>
        <span className="truncate">{task.title}</span>
        {task.recurrence && <span id={`${id}-series`} className="contents"><Repeat size={12} className="text-icon-teal shrink-0" role="img" aria-label={t("spaces.roomTasks.recurringBadge")} /></span>}
      </span>
      <span id={`${id}-lines`} className="contents">
      <PersonDueLine names={names} dueDate={task.dueDate} tag={stateLabel[task.status]} />
      {(childNames.length > 0 && !isAssignee) || (rewardActive && (task.rewardPoints ?? 0) > 0) ? (
        <span className="flex items-center gap-2 mt-1 text-[11px] text-fg-muted flex-wrap">
          {childNames.length > 0 && !isAssignee && (
            <span className="uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-icon-violet-soft text-icon-violet text-[10px]">
              {t("spaces.roomTasks.forChild", { name: childNames.join(", ") })}
            </span>
          )}
          {rewardActive && (task.rewardPoints ?? 0) > 0 && (
            <span className="text-warning">⭐ {t("spaces.roomTasks.rewardShort", { points: task.rewardPoints })}</span>
          )}
        </span>
      ) : null}
      </span>
    </>
  );

  return (
    <div data-task-card="" data-photos={task.proofAttachment || task.photos?.length ? "" : undefined} className={`rounded-2xl border border-line overflow-hidden ${finished ? "bg-surface-2" : "bg-surface"}`}>
      {/* 4894: the one task card's photo strip, as a group task's. */}
      {!!task.photos?.length && <TaskPhotoStrip photos={task.photos} />}
      {task.proofAttachment && (
        <div className="h-24 overflow-hidden [&_img]:w-full [&_img]:h-24 [&_img]:object-cover">
          <ProofPreview attachment={task.proofAttachment} myDeviceId={myDeviceId} />
        </div>
      )}
      <div className="p-3">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            // The label replaces the head's content for a screen reader (7088).
            aria-label={t("day.taskOpenEditorNamed", { title: task.title })}
            aria-describedby={`${id}-series ${id}-lines`}
            className="w-full min-h-[44px] flex flex-col justify-center text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
          >
            {head}
          </button>
        ) : (
          <div className="min-h-[44px] flex flex-col justify-center">{head}</div>
        )}

        {isAssignee && !rejecting && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {finished ? (
              <Button variant="secondary" size="sm" className="flex-1" onClick={() => onStatusChange("open")}>
                {t("day.reopen")}
              </Button>
            ) : (
              <>
                {task.status === "open" ? (
                  <Button size="sm" className={CARD_BUTTON} onClick={() => onStatusChange("in_progress")}>
                    {t("spaces.roomTasks.actionAccept")}
                  </Button>
                ) : needsConfirm && reported ? (
                  <Button variant="secondary" size="sm" className={CARD_BUTTON} onClick={() => onReport(false)}>
                    {t("day.approvalWithdraw")}
                  </Button>
                ) : needsConfirm ? (
                  <Button size="sm" className={CARD_BUTTON} onClick={() => onReport(true)}>
                    {t("day.approvalReportSubmit")}
                  </Button>
                ) : (
                  <Button size="sm" className={CARD_BUTTON} onClick={() => onStatusChange("done")}>
                    {t("spaces.roomTasks.actionDone")}
                  </Button>
                )}
                <AppMenu
                  align="start"
                  trigger={
                    <Button variant="secondary" size="sm" className={CARD_BUTTON}>
                      <span className="sr-only">{t("day.cardSnoozeAria", { title: task.title })}</span>
                      <span aria-hidden="true">{t("day.cardSnooze")}</span>
                    </Button>
                  }
                  actions={snoozeActions(laterFrom, t, onLater)}
                />
                <Button variant="soft" tone="danger" size="sm" className={CARD_BUTTON} onClick={() => { setRejecting(true); setReason(""); }}>
                  {t("spaces.roomTasks.actionDecline")}
                </Button>
              </>
            )}
          </div>
        )}
        {reported && needsConfirm && (
          <p className="mt-2 text-xs font-semibold text-warning">{t("day.approvalPendingPill")}</p>
        )}
        {/* 4894: the creator confirms a report (done, points) or declines it (open again). */}
        {isCreator && reported && (
          <div className="flex gap-2 mt-2">
            <Button size="sm" className="flex-1" onClick={() => onStatusChange("done")}>
              {t("day.approvalApprove")}
            </Button>
            <Button variant="soft" tone="danger" size="sm" className="flex-1" onClick={() => onReport(false)}>
              {t("day.approvalReject")}
            </Button>
          </div>
        )}
        {!isAssignee && isCreator && finished && (
          <div className="flex gap-2 mt-2">
            <Button variant="secondary" size="sm" className="flex-1" onClick={() => onStatusChange("open")}>
              {t("day.reopen")}
            </Button>
          </div>
        )}
        {isAssignee && rejecting && (
          <div className="mt-2 rounded-lg border border-danger/30 bg-danger-soft p-3 space-y-2">
            <div className="text-xs text-danger font-semibold">{t("spaces.roomTasks.rejectReasonTitle")}</div>
            <TextField
              size="sm"
              ariaLabel={t("spaces.roomTasks.rejectReasonPlaceholder")}
              value={reason}
              onChange={setReason}
              placeholder={t("spaces.roomTasks.rejectReasonPlaceholder")}
            />
            <div className="flex gap-2">
              <Button variant="danger" size="sm" className="flex-1" onClick={() => { onStatusChange("rejected", reason); setRejecting(false); }}>
                {t("spaces.roomTasks.rejectConfirm")}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setRejecting(false)}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        )}

        {/* The task's comments stay — folded under the card. */}
        <div className="mt-2">
          <CollapsibleSection
            variant="inline"
            title={t("spaces.roomTasks.commentsTitle", { count: comments.length })}
            isOpen={commentsOpen}
            onToggle={() => setCommentsOpen((v) => !v)}
          >
            <div className="space-y-2 pt-1">
              {comments.length === 0 && <div className="text-xs text-fg-muted italic">{t("spaces.roomTasks.commentsEmpty")}</div>}
              {comments.map((c) => (
                <div key={c.id} className="text-xs bg-background border border-line rounded-lg p-2">
                  <div className="flex items-center justify-between text-[10px] text-fg-muted mb-1">
                    <span className="font-semibold text-fg-muted">{memberMap.get(c.authorId) ?? c.authorId}</span>
                    <span>{formatDateTime(c.createdAt, locale)}</span>
                  </div>
                  <div className="text-fg-muted whitespace-pre-wrap break-words">{c.text}</div>
                </div>
              ))}
              <div className="flex gap-2">
                <TextField
                  value={commentDraft}
                  onChange={setCommentDraft}
                  placeholder={t("spaces.roomTasks.commentPlaceholder")}
                  ariaLabel={t("spaces.roomTasks.commentPlaceholder")}
                  size="sm"
                  className="flex-1"
                />
                <Button variant="secondary" size="sm" disabled={!commentDraft.trim()} onClick={() => { onAddComment(commentDraft); setCommentDraft(""); }}>
                  {t("spaces.roomTasks.commentSend")}
                </Button>
              </div>
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}

function HouseAlltagCard({ spaceId }: { spaceId: string }) {
  const { t } = useTranslation();
  const [stage, setStage] = useState<AlltagStage>(() => houseTaskStage(spaceId));
  useEffect(() => {
    const reload = () => setStage(houseTaskStage(spaceId));
    reload();
    window.addEventListener(TASK_PLACES_EVENT, reload);
    return () => window.removeEventListener(TASK_PLACES_EVENT, reload);
  }, [spaceId]);
  return (
    <PageCard title={t("kreis.tasksInAlltag")} tone="teal" icon={CalendarDays}>
      <p className="text-xs text-fg-muted mb-2">{t("spaces.roomTasks.inAlltagHint")}</p>
      <AlltagStagePills value={stage} onChange={(next) => setHouseTaskStage(spaceId, next)} label={t("kreis.tasksInAlltag")} />
    </PageCard>
  );
}

// ── RoomTaskRow ─────────────────────────────────────────────────────────────

// ── ProofPreview ───────────────────────────────────────────────────────────

interface ProofPreviewProps {
  attachment: RoomTaskAttachment;
  myDeviceId: string;
}

function ProofPreview({ attachment, myDeviceId }: ProofPreviewProps) {
  const { t } = useTranslation();
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isImage = isImageAttachment(attachment);
  const isPdf = isPdfAttachment(attachment);

  // Lazy-Load: erst beim Klick herunterladen + entschlüsseln. Bei Bildern
  // mit kleinem Größenfilter (<3 MB) direkt inline laden für Preview-UX.
  useEffect(() => {
    let cancelled = false;
    let revoke: string | null = null;
    if (isImage && attachment.size < 3 * 1024 * 1024) {
      setLoading(true);
      setError(null);
      downloadRoomTaskAttachment(attachment, myDeviceId)
        .then((blob) => {
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          revoke = url;
          setObjectUrl(url);
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof AttachmentBridgeUnavailableError) {
            setError(t("spaces.roomTasks.proofBridgeOffline"));
          } else if (err instanceof AttachmentFolderMissingError) {
            setError(t("spaces.roomTasks.proofNoStorage"));
          } else if (err instanceof AttachmentPlatformGoneError) {
            setError(t("spaces.roomTasks.proofPlatformGone"));
          } else {
            console.error("[ProofPreview] Fehler:", err);
            setError(t("spaces.roomTasks.proofError"));
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }
    return () => {
      cancelled = true;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [attachment, myDeviceId, isImage, t]);

  const handleOpen = async () => {
    setLoading(true);
    setError(null);
    try {
      const blob = await downloadRoomTaskAttachment(attachment, myDeviceId);
      const url = URL.createObjectURL(blob);
      // Anker bauen: für Bilder neue Tab, für PDFs neue Tab, sonst Download.
      // isImage/isPdf only hold for whitelisted types, and the blob carries
      // the whitelisted type or application/octet-stream (never e.g. SVG/HTML
      // from the sender) — everything else only goes the download path.
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      if (isImage || isPdf) a.target = "_blank";
      else a.download = attachment.fileName || "nachweis";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      // 60 s offen halten — Browser kann Tab eventuell noch laden.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      if (err instanceof AttachmentBridgeUnavailableError) {
        setError(t("spaces.roomTasks.proofBridgeOffline"));
      } else if (err instanceof AttachmentFolderMissingError) {
        setError(t("spaces.roomTasks.proofNoStorage"));
      } else if (err instanceof AttachmentPlatformGoneError) {
        setError(t("spaces.roomTasks.proofPlatformGone"));
      } else {
        console.error("[ProofPreview] open failed:", err);
        setError(t("spaces.roomTasks.proofError"));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[11px] text-fg-muted">
        {isImage ? <ImageIcon size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
        <span className="truncate">{attachment.fileName || attachment.id}</span>
        <span className="text-fg-muted">
          · {(attachment.size / 1024).toFixed(0)} KB
        </span>
      </div>
      {isImage && objectUrl && (
        <button
          type="button"
          onClick={handleOpen}
          className="block w-full overflow-hidden rounded-lg border border-line bg-black/60"
        >
          <img
            src={objectUrl}
            alt={attachment.fileName}
            className="max-h-64 w-auto mx-auto object-contain"
          />
        </button>
      )}
      {(!isImage || !objectUrl) && (
        <button
          type="button"
          onClick={handleOpen}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 text-xs text-fg-muted font-semibold transition-colors disabled:opacity-50"
        >
          {loading
            ? t("spaces.roomTasks.proofLoading")
            : t("spaces.roomTasks.proofOpen")}
        </button>
      )}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
          Hochladen/Öffnen — sonst bliebe er beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {error && <div className="text-[11px] text-danger">{error}</div>}
      </LiveRegion>
    </div>
  );
}
