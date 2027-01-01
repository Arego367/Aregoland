/**
 * NestAreaPage + NestAreaRows — Fotos, Videos, Dokumente on the Nest (4225x,
 * sheet Designer/In-Bau/Nest-Wolke-4225.html, Fassung 7; card 10 Cloud 10.14).
 *
 * NestAreaRows: on the Wolke root under the Nest card, the group „Im Nest"
 * (5121) with three rows, count and size (from GET /nest/settings `areas`,
 * summed over the entered Nests).
 *
 * NestAreaPage: one page per area, no tabs — the same page opens from the
 * Nest page's „Was im Nest liegt". Fotos and Videos are the gallery the Wolke
 * already has (CloudFolderGalleryView, clustered by day); Dokumente are rows
 * as in the Wolke list, a tap opens the file. The original comes from the Nest
 * only when opened (`loadNestObjectBlob`); a preview this device made when it
 * moved the original away (nest-preview-store) is shown first.
 *
 * Dokumente as folders and files (4237g, CEO on 4237e; card 10 10.61): on top
 * every folder a device syncs into a Nest („Ordner auf diesem Gerät", GET
 * /nest/folders of each entered Nest), then the loose documents as before. A
 * folder opens its subfolders and files (GET /nest/folder/<id>), the paths as
 * they are on the PC; back goes one level up. Opening a file loads it from the
 * Nest (`folderDownload`, checked against its fingerprint) — so a file that is
 * „Nur im Nest" opens from any device the same way. Platform-independent: it
 * only reads the Nest.
 */
import { isTransitFolder } from "@/app/lib/nest/nest-transit";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { ChevronRight, FileText, Folder, Image as ImageIcon, Loader2, Video, Download } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import LiveRegion from "../LiveRegion";
import FileSaveResult from "@/app/components/FileSaveResult";
import { useFileSaves } from "@/app/lib/save-file";
import InlineError from "../InlineError";
import { CloudFolderGalleryView, type GalleryFileItem } from "../CloudFolderGalleryView";
import i18n from "@/i18n/i18n";
import {
  getNestByteTransport, NEST_OBJECTS_CHANGED_EVENT, type NestDeviceEndpoint, type NestFolderEntry, type NestFolderInfo, type NestRemoteObject,
} from "@/app/lib/nest/nest-byte-transport";
import { documentsWithFolders } from "@/app/lib/nest/nest-areas";
import { shownNestName } from "@/app/lib/nest/nest-name";
import { getNestPreview } from "@/app/lib/nest/nest-preview-store";
import { folderLevel } from "@/app/lib/nest/folder-tree";
import { loadIdentity } from "@/app/auth/identity";
import { NestCaptureControls } from "./NestCapture";
import ListRow from "../ListRow";
import { Group } from "../settings/SettingsGroup";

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
        for (const a of ["photos", "videos"] as const) {
          out[a].count += r.settings.areas?.[a]?.count ?? 0;
          out[a].bytes += r.settings.areas?.[a]?.bytes ?? 0;
        }
        // 4238r: Dokumente holds the synced folders too (the page shows them, 4237g).
        const docs = documentsWithFolders(r.settings);
        out.documents.count += docs.count;
        out.documents.bytes += docs.bytes;
      }
      setSums(known ? out : null);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transport, key]);
  // 5121: the group „Im Nest" of the Wolke root (settings group + one row per area).
  return (
    <Group title={t("cloud.root.inNest")}>
      {(["photos", "videos", "documents"] as const).map((a) => {
        const m = AREA[a];
        const Icon = m.icon;
        return (
          <ListRow
            key={a}
            icon={<Icon size={22} className={m.tone} aria-hidden="true" />}
            label={t(m.title)}
            sublabel={sums ? t(m.count, { count: sums[a].count, size: formatSize(sums[a].bytes) }) : undefined}
            onClick={() => onOpen(a)}
          />
        );
      })}
    </Group>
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
  // 4237g: the synced folders (documents only) and where the reader stands in one.
  const [folders, setFolders] = useState<{ url: string; info: NestFolderInfo }[]>([]);
  const [inFolder, setInFolder] = useState<{ url: string; info: NestFolderInfo; entries: NestFolderEntry[] | null; sub: string[] } | null>(null);
  useEffect(() => {
    if (nestName) return;
    const first = transport.getEndpoints()[0];
    if (!first) return;
    let alive = true;
    transport.fetchNestSettingsState(first.url).then((r) => {
      // 6592: the same name as the Nest page and the Geräte row (nest-name.ts).
      if (alive) setAskedName(shownNestName(first.deviceId || (r.kind === "ok" ? r.settings.deviceId : null), r.kind === "ok" ? r.settings.deviceName : null, t("settings.deviceArtNest")));
    });
    return () => { alive = false; };
  }, [transport, nestName, t]);
  const shownName = nestName || askedName || t("settings.deviceArtNest");

  // 4307aq: an upload into this area ended — the list is read again, in place.
  const [objectsTick, setObjectsTick] = useState(0);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ area?: string }>).detail;
      if (!d?.area || d.area === area) setObjectsTick((n) => n + 1);
    };
    window.addEventListener(NEST_OBJECTS_CHANGED_EVENT, on);
    return () => window.removeEventListener(NEST_OBJECTS_CHANGED_EVENT, on);
  }, [area]);

  useEffect(() => {
    let alive = true;
    // A re-read after an upload keeps the shown list until the new one is there.
    if (objectsTick === 0) setList(null);
    setFailed(false);
    transport.listNestObjects(area).then((l) => { if (alive) setList(l); })
      .catch(() => { if (alive) { setFailed(true); setList([]); } });
    if (area === "documents") {
      void Promise.all(transport.getEndpoints().map(async (ep) => {
        const l = await transport.folderList(ep.url).catch(() => null);
        return (l ?? []).map((info) => ({ url: ep.url, info }));
      })).then((all) => {
        if (!alive) return;
        // 4352d: the hidden folder of waiting files is no folder of the person's.
        const flat = all.flat().filter((f) => f.info.count > 0 && !isTransitFolder(f.info.id));
        flat.sort((a, b) => folderName(a.info).localeCompare(folderName(b.info), i18n.language || "de"));
        setFolders(flat);
      });
    }
    return () => { alive = false; };
  }, [transport, area, objectsTick]);

  const openFolder = async (f: { url: string; info: NestFolderInfo }) => {
    setOpenError(null);
    setInFolder({ ...f, entries: null, sub: [] });
    const entries = await transport.folderEntries(f.url, f.info.id).catch(() => null);
    setInFolder((cur) => (cur && cur.info.id === f.info.id ? { ...cur, entries: entries ?? [] } : cur));
    if (!entries) setOpenError(t("settings.nestRetrieveError"));
  };
  const back = () => {
    setOpenError(null);
    if (!inFolder) { onBack(); return; }
    if (inFolder.sub.length) setInFolder({ ...inFolder, sub: inFolder.sub.slice(0, -1) });
    else setInFolder(null);
  };
  const fileSaves = useFileSaves();
  /** A folder file: from the Nest, checked, handed to the system with its own name. */
  const openFolderFile = async (url: string, e: NestFolderEntry) => {
    setOpening(e.path);
    setOpenError(null);
    fileSaves.clear();
    const blob = await transport.folderDownload(url, e.hash).catch(() => null);
    setOpening(null);
    if (!blob) { setOpenError(t("cloud.nestArea.openFailed")); return; }
    void fileSaves.save(e.path, blob, e.path.split("/").pop() || e.path);
  };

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
    fileSaves.clear();
    const blob = await transport.loadNestObjectBlob(o.hash, o.mime).catch(() => null);
    setOpening(null);
    if (!blob) { setOpenError(t("cloud.nestArea.openFailed")); return; }
    void fileSaves.save(o.hash, blob, o.name || o.hash.slice(0, 12));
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

  const sameName = useMemo(() => {
    const seen = new Map<string, number>();
    for (const f of folders) seen.set(folderName(f.info), (seen.get(folderName(f.info)) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([name]) => name));
  }, [folders]);
  const level = inFolder ? folderLevel(inFolder.entries ?? [], inFolder.sub, i18n.language || "de") : null;
  const headerTitle = inFolder ? (inFolder.sub[inFolder.sub.length - 1] ?? folderName(inFolder.info)) : t(m.title);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={headerTitle}
        titleIcon={inFolder
          ? <Folder size={20} className="text-icon-teal" aria-hidden="true" />
          : <Icon size={20} className={m.tone} aria-hidden="true" />}
        onBack={back}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-3">
          {inFolder ? (
            <>
              <LiveRegion tone="polite">
                {inFolder.entries === null ? (
                  <div className="flex items-center gap-2 text-sm text-fg-muted py-2">
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    {t("settings.nestRetrieveChecking")}
                  </div>
                ) : level && !level.dirs.length && !level.files.length ? (
                  <p className="text-sm text-fg-muted py-2">{t("cloud.nestArea.empty")}</p>
                ) : null}
              </LiveRegion>
              {level && (level.dirs.length > 0 || level.files.length > 0) && (
                <ul className="space-y-1" aria-label={headerTitle}>
                  {level.dirs.map((d) => (
                    <FolderRow
                      key={d.name}
                      name={d.name}
                      line={t("cloud.nestArea.folderFiles", { count: d.count })}
                      onOpen={() => setInFolder({ ...inFolder, sub: [...inFolder.sub, d.name] })}
                    />
                  ))}
                  {level.files.map((e, i) => {
                    const name = e.path.split("/").pop() || e.path;
                    return (
                      <li key={e.path} className="flex flex-wrap items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
                        <button
                          type="button"
                          onClick={() => openFolderFile(inFolder.url, e)}
                          disabled={opening === e.path}
                          aria-label={t("cloud.downloadFile", { name })}
                          aria-describedby={`nest-file-${i}`}
                          className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                        >
                          <FileText size={22} className="text-fg-muted shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-fg">{name}</div>
                            <div id={`nest-file-${i}`} className="truncate text-xs text-fg-muted">{[formatSize(e.size), e.mtime > 0 ? dateText(new Date(e.mtime).toISOString()) : ""].filter(Boolean).join(" · ")}</div>
                          </div>
                          {opening === e.path
                            ? <Loader2 size={18} className="animate-spin text-fg-muted shrink-0" aria-hidden="true" />
                            : <Download size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                        </button>
                        <FileSaveResult save={fileSaves.at(e.path)} className="basis-full" />
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (<>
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
              <InlineError className="py-2">{t("settings.nestRetrieveError")}</InlineError>
            ) : list.length === 0 && folders.length === 0 ? (
              <p className="text-sm text-fg-muted py-2">{t("cloud.nestArea.empty")}</p>
            ) : null}
          </LiveRegion>
          {area === "documents" && folders.length > 0 && (
            <ul className="space-y-1" aria-label={t("cloud.nestPage.foldersTitle")}>
              {folders.map((f) => (
                <FolderRow
                  key={`${f.url}|${f.info.id}`}
                  name={folderName(f.info)}
                  line={[
                    t("cloud.nestArea.folderFiles", { count: f.info.count }),
                    // 4237r: two folders of one name (two PCs) — the device tells them apart.
                    sameName.has(folderName(f.info)) && f.info.device ? f.info.device : "",
                  ].filter(Boolean).join(" · ")}
                  onOpen={() => { void openFolder(f); }}
                />
              ))}
            </ul>
          )}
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
                <li key={o.hash} className="flex flex-wrap items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
                  <button
                    type="button"
                    onClick={() => openDocument(o)}
                    disabled={opening === o.hash}
                    aria-label={t("cloud.downloadFile", { name: o.name || o.hash.slice(0, 12) })}
                    aria-describedby={`nest-document-${o.hash}`}
                    className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
                  >
                    <FileText size={22} className="text-icon-blue shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-fg">{o.name || o.hash.slice(0, 12)}</div>
                      <div id={`nest-document-${o.hash}`} className="truncate text-xs text-fg-muted">{[formatSize(o.sizeBytes), dateText(o.storedAt)].filter(Boolean).join(" · ")}</div>
                    </div>
                    {opening === o.hash
                      ? <Loader2 size={18} className="animate-spin text-fg-muted shrink-0" aria-hidden="true" />
                      : <Download size={18} className="text-fg-muted shrink-0" aria-hidden="true" />}
                  </button>
                  <FileSaveResult save={fileSaves.at(o.hash)} className="basis-full" />
                </li>
              ))}
            </ul>
          )}
          </>)}
          <InlineError>{openError}</InlineError>
        </div>
      </div>
    </div>
  );
}

/** A folder's name as the device gave it; a folder without one by its id. */
function folderName(f: NestFolderInfo): string {
  return f.name?.trim() || f.id.slice(0, 8);
}

function FolderRow({ name, line, onOpen }: { name: string; line: string; onOpen: () => void }) {
  return (
    <li className="flex items-center gap-3 p-3 rounded-lg transition-colors min-h-[56px] hover:bg-surface">
      <button
        type="button"
        onClick={onOpen}
        className="flex items-center gap-3 flex-1 min-w-0 text-start focus-visible:ring-2 focus-visible:ring-accent focus:outline-none rounded -m-1 p-1"
      >
        <Folder size={22} className="text-icon-teal shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-fg">{name}</div>
          <div className="truncate text-xs text-fg-muted">{line}</div>
        </div>
        <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
      </button>
    </li>
  );
}
