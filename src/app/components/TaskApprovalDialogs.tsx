/**
 * TaskApprovalDialogs (5.60) — die zwei Dialoge der Freigabe-Aufgaben:
 *
 *   - `TaskApprovalReportDialog`: das Mitglied meldet „erledigt", optional mit
 *     Foto-Beweis (komprimiert via `compressPhotoToDataUrl`, Blob landet in der
 *     Anhang-Ablage — hier wird nur das Foto GEWÄHLT, gespeichert/verschickt
 *     wird im DayView-Handler).
 *   - `TaskApprovalDecideDialog`: der Urheber prüft eine Meldung — Foto-Ansicht
 *     (async aus IndexedDB; fehlt es, sagt die Stelle das statt „lädt"),
 *     „Bestätigen" oder „Ablehnen" mit optionalem Text, der als normale
 *     1:1-Nachricht mit Aufgaben-Pille in den Chat geht (5.51).
 *
 * Container über AppDialog/BottomSheet — gleiche Hülle wie der Aufgaben-Editor.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Camera, Check, Clock, X } from "lucide-react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import type { Task, TaskInvitedMember } from "@/app/types";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { getAttachment, ATTACHMENT_EVENT } from "@/app/lib/group-attachments";
import { MissingAttachmentAction } from "@/app/components/MissingMediaNotice";

export interface ApprovalPhoto {
  dataUrl: string;
  mime: string;
}

/** Meldung des Mitglieds: „erledigt — bitte bestätigen", optional mit Foto. */
export function TaskApprovalReportDialog({
  task,
  onSubmit,
  onClose,
}: {
  task: Task;
  onSubmit: (photo: ApprovalPhoto | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [photo, setPhoto] = useState<ApprovalPhoto | null>(null);
  const [compressing, setCompressing] = useState(false);

  const ownerName = task.invitedMembers?.find(
    (m) => m.deviceId === task.invitedBy,
  )?.name;

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4">
        <div className="flex items-center justify-between mb-3">
          <DialogTitle className="text-base font-bold text-fg">
            {t("day.approvalReportTitle")}
          </DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-fg mb-1 font-medium truncate">{task.title}</p>
        <p className="text-xs text-fg-muted mb-4">
          {ownerName
            ? t("day.approvalReportHintNamed", { name: ownerName })
            : t("day.approvalReportHint")}
        </p>

        {/* Foto-Beweis (optional) — Muster PinboardComposeSheet (11.18) */}
        {photo ? (
          <div className="mb-4 flex items-start gap-3">
            <img
              src={photo.dataUrl}
              alt={t("day.approvalPhotoAlt")}
              className="w-24 h-24 object-cover rounded-xl border border-line"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPhoto(null)}
            >
              {t("day.approvalPhotoRemove")}
            </Button>
          </div>
        ) : (
          <label className="mb-4 flex items-center gap-2 px-4 py-3 rounded-xl bg-surface border border-line border-dashed text-sm text-fg-muted cursor-pointer hover:text-fg focus-within:ring-2 focus-within:ring-accent">
            <Camera size={16} aria-hidden="true" />
            {compressing ? t("day.approvalPhotoCompressing") : t("day.approvalPhotoAdd")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setCompressing(true);
                try {
                  const dataUrl = await compressPhotoToDataUrl(file);
                  setPhoto({ dataUrl, mime: "image/jpeg" });
                } catch { /* kaputtes Bild — Auswahl bleibt leer */ }
                setCompressing(false);
              }}
            />
          </label>
        )}

        <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t("day.editorCancel")}
          </Button>
          <Button onClick={() => onSubmit(photo)} disabled={compressing}>
            {t("day.approvalReportSubmit")}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/**
 * Foto-Beweis-Ansicht — liest async aus IndexedDB und tauscht das Foto ein,
 * sobald es ankommt.
 *
 * Fehlt es, sagt die Stelle den ZUSTAND („nicht angekommen"), keinen Vorgang
 * (P14): ob die Chunks gerade unterwegs sind oder dieses Gerät nie ein Ziel
 * war, kann sie nicht unterscheiden — ein „lädt" wäre im zweiten Fall für
 * immer falsch. Dazu, was der Mensch trotzdem tun kann.
 */
function ApprovalProofPhoto({ attachmentId, taskId, memberName }: { attachmentId: string; taskId: string; memberName: string }) {
  const { t } = useTranslation();
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getAttachment(attachmentId).then((blob) => {
        if (cancelled) return;
        if (blob) setDataUrl(blob.dataUrl);
        setChecked(true);
      });
    };
    load();
    window.addEventListener(ATTACHMENT_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(ATTACHMENT_EVENT, load);
    };
  }, [attachmentId]);

  if (!dataUrl) {
    return (
      <div className="mb-4 min-h-32 rounded-xl bg-surface border border-line flex flex-col items-center justify-center gap-1 px-4 py-3 text-center">
        {checked && (
          <>
            <p className="text-sm text-fg">{t("day.approvalPhotoMissing")}</p>
            <p className="text-xs text-fg-muted">{t("day.approvalPhotoMissingHint", { name: memberName })}</p>
            <MissingAttachmentAction attachmentId={attachmentId} groupId={taskId} scope="task" className="mt-2 flex items-center gap-2 p-2 rounded-lg bg-current/10 text-xs" />
          </>
        )}
      </div>
    );
  }
  return (
    <img
      src={dataUrl}
      alt={t("day.approvalPhotoAlt")}
      className="mb-4 max-h-64 w-auto rounded-xl border border-line object-contain"
    />
  );
}

/** Prüfung des Urhebers: Meldung ansehen → bestätigen oder ablehnen (+ Text). */
export function TaskApprovalDecideDialog({
  task,
  member,
  onApprove,
  onReject,
  onClose,
}: {
  task: Task;
  member: TaskInvitedMember;
  onApprove: () => void;
  /** `text` ist der optionale Ablehnungs-Text ("" = ohne Nachricht). */
  onReject: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [rejecting, setRejecting] = useState(false);
  const [rejectText, setRejectText] = useState("");

  const report = member.pendingApproval;
  const reportedLabel = report
    ? new Date(report.reportedAt).toLocaleString([], {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
      })
    : "";

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4">
        <div className="flex items-center justify-between mb-3">
          <DialogTitle className="text-base font-bold text-fg">
            {t("day.approvalDecideTitle")}
          </DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-fg mb-1 font-medium truncate">{task.title}</p>
        <p className="text-xs text-fg-muted mb-4 flex items-center gap-1.5">
          <Clock size={12} aria-hidden="true" />
          {t("day.approvalDecideReported", { name: member.name, time: reportedLabel })}
        </p>

        {report?.attachmentId && (
          <ApprovalProofPhoto attachmentId={report.attachmentId} taskId={task.id} memberName={member.name} />
        )}

        {rejecting ? (
          <>
            <TextField
              form="multiline"
              label={t("day.approvalRejectLabel")}
              value={rejectText}
              onChange={setRejectText}
              placeholder={t("day.approvalRejectPlaceholder")}
              hint={t("day.approvalRejectHint")}
              rows={3}
              autoFocus
              className="mb-3"
            />
            <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
              <Button variant="secondary" onClick={() => setRejecting(false)}>
                {t("day.editorCancel")}
              </Button>
              <Button variant="danger" onClick={() => onReject(rejectText.trim())}>
                {t("day.approvalRejectSend")}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
            <Button variant="danger" onClick={() => setRejecting(true)}>
              {t("day.approvalReject")}
            </Button>
            <Button onClick={onApprove}>
              <Check size={16} aria-hidden="true" className="me-1" />
              {t("day.approvalApprove")}
            </Button>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
