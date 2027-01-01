/**
 * GdprExportDialog — Vorab-Auswahl vor dem DSGVO-Datenexport (Aufgabe 832).
 *
 * Statt einer Obergrenze zeigt die App VOR dem Export, was rausgeht: Anzahl und
 * Größe, getrennt nach „Fotos & Videos" und „Sprachnachrichten", jeweils an/aus
 * wählbar — dieselben Begriffe wie beim Sicherungs-Motor (`cloudScopePhotos`/
 * `cloudScopeVoice`), damit der Nutzer nicht zwei Systeme lernen muss. Er
 * entscheidet über die Größe, nicht wir. Anhänge (PDF/ZIP) sind wie beim
 * Sicherungs-Motor immer dabei. Beim Bestätigen baut `downloadGdprArchive` das
 * ZIP (daten.json + Ordner medien/) und stößt den Download an.
 */
import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { Loader2 } from "lucide-react";
import { CenteredDialog, DialogTitle, type Layer } from "../ui/AppDialog";
import Button from "../Button";
import SettingRow from "../SettingRow";
import NoticeBox from "../NoticeBox";
import FileSaveResult from "../FileSaveResult";
import InlineError from "../InlineError";
import type { UserIdentity } from "@/app/auth/identity";
import { useFileSaves, type FileSaveShown } from "@/app/lib/save-file";
import { ACTIVE_PART, analyzeGdprMedia, downloadGdprArchive, type GdprMediaAnalysis, type GdprOtherChoice } from "@/app/lib/gdpr-export";

interface Props {
  open: boolean;
  onClose: () => void;
  identity: UserIdentity | null;
  /**
   * 2099b: the archive was built and the download was started. Separate from
   * `onClose`, which also fires when the person backs out — and the rescue step
   * in front of a wipe has to tell the two apart: after a cancelled export its
   * destructive button still has to read "without a backup". 7166: `saved` says
   * where it lies; null where the app does not learn it. A file that could not be
   * saved is no export.
   */
  onExported?: (saved: FileSaveShown | null) => void;
  /** 2099b: `"stacked"` when a dialog opens this one (0.1.8). */
  layer?: Layer;
  /**
   * 2941at: the rescue before „Lokal löschen" chose which profiles go into the
   * archive. Absent = the active profile alone, as everywhere else. The media
   * counts below then cover every chosen profile.
   */
  parts?: { includeActive: boolean; others: readonly GdprOtherChoice[] };
}

type Phase = "analyzing" | "ready" | "building" | "error";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function GdprExportDialog({ open, onClose, identity, onExported, layer, parts }: Props) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>("analyzing");
  const [analysis, setAnalysis] = useState<GdprMediaAnalysis | null>(null);
  const [photos, setPhotos] = useState(true);
  const [voice, setVoice] = useState(true);
  /** The archive could not be built; the choice stays for another go. */
  const [notBuilt, setNotBuilt] = useState(false);
  const fileSaves = useFileSaves();
  const { clear: clearSaid } = fileSaves;
  const said = fileSaves.at("export");

  // Bei jedem Öffnen neu berechnen (der Bestand kann sich geändert haben).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPhase("analyzing");
    setAnalysis(null);
    setPhotos(true);
    setVoice(true);
    setNotBuilt(false);
    clearSaid();
    const sources = parts
      ? [...(parts.includeActive ? [ACTIVE_PART] : []), ...parts.others.map((o) => o.source)]
      : [ACTIVE_PART];
    analyzeGdprMedia(sources)
      .then((a) => { if (alive) { setAnalysis(a); setPhase("ready"); } })
      .catch(() => { if (alive) setPhase("error"); });
    return () => { alive = false; };
    // `parts` is fixed by the caller while the dialog stands; read on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const building = phase === "building";

  const onExport = async () => {
    if (!analysis) return;
    setPhase("building");
    setNotBuilt(false);
    clearSaid();
    try {
      const { url, end } = await downloadGdprArchive(identity, { photos, voice }, analysis, parts);
      if (!end) {
        onExported?.(null);
        onClose();
        return;
      }
      fileSaves.show("export", { url, end });
      if (end.kind === "saved") onExported?.({ url, end });
    } catch {
      setNotBuilt(true);
    }
    setPhase("ready");
  };

  const noMedia =
    analysis != null &&
    !analysis.mediaUnavailable &&
    analysis.photo.count === 0 &&
    analysis.voice.count === 0 &&
    analysis.file.count === 0;

  /**
   * 1178: Bei einem Passkey-Konto ist jede Signatur eine eigene Abfrage. Seit
   * 1375j holt der Export nur noch EINEN Teil vom Server — das Gerät fragt also
   * einmal (2941j: hier stand bis dahin noch „zweimal"). Ohne ein Wort davor
   * liest sich die Abfrage wie ein Fehler, und wer sie wegdrückt, verliert genau
   * den Server-Teil, der dann im Archiv als Lücke steht. Nur hier: Android-
   * Keystore (`setUserAuthenticationRequired(false)`) und der Software-Schlüssel
   * signieren ohne Dialog — dort wäre der Satz schlicht falsch.
   */
  const asksForFingerprint = identity?.keyType === "webauthn";

  return (
    <CenteredDialog open={open} onClose={onClose} dismissable={!building} size="md" layer={layer}>
      <DialogTitle className="text-lg font-bold text-fg mb-1">
        {t("settings.gdprExportDialogTitle")}
      </DialogTitle>
      <p className="text-sm text-fg-muted mb-4 leading-relaxed">
        {t("settings.gdprExportDialogDesc")}
      </p>

      {phase === "analyzing" && (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-fg-muted">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {t("settings.gdprExportAnalyzing")}
        </div>
      )}

      {analysis != null && (phase === "ready" || phase === "building") && (
        <div className="space-y-3">
          {analysis.mediaUnavailable ? (
            <NoticeBox tone="warning">
              {t("settings.gdprExportMediaUnavailable")}
            </NoticeBox>
          ) : (
            <>
              {analysis.photo.count > 0 && (
                <SettingRow
                  title={t("settings.cloudScopePhotos")}
                  description={t("settings.gdprExportCountSize", {
                    count: analysis.photo.count,
                    size: formatBytes(analysis.photo.bytes),
                  })}
                  checked={photos}
                  onChange={setPhotos}
                  disabled={building}
                />
              )}
              {analysis.voice.count > 0 && (
                <SettingRow
                  title={t("settings.cloudScopeVoice")}
                  description={t("settings.gdprExportCountSize", {
                    count: analysis.voice.count,
                    size: formatBytes(analysis.voice.bytes),
                  })}
                  checked={voice}
                  onChange={setVoice}
                  disabled={building}
                />
              )}
              {analysis.file.count > 0 && (
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-fg">{t("settings.gdprExportFiles")}</div>
                    <div className="text-xs text-fg-muted mt-0.5 leading-snug">
                      {t("settings.gdprExportCountSize", {
                        count: analysis.file.count,
                        size: formatBytes(analysis.file.bytes),
                      })}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs text-fg-muted">
                    {t("settings.gdprExportAlwaysIncluded")}
                  </span>
                </div>
              )}
              {noMedia && (
                <p className="text-sm text-fg-muted">{t("settings.gdprExportNoMedia")}</p>
              )}
              {analysis.missing > 0 && (
                <NoticeBox tone="info">
                  {t("settings.gdprExportMissing", { count: analysis.missing })}
                </NoticeBox>
              )}
            </>
          )}
          {/* Steht außerhalb der Medien-Weiche: die Abfrage kommt auch, wenn
              der Medien-Speicher nicht lesbar ist. */}
          {asksForFingerprint && (
            <NoticeBox tone="info">
              {t("settings.gdprExportOnePrompt")}
            </NoticeBox>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onClose} disabled={building}>
          {t(said?.end.kind === "saved" ? "common.close" : "common.cancel")}
        </Button>
        <Button variant="primary" onClick={onExport} disabled={phase !== "ready"}>
          {building ? (
            <>
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              {t("settings.gdprExportBuilding")}
            </>
          ) : (
            t("settings.gdprExportAction")
          )}
        </Button>
      </div>
      {/* One press, one place for its answer (7166). The live regions stand before (0.1.64). */}
      <InlineError>{phase === "error" || notBuilt ? t("settings.gdprExportError") : null}</InlineError>
      <FileSaveResult save={said} className="mt-3" />
    </CenteredDialog>
  );
}
