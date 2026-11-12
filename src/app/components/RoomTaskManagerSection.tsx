import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import SelectField from "./SelectField";
import MultiSelect from "./MultiSelect";
import { useTranslation } from "@/i18n/react";
import {
  Calendar as CalendarIcon,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Paperclip,
  Repeat,
  Tag as TagIcon,
  Trash2,
  Users as UsersIcon,
  CalendarDays,
} from "lucide-react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import AddEntryButton from "./AddEntryButton";
import TextField from "./TextField";
import NumberField from "./NumberField";
import Toggle, { ToggleTrack } from "./Toggle";
import { EntityManagerRow } from "./EntityManagerSheet";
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
  type RoomTaskInput,
  type RoomTaskPatch,
} from "@/app/lib/room-tasks";
import { buildRRule, parseRRule } from "@/app/lib/rrule";
import type { RecurrenceFreq } from "@/app/types";
import {
  uploadRoomTaskAttachment,
  downloadRoomTaskAttachment,
  deleteRoomTaskAttachment,
  isImageAttachment,
  isPdfAttachment,
  ACCEPTED_MIME_TYPES,
  UnsupportedMimeTypeError,
  AttachmentBridgeUnavailableError,
  AttachmentFolderMissingError,
  AttachmentPlatformGoneError,
  AttachmentTooLargeError,
  HouseStorageMissingError,
} from "@/app/lib/room-task-attachments";
import { spaceHasAttachmentStorage } from "@/app/lib/space-attachment-transfer";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import RoomTaskTemplatesSection from "./RoomTaskTemplatesSection";
import { PageCard, AlltagStagePills } from "./GroupTasksArea";
import { houseTaskStage, setHouseTaskStage, TASK_PLACES_EVENT, type AlltagStage } from "@/app/lib/task-places";
import type {
  RoomTask,
  RoomTaskAttachment,
  RoomTaskComment,
  RoomTaskProofVisibility,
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
  myDeviceId: string;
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

interface FormState {
  title: string;
  description: string;
  assignedTo: string[];
  dueDate: string;
  tags: string;
  proofRequired: boolean;
  proofVisibility: RoomTaskProofVisibility;
  // 1171a: Vorraum-Flag im Form-State.
  public: boolean;
  // 1172b: Wiederholung — Frequenz + Intervall. Custom-Mode nutzt `freq=DAILY`
  // mit dem gewählten Intervall (Tage/Wochen/Monate/Jahre werden auf das
  // passende FREQ gemappt: weeks→WEEKLY, months→MONTHLY, years→YEARLY).
  recurFreq: RecurFreq;
  recurInterval: number;
  recurUnit: 'days' | 'weeks' | 'months' | 'years';
  // 1172c: Belohnungs-Punkte. Nur relevant wenn das Feature im Raum aktiv
  // ist (siehe `isRewardActiveForSpace`); sonst beim Speichern als undefined
  // wegnormalisiert.
  rewardPoints: number;
}

type RecurFreq = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';

function recurrenceToFormState(rrule: string | undefined): {
  recurFreq: RecurFreq;
  recurInterval: number;
  recurUnit: 'days' | 'weeks' | 'months' | 'years';
} {
  const parsed = parseRRule(rrule ?? '');
  if (!parsed) return { recurFreq: 'NONE', recurInterval: 1, recurUnit: 'days' };
  const unitMap: Record<RecurrenceFreq, 'days' | 'weeks' | 'months' | 'years'> = {
    DAILY: 'days',
    WEEKLY: 'weeks',
    MONTHLY: 'months',
    YEARLY: 'years',
  };
  const unit = unitMap[parsed.freq];
  const interval = parsed.interval || 1;
  // Interval > 1 → Eigene; sonst die jeweilige Standard-Frequenz.
  if (interval === 1) {
    return { recurFreq: parsed.freq, recurInterval: 1, recurUnit: unit };
  }
  return { recurFreq: 'CUSTOM', recurInterval: interval, recurUnit: unit };
}

function formStateToRecurrence(form: Pick<FormState, 'recurFreq' | 'recurInterval' | 'recurUnit' | 'dueDate'>): string | undefined {
  if (form.recurFreq === 'NONE' || !form.dueDate) return undefined;
  if (form.recurFreq === 'CUSTOM') {
    const freq: RecurrenceFreq =
      form.recurUnit === 'weeks'
        ? 'WEEKLY'
        : form.recurUnit === 'months'
          ? 'MONTHLY'
          : form.recurUnit === 'years'
            ? 'YEARLY'
            : 'DAILY';
    return buildRRule({ freq, interval: Math.max(1, Math.floor(form.recurInterval)) });
  }
  return buildRRule({ freq: form.recurFreq, interval: 1 });
}

const EMPTY_FORM: FormState = {
  title: "",
  description: "",
  assignedTo: [],
  dueDate: "",
  tags: "",
  proofRequired: false,
  proofVisibility: "requester_and_assignee",
  public: false,
  recurFreq: 'NONE',
  recurInterval: 1,
  recurUnit: 'days',
  rewardPoints: 1,
};

function tagsFromString(input: string): string[] {
  return input
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function tagsToString(tags: string[]): string {
  return tags.join(", ");
}

function formatDate(iso: string | undefined, locale: string): string {
  if (!iso) return "";
  try {
    return new Date(iso + "T00:00:00").toLocaleDateString(locale, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return iso;
  }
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
  myDeviceId,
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
  const [showAddForm, setShowAddForm] = useState(false);
  const [addForm, setAddForm] = useState<FormState>(EMPTY_FORM);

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
    (kind: "remove" | "comment", msg: unknown) => {
      const recipients = loadRoomMemberIds(spaceId);
      window.dispatchEvent(
        new CustomEvent(`aregoland-send-room-task-${kind}`, {
          detail: { msg, recipientDeviceIds: recipients },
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

  const handleCreate = useCallback(
    (form: FormState) => {
      if (!form.title.trim()) return;
      const input: RoomTaskInput = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        assignedTo: form.assignedTo,
        dueDate: form.dueDate || undefined,
        proofRequired: form.proofRequired,
        proofVisibility: form.proofVisibility,
        tags: tagsFromString(form.tags),
        createdBy: myDeviceId,
        public: form.public,
        recurrence: formStateToRecurrence(form),
        rewardPoints: rewardActive && form.rewardPoints > 0
          ? Math.max(1, Math.floor(form.rewardPoints))
          : undefined,
      };
      const task = addRoomTask(spaceId, input);
      fanOutRoomTaskUpsert(spaceId, task);
      refresh();
    },
    [spaceId, myDeviceId, refresh, rewardActive],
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
        // 1172c: Punkte gutschreiben — nur Kind-Bearbeiter kriegen etwas
        // (siehe `awardRoomTaskCompletion`), Recurrence-Vorrücken zählt für
        // diese Instanz wie ein normales `done`.
        // 6.34a: `result.awarded` ist false, wenn dieses Vorkommen bereits
        // einmal Punkte vergeben hat (Reopen-Zyklus) — dann nicht erneut.
        if (result.awarded && prev?.rewardPoints && prev.assignedTo.length > 0) {
          awardRoomTaskCompletion(spaceId, prev.assignedTo, prev.rewardPoints, result.occurrenceId);
        }
        // Beim Vorrücken auf das nächste Vorkommen ist der alte Nachweis
        // hinfällig — Blob im Haus-Speicher best-effort entsorgen (Cleanup-Fehler werden
        // verschluckt, der Task-State ist bereits korrekt).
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
      // Blob im Haus-Speicher mit löschen (Best-Effort) — die Task-Löschung
      // selbst ist idempotent, deshalb darf das Löschen ruhig fehlschlagen.
      if (task?.proofAttachment) {
        try {
          await deleteRoomTaskAttachment(task.proofAttachment);
        } catch (err) {
          console.warn("[RoomTaskAttachment] delete failed:", err);
        }
      }
      removeRoomTask(spaceId, taskId);
      fanOutFlat("remove", {
        _t: "room_task_remove",
        spaceId,
        taskId,
        removedAt: new Date().toISOString(),
      });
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
        authorId: myDeviceId,
        text: trimmed,
      });
      fanOutFlat("comment", { _t: "room_task_comment", spaceId, comment });
      refresh();
    },
    [spaceId, myDeviceId, fanOutFlat, refresh],
  );

  /**
   * Nachweis-Upload (1158e). Verschlüsselt + lädt hoch, schreibt das
   * `proofAttachment`-Metadatum in den RoomTask und verteilt visibility-aware.
   * Wirft Fehler nach oben — Row zeigt sie inline an.
   */
  const handleUploadAttachment = useCallback(
    async (taskId: string, file: File) => {
      const task = loadRoomTasks(spaceId).find((t) => t.id === taskId);
      const attachment = await uploadRoomTaskAttachment({
        spaceId,
        file,
        uploadedBy: myDeviceId,
      });
      // Alten Anhang (falls vorhanden) aus dem Haus-Speicher räumen — Best-Effort.
      const prev = task?.proofAttachment;
      if (prev && prev.s3Key !== attachment.s3Key) {
        try {
          await deleteRoomTaskAttachment(prev);
        } catch (err) {
          console.warn("[RoomTaskAttachment] cleanup of previous failed:", err);
        }
      }
      handleUpdate(taskId, { proofAttachment: attachment });
    },
    [spaceId, myDeviceId, handleUpdate],
  );

  const handleRemoveAttachment = useCallback(
    async (taskId: string) => {
      const current = loadRoomTasks(spaceId).find((t) => t.id === taskId)?.proofAttachment;
      if (!current) return;
      try {
        await deleteRoomTaskAttachment(current);
      } catch (err) {
        console.warn("[RoomTaskAttachment] delete failed:", err);
      }
      handleUpdate(taskId, { proofAttachment: undefined });
    },
    [spaceId, handleUpdate],
  );

  const sortedTasks = useMemo(() => {
    // 1171a: Vorraum-Filter — Gäste sehen nur öffentliche Aufgaben.
    const visible = viewerRole === "guest"
      ? tasks.filter(t => t.public === true)
      : tasks;
    return [...visible].sort((a, b) => {
      const aDone = a.status === "done" || a.status === "rejected";
      const bDone = b.status === "done" || b.status === "rejected";
      if (aDone !== bDone) return aDone ? 1 : -1;
      const aDue = a.dueDate ?? "￿";
      const bDue = b.dueDate ?? "￿";
      if (aDue !== bDue) return aDue.localeCompare(bDue);
      return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
    });
  }, [tasks, viewerRole]);

  // 6.34a: Zähler aus derselben gast-gefilterten Liste wie die Anzeige
  // berechnen (`sortedTasks`), sonst verrät der Header einem Gast die echte
  // Gesamt- und Offen-Zahl inklusive nicht-öffentlicher Aufgaben.
  const openCount = sortedTasks.filter(
    (x) => x.status === "open" || x.status === "in_progress",
  ).length;
  const totalCount = sortedTasks.length;

  return (
    <div className="space-y-3">
      {/* Header mit Counter */}
      <div className="px-1 text-xs text-fg-muted font-medium">
        {t("spaces.roomTasks.counter", { open: openCount, total: totalCount })}
      </div>

      {/* Liste */}
      <div className="space-y-2">
        {sortedTasks.length === 0 && (
          <div className="text-center text-sm text-fg-muted py-6">
            {t("spaces.roomTasks.empty")}
          </div>
        )}
        {sortedTasks.map((task) => (
          <RoomTaskRow
            key={task.id}
            task={task}
            comments={comments
              .filter((c) => c.roomTaskId === task.id)
              .sort((a, b) => a.createdAt.localeCompare(b.createdAt))}
            members={members}
            memberMap={memberMap}
            myDeviceId={myDeviceId}
            myChildIdToName={myChildIdToName}
            locale={locale}
            rewardActive={rewardActive}
            onUpdate={(patch) => handleUpdate(task.id, patch)}
            onDelete={() => handleDelete(task.id)}
            onAddComment={(text) => handleAddComment(task.id, text)}
            onStatusChange={(status, comment) => {
              handleStatusChange(task.id, status);
              if (comment && comment.trim()) handleAddComment(task.id, comment);
            }}
            onUploadAttachment={(file) => handleUploadAttachment(task.id, file)}
            onRemoveAttachment={() => handleRemoveAttachment(task.id)}
          />
        ))}
      </div>

      {/* + Aufgabe (nur für Berechtigte) */}
      {canCreate && !showAddForm && (
        <AddEntryButton
          label={t("spaces.roomTasks.add")}
          onClick={() => {
            setAddForm(EMPTY_FORM);
            setShowAddForm(true);
          }}
        />
      )}
      {canCreate && showAddForm && (
        <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
          <RoomTaskFormFields
            form={addForm}
            members={members}
            onChange={setAddForm}
            rewardActive={rewardActive}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                handleCreate(addForm);
                setAddForm(EMPTY_FORM);
                setShowAddForm(false);
              }}
              disabled={!addForm.title.trim()}
              className="flex-1"
            >
              {t("spaces.roomTasks.save")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setAddForm(EMPTY_FORM);
                setShowAddForm(false);
              }}
              className="bg-surface-2 hover:bg-surface-2 text-fg-muted"
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}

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

interface RoomTaskRowProps {
  task: RoomTask;
  comments: RoomTaskComment[];
  members: Array<{ deviceId: string; displayName: string }>;
  memberMap: Map<string, string>;
  myDeviceId: string;
  /** 1158f: childId → Anzeigename meiner verknüpften Kinder, leer wenn ich kein Verwalter bin. */
  myChildIdToName: Map<string, string>;
  locale: string;
  /** 1172c: Belohnungs-Feature im Raum aktiv (Familien-Raum oder markiertes Kind). */
  rewardActive: boolean;
  onUpdate: (patch: RoomTaskPatch) => void;
  onDelete: () => void;
  onAddComment: (text: string) => void;
  onStatusChange: (status: RoomTaskStatus, comment?: string) => void;
  onUploadAttachment: (file: File) => Promise<void>;
  onRemoveAttachment: () => Promise<void>;
}

function RoomTaskRow({
  task,
  comments,
  members,
  memberMap,
  myDeviceId,
  myChildIdToName,
  locale,
  rewardActive,
  onUpdate,
  onDelete,
  onAddComment,
  onStatusChange,
  onUploadAttachment,
  onRemoveAttachment,
}: RoomTaskRowProps) {
  const { t } = useTranslation();

  const isCreator = task.createdBy === myDeviceId;
  const isAssignee = task.assignedTo.includes(myDeviceId);
  // 1158f — Tasks die an meine verknüpften Kinder gehen (ich selbst nicht
  // notwendigerweise Assignee/Creator). Bestimmt den „für [Kind]"-Marker und
  // sperrt Status-Aktionen für den Verwalter.
  const childAssignees = task.assignedTo
    .map((id) => ({ id, name: myChildIdToName.get(id) }))
    .filter((x): x is { id: string; name: string } => !!x.name);
  const isParentOfAssignee = childAssignees.length > 0;
  const canEdit = isCreator;

  const [form, setForm] = useState<FormState>(() => ({
    title: task.title,
    description: task.description ?? "",
    assignedTo: task.assignedTo,
    dueDate: task.dueDate ?? "",
    tags: tagsToString(task.tags),
    proofRequired: task.proofRequired,
    proofVisibility: task.proofVisibility,
    public: task.public ?? false,
    ...recurrenceToFormState(task.recurrence),
    rewardPoints: task.rewardPoints ?? 0,
  }));

  // Re-sync local form when the task changes from outside (P2P-Sync)
  useEffect(() => {
    setForm({
      title: task.title,
      description: task.description ?? "",
      assignedTo: task.assignedTo,
      dueDate: task.dueDate ?? "",
      tags: tagsToString(task.tags),
      proofRequired: task.proofRequired,
      proofVisibility: task.proofVisibility,
      public: task.public ?? false,
      ...recurrenceToFormState(task.recurrence),
      rewardPoints: task.rewardPoints ?? 0,
    });
  }, [task]);

  const [commentDraft, setCommentDraft] = useState("");
  const [rejectMode, setRejectMode] = useState(false);

  const formRecurrence = formStateToRecurrence(form);
  const dirty =
    form.title !== task.title ||
    (form.description || "") !== (task.description ?? "") ||
    JSON.stringify(form.assignedTo) !== JSON.stringify(task.assignedTo) ||
    (form.dueDate || "") !== (task.dueDate ?? "") ||
    form.tags !== tagsToString(task.tags) ||
    form.proofRequired !== task.proofRequired ||
    form.proofVisibility !== task.proofVisibility ||
    form.public !== (task.public ?? false) ||
    (formRecurrence ?? "") !== (task.recurrence ?? "") ||
    (form.rewardPoints || 0) !== (task.rewardPoints ?? 0);

  const saveEdits = () => {
    if (!form.title.trim()) return;
    onUpdate({
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      assignedTo: form.assignedTo,
      dueDate: form.dueDate || undefined,
      tags: tagsFromString(form.tags),
      proofRequired: form.proofRequired,
      proofVisibility: form.proofVisibility,
      public: form.public,
      recurrence: formRecurrence,
      // 6.34a: gleicher Guard wie in `handleCreate` — Punkte nur setzen, wenn
      // das Belohnungssystem für dieses Haus aktiv ist.
      rewardPoints: rewardActive && form.rewardPoints > 0
        ? Math.max(1, Math.floor(form.rewardPoints))
        : undefined,
    });
  };

  const statusBadge = (() => {
    const map: Record<RoomTaskStatus, { label: string; color: string }> = {
      open: {
        label: t("spaces.roomTasks.statusOpen"),
        color: "bg-surface-2 text-fg-muted",
      },
      in_progress: {
        label: t("spaces.roomTasks.statusInProgress"),
        color: "bg-accent-soft text-accent",
      },
      done: {
        label: t("spaces.roomTasks.statusDone"),
        color: "bg-accent-soft text-accent",
      },
      rejected: {
        label: t("spaces.roomTasks.statusRejected"),
        color: "bg-danger-soft text-danger",
      },
    };
    return map[task.status];
  })();

  const assigneeNames = task.assignedTo
    .map((id) => memberMap.get(id) ?? id)
    .join(", ");

  const preview = (
    <div className="min-w-0">
      <div className="flex items-center gap-2 min-w-0 flex-wrap">
        <span
          className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded ${statusBadge.color}`}
        >
          {statusBadge.label}
        </span>
        <span
          className={`text-sm font-semibold truncate ${task.status === "done" ? "line-through opacity-60" : ""}`}
        >
          {task.title}
        </span>
        {task.recurrence && (
          <Repeat
            size={12}
            className="text-icon-teal shrink-0"
            aria-label={t("spaces.roomTasks.recurringBadge")}
          />
        )}
        {/* 1158f — „für [Kindname]"-Marker, wenn die Task an mein verknüpftes
            Kind geht. Mehrere Kinder werden komma-separiert in eine Pill geschrieben. */}
        {isParentOfAssignee && !isAssignee && (
          <span className="text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-icon-violet-soft text-icon-violet">
            {t("spaces.roomTasks.forChild", {
              name: childAssignees.map((c) => c.name).join(", "),
            })}
          </span>
        )}
      </div>
      <div className="text-[11px] text-fg-muted mt-0.5 flex items-center gap-2 flex-wrap">
        {task.dueDate && (
          <span className="flex items-center gap-1">
            <CalendarIcon size={10} aria-hidden="true" />
            {formatDate(task.dueDate, locale)}
          </span>
        )}
        {task.assignedTo.length > 0 && (
          <span className="flex items-center gap-1 truncate">
            <UsersIcon size={10} aria-hidden="true" />
            <span className="truncate">{assigneeNames}</span>
          </span>
        )}
        {task.tags.length > 0 && (
          <span className="flex items-center gap-1">
            <TagIcon size={10} aria-hidden="true" />
            {task.tags.slice(0, 3).join(", ")}
          </span>
        )}
        {comments.length > 0 && (
          <span className="flex items-center gap-1">
            <MessageSquare size={10} aria-hidden="true" />
            {comments.length}
          </span>
        )}
        {/* 1172c: Belohnungs-Pille in der Vorschau-Zeile. */}
        {rewardActive && task.rewardPoints && task.rewardPoints > 0 && (
          <span className="flex items-center gap-1 text-warning" aria-label={t("spaces.roomTasks.rewardLabel", { points: task.rewardPoints })}>
            <span aria-hidden="true">⭐</span>
            {t("spaces.roomTasks.rewardShort", { points: task.rewardPoints })}
          </span>
        )}
      </div>
    </div>
  );

  const expanded = (
    <div className="space-y-3">
      {/* Edit-Felder (nur Aufgabensteller, sonst read-only Anzeige) */}
      {canEdit ? (
        <RoomTaskFormFields
          form={form}
          members={members}
          onChange={setForm}
          rewardActive={rewardActive}
        />
      ) : (
        <RoomTaskReadOnlyFields task={task} memberMap={memberMap} locale={locale} rewardActive={rewardActive} />
      )}

      {/* Save für Editier-Pfad */}
      {canEdit && dirty && (
        <Button size="sm" onClick={saveEdits} disabled={!form.title.trim()} block>
          {t("spaces.roomTasks.save")}
        </Button>
      )}

      {/* Nachweis-Block (1158e) — Upload für Assignee, Preview für Berechtigte */}
      <ProofSection
        task={task}
        isCreator={isCreator}
        isAssignee={isAssignee}
        myDeviceId={myDeviceId}
        onUploadAttachment={onUploadAttachment}
        onRemoveAttachment={onRemoveAttachment}
        onUpdate={onUpdate}
      />

      {/* Status-Workflow-Aktionen */}
      <StatusActions
        task={task}
        isCreator={isCreator}
        isAssignee={isAssignee}
        rejectMode={rejectMode}
        onSetRejectMode={setRejectMode}
        commentDraft={commentDraft}
        onSetCommentDraft={setCommentDraft}
        onChange={(status, comment) => {
          onStatusChange(status, comment);
          setRejectMode(false);
          setCommentDraft("");
        }}
      />

      {/* Kommentar-Reihe */}
      <div className="border-t border-line pt-3 space-y-2">
        <div className="text-[10px] uppercase tracking-wider text-fg-muted font-semibold">
          {t("spaces.roomTasks.commentsTitle", { count: comments.length })}
        </div>
        {comments.length === 0 && (
          <div className="text-xs text-fg-muted italic">
            {t("spaces.roomTasks.commentsEmpty")}
          </div>
        )}
        {comments.map((c) => (
          <div
            key={c.id}
            className="text-xs bg-background border border-line rounded-lg p-2"
          >
            <div className="flex items-center justify-between text-[10px] text-fg-muted mb-1">
              <span className="font-semibold text-fg-muted">
                {memberMap.get(c.authorId) ?? c.authorId}
              </span>
              <span>{formatDateTime(c.createdAt, locale)}</span>
            </div>
            <div className="text-fg-muted whitespace-pre-wrap break-words">
              {c.text}
            </div>
          </div>
        ))}

        {!rejectMode && (
          <div className="flex gap-2">
            <TextField
              value={commentDraft}
              onChange={setCommentDraft}
              placeholder={t("spaces.roomTasks.commentPlaceholder")}
              ariaLabel={t("spaces.roomTasks.commentPlaceholder")}
              size="sm"
              className="flex-1"
            />
            <button
              onClick={() => {
                onAddComment(commentDraft);
                setCommentDraft("");
              }}
              disabled={!commentDraft.trim()}
              className="px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 disabled:bg-surface disabled:text-fg-muted text-xs text-fg-muted font-semibold transition-colors"
            >
              {t("spaces.roomTasks.commentSend")}
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <EntityManagerRow
      entryId={`raum-aufgabe:${task.id}`}
      preview={preview}
      expandedContent={expanded}
      onDelete={onDelete}
      deleteTitle={t("spaces.roomTaskDeleteTitle", { title: task.title })}
      deleteFinal={t("spaces.roomTaskDeleteFinal", { title: task.title })}
    />
  );
}

// ── StatusActions ───────────────────────────────────────────────────────────

interface StatusActionsProps {
  task: RoomTask;
  isCreator: boolean;
  isAssignee: boolean;
  rejectMode: boolean;
  onSetRejectMode: (v: boolean) => void;
  commentDraft: string;
  onSetCommentDraft: (v: string) => void;
  onChange: (status: RoomTaskStatus, comment?: string) => void;
}

function StatusActions({
  task,
  isCreator,
  isAssignee,
  rejectMode,
  onSetRejectMode,
  commentDraft,
  onSetCommentDraft,
  onChange,
}: StatusActionsProps) {
  const { t } = useTranslation();

  const buttons: Array<{
    key: string;
    label: string;
    color: string;
    onClick: () => void;
  }> = [];

  const hasProof = !!task.proofAttachment;
  // 1158e: Bei proofRequired muss erst ein Nachweis hoch, bevor der
  // Aufgabensteller akzeptieren kann. Der Zugewiesene darf in dem Fall
  // nicht direkt auf "Erledigt" — Workflow geht über Creator-Akzeptanz.
  const blockAssigneeDone = task.proofRequired && !hasProof;

  // Assignee-Aktionen
  if (isAssignee) {
    if (task.status === "open") {
      buttons.push({
        key: "accept",
        label: t("spaces.roomTasks.actionAccept"),
        color: "bg-accent hover:bg-accent text-accent-fg",
        onClick: () => onChange("in_progress"),
      });
      buttons.push({
        key: "decline",
        label: t("spaces.roomTasks.actionDecline"),
        color: "bg-surface-2 hover:bg-surface-2 text-fg-muted",
        onClick: () => onSetRejectMode(true),
      });
    } else if (task.status === "in_progress" && !task.proofRequired) {
      // Ohne Nachweis-Pflicht darf der Zugewiesene direkt auf erledigt.
      buttons.push({
        key: "done",
        label: t("spaces.roomTasks.actionDone"),
        color: "bg-accent hover:bg-accent text-accent-fg",
        onClick: () => onChange("done"),
      });
    }
  }

  // Creator-Aktionen
  if (isCreator) {
    // 1158e: Nachweis vorhanden + Status nicht abgeschlossen → Akzeptanz-Schritt.
    if (hasProof && (task.status === "open" || task.status === "in_progress")) {
      buttons.push({
        key: "proof_accept",
        label: t("spaces.roomTasks.proofAccept"),
        color: "bg-accent hover:bg-accent text-accent-fg",
        onClick: () => onChange("done"),
      });
      buttons.push({
        key: "proof_reject",
        label: t("spaces.roomTasks.proofReject"),
        color: "bg-danger hover:bg-danger/90 text-danger-fg",
        onClick: () => onSetRejectMode(true),
      });
    }
    if (task.status === "done") {
      buttons.push({
        key: "reopen",
        label: t("spaces.roomTasks.actionReopen"),
        color: "bg-surface-2 hover:bg-surface-2 text-fg-muted",
        onClick: () => onChange("in_progress"),
      });
    }
    if (task.status === "rejected") {
      buttons.push({
        key: "reopen2",
        label: t("spaces.roomTasks.actionReopen"),
        color: "bg-surface-2 hover:bg-surface-2 text-fg-muted",
        onClick: () => onChange("open"),
      });
    }
  }

  const showAwaitingProofHint =
    isAssignee && task.status === "in_progress" && blockAssigneeDone;
  const showAwaitingReviewHint =
    isAssignee && task.status === "in_progress" && hasProof && task.proofRequired;

  if (
    buttons.length === 0 &&
    !rejectMode &&
    !showAwaitingProofHint &&
    !showAwaitingReviewHint
  )
    return null;

  if (rejectMode) {
    return (
      <div className="rounded-lg border border-danger/30 bg-danger-soft p-3 space-y-2">
        <div className="text-xs text-danger font-semibold">
          {t("spaces.roomTasks.rejectReasonTitle")}
        </div>
        <TextField
          value={commentDraft}
          onChange={onSetCommentDraft}
          ariaLabel={t("spaces.roomTasks.rejectReasonPlaceholder")}
          placeholder={t("spaces.roomTasks.rejectReasonPlaceholder")}
          size="sm"
        />
        <div className="flex gap-2">
          <Button
            variant="danger"
            size="sm"
            onClick={() => onChange("rejected", commentDraft)}
            className="flex-1 text-xs"
          >
            {t("spaces.roomTasks.rejectConfirm")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onSetRejectMode(false);
              onSetCommentDraft("");
            }}
            className="bg-surface-2 hover:bg-surface-2 text-fg-muted text-xs"
          >
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {showAwaitingProofHint && (
        <div className="text-[11px] text-warning">
          {t("spaces.roomTasks.proofRequiredHint")}
        </div>
      )}
      {showAwaitingReviewHint && (
        <div className="text-[11px] text-accent">
          {t("spaces.roomTasks.proofAwaitingReview")}
        </div>
      )}
      {buttons.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {buttons.map((b) => (
            <button
              key={b.key}
              onClick={b.onClick}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${b.color}`}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── ProofSection: Upload + Preview für Raum-Task-Nachweise (1158e) ──────────

interface ProofSectionProps {
  task: RoomTask;
  isCreator: boolean;
  isAssignee: boolean;
  myDeviceId: string;
  onUploadAttachment: (file: File) => Promise<void>;
  onRemoveAttachment: () => Promise<void>;
  onUpdate: (patch: RoomTaskPatch) => void;
}

function ProofSection({
  task,
  isCreator,
  isAssignee,
  myDeviceId,
  onUploadAttachment,
  onRemoveAttachment,
  onUpdate,
}: ProofSectionProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const attachment = task.proofAttachment;
  const canSeeProof =
    !!attachment &&
    (task.proofVisibility === "whole_space" ||
      isCreator ||
      attachment.uploadedBy === myDeviceId ||
      task.assignedTo.includes(myDeviceId));

  const canUpload =
    isAssignee &&
    task.status !== "done" &&
    (task.proofRequired || !!attachment); // freiwillig, wenn keine Pflicht — über Toggle abgedeckt

  // Wenn weder Upload-Möglichkeit noch Sicht — Section komplett aus.
  if (!canUpload && !canSeeProof) return null;

  const pickFile = () => {
    setError(null);
    // 3475: Aregoland keeps no proofs — without house storage, say where it is
    // set up instead of letting the person pick a file that cannot go anywhere.
    if (!spaceHasAttachmentStorage(task.spaceId)) {
      setError(t("spaces.houseStorageMissing"));
      return;
    }
    fileInputRef.current?.click();
  };

  const onFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // reset input
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      await onUploadAttachment(file);
      // Re-Upload aus 'rejected' bringt die Aufgabe automatisch zurück
      // in den Prüf-Modus.
      if (task.status === "rejected") {
        onUpdate({ status: "in_progress" });
      }
    } catch (err) {
      if (err instanceof UnsupportedMimeTypeError) {
        setError(t("spaces.roomTasks.proofUnsupportedType"));
      } else if (err instanceof HouseStorageMissingError) {
        setError(t("spaces.houseStorageMissing"));
      } else if (err instanceof AttachmentBridgeUnavailableError) {
        setError(t("spaces.roomTasks.proofUploadBridgeOffline"));
      } else if (err instanceof AttachmentTooLargeError) {
        setError(t("spaces.roomTasks.proofTooLarge", { mb: Math.round(err.limitBytes / (1024 * 1024)) }));
      } else {
        console.error("[ProofUpload] Fehler:", err);
        setError(t("spaces.roomTasks.proofError"));
      }
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    setUploading(true);
    try {
      await onRemoveAttachment();
    } catch (err) {
      console.error("[ProofRemove] Fehler:", err);
      setError(t("spaces.roomTasks.proofError"));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="rounded-lg border border-line bg-background p-3 space-y-2">
      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-fg-muted font-semibold">
        <Paperclip size={12} aria-hidden="true" />
        {t("spaces.roomTasks.proofTitle")}
      </div>

      {attachment && canSeeProof && (
        <ProofPreview attachment={attachment} myDeviceId={myDeviceId} />
      )}
      {attachment && !canSeeProof && (
        <div className="text-[11px] text-fg-muted italic">
          {t("spaces.roomTasks.proofRestrictedHint")}
        </div>
      )}

      {canUpload && (
        <div className="flex flex-wrap gap-2 items-center">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept={ACCEPTED_MIME_TYPES.join(",")}
            onChange={onFileChosen}
          />
          <Button
            size="sm"
            onClick={pickFile}
            disabled={uploading}
            className="text-xs"
          >
            {uploading
              ? t("spaces.roomTasks.proofUploading")
              : attachment
                ? t("spaces.roomTasks.proofReplace")
                : t("spaces.roomTasks.proofUpload")}
          </Button>
          {attachment && attachment.uploadedBy === myDeviceId && (
            <button
              type="button"
              onClick={handleRemove}
              disabled={uploading}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-2 text-xs text-fg-muted font-medium transition-colors disabled:opacity-50"
            >
              <Trash2 size={12} aria-hidden="true" />
              {t("spaces.roomTasks.proofRemove")}
            </button>
          )}
        </div>
      )}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
          Hochladen/Öffnen — sonst bliebe er beim Erscheinen stumm. */}
      <LiveRegion tone="assertive">
        {error && <div className="text-[11px] text-danger">{error}</div>}
      </LiveRegion>
    </div>
  );
}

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

// ── Read-Only-Anzeige für Nicht-Aufgabensteller ─────────────────────────────

interface RoomTaskReadOnlyFieldsProps {
  task: RoomTask;
  memberMap: Map<string, string>;
  locale: string;
  rewardActive: boolean;
}

function RoomTaskReadOnlyFields({
  task,
  memberMap,
  locale,
  rewardActive,
}: RoomTaskReadOnlyFieldsProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2 text-sm">
      {task.description && (
        <div className="text-fg-muted whitespace-pre-wrap">{task.description}</div>
      )}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <div className="text-fg-muted mb-0.5">{t("spaces.roomTasks.fieldAssigned")}</div>
          <div className="text-fg-muted">
            {task.assignedTo.length > 0
              ? task.assignedTo.map((id) => memberMap.get(id) ?? id).join(", ")
              : "–"}
          </div>
        </div>
        <div>
          <div className="text-fg-muted mb-0.5">{t("spaces.roomTasks.fieldDueDate")}</div>
          <div className="text-fg-muted">
            {task.dueDate ? formatDate(task.dueDate, locale) : "–"}
          </div>
        </div>
        {task.tags.length > 0 && (
          <div className="col-span-2">
            <div className="text-fg-muted mb-0.5">{t("spaces.roomTasks.fieldTags")}</div>
            <div className="flex flex-wrap gap-1">
              {task.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded bg-surface-2 text-fg-muted text-[11px]"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}
        {task.proofRequired && (
          <div className="col-span-2 text-warning text-[11px]">
            {t("spaces.roomTasks.proofRequiredHint")}
          </div>
        )}
        {rewardActive && task.rewardPoints && task.rewardPoints > 0 && (
          <div className="col-span-2">
            <div className="text-fg-muted mb-0.5">{t("spaces.roomTasks.fieldReward")}</div>
            <div className="text-warning flex items-center gap-1">
              <span aria-hidden="true">⭐</span>
              {t("spaces.roomTasks.rewardValue", { points: task.rewardPoints })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Edit-Form-Felder (geteilt zwischen Add und Edit) ────────────────────────

interface RoomTaskFormFieldsProps {
  form: FormState;
  members: Array<{ deviceId: string; displayName: string }>;
  onChange: (next: FormState) => void;
  /** 1172c: Belohnungs-Feature im Raum aktiv (Familien-Raum oder markiertes Kind). */
  rewardActive: boolean;
}

function RoomTaskFormFields({ form, members, onChange, rewardActive }: RoomTaskFormFieldsProps) {
  const { t } = useTranslation();
  // Feld-Ids — die sichtbare Beschriftung haengt per `htmlFor` daran.
  const fieldIdBase = useId();
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    onChange({ ...form, [key]: value });
  };

  return (
    <div className="space-y-3">
      <TextField
        value={form.title}
        onChange={(v) => update("title", v)}
        label={t("spaces.roomTasks.fieldTitle")}
        placeholder={t("spaces.roomTasks.fieldTitlePlaceholder")}
        size="sm"
      />

      <TextField
        form="multiline"
        value={form.description}
        onChange={(v) => update("description", v)}
        label={t("spaces.roomTasks.fieldDescription")}
        placeholder={t("spaces.roomTasks.fieldDescriptionPlaceholder")}
        rows={2}
        size="sm"
      />

      <div>
        {/* Kein `<label>` mehr: es hing an keinem Bedienelement (`htmlFor` fehlte)
            und war damit nur fett gesetzter Text. Den Screenreader-Namen trägt
            jetzt die Gruppe selbst (`ariaLabel`). */}
        <p className="block text-[11px] text-fg-muted mb-1 font-medium">
          {t("spaces.roomTasks.fieldAssigned")}
        </p>
        {members.length === 0 ? (
          <div className="text-[11px] text-fg-muted italic">
            {t("spaces.roomTasks.noMembers")}
          </div>
        ) : (
          /* Mehrere aus einer festen Menge → Mehrfachauswahl (0.1.38), Form
             „Liste mit Häkchen": wie viele Mitglieder ein Raum hat, ist offen,
             und Anzeigenamen sind beliebig lang — die Pillen-Reihe trägt das
             nicht. Von Hand war der gewählte Name die VOLLE Akzent-Fläche
             (`bg-accent text-accent-fg`); das ist die Lautstärke der EINEN
             Haupt-Aktion und kein Auswahl-Zustand (0.1.7), gewählt ist die
             weiche Tönung aus dem Baustein. Der bringt zugleich 44 px,
             `aria-checked` und den Stand als Wörter mit — vorher trug die
             Pille `px-2 py-1` (weit unter dem Tap-Ziel) und meldete der
             Sprachausgabe ihren Zustand überhaupt nicht. */
          <MultiSelect
            form="list"
            ariaLabel={t("spaces.roomTasks.fieldAssigned")}
            options={members.map((m) => ({ value: m.deviceId, label: m.displayName }))}
            value={form.assignedTo}
            onChange={(next) => update("assignedTo", next)}
            // Gezählt wird die Schnittmenge mit den Mitgliedern: in
            // `assignedTo` kann jemand stehen, der den Raum inzwischen
            // verlassen hat — „3 von 2" wäre kein Stand, sondern ein Fehler.
            summary={t("spaces.roomTasks.fieldAssignedSummary", {
              count: form.assignedTo.filter((id) => members.some((m) => m.deviceId === id)).length,
              total: members.length,
            })}
          />
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <TextField
          form="date"
          value={form.dueDate}
          onChange={(v) => update("dueDate", v)}
          label={t("spaces.roomTasks.fieldDueDate")}
          size="sm"
        />
        <TextField
          value={form.tags}
          onChange={(v) => update("tags", v)}
          label={t("spaces.roomTasks.fieldTags")}
          placeholder={t("spaces.roomTasks.fieldTagsPlaceholder")}
          size="sm"
        />
      </div>

      {/* 1172b — Wiederholung */}
      <div>
        <label htmlFor={`${fieldIdBase}-recur-freq`} className="block text-[11px] text-fg-muted mb-1 font-medium">
          {t("spaces.roomTasks.fieldRecurrence")}
        </label>
        <SelectField<RecurFreq>
          id={`${fieldIdBase}-recur-freq`}
          value={form.recurFreq}
          onChange={(v) => update("recurFreq", v)}
          disabled={!form.dueDate}
          options={[
            { value: "NONE", label: t("spaces.roomTasks.recurNone") },
            { value: "DAILY", label: t("spaces.roomTasks.recurDaily") },
            { value: "WEEKLY", label: t("spaces.roomTasks.recurWeekly") },
            { value: "MONTHLY", label: t("spaces.roomTasks.recurMonthly") },
            { value: "YEARLY", label: t("spaces.roomTasks.recurYearly") },
            { value: "CUSTOM", label: t("spaces.roomTasks.recurCustom") },
          ]}
        />
        {form.recurFreq === 'CUSTOM' && form.dueDate && (
          <div className="flex items-center gap-2 mt-2">
            <span className="text-[11px] text-fg-muted">
              {t("spaces.roomTasks.recurEvery")}
            </span>
            <NumberField
              ariaLabel={t("spaces.roomTasks.recurEvery")}
              min={1}
              value={form.recurInterval}
              onChange={(n) => update("recurInterval", Math.max(1, n ?? 1))}
              className="w-20"
            />
            <SelectField<FormState["recurUnit"]>
              value={form.recurUnit}
              onChange={(v) => update("recurUnit", v)}
              ariaLabel={t("spaces.roomTasks.fieldRecurrence")}
              className="flex-1"
              options={[
                { value: "days", label: t("spaces.roomTasks.recurUnitDays") },
                { value: "weeks", label: t("spaces.roomTasks.recurUnitWeeks") },
                { value: "months", label: t("spaces.roomTasks.recurUnitMonths") },
                { value: "years", label: t("spaces.roomTasks.recurUnitYears") },
              ]}
            />
          </div>
        )}
        {!form.dueDate && (
          <p className="text-[11px] text-fg-muted mt-1">
            {t("spaces.roomTasks.recurNeedsDueDate")}
          </p>
        )}
      </div>

      <div className="space-y-2">
        {/* An/aus für EINE Sache ist der Schalter (0.1.4) — das rohe Häkchen
            hielt kein Tap-Ziel und trug keinen sichtbaren Fokus-Ring. */}
        <div className="flex items-center gap-2">
          <Toggle
            checked={form.proofRequired}
            onChange={(v) => update("proofRequired", v)}
            aria-label={t("spaces.roomTasks.fieldProofRequired")}
          />
          <span className="text-xs text-fg-muted flex-1">{t("spaces.roomTasks.fieldProofRequired")}</span>
        </div>
        {form.proofRequired && (
          /* Genau EINE aus zwei. Von Hand trug die gewählte Möglichkeit die
             VOLLE Akzent-Fläche — die gehört der EINEN Haupt-Aktion, nicht
             einem gewählten Eintrag (0.1.7). Es wurde das Auswahl-Feld (0.1.32)
             und nicht die Pillen-Reihe (0.1.15), obwohl es nur zwei sind: die
             Reihe bricht nicht um und macht beide Pillen gleich breit —
             gemessen braucht „Aufgabensteller + Bearbeiter" allein 200 px, die
             Reihe damit 408 px, und der Behälter hier ist auf einem 375-px-Handy
             309 px breit, im `ms-6` noch 24 px weniger. Passt nicht in EINE
             Zeile, also Feld. Nebenbei hielten die alten Pillen mit `py-1` das
             Tap-Ziel nicht und trugen keine Auswahl-Rollen. */
          <div className="ms-6">
            <label
              id={`${fieldIdBase}-proof-visibility-label`}
              htmlFor={`${fieldIdBase}-proof-visibility`}
              className="block text-[11px] text-fg-muted mb-1"
            >
              {t("spaces.roomTasks.fieldProofVisibility")}
            </label>
            <SelectField<FormState["proofVisibility"]>
              id={`${fieldIdBase}-proof-visibility`}
              ariaLabelledBy={`${fieldIdBase}-proof-visibility-label`}
              size="sm"
              value={form.proofVisibility}
              onChange={(v) => update("proofVisibility", v)}
              options={[
                { value: "requester_and_assignee", label: t("spaces.roomTasks.proofVisibilityRequester") },
                { value: "whole_space", label: t("spaces.roomTasks.proofVisibilityWholeSpace") },
              ]}
            />
          </div>
        )}
      </div>

      {/* 1171a: Vorraum-Sicht — Aufgabe für Gäste sichtbar */}
      <button
        type="button"
        role="switch"
        aria-checked={form.public}
        onClick={() => update("public", !form.public)}
        className={`w-full min-h-[44px] flex items-center justify-between p-2.5 rounded-lg transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${form.public ? "bg-accent-soft text-accent ring-1 ring-accent/50" : "bg-background text-fg-muted hover:bg-surface"}`}
      >
        <span className="text-xs font-medium">{t('spaces.publicToggle')}</span>
        <ToggleTrack checked={form.public} />
      </button>

      {/* 1172c: Belohnung — nur in Familien-Räumen oder Räumen mit markiertem Kind */}
      {rewardActive && (
        <div className="rounded-lg bg-warning-soft border border-warning/30 p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-warning">
            <span aria-hidden="true">⭐</span>
            <span className="text-xs font-semibold">{t("spaces.roomTasks.fieldReward")}</span>
          </div>
          {/* Die Einheit („Punkte") gehört in den `unit`-Slot des Zahlen-Feldes
              (0.1.31), nicht als eigenes Wort daneben. */}
          <NumberField
            ariaLabel={t("spaces.roomTasks.fieldReward")}
            min={0}
            value={form.rewardPoints}
            onChange={(n) => update("rewardPoints", Math.max(0, Math.floor(n ?? 0)))}
            unit={t("spaces.roomTasks.fieldRewardSuffix")}
            className="w-40"
          />
          <p className="text-[11px] text-fg-muted leading-relaxed">
            {t("spaces.roomTasks.fieldRewardHint")}
          </p>
        </div>
      )}
    </div>
  );
}
