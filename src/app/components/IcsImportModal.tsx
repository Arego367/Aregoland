import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Upload, X, FileText, Check } from "lucide-react";
import Button from "./Button";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import type { CalendarEvent } from "@/app/types";
import { parseIcs } from "@/app/lib/ics-import";

/**
 * ICS-Import-Sheet — Datei wählen, Events markieren, übernehmen.
 *
 * Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher eigenes
 * Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt zentrale Tokens.
 */
interface Props {
  onImport: (events: CalendarEvent[]) => void;
  onClose: () => void;
}

export default function IcsImportModal({ onImport, onClose }: Props) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<CalendarEvent[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    setFileName(file.name);
    // Guard against pathologically large files locking up the tab — a real
    // .ics export of years of events stays well under this. Purely local.
    const MAX_ICS_MB = 10;
    if (file.size > MAX_ICS_MB * 1024 * 1024) {
      setError(t("calendar.icsImportTooLarge", { max: MAX_ICS_MB }));
      setParsed(null);
      return;
    }
    try {
      const text = await file.text();
      const events = parseIcs(text);
      if (events.length === 0) {
        setError(t("calendar.icsImportEmpty"));
        setParsed(null);
        return;
      }
      setParsed(events);
      setSelectedIds(new Set(events.map((e) => e.id)));
    } catch (e) {
      console.error("[ics-import] parse failed", e);
      setError(t("calendar.icsImportError"));
      setParsed(null);
    }
  }, [t]);

  const onFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
    e.target.value = "";
  }, [handleFile]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleFile(f);
  }, [handleFile]);

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (parsed) setSelectedIds(new Set(parsed.map((e) => e.id)));
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleImport = () => {
    if (!parsed) return;
    const toImport = parsed.filter((e) => selectedIds.has(e.id));
    if (toImport.length === 0) return;
    onImport(toImport);
    onClose();
  };

  const sorted = useMemo(() => {
    if (!parsed) return [];
    return [...parsed].sort((a, b) => {
      const dc = a.date.localeCompare(b.date);
      if (dc !== 0) return dc;
      return a.startTime.localeCompare(b.startTime);
    });
  }, [parsed]);

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 overflow-y-auto max-h-[85vh]">
        <div className="flex items-center justify-between mb-4">
          <DialogTitle className="text-lg font-bold flex items-center gap-2">
            <Upload size={20} className="text-blue-400" aria-hidden="true" />
            {t("calendar.icsImportTitle")}
          </DialogTitle>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
            <X size={20} aria-hidden="true" />
          </Button>
        </div>

        {!parsed && (
          <div className="space-y-3">
            <p className="text-sm text-gray-400">{t("calendar.icsImportIntro")}</p>

            <button
              type="button"
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={onDrop}
              onClick={() => fileInputRef.current?.click()}
              aria-label={t("calendar.icsImportDrop")}
              className={`w-full flex flex-col items-center justify-center gap-2 px-6 py-10 rounded-2xl border-2 border-dashed cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                dragActive
                  ? "border-blue-500 bg-blue-500/10"
                  : "border-gray-700 hover:border-gray-600 bg-gray-800/40"
              }`}
            >
              <Upload size={32} className="text-gray-400" aria-hidden="true" />
              <p className="text-sm font-medium text-gray-200">{t("calendar.icsImportDrop")}</p>
              <p className="text-xs text-gray-500">{t("calendar.icsImportPickHint")}</p>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              onChange={onFileChange}
            />

            {error && <p className="text-sm text-red-400">{error}</p>}
          </div>
        )}

        {parsed && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 px-3 py-2 bg-gray-800/60 rounded-lg">
              <FileText size={16} className="text-blue-400 shrink-0" aria-hidden="true" />
              <span className="text-sm text-gray-200 truncate flex-1">{fileName}</span>
              <button
                onClick={() => {
                  setParsed(null);
                  setSelectedIds(new Set());
                  setFileName(null);
                  setError(null);
                }}
                className="text-xs text-blue-400 hover:text-blue-300 font-medium"
              >
                {t("calendar.icsImportPickOther")}
              </button>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-400">
                {t("calendar.icsImportFound", { count: parsed.length })}
              </span>
              <div className="flex items-center gap-3">
                <button
                  onClick={selectAll}
                  className="text-blue-400 hover:text-blue-300 font-medium"
                >
                  {t("calendar.icsImportSelectAll")}
                </button>
                <button
                  onClick={deselectAll}
                  className="text-gray-400 hover:text-white font-medium"
                >
                  {t("calendar.icsImportDeselectAll")}
                </button>
              </div>
            </div>

            <div className="max-h-[45vh] overflow-y-auto space-y-1.5">
              {sorted.map((ev) => {
                const selected = selectedIds.has(ev.id);
                const dateLabel = formatDateDE(ev.date);
                const timeLabel =
                  ev.duration === "allday" ? t("calendar.durAllDay") : ev.startTime;
                return (
                  <button
                    key={ev.id}
                    onClick={() => toggle(ev.id)}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl transition-colors text-start ${
                      selected ? "bg-blue-600/20 ring-1 ring-blue-500" : "bg-gray-800 hover:bg-gray-750"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? "border-blue-500 bg-blue-500" : "border-gray-600"
                      }`}
                    >
                      {selected && <Check size={12} className="text-white" aria-hidden="true" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-gray-100 truncate">{ev.title}</p>
                      <p className="text-xs text-gray-400">
                        {dateLabel} · {timeLabel}
                        {ev.rrule ? ` · ${t("calendar.icsImportRecurring")}` : ""}
                      </p>
                      {ev.address && (
                        <p className="text-xs text-gray-500 truncate">📍 {ev.address}</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <Button onClick={handleImport} disabled={selectedIds.size === 0} block className="font-bold">
              {t("calendar.icsImportBtn", { count: selectedIds.size })}
            </Button>
          </div>
        )}

      </div>
    </BottomSheet>
  );
}

function formatDateDE(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${d}.${m}.${y}`;
}
