/**
 * NestAreaPage + NestAreaRows — Fotos, Videos, Dokumente on the Nest (4225x,
 * sheet Designer/In-Bau/Nest-Wolke-4225.html, Fassung 7; card 10 Cloud 10.14).
 *
 * NestAreaRows: on the Wolke root under the Nest card, three rows with count
 * and size (from GET /nest/settings `areas`, summed over the entered Nests).
 *
 * NestAreaPage: one page per area, no tabs — the same page opens from the
 * Nest page's „Was im Nest liegt". Fotos and Videos are the gallery the Wolke
 * already has (CloudFolderGalleryView, clustered by day); Dokumente are rows
 * as in the Wolke list, a tap opens the file. The original comes from the Nest
 * only when opened (`loadNestObjectBlob`); a preview this device made when it
 * moved the original away (nest-preview-store) is shown first.
 *
 * Folders: the Nest keeps no folder for a file today — Dokumente is one list
 * until „Ordner auf diesem Gerät" (4225z) brings folders along.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { ChevronRight, FileText, Image as ImageIcon, Loader2, Video, Download } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import LiveRegion from "../LiveRegion";
import InlineError from "../InlineError";
import { CloudFolderGalleryView, type GalleryFileItem } from "../CloudFolderGalleryView";
import i18n from "@/i18n/i18n";
import {
  getNestByteTransport, type NestDeviceEndpoint, type NestRemoteObject,
} from "@/app/lib/nest/nest-byte-transport";
import { getNestPreview } from "@/app/lib/nest/nest-preview-store";
import { loadIdentity } from "@/app/auth/identity";
import { NestCaptureControls } from "./NestCapture";

export type NestByteArea = "photos" | "videos" | "documents";

/** Sizes in the reader's language („16,4 GB"). */
function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "kB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  const digits = i === 0 || n >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(i18n.language || "de", { maximumFractionDigits: digits }).format(n)} ${units[i]}`;
}

const AREA = {
  photos: { icon: ImageIcon, tone: "text-icon-pink", title: "cloud.nestPage.rowPhotos", count: "cloud.nestPage.countPhotos" },
  videos: { icon: Video, tone: "text-icon-violet", title: "cloud.nestPage.rowVideos", count: "cloud.nestPage.countVideos" },
  documents: { icon: FileText, tone: "text-icon-blue", title: "cloud.nestPage.rowDocuments", count: "cloud.nestPage.countDocuments" },
} as const;

// ── Rows on the Wolke root ────────────────────────────────────────────────────

export function NestAreaRows({ endpoints, onOpen }: { endpoints: NestDeviceEndpoint[]; onOpen: (area: NestByteArea) => void }) {
  const { t } = useTranslation();
  const transport = useMemo(() => getNestByteTransport(), []);
  const key = endpoints.map((e) => e.url).join("|");
  const [sums, setSums] = useState<Record<NestByteArea, { count: number; bytes: number }> | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all(endpoints.map((ep) => transport.fetchNestSettingsState(ep.url))).then((all) => {
      if (!alive) return;
      const out = { photos: { count: 0, bytes: 0 }, videos: { count: 0, bytes: 0 }, documents: { count: 0, bytes: 0 } };
      let known = false;
      for (const r of all) {
        if (r.kind !== "ok") continue;
        known = true;
        for (const a of ["photos", "videos", "documents"] as const) {
          out[a].count += r.settings.areas?.[a]?.count ?? 0;
          out[a].bytes += r.settings.areas?.[a]?.bytes ?? 0;
        }
      }
      setSums(known ? out : null);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport, key]);
  return (
    <ul className="space-y-1">
      {(["photos", "videos", "documents"] as const).map((a) => {
        const m = AREA[a];
        const Icon = m.icon;
        return (
          <li key={a} className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
            <button
              type="button"
              onClick={() => onOpen(a)}
              className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
            >
              <Icon size={22} className={`${m.tone} shrink-0`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-fg">{t(m.title)}</div>
                {sums && (
                  <div className="truncate text-xs text-fg-muted">
                    {t(m.count, { count: sums[a].count, size: formatSize(sums[a].bytes) })}
                  </div>
                )}
              </div>
              <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── The page of one area ──────────────────────────────────────────────────────

export default function NestAreaPage({ area, nestName, onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: {
  area: NestByteArea;
  /** The Nest's name for the hint line („Liegt im …"); null = ask the (first) Nest. */
  nestName: string | null;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();
  const transport = useMemo(() => getNestByteTransport(), []);
  const [list, setList] = useState<NestRemoteObject[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [askedName, setAskedName] = useState<string | null>(null);
  useEffect(() => {
    if (nestName) return;
    const first = transport.getEndpoints()[0];
    if (!first) return;
    let alive = true;
    transport.fetchNestSettingsState(first.url).then((r) => {
      if (alive && r.kind === "ok" && r.settings.deviceName.trim()) setAskedName(r.settings.deviceName.trim());
    });
    return () => { alive = false; };
  }, [transport, nestName]);
  const shownName = nestName || askedName || "Nest";

  useEffect(() => {
    let alive = true;
    setList(null);
    setFailed(false);
    transport.listNestObjects(area).then((l) => { if (alive) setList(l); })
      .catch(() => { if (alive) { setFailed(true); setList([]); } });
    return () => { alive = false; };
  }, [transport, area]);

  const loadBlob = useCallback(async (item: GalleryFileItem) => {
    const blob = await transport.loadNestObjectBlob(item.id, item.mime);
    if (!blob) throw new Error(t("cloud.nestArea.openFailed"));
    return blob;
  }, [transport, t]);
  const loadPreview = useCallback((item: GalleryFileItem) => getNestPreview(item.id).catch(() => null), []);

  /** Dokumente: open = hand the file to the system, as the Wolke list does. */
  const openDocument = async (o: NestRemoteObject) => {
    setOpening(o.hash);
    setOpenError(null);
    const blob = await transport.loadNestObjectBlob(o.hash, o.mime).catch(() => null);
    setOpening(null);
    if (!blob) { setOpenError(t("cloud.nestArea.openFailed")); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = o.name || o.hash.slice(0, 12);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const m = AREA[area];
  const Icon = m.icon;
  const files: GalleryFileItem[] = (list ?? []).map((o) => ({
    id: o.hash, name: o.name || o.hash.slice(0, 12), mime: o.mime || "application/octet-stream",
    createdAt: o.storedAt, sizeBytes: o.sizeBytes, contentKey: o.hash,
  }));
  const dateText = (iso: string) => {
    const d = Date.parse(iso);
    return Number.isFinite(d) ? new Intl.DateTimeFormat(i18n.language || "de", { dateStyle: "medium" }).format(d) : "";
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t(m.title)}
        titleIcon={<Icon size={20} className={m.tone} aria-hidden="true" />}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-3">
          {/* 4225y (designer 4225ae): „In mein Nest legen" — one add button on top, the page stays a gallery. */}
          <NestCaptureControls t={t} area={area} areaName={t(m.title)} ownDeviceId={loadIdentity()?.deviceId ?? null} part="add" />
          <p className="text-xs text-fg-muted px-1">
            {area === "documents" ? t("cloud.nestArea.hintDocuments", { name: shownName }) : t("cloud.nestArea.hintMedia", { name: shownName })}
          </p>
          <LiveRegion tone="polite">
            {list === null ? (
              <div className="flex items-center gap-2 text-sm text-fg-muted py-2">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                {t("settings.nestRetrieveChecking")}
              </div>
            ) : failed ? (
              <p className="text-sm text-warning py-2">{t("settings.nestRetrieveError")}</p>
            ) : list.length === 0 ? (
              <p className="text-sm text-fg-muted py-2">{t("cloud.nestArea.empty")}</p>
            ) : null}
          </LiveRegion>
          {list && list.length > 0 && area !== "documents" && (
            <CloudFolderGalleryView
              mode={area === "videos" ? "video-gallery" : "gallery"}
              files={files}
              loadBlob={loadBlob}
              loadPreview={loadPreview}
            />
          )}
          {list && list.length > 0 && area === "documents" && (
            <ul className="space-y-1" aria-label={t("cloud.nestPage.rowDocuments")}>
              {list.map((o) => (
                <li key={o.hash} className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
                  <button
                    type="button"
                    onClick={() => openDocument(o)}
                    disabled={opening === o.hash}
                    aria-label={t("cloud.downloadFile", { name: o.name || o.hash.slice(0, 12) })}
                    className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                  >
                    <FileText size={22} className="text-icon-blue shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-fg">{o.name || o.hash.slice(0, 12)}</div>
                      <div className="truncate text-xs text-fg-muted">{[formatSize(o.sizeBytes), dateText(o.storedAt)].filter(Boolean).join(" · ")}</div>
                    </div>
                    {opening === o.hash
                      ? <Loader2 size={18} className="animate-spin text-fg-muted shrink-0" aria-hidden="true" />
                      : <Download size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <InlineError>{openError}</InlineError>
        </div>
      </div>
    </div>
  );
}
