/**
 * CloudAddPage — „Hinzufügen" of the Wolke (5121, sheet
 * Designer/In-Bau/Wolke-Nest-Fassung4-5121.html; card 10 Cloud 10.1).
 *
 * The „Neu" submenu of the Wolke menu moved here: the button „Hinzufügen" at
 * the bottom of the Wolke opens this page. Every row opens what there was
 * before — nothing new happens behind them.
 *
 * On the Wolke root two groups:
 *   * „Speicher und Geräte": Nest hinzufügen (the pairing view) · Eigene Cloud
 *     verbinden (the window „Verbundene Anbieter") · Gerät verbinden (the
 *     Geräte page with the „Gerät verbinden" panel open);
 *   * „Inhalt": Neuer Ordner (the create dialog) · In mein Nest legen (only
 *     with a Nest entered — the pick of „In mein Nest legen", each file into
 *     the area of its kind: image → Fotos, video → Videos, else Dokumente).
 * In a folder only „Inhalt": Neuer Ordner and Datei hochladen (or „Lesezeichen
 * einfügen" in a bookmark folder).
 */
import { useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "@/i18n/react";
import { Cloud, FolderPlus, Link2, Loader2, MonitorSmartphone, Server, Upload, type LucideIcon } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import ListRow from "../ListRow";
import LiveRegion from "../LiveRegion";
import NoticeBox from "../NoticeBox";
import { Group } from "../settings/SettingsGroup";
import { putFilesIntoNest } from "./nest-put";

type HeaderProps = {
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
};

export interface CloudAddPageProps extends HeaderProps {
  onBack: () => void;
  /** true on the Wolke root, false inside a folder. */
  atRoot: boolean;
  /** A Nest is entered on this device — „In mein Nest legen" stands only then. */
  hasNest: boolean;
  /** The folder takes bookmarks instead of uploads (366o top bookmark mode). */
  bookmarkMode: boolean;
  onAddNest: () => void;
  onConnectOwnCloud: () => void;
  onConnectDevice: () => void;
  onNewFolder: () => void;
  /** „Datei hochladen": the file this page's own picker gave (5121ad — the Wolke's input is not drawn on a narrow window meanwhile). */
  onUploadFile: (e: ChangeEvent<HTMLInputElement>) => void;
  onAddBookmark: () => void;
}

/** The row's symbol — the tone classes stand written at the call (Tailwind reads the source). */
function RowIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: string }) {
  return <Icon size={22} className={tone} aria-hidden="true" />;
}

export default function CloudAddPage({
  onBack, atRoot, hasNest, bookmarkMode,
  onAddNest, onConnectOwnCloud, onConnectDevice, onNewFolder, onUploadFile, onAddBookmark,
  ...header
}: CloudAddPageProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const [putting, setPutting] = useState(false);
  const [putFailed, setPutFailed] = useState<string[]>([]);

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // the same file can be picked again
    if (!files.length) return;
    setPutting(true);
    setPutFailed([]);
    let failed: string[] = [];
    try {
      failed = await putFilesIntoNest(files, "byKind");
    } catch {
      // 6008: nothing went in — every picked file is named as failed.
      failed = files.map((f) => f.name);
    } finally {
      setPutFailed(failed);
      setPutting(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("cloud.add.title")} onBack={onBack} {...header} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {atRoot && (
            <Group title={t("cloud.add.groupStorage")}>
              <ListRow
                icon={<RowIcon icon={Server} tone="text-icon-teal" />}
                label={t("cloud.nest.addEntry")}
                sublabel={t("cloud.add.nestLine")}
                onClick={onAddNest}
              />
              <ListRow
                icon={<RowIcon icon={Cloud} tone="text-icon-blue" />}
                label={t("cloud.add.ownCloud")}
                sublabel={t("cloud.add.ownCloudLine")}
                onClick={onConnectOwnCloud}
              />
              <ListRow
                icon={<RowIcon icon={MonitorSmartphone} tone="text-icon-teal" />}
                label={t("settings.deviceAddTitle")}
                sublabel={t("cloud.add.deviceLine")}
                onClick={onConnectDevice}
              />
            </Group>
          )}
          <Group title={t("cloud.add.groupContent")}>
            <ListRow
              icon={<RowIcon icon={FolderPlus} tone="text-icon-amber" />}
              label={t("cloud.newFolder")}
              onClick={onNewFolder}
            />
            {!atRoot && (bookmarkMode ? (
              <ListRow
                icon={<RowIcon icon={Link2} tone="text-icon-violet" />}
                label={t("cloud.addBookmark")}
                onClick={onAddBookmark}
              />
            ) : (
              <ListRow
                icon={<RowIcon icon={Upload} tone="text-icon-violet" />}
                label={t("cloud.uploadFile")}
                onClick={() => uploadRef.current?.click()}
              />
            ))}
            {atRoot && hasNest && (
              <ListRow
                icon={<RowIcon icon={putting ? Loader2 : Upload} tone={putting ? "text-icon-violet animate-spin" : "text-icon-violet"} />}
                label={putting ? t("settings.nestManualBusy") : t("settings.nestManualTitle")}
                sublabel={t("cloud.add.nestPutLine")}
                disabled={putting}
                onClick={() => inputRef.current?.click()}
              />
            )}
          </Group>
          <LiveRegion tone="assertive">
            {putFailed.length > 0 && (
              <NoticeBox tone="danger">
                {t("settings.nestManualFailed", { count: putFailed.length, names: putFailed.join(", ") })}
              </NoticeBox>
            )}
          </LiveRegion>
          {!atRoot && !bookmarkMode && (
            <input
              ref={uploadRef}
              type="file"
              className="hidden"
              onChange={onUploadFile}
              aria-hidden="true"
              tabIndex={-1}
            />
          )}
          {atRoot && hasNest && (
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              onChange={onPick}
              aria-hidden="true"
              tabIndex={-1}
            />
          )}
        </div>
      </div>
    </div>
  );
}
