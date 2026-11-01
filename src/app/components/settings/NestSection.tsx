/**
 * NestSection — die Nest-Oberfläche (Aufgabe 577b, Schicht 1).
 *
 * Ersetzt die frühere versteckte Box „Zusätzliche Sicherung" in der Geräte-&-
 * Sicherung-Seite. Pro BEREICH (Fotos, Videos, Dokumente, Menschen, Alltag) eine
 * simple Drei-Wege-Wahl, je Gerät: „Alle Geräte" / „Nur dieses Gerät" /
 * „Nicht dieses Gerät". Reines P2P — die Wahl wird über den Geräte-Sync an die
 * anderen Geräte angekündigt (`nest-placement-sync.ts`), kein Server.
 *
 * Dazu der kleine Sicher-Status pro Bereich (NICHT pro Datei, kein Lärm): auf wie
 * vielen Geräten der Bereich liegt und ob alle Halter-Geräte gerade abgeglichen
 * sind („im Gleichstand", grün) oder ob noch gewartet wird, bis sich die Geräte
 * treffen. Halter-Zahl + Online-Status kommen aus dem Modell
 * (`nest-distribution.ts`) bzw. der Geräte-Liste; die „M Wolken"-Zahl ergänzt
 * Schritt D (Wolke-Zuweisung pro Bereich) — bis dahin nur „auf N Geräten".
 *
 * Struktur A (0 App Module.md): Karten-Liste aus `CollapsibleSection variant="card"`
 * mit `SectionTile`, Optionen als kanonische `RadioCardGroup`, Status als
 * `StatusCard`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Image as ImageIcon, Video, FileText, Users, CalendarDays, CircleCheck, Clock, TriangleAlert, HardDrive, Plus, Loader2, Check, Trash2, Save, HardDriveDownload, RefreshCw, Inbox, LifeBuoy, Eye, EyeOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { loadIdentity, requiresTouchToSign, type LinkedDevice } from "@/app/auth/identity";
import { renameAccountDevice } from "@/app/lib/account-devices";
import { isTauri } from "@/app/lib/tauri-bridge";
import {
  NEST_AREAS, isByteArea, type NestArea, type NestPlacement,
} from "@/app/lib/nest/nest-types";
import {
  isNestAutoCapture, nestCaptureUsesGallery, setNestAutoCapture, type NestCaptureArea,
} from "@/app/lib/nest/nest-capture-settings";
// 945a — Einschalten fragt die Galerie-Berechtigung an (der Manager stellt den
// Schalter bei einem Nein zurück, auch wenn diese Seite längst zu ist).
import { enableNestAutoCapture } from "@/app/lib/nest/nest-capture-manager";
import {
  ensureMediaPermission, getLastMediaAccessMode, isMediaAccessDenied,
  MEDIA_ACCESS_CHANGED_EVENT, type MediaPermissionOutcome,
} from "@/app/lib/native/media-permission";
import {
  hasMediaPermissions, isPhotoBackupAvailable, type MediaAccessMode,
} from "@/app/lib/native/photo-backup-bridge";
import {
  getNestPlacements, NEST_PLACEMENTS_CHANGED_EVENT,
} from "@/app/lib/nest/nest-placement-sync";
import { placementFor, holderDeviceIds } from "@/app/lib/nest/nest-distribution";
import {
  getNestByteTransport, normalizeNestEndpointUrl, nestUrlBlockedByPage,
  type NestDeviceEndpoint, type NestSettings, type NestRemoteObject,
} from "@/app/lib/nest/nest-byte-transport";
import { getNestPreview } from "@/app/lib/nest/nest-preview-store";
import { NEST_QUEUE_CHANGED_EVENT, nestFullReports, nestWaitingCount } from "@/app/lib/nest/nest-upload-queue";
// 867 — Konto-Rettung: Nachweis + verschlossener Tresor auf dem eigenen Nest.
import { ensureLocalEudiProof, formatEudiProofValue } from "@/app/auth/eudi-recovery";
import {
  checkRecoveryHealth, depositRecoveryVault, dropRecoveryVault, getDepositState,
  renewRecoveryProof, type RecoveryDepositState, type RecoveryHealth,
} from "@/app/lib/nest/nest-recovery";
import type { NestPlacementMap } from "@/app/lib/nest/nest-types";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import StatusCard, { type StatusTone } from "../StatusCard";
import NoticeBox from "../NoticeBox";
import StorageFailureNotice from "../StorageFailureNotice";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import InlineError from "../InlineError";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { handOverSecretToNest, handoverRefusalKey, type NestHandoverResult } from "@/app/lib/nest/nest-secret-handover";
import ActionRow from "../ActionRow";
import SettingRow from "../SettingRow";
import TextField from "../TextField";
import ReadoutField from "../ReadoutField";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

/** Anzeige-Daten pro Bereich: Icon + Palette-Ton + i18n-Schlüssel des Namens. */
const AREA_META: Record<NestArea, { icon: LucideIcon; tone: SectionTileTone; nameKey: string }> = {
  photos:    { icon: ImageIcon,   tone: "pink",   nameKey: "settings.nestAreaPhotos" },
  videos:    { icon: Video,       tone: "violet", nameKey: "settings.nestAreaVideos" },
  documents: { icon: FileText,    tone: "blue",   nameKey: "settings.nestAreaDocuments" },
  people:    { icon: Users,       tone: "teal",   nameKey: "settings.nestAreaPeople" },
  day:       { icon: CalendarDays, tone: "amber", nameKey: "settings.nestAreaDay" },
};

/** Sicher-Status eines Bereichs aus Sicht DIESES Geräts (klein, kein Lärm). */
interface AreaSafety {
  tone: StatusTone;
  icon: LucideIcon;
  title: string;
  line: string;
  /** Kurz-Status für den zugeklappten Untertitel. */
  short: string;
}

function computeSafety(
  t: TFn,
  placement: NestPlacement,
  holders: string[],
  ownDeviceId: string | null,
  isInSync: (id: string) => boolean,
): AreaSafety {
  const otherHolders = holders.filter((id) => id !== ownDeviceId);

  // Die „auf N Geräten"-Zeile (M Wolken folgt mit Schritt D).
  const devicesLine = t("settings.nestSafetyDevices", { count: holders.length });

  // „Nur dieses Gerät" — bleibt lokal, keine Sicherung woanders.
  if (placement === "only-this") {
    return {
      tone: "warning",
      icon: TriangleAlert,
      title: t("settings.nestSafetyOnlyThisTitle"),
      line: t("settings.nestSafetyOnlyThis"),
      short: t("settings.nestSafetyOnlyThisTitle"),
    };
  }

  // „Nicht dieses Gerät" — wird weggeschoben, hier nichts gehalten.
  if (placement === "not-this") {
    if (holders.length === 0) {
      return {
        tone: "danger",
        icon: TriangleAlert,
        title: t("settings.nestSafetyNoHolderTitle"),
        line: t("settings.nestSafetyNoHolder"),
        short: t("settings.nestSafetyNoHolderTitle"),
      };
    }
    const allOnline = holders.every((id) => isInSync(id));
    return allOnline
      ? { tone: "accent", icon: CircleCheck, title: t("settings.nestSafetyInSync"), line: devicesLine, short: t("settings.nestSafetyInSync") }
      : { tone: "neutral", icon: Clock, title: t("settings.nestSafetyWaiting"), line: devicesLine, short: t("settings.nestSafetyWaiting") };
  }

  // „Alle Geräte" (Standard) — dieses Gerät hält mit.
  if (otherHolders.length === 0) {
    return {
      tone: "warning",
      icon: TriangleAlert,
      title: t("settings.nestSafetyAloneTitle"),
      line: t("settings.nestSafetyAlone"),
      short: t("settings.nestSafetyAloneTitle"),
    };
  }
  const othersOnline = otherHolders.every((id) => isInSync(id));
  return othersOnline
    ? { tone: "accent", icon: CircleCheck, title: t("settings.nestSafetyInSync"), line: devicesLine, short: t("settings.nestSafetyInSync") }
    : { tone: "neutral", icon: Clock, title: t("settings.nestSafetyWaiting"), line: devicesLine, short: t("settings.nestSafetyWaiting") };
}

/** Menschen-lesbare Byte-Größe (GB/TB, eine Nachkommastelle) — spiegelt die
 *  Daemon-Formel (storage-quota.js), reine Anzeige. */
/**
 * 2949f: Can the Nest read this limit? Same form as `parseStorageLimit` in
 * `daemon/nest/storage-quota.js` (number > 0, comma or point, optional unit,
 * a bare number is GB).
 */
const NEST_LIMIT_UNITS = new Set(["b", "kb", "mb", "gb", "tb", "pb", "kib", "mib", "gib", "tib", "pib"]);
function isReadableNestLimit(raw: string): boolean {
  const m = raw.trim().toLowerCase().replace(",", ".").match(/^([0-9]*\.?[0-9]+)\s*([a-z]+)?$/);
  if (!m || !(Number(m[1]) > 0)) return false;
  return NEST_LIMIT_UNITS.has(m[2] ?? "gb");
}

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n >= 1000 ** 4) return `${(n / 1000 ** 4).toFixed(1)} TB`;
  if (n >= 1000 ** 3) return `${(n / 1000 ** 3).toFixed(1)} GB`;
  if (n >= 1000 ** 2) return `${(n / 1000 ** 2).toFixed(1)} MB`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} KB`;
  return `${Math.round(n)} B`;
}

/**
 * Einstellungs-Karte EINES Nest-Speicher-Geräts (588b). Aufgeklappt: aktueller
 * Stand (erreichbar? Auslastung, freier Platz), Geräte-Name und Speicher-Limit
 * zum Setzen — beides geht über den gekoppelten Kanal (PUT /nest/settings) ans
 * Nest, der Name zusätzlich in den lokalen Konto-Roster (`renameAccountDevice`),
 * damit er auch oben in der Geräte-Liste erscheint. Leeres Limit = freier Platz der
 * Platte (Default). Plus „Adresse entfernen".
 */
function NestStorageDeviceCard({
  t, endpoint, isOpen, onToggle, onRemove,
}: {
  t: TFn; endpoint: NestDeviceEndpoint; isOpen: boolean;
  onToggle: () => void; onRemove: () => void;
}) {
  const transport = useMemo(() => getNestByteTransport(), []);
  const [settings, setSettings] = useState<NestSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);
  const [name, setName] = useState("");
  const [limit, setLimit] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 2949al: answers, but does not let this device in (401) — the third state
  // next to reachable / unreachable, with „Schlüssel übergeben".
  const [unauthorized, setUnauthorized] = useState(false);
  // 4225: answers, but the browser keeps its answers from the app (a Nest
  // without the CORS answer of 2098br) — not „does not answer".
  const [refused, setRefused] = useState(false);
  const [handing, setHanding] = useState(false);
  const [handResult, setHandResult] = useState<NestHandoverResult | null>(null);
  const [checkTick, setCheckTick] = useState(0);
  // 2916d: „Nest ist voll" und wie viele Dateien auf dieses Nest warten — aus
  // der Warteschlange, live nachgeführt.
  const readQueue = useCallback(() => ({
    full: nestFullReports().get(endpoint.url) ?? null,
    waiting: nestWaitingCount(endpoint.url),
  }), [endpoint.url]);
  const [queueState, setQueueState] = useState(readQueue);
  useEffect(() => {
    const update = () => setQueueState(readQueue());
    update();
    window.addEventListener(NEST_QUEUE_CHANGED_EVENT, update);
    return () => window.removeEventListener(NEST_QUEUE_CHANGED_EVENT, update);
  }, [readQueue]);

  // Bei jedem Aufklappen den Stand vom Gerät holen (GET /nest/settings) — so
  // zeigt ein zwischenzeitlich wieder erreichbares Gerät auch „erreichbar".
  // Die Felder nur beim ersten Laden vorbelegen, damit eine laufende Eingabe
  // nicht überschrieben wird.
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    setLoading(true);
    transport.fetchNestSettingsState(endpoint.url, { force: true }).then((r) => {
      if (!alive) return;
      setLoading(false);
      const first = !loadedRef.current;
      loadedRef.current = true;
      setLoaded(true);
      setUnauthorized(r.kind === "unauthorized");
      setRefused(r.kind === "refused");
      const s = r.kind === "ok" ? r.settings : null;
      if (s) {
        setSettings(s);
        if (first) { setName(s.deviceName); setLimit(s.storageLimitRaw); }
      } else {
        setSettings(null);
      }
    });
    return () => { alive = false; };
  }, [isOpen, transport, endpoint.url, checkTick]);

  const handOver = async () => {
    setHanding(true);
    setHandResult(null);
    const r = await handOverSecretToNest(endpoint.url).catch((): NestHandoverResult => "unreachable");
    setHanding(false);
    // handed / current: no praise — the card simply turns to „erreichbar".
    if (r === "handed" || r === "current") { setCheckTick((n) => n + 1); return; }
    setHandResult(r);
  };

  const reachable = !!settings;
  // 2098br: „nicht erreichbar" ist ein Befund, kein Grund. Eine `http://`-Adresse
  // aus einer `https://`-Seite lässt der Browser gar nicht erst raus — das Gerät
  // kann völlig in Ordnung sein. Das steht VORHER fest (Schema gegen Schema), und
  // ohne diese Unterscheidung sucht der Mensch am Netzwerk statt an der Adresse.
  const blocked = !reachable && nestUrlBlockedByPage(endpoint.url);
  const title = settings?.deviceName?.trim() || endpoint.url;
  const full = queueState.full;
  const subtitle = full
    ? t("settings.nestFullTitle")
    : !loaded
    ? endpoint.url
    : unauthorized
      ? t("settings.nestKeyMissingTitle")
    : reachable
      ? t("settings.nestSettingsReachable")
      : blocked
        ? t("settings.nestSettingsBlocked")
        : refused
          ? t("settings.nestSettingsRefused")
          : t("settings.nestSettingsUnreachable");

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    const cleanName = name.trim().slice(0, 80);
    const cleanLimit = limit.trim().slice(0, 32);
    // 2949f: the Nest refuses what it cannot read (`parseStorageLimit`) — said
    // here with the reason, before anything goes out. Only an empty field
    // means „no limit".
    if (cleanLimit && !isReadableNestLimit(cleanLimit)) {
      setSaving(false);
      setError(t("settings.nestSettingsLimitInvalid"));
      return;
    }
    const res = await transport.pushNestSettings(endpoint.url, {
      deviceName: cleanName,
      storageLimitRaw: cleanLimit,
    });
    if (!res) {
      setSaving(false);
      // Derselbe Grund wie oben in der Ansage: eine blockierte Adresse ist kein
      // „ist es erreichbar?", sondern eine Frage an die Adresse (2098br).
      setError(nestUrlBlockedByPage(endpoint.url)
        ? t("settings.nestSettingsBlockedHint", { url: endpoint.url })
        : refused
          ? t("settings.nestSettingsRefusedHint", { url: endpoint.url })
          : t("settings.nestSettingsSaveFailed"));
      return;
    }
    setSettings(res);
    setName(res.deviceName);
    setLimit(res.storageLimitRaw);
    // Den wirksamen Namen (Default, falls leer) auch in den Konto-Roster, damit
    // er oben in der Geräte-Liste erscheint und beide Stellen übereinstimmen.
    // 1171: in den LOKALEN Steckbrief, nicht mehr in die Server-Registry. Der Weg
    // dorthin war der signaturfreie Idempotenz-Pfad von `/identity/link` — und der
    // schrieb auf jede Zeile unter dem Anker, auch auf eine fremde. Der Server
    // lässt das nicht mehr zu. Gebraucht wird er hier auch nicht: die Geräte-Liste
    // zeigt seit 941 ohnehin den Steckbrief-Namen, und der reist P2P zu den
    // anderen Geräten (Wolke-Karte 10.13 / Konto-Geräte-Topf).
    const targetId = res.deviceId || endpoint.deviceId;
    if (targetId) {
      try { renameAccountDevice(targetId, res.deviceName); } catch { /* best-effort */ }
    }
    setSaving(false);
    setSaved(true);
  };

  // Auslastungs-Zeile: mit Limit „X von Y", ohne Limit „X — Z frei (freier Platz)".
  const usageLine = (() => {
    if (!settings) return "";
    const used = formatBytes(settings.usedBytes);
    if (settings.limitBytes != null) {
      return t("settings.nestSettingsUsageLimit", { used, limit: settings.storageLimitRaw || formatBytes(settings.limitBytes) });
    }
    return settings.diskFreeBytes != null
      ? t("settings.nestSettingsUsageFree", { used, free: formatBytes(settings.diskFreeBytes) })
      : t("settings.nestSettingsUsageNoLimit", { used });
  })();

  // „Nest ist voll" (2916d): die Zahlen frisch vom Nest, wenn es antwortet,
  // sonst die aus seiner letzten Absage. Kein Fehler-Bildschirm — der Upload
  // ist angehalten, die Dateien liegen hier und gehen weiter, sobald Platz da ist.
  const fullText = (() => {
    if (!full) return "";
    const used = formatBytes(settings?.usedBytes ?? full.usedBytes);
    const limitBytes = settings ? settings.limitBytes : full.limitBytes;
    const freeBytes = settings ? settings.diskFreeBytes : full.freeBytes;
    if (full.reason === "disk_full" && freeBytes != null) {
      return t("settings.nestFullDisk", { used, free: formatBytes(freeBytes) });
    }
    return t("settings.nestFullLimit", {
      used,
      limit: (settings?.storageLimitRaw || "") || formatBytes(limitBytes),
    });
  })();

  return (
    <CollapsibleSection
      variant="card"
      title={title}
      subtitle={subtitle}
      leading={<SectionTile icon={HardDrive} tone="indigo" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        {/* Ansage-Bereich steht mit dem Aufklappen schon da (0.1.64): „erreichbar"/
            „nicht erreichbar" kommt erst nach der Abfrage und löst „wird geprüft" ab. */}
        <LiveRegion tone="polite">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-fg-muted px-1 py-2">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              {t("settings.nestSettingsChecking")}
            </div>
          ) : unauthorized ? (
            // 2949al: danger, not warning — a removed (perhaps lost) device
            // still reaches the data while this one does not.
            <StatusCard
              tone="danger"
              icon={<TriangleAlert size={20} aria-hidden="true" />}
              title={t("settings.nestKeyMissingTitle")}
              description={handResult === "not_own" ? t("settings.nestKeyNotOwn")
                // 3712: only a passkey asks for a fingerprint to hand it over.
                : requiresTouchToSign(loadIdentity()) ? t("settings.nestKeyMissingBody") : t("settings.nestKeyMissingBodySilent")}
            />
          ) : (
            <StatusCard
              tone={reachable ? "accent" : "warning"}
              icon={reachable ? <CircleCheck size={20} aria-hidden="true" /> : <TriangleAlert size={20} aria-hidden="true" />}
              title={reachable
                ? t("settings.nestSettingsReachable")
                : blocked ? t("settings.nestSettingsBlocked")
                : refused ? t("settings.nestSettingsRefused") : t("settings.nestSettingsUnreachable")}
              description={reachable
                ? usageLine
                : blocked
                  ? t("settings.nestSettingsBlockedHint", { url: endpoint.url })
                  : refused
                    ? t("settings.nestSettingsRefusedHint", { url: endpoint.url })
                    : t("settings.nestSettingsUnreachableHint")}
            />
          )}
        </LiveRegion>

        {unauthorized && !loading && handResult !== "not_own" && (
          <div className="space-y-1">
            <Button variant="primary" size="sm" onClick={handOver} disabled={handing}>
              {handing ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : null}
              {t("settings.nestKeyHandOver")}
            </Button>
            <InlineError>{handResult && handoverRefusalKey(handResult) ? t(handoverRefusalKey(handResult)!) : null}</InlineError>
          </div>
        )}

        {/* 2916d: das Nest hat „voll" gesagt — was los ist und was zu tun ist. */}
        <LiveRegion tone="polite">
          {full ? (
            <StatusCard
              tone="warning"
              icon={<TriangleAlert size={20} aria-hidden="true" />}
              title={t("settings.nestFullTitle")}
              description={`${fullText} ${t("settings.nestWaiting", { count: queueState.waiting })} ${t("settings.nestFullKept")}`}
            />
          ) : queueState.waiting > 0 ? (
            <p className="text-sm text-fg-muted px-1">{t("settings.nestWaiting", { count: queueState.waiting })}</p>
          ) : null}
        </LiveRegion>

        {/* Geräte-Name */}
        <TextField
          id={`nest-name-${endpoint.url}`}
          value={name}
          maxLength={80}
          onChange={(v) => { setName(v); setSaved(false); }}
          label={t("settings.nestSettingsNameLabel")}
          placeholder={t("settings.nestSettingsNamePlaceholder")}
          size="sm"
        />

        {/* Speicher-Limit */}
        {/* Der Hinweis war ein eigener Absatz mit von Hand gesetztem
            `aria-describedby` — als `hint` haengt ihn der Baustein selbst an
            (0.1.37). */}
        <TextField
          id={`nest-limit-${endpoint.url}`}
          value={limit}
          maxLength={32}
          onChange={(v) => { setLimit(v); setSaved(false); }}
          label={t("settings.nestSettingsLimitLabel")}
          placeholder={t("settings.nestSettingsLimitPlaceholder")}
          hint={reachable && settings?.diskFreeBytes == null
            // Ohne messbaren Platz (S3) stimmt „leer = freier Platz der Platte" nicht —
            // dann gilt nur das Limit, und genau das steht hier (2916d).
            ? t("settings.nestSettingsNoDiskMeasure")
            : t("settings.nestSettingsLimitHint")}
          spellCheck={false}
          size="sm"
        />

        {/* Ansage-Bereich steht vorher schon da (0.1.64): das Speichern schlug fehl — sonst bleibt die Absage stumm. */}
        <LiveRegion tone="assertive">
          {error && <NoticeBox tone="warning">{error}</NoticeBox>}
        </LiveRegion>

        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={save} disabled={saving} className="shrink-0">
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : saved ? <Check size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {saved ? t("settings.nestSettingsSaved") : t("common.save")}
          </Button>
        </div>

        <SettingsCardDivider />

        <ActionRow
          icon={<Trash2 size={16} aria-hidden="true" />}
          iconTone="danger"
          title={endpoint.url}
          actionLabel={t("settings.nestStorageRemove")}
          actionVariant="danger"
          actionAriaLabel={t("settings.nestStorageRemoveAria", { url: endpoint.url })}
          onAction={onRemove}
        />
      </div>
    </CollapsibleSection>
  );
}

/** Schmale Trennlinie zwischen Einstellungen und der „Entfernen"-Aktion. */
function SettingsCardDivider() {
  return <div className="border-t border-line -mx-3" />;
}

/** Karte zum Hinzufügen einer neuen Nest-Speicher-Adresse. */
function NestStorageAddCard({ t, onAdd, existing }: {
  t: TFn; onAdd: (url: string) => string | null; existing: number;
}) {
  const [open, setOpen] = useState(existing === 0);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const err = onAdd(draft);
    if (err) { setError(err); return; }
    setDraft("");
    setError(null);
  };

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.nestStorageAddCardTitle")}
      subtitle={existing === 0 ? t("settings.nestStorageNone") : t("settings.nestStorageAddCardSubtitle")}
      leading={<SectionTile icon={Plus} tone="indigo" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestStorageHint")}</NoticeBox>
        <div className="space-y-1.5">
          {/* Der Fehler haengt am Feld (0.1.37) statt als Hinweisbox darunter —
              `aria-invalid` und `aria-describedby` setzt der Baustein selbst.
              Die Adress-Tastatur kommt ueber `inputMode`; eine Form `url` gibt
              es bewusst nicht. */}
          <div className="flex items-end gap-2">
            <TextField
              id="nest-storage-url"
              inputMode="url"
              spellCheck={false}
              value={draft}
              onChange={(v) => { setDraft(v); if (error) setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              label={t("settings.nestStorageAddLabel")}
              placeholder={t("settings.nestStoragePlaceholder")}
              error={error ?? undefined}
              size="sm"
              className="flex-1 min-w-0"
            />
            <Button
              variant="primary"
              size="sm"
              onClick={add}
              disabled={!draft.trim()}
              aria-label={t("settings.nestStorageAdd")}
              className="shrink-0"
            >
              <Plus size={16} aria-hidden="true" />
              {t("settings.nestStorageAdd")}
            </Button>
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}

/**
 * Nest-Speicher-Geräte — der Besitzer trägt hier die erreichbare Adresse seines
 * immer-an Speicher-Geräts ein (der Nest-Daemon druckt sie beim Start) und stellt
 * pro Gerät Name + Speicher-Limit ein. Erst mit eingetragener Adresse lädt der
 * Byte-Transport (577h) seine Datei-Bytes DIREKT dorthin — kein Server im Pfad.
 * Nur nativ sichtbar (Byte-Bereiche gibt es nur in der App). 588b: jede Adresse
 * ist eine eigene Karte mit Einstellungen (GET/PUT /nest/settings).
 */
function NestStorageDevicesCard({ t }: { t: TFn }) {
  const transport = useMemo(() => getNestByteTransport(), []);
  const [endpoints, setEndpoints] = useState<NestDeviceEndpoint[]>(() => transport.getEndpoints());
  const [openUrl, setOpenUrl] = useState<string | null>(null);

  const persist = useCallback((next: NestDeviceEndpoint[]) => {
    transport.setEndpoints(next);
    setEndpoints(next);
  }, [transport]);

  const addEndpoint = (raw: string): string | null => {
    const url = normalizeNestEndpointUrl(raw);
    if (!url) return t("settings.nestStorageInvalid");
    if (endpoints.some((e) => e.url === url)) return t("settings.nestStorageDuplicate");
    persist([...endpoints, { url }]);
    setOpenUrl(url);
    return null;
  };

  const remove = (url: string) => {
    persist(endpoints.filter((e) => e.url !== url));
    if (openUrl === url) setOpenUrl(null);
  };

  return (
    <>
      {/* 2916f: Adresse oder Warteschlange konnten auf diesem Gerät nicht
          abgelegt werden (Speicher voll/gesperrt) — das sagt die Karte, statt
          dass die Adresse beim nächsten Öffnen still fehlt. */}
      <StorageFailureNotice
        keys={["aregoland_nest_endpoints", "aregoland_nest_upload_queue"]}
        title={t("settings.nestStorageFullTitle")}
        fullBody={t("settings.nestStorageFullBody")}
      />
      {endpoints.map((ep) => (
        <NestStorageDeviceCard
          key={ep.url}
          t={t}
          endpoint={ep}
          isOpen={openUrl === ep.url}
          onToggle={() => setOpenUrl((cur) => (cur === ep.url ? null : ep.url))}
          onRemove={() => remove(ep.url)}
        />
      ))}
      <NestStorageAddCard t={t} onAdd={addEndpoint} existing={endpoints.length} />
    </>
  );
}

/**
 * Konto-Rettung (867, Loch 2) — der Weg zurück, wenn das EINZIGE Gerät weg ist.
 *
 * Der Nest-Zugang hängt am Konto-Geheimnis, und das liegt nur auf den Geräten.
 * Ohne diese Karte endet jeder Geräte-Verlust in einem leeren Neustart: die Daten
 * liegen auf dem Nest, aber niemand kommt mehr an sie heran. Hier hinterlegt der
 * Besitzer Konto-Anker + Konto-Geheimnis VERSCHLOSSEN auf seinem eigenen Nest —
 * der Schlüssel dazu kommt aus seinem EUDI-Nachweis und bleibt bei ihm. Das Nest
 * hält einen Umschlag, den es selbst nicht öffnen kann.
 *
 * Der Nachweis steht bewusst NICHT offen da (Schulter-Mitleser): erst auf Tipp
 * sichtbar. Er ist das einzige Stück, das der Mensch selbst aufheben muss.
 * Struktur A: `CollapsibleSection variant="card"` + `SectionTile`, innen
 * `StatusCard`/`NoticeBox`/`Button`/`ActionRow`.
 */
function NestRecoveryCard({ t, isOpen, onToggle, endpointKey }: {
  t: TFn; isOpen: boolean; onToggle: () => void;
  /** Alle eingetragenen Nest-Adressen als ein String — ändert sie sich, wird der
   *  Stand neu geprüft (sonst behauptete die Karte „trägt", obwohl auf einem neu
   *  eingetragenen Nest nichts liegt). */
  endpointKey: string;
}) {
  const [proof, setProof] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<RecoveryHealth | null>(null);
  // 3835l: the memo is the core's (cards module, after the first paint).
  const [deposit, setDeposit] = useState<RecoveryDepositState | null>(() => (cardsReady() ? getDepositState() : null));
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Der Nachweis wird erst beim Aufklappen erzeugt — wer die Karte nie öffnet,
  // bekommt auch keinen ungefragt angelegt.
  useEffect(() => {
    if (!isOpen) {
      // Beim Zuklappen alles zurücksetzen. Der Nachweis darf beim nächsten
      // Aufklappen nicht schon offen dastehen (Schulter-Mitleser), und eine alte
      // Fehler-/Konflikt-Meldung wäre dann schlicht falsch.
      setRevealed(false);
      setError(null);
      setConflict(false);
      setHealth(null);
      return;
    }
    const p = ensureLocalEudiProof();
    setProof(formatEudiProofValue(p.value, p.source));
    let alive = true;
    void whenCards().then(() => { if (alive) setDeposit(getDepositState()); });
    checkRecoveryHealth()
      .then((h) => { if (alive) setHealth(h.health); })
      // Bricht die Prüfung ab, bleibt der Zustand „unbekannt" — NIE „alles gut".
      .catch(() => { if (alive) setHealth("unknown"); });
    return () => { alive = false; };
    // `endpointKey`: kommt eine Nest-Adresse dazu, während die Karte offen ist,
    // muss der Stand neu geprüft werden — sonst behauptet sie weiter „trägt",
    // obwohl auf dem neuen Nest nichts liegt.
  }, [isOpen, endpointKey]);

  /** Stand neu erfragen — nach jeder Aktion, die etwas verändert hat. */
  const reloadHealth = useCallback(async () => {
    setDeposit(getDepositState());
    try {
      setHealth((await checkRecoveryHealth()).health);
    } catch {
      setHealth("unknown");
    }
  }, []);

  const store = async (replace = false) => {
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const res = await depositRecoveryVault({ replace });
      // Auf dem Nest liegt schon eine Rettung mit einem ANDEREN Nachweis (z.B.
      // von einem zweiten Gerät). Nicht überschreiben — fragen. Sonst wäre der
      // anderswo aufgeschriebene Nachweis still wertlos.
      if (res.conflicts.length) setConflict(true);
      else if (!res.ok) setError(t("settings.nestRecoveryFailed"));
      // Teil-Erfolg ist kein Erfolg: ein nicht erreichtes Nest hält weiter einen
      // alten Stand. Das muss stehen, sonst hält der Mensch alles für erledigt.
      else if (res.failed.length) setError(t("settings.nestRecoveryPartial", { count: res.failed.length }));
      await reloadHealth();
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };

  /** Frischen Nachweis vergeben — der alte gilt danach nicht mehr. */
  const renew = async () => {
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const res = await renewRecoveryProof();
      if (!res.ok || !res.proof) {
        setError(t("settings.nestRecoveryFailed"));
      } else {
        // Den zurückgegebenen Nachweis anzeigen, NICHT den aus dem Speicher —
        // schlug das Schreiben still fehl (voller Speicher), stünde dort noch
        // der alte, und der Mensch schriebe den falschen ab.
        setProof(formatEudiProofValue(res.proof.value, res.proof.source));
        setRevealed(true); // Der neue Nachweis MUSS aufgeschrieben werden.
        // Auf einem nicht erreichten Nest liegt weiter die ALTE Rettung — der
        // alte Nachweis öffnet sie dort also noch. Genau das darf nicht
        // untergehen, sonst hält der Mensch den alten für tot.
        if (res.failed.length) setError(t("settings.nestRecoveryRenewPartial", { count: res.failed.length }));
        await reloadHealth();
      }
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await dropRecoveryVault();
      if (res.ok) {
        setDeposit(null);
        setHealth("none");
      } else {
        // Nicht als „gelöscht" darstellen: auf einem nicht erreichten Nest liegt
        // der Tresor mit dem Konto-Geheimnis weiter.
        setError(t("settings.nestRecoveryRemovePartial", { count: res.failed.length }));
        await reloadHealth();
      }
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };


  // Der angezeigte Zustand kommt aus der ECHTEN Nachfrage beim Nest, nicht aus
  // dem eigenen Merker. Solange die Antwort aussteht (`null`), gilt bewusst
  // „wird geprüft" — nie vorschnell grün: eine falsche Entwarnung fällt erst auf,
  // wenn der Weg zurück gebraucht wird, und dann ist es zu spät.
  const status: RecoveryHealth | "checking" =
    health ?? (deposit == null ? "none" : "checking");
  const STATUS_TEXT: Record<RecoveryHealth | "checking", { tone: StatusTone; ok: boolean; key: string }> = {
    checking: { tone: "neutral", ok: false, key: "Checking" },
    none:     { tone: "warning", ok: false, key: "None" },
    stale:    { tone: "warning", ok: false, key: "Stale" },
    missing:  { tone: "danger",  ok: false, key: "Missing" },
    partial:  { tone: "warning", ok: false, key: "Partial" },
    unknown:  { tone: "neutral", ok: false, key: "Unknown" },
    ok:       { tone: "accent",  ok: true,  key: "Ok" },
  };
  const view = STATUS_TEXT[status];
  const subtitle = t(`settings.nestRecoverySubtitle${view.key}`);

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.nestRecoveryTitle")}
      subtitle={subtitle}
      leading={<SectionTile icon={LifeBuoy} tone="amber" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestRecoveryHint")}</NoticeBox>

        {/* Live-Bereich: Ein Screenreader bekommt den Wechsel „wird geprüft" →
            „steht"/„fehlt" sonst gar nicht mit — die Karte ist die einzige
            Rückmeldung nach dem Hinterlegen. */}
        <div role="status" aria-live="polite" aria-busy={status === "checking" || busy}>
          <StatusCard
            tone={view.tone}
            icon={status === "checking"
              ? <Loader2 size={20} className="animate-spin" aria-hidden="true" />
              : view.ok
                ? <CircleCheck size={20} aria-hidden="true" />
                : <TriangleAlert size={20} aria-hidden="true" />}
            title={t(`settings.nestRecoveryState${view.key}`)}
            description={t(`settings.nestRecoveryState${view.key}Hint`, { count: deposit?.urls.length ?? 0 })}
          />
        </div>

        {/* Der Nachweis — das einzige Stück, das der Mensch selbst aufheben muss. */}
        <div className="space-y-1.5">
          {!(revealed && proof) && (
            <p className="text-xs font-medium text-fg-muted px-1">{t("settings.nestRecoveryProofLabel")}</p>
          )}
          {revealed && proof ? (
            <>
              {/* Ablesefeld (0.1.46) statt eines gesperrten Textfeldes: hier wird
                  nichts getippt. Der Nachweis ist in Gruppen geschrieben — die
                  feste Schrittweite haelt sie beim Abschreiben lesbar, und der
                  Kopier-Knopf gehoert dem Baustein (die Seite hatte ihn samt
                  eigenem `copied`-Zustand nachgebaut). */}
              <ReadoutField
                id="nest-recovery-proof"
                value={proof}
                label={t("settings.nestRecoveryProofLabel")}
              />
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded
                  aria-controls="nest-recovery-proof"
                  onClick={() => setRevealed(false)}
                  className="shrink-0"
                >
                  <EyeOff size={16} aria-hidden="true" />
                  {t("settings.nestRecoveryHide")}
                </Button>
              </div>
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={false}
              aria-controls="nest-recovery-proof"
              onClick={() => setRevealed(true)}
            >
              <Eye size={16} aria-hidden="true" />
              {t("settings.nestRecoveryReveal")}
            </Button>
          )}
          <p className="text-xs text-fg-muted px-1 pt-1">{t("settings.nestRecoveryProofHint")}</p>
        </div>

        {/* Ansage-Bereich steht vorher schon da (0.1.64): Fehler und Konflikt kommen
            erst nach dem Hinterlegen. Der Konflikt-Satz steht hier, seine Knöpfe unten. */}
        <LiveRegion tone="assertive" className="space-y-3">
          {error && <NoticeBox tone="warning"><p>{error}</p></NoticeBox>}
          {conflict && (
            <NoticeBox tone="warning">
              <p>{t("settings.nestRecoveryConflict")}</p>
            </NoticeBox>
          )}
        </LiveRegion>

        {conflict ? (
          <div className="space-y-2">
            <Button variant="danger" size="sm" block onClick={() => void store(true)} disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <LifeBuoy size={16} aria-hidden="true" />}
              {t("settings.nestRecoveryConflictReplace")}
            </Button>
            <Button variant="ghost" size="sm" block onClick={() => setConflict(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="sm" block onClick={() => void store()} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <LifeBuoy size={16} aria-hidden="true" />}
            {status === "none" ? t("settings.nestRecoveryStore") : t("settings.nestRecoveryRefresh")}
          </Button>
        )}

        {deposit && (
          <>
            <SettingsCardDivider />
            {/* Nach dem Entfernen eines Geräts wechselt der Konto-Schlüssel (685),
                die Rettung wird aber unter dem BISHERIGEN Nachweis aufgefrischt.
                Wer den kennt, käme also weiter heran. Ein frischer Nachweis
                schneidet das ab — kostet aber neues Aufschreiben, darum nie
                automatisch. */}
            <ActionRow
              icon={<RefreshCw size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t("settings.nestRecoveryRenewTitle")}
              subtitle={t("settings.nestRecoveryRenewSubtitle")}
              actionLabel={t("settings.nestRecoveryRenew")}
              disabled={busy}
              onAction={() => void renew()}
            />
            <ActionRow
              icon={<Trash2 size={16} aria-hidden="true" />}
              iconTone="danger"
              title={t("settings.nestRecoveryRemoveTitle")}
              subtitle={t("settings.nestRecoveryRemoveSubtitle")}
              actionLabel={t("settings.nestRecoveryRemove")}
              actionVariant="danger"
              disabled={busy}
              onAction={() => void remove()}
            />
          </>
        )}
      </div>
    </CollapsibleSection>
  );
}

/**
 * Vom Nest zurückholen (843, Loch 1). Zeigt aufgeklappt, WAS auf den
 * eingetragenen Nest-Speicher-Geräten liegt (`listNestObjects`, verschlüsselte
 * Liste über den gekoppelten Kanal), je Objekt eine `ActionRow` mit „Zurückholen"
 * → `restoreObject` holt die Bytes zurück und legt sie wieder lokal ab. So ist ein
 * einmal hochgeschobener Inhalt keine Sackgasse mehr — jedes Handy kann verloren
 * gehen. Struktur A: `CollapsibleSection variant="card"` + `SectionTile`, innen
 * kanonische `StatusCard`/`NoticeBox`/`ActionRow`. Nur nativ, nur mit Speicher-Gerät.
 */
const RETRIEVE_MAX_SHOWN = 60;

function NestRetrievalCard({ t, isOpen, onToggle }: { t: TFn; isOpen: boolean; onToggle: () => void }) {
  const transport = useMemo(() => getNestByteTransport(), []);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [objects, setObjects] = useState<NestRemoteObject[]>([]);
  const [busyHash, setBusyHash] = useState<string | null>(null);
  const [doneHashes, setDoneHashes] = useState<Set<string>>(() => new Set());
  const [failedHash, setFailedHash] = useState<string | null>(null);
  // 851 Stufe 2: lokale Spiegelbilder je Hash (falls dieses Gerät den Volloriginal
  // weggeschoben, aber die Vorschau behalten hat).
  const [previews, setPreviews] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(false);
    setFailedHash(null);
    try {
      const list = await transport.listNestObjects();
      setObjects(list);
      const shownNow = list.slice(0, RETRIEVE_MAX_SHOWN);
      const entries = await Promise.all(
        shownNow.map(async (o) => [o.hash, await getNestPreview(o.hash).catch(() => null)] as const),
      );
      setPreviews(Object.fromEntries(entries.filter((e) => e[1])) as Record<string, string>);
    } catch {
      setError(true);
      setObjects([]);
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [transport]);

  // Beim Aufklappen einmal laden (und bei erneutem Aufklappen aktualisieren).
  useEffect(() => {
    if (!isOpen) return;
    void load();
  }, [isOpen, load]);

  const restore = async (o: NestRemoteObject) => {
    setBusyHash(o.hash);
    setFailedHash(null);
    try {
      const ok = await transport.restoreObject({ hash: o.hash, area: o.area, name: o.name, mime: o.mime });
      if (ok) {
        setDoneHashes((prev) => new Set(prev).add(o.hash));
        setObjects((prev) => prev.map((x) => (x.hash === o.hash ? { ...x, local: true } : x)));
        // Volloriginal wieder lokal → das Spiegelbild in der Zeile verschwindet.
        setPreviews((prev) => { const next = { ...prev }; delete next[o.hash]; return next; });
      } else {
        setFailedHash(o.hash);
      }
    } catch {
      setFailedHash(o.hash);
    } finally {
      setBusyHash(null);
    }
  };

  const shown = objects.slice(0, RETRIEVE_MAX_SHOWN);
  const hiddenCount = objects.length - shown.length;

  const rowTitle = (o: NestRemoteObject): string =>
    o.name.trim() || `${t(AREA_META[o.area].nameKey)} · ${o.hash.slice(0, 8)}`;

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.nestRetrieveTitle")}
      subtitle={t("settings.nestRetrieveSubtitle")}
      leading={<SectionTile icon={HardDriveDownload} tone="teal" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestRetrieveHint")}</NoticeBox>

        {/* Ansage-Bereiche stehen mit dem Aufklappen schon da (0.1.64): Fehler und
            „nichts im Nest" kommen erst nach der Abfrage (auch nach „Neu laden") —
            als Zweige im Ternary kamen sie samt Rolle herein und blieben stumm. */}
        <LiveRegion tone="assertive">
          {!loading && error && (
            <StatusCard
              tone="warning"
              icon={<TriangleAlert size={20} aria-hidden="true" />}
              title={t("settings.nestRetrieveError")}
              action={
                <Button size="sm" variant="secondary" onClick={() => void load()}>
                  <RefreshCw size={16} aria-hidden="true" />
                  {t("settings.nestRetrieveRefresh")}
                </Button>
              }
            />
          )}
        </LiveRegion>
        <LiveRegion tone="polite">
          {!loading && !error && loaded && objects.length === 0 && (
            <StatusCard
              tone="neutral"
              icon={<Inbox size={20} aria-hidden="true" />}
              title={t("settings.nestRetrieveEmpty")}
              description={t("settings.nestRetrieveEmptyHint")}
            />
          )}
        </LiveRegion>

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-fg-muted px-1 py-2">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            {t("settings.nestRetrieveChecking")}
          </div>
        ) : error || (loaded && objects.length === 0) ? null : (
          <>
            <div className="rounded-xl border border-line overflow-hidden divide-y divide-line">
              {shown.map((o) => {
                const here = o.local || doneHashes.has(o.hash);
                const busy = busyHash === o.hash;
                const AreaIcon = AREA_META[o.area].icon;
                return (
                  <ActionRow
                    key={o.hash}
                    icon={
                      previews[o.hash] ? (
                        <img src={previews[o.hash]} alt="" className="w-9 h-9 rounded-full object-cover" />
                      ) : (
                        <AreaIcon size={16} aria-hidden="true" />
                      )
                    }
                    title={rowTitle(o)}
                    subtitle={`${t(AREA_META[o.area].nameKey)} · ${formatBytes(o.sizeBytes)}`}
                    actionLabel={
                      here
                        ? t("settings.nestRetrieveHere")
                        : busy
                          ? t("settings.nestRetrieveBusy")
                          : t("settings.nestRetrieveAction")
                    }
                    actionAriaLabel={here || busy ? undefined : t("settings.nestRetrieveActionAria", { name: rowTitle(o) })}
                    onAction={() => void restore(o)}
                    disabled={here || busy}
                  />
                );
              })}
            </div>
            {hiddenCount > 0 && (
              <p className="text-xs text-fg-muted px-1">
                {t("settings.nestRetrieveMore", { count: hiddenCount })}
              </p>
            )}
            {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
            <LiveRegion tone="assertive">
              {failedHash && <NoticeBox tone="warning">{t("settings.nestRetrieveFailed")}</NoticeBox>}
            </LiveRegion>
            <div className="flex items-center">
              <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
                <RefreshCw size={16} aria-hidden="true" />
                {t("settings.nestRetrieveRefresh")}
              </Button>
            </div>
          </>
        )}
      </div>
    </CollapsibleSection>
  );
}

/** Datei-Auswahl-Filter je Byte-Bereich für den bewussten Weg „In mein Nest legen". */
const CAPTURE_ACCEPT: Record<NestCaptureArea, string> = {
  photos: "image/*",
  videos: "video/*",
  documents: "*/*",
};

/**
 * Auto-Aufnahme-Schalter + bewusster Weg „In mein Nest legen" für einen
 * Byte-Bereich (577s). Der Schalter (an = neue Sachen wandern von selbst rein)
 * sitzt direkt unter der Drei-Wege-Wahl; darunter der bewusste Weg, mit dem der
 * Nutzer jederzeit selbst Dateien hineinlegt (vor allem bei AUS). Beides nur
 * nativ — die Byte-Bereiche gibt es nur in der App.
 *
 * 945a — Beim Einschalten hängt die Galerie-Berechtigung dran: der Schalter
 * springt an, die App fragt, und bei einem Nein geht er wieder aus und sagt
 * warum. Zurückgestellt wird der Schalter im Manager (er überlebt das Schließen
 * dieser Seite); hier steht nur, was der Nutzer davon sieht. Beim Teil-Zugriff
 * („nur ausgewählte Fotos") bleibt er an, aber die App sagt, dass sie neue
 * Aufnahmen nicht sieht — sonst wundert sich der Nutzer über die Stille.
 */
function NestCaptureControls({
  t, area, areaName, ownDeviceId,
}: { t: TFn; area: NestCaptureArea; areaName: string; ownDeviceId: string | null }) {
  const [auto, setAuto] = useState<boolean>(
    () => (ownDeviceId ? isNestAutoCapture(ownDeviceId, area) : false),
  );
  const [busy, setBusy] = useState(false);
  /** 2949an: the files „In mein Nest legen" could not take — said, not only logged. */
  const [pickFailed, setPickFailed] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** Läuft die Galerie-Frage gerade? Der Dialog liegt über der App — ohne diese
   *  Zeile sähe der Nutzer nur einen Schalter, bei dem nichts passiert. */
  const [asking, setAsking] = useState(false);
  const [denied, setDenied] = useState(false);
  const [accessMode, setAccessMode] = useState<MediaAccessMode | null>(
    () => getLastMediaAccessMode(),
  );
  /** Schalter steht auf AN, aber die Galerie ist zu. Der Startwert für Fotos und
   *  Videos ist AN — auf einem frischen Gerät hat also nie jemand umgelegt und
   *  die Frage wäre nie gestellt worden. Ungefragt aufspringen darf der Dialog
   *  deswegen trotzdem nicht; stattdessen steht hier, was fehlt, mit einem Knopf
   *  daneben (945a). */
  const [missing, setMissing] = useState(false);
  const usesGallery = nestCaptureUsesGallery(area);

  // Die Stufe kann sich anderswo ändern (der andere Bereich fragt, oder der
  // Nutzer erweitert seine Freigabe) — dann zieht diese Karte mit.
  useEffect(() => {
    const onChange = () => setAccessMode(getLastMediaAccessMode());
    window.addEventListener(MEDIA_ACCESS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(MEDIA_ACCESS_CHANGED_EVENT, onChange);
  }, []);

  // Nach jeder Antwort (asking geht auf false) und bei jedem Schalter-Wechsel
  // neu nachsehen, ob die Galerie offen ist.
  useEffect(() => {
    if (!usesGallery || !auto || !isPhotoBackupAvailable()) { setMissing(false); return; }
    let alive = true;
    void hasMediaPermissions().then((has) => { if (alive) setMissing(!has); });
    return () => { alive = false; };
  }, [usesGallery, auto, asking, accessMode]);

  const ask = useCallback(async (run: () => Promise<MediaPermissionOutcome>) => {
    setAsking(true);
    setDenied(false);
    try {
      const outcome = await run();
      setAccessMode(outcome.mode);
      // „Hier gibt es keine Galerie-Brücke" (PC) ist kein Nein — dann bleibt der
      // Schalter an und es gibt nichts zu erklären.
      if (isMediaAccessDenied(outcome)) {
        setDenied(true);
        setAuto(false);
        // Auch auf dem Weg „Mehr freigeben" (der Zugriff kann inzwischen
        // entzogen sein): der Schalter darf nie auf AN stehen bleiben, wenn
        // nichts mehr gelesen werden darf. Im Einschalt-Weg hat der Manager das
        // schon getan — dasselbe nochmal ist folgenlos.
        if (ownDeviceId) setNestAutoCapture(ownDeviceId, area, false);
      }
    } finally {
      setAsking(false);
    }
  }, [ownDeviceId, area]);

  const toggle = (next: boolean) => {
    if (!ownDeviceId) return;
    setAuto(next);
    setDenied(false);
    if (!next) {
      setNestAutoCapture(ownDeviceId, area, false);
      return;
    }
    // AN: der Nutzer hat gerade getippt — genau hier gehört der Dialog hin.
    void ask(() => enableNestAutoCapture(ownDeviceId, area));
  };

  const onPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // gleiche Datei erneut wählbar
    if (!files.length) return;
    setBusy(true);
    setPickFailed([]);
    const failed: string[] = [];
    try {
      const transport = getNestByteTransport();
      for (const file of files) {
        // Die Datei selbst (ein Blob) — der Transport liest sie stückweise
        // (2916c), sie kommt nie am Stück in den Speicher.
        // `area` ist explizit gesetzt — der MIME dient nur als Metadatum;
        // fehlt er, neutral „octet-stream".
        // BEWUSST OHNE `{ auto: true }` (939): „In mein Nest legen" hat der
        // Nutzer gerade angetippt. Die Mobilfunk-Bremse gilt nur fürs
        // Selbsttätige — eine gerade gedrückte Taste darf nie stumm warten.
        // 2949an: one file that fails does not stop the others, and it is
        // named below the button (P14) — before, the error went only to the
        // console and the person saw the button come back as if all went in.
        try {
          await transport.offerObject({
            name: file.name,
            mime: file.type || "application/octet-stream",
            blob: file,
            area,
          });
        } catch (err) {
          console.warn("[nest] manual offerObject failed", err);
          failed.push(file.name);
        }
      }
    } finally {
      setPickFailed(failed);
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <SettingRow
        title={t("settings.nestAutoCaptureTitle")}
        description={t(`settings.nestAutoCaptureDesc_${area}`)}
        checked={auto}
        onChange={toggle}
      />
      {/* Ansage-Bereiche stehen vorher schon da (0.1.64): „wird gefragt", „fehlt"
          und „nur teilweise" kommen nach dem Schalter bzw. der Rückfrage, die
          Absage ebenso. Die Knopf-Zeilen stehen darunter, nicht im Bereich. */}
      <LiveRegion tone="polite">
        {usesGallery && asking && (
          <NoticeBox tone="info">{t("settings.nestAutoCaptureAsking")}</NoticeBox>
        )}
        {usesGallery && missing && !asking && !denied && (
          <NoticeBox tone="warning">{t("settings.nestAutoCaptureNeedsAccess")}</NoticeBox>
        )}
        {usesGallery && auto && !missing && !asking && !denied && accessMode === "partial" && (
          <NoticeBox tone="warning">{t("settings.nestAutoCapturePartial")}</NoticeBox>
        )}
      </LiveRegion>
      <LiveRegion tone="assertive">
        {usesGallery && denied && (
          <NoticeBox tone="warning">{t("settings.nestAutoCaptureDenied")}</NoticeBox>
        )}
        {pickFailed.length > 0 && (
          <NoticeBox tone="danger">
            {t("settings.nestManualFailed", { count: pickFailed.length, names: pickFailed.join(", ") })}
          </NoticeBox>
        )}
      </LiveRegion>
      {usesGallery && missing && !asking && !denied && (
        <>
          <div className="rounded-xl border border-line overflow-hidden">
            <ActionRow
              title={t("settings.nestAutoCaptureGrantTitle")}
              subtitle={t("settings.nestAutoCaptureGrantHint")}
              actionLabel={t("settings.nestAutoCaptureGrantButton")}
              actionAriaLabel={t("settings.nestAutoCaptureGrantButtonAria")}
              onAction={() => { void ask(() => ensureMediaPermission()); }}
            />
          </div>
        </>
      )}
      {usesGallery && auto && !missing && !asking && !denied && accessMode === "partial" && (
        <>
          <div className="rounded-xl border border-line overflow-hidden">
            <ActionRow
              title={t("settings.nestAutoCaptureExtendTitle")}
              subtitle={t("settings.nestAutoCaptureExtendHint")}
              actionLabel={t("settings.nestAutoCaptureExtendButton")}
              actionAriaLabel={t("settings.nestAutoCaptureExtendButtonAria")}
              onAction={() => { void ask(() => ensureMediaPermission()); }}
            />
          </div>
        </>
      )}
      <div className="rounded-xl border border-line overflow-hidden">
        <ActionRow
          title={t("settings.nestManualTitle")}
          subtitle={t(`settings.nestManualHint_${area}`)}
          actionLabel={busy ? t("settings.nestManualBusy") : t("settings.nestManualButton")}
          actionAriaLabel={t("settings.nestManualButtonAria", { area: areaName })}
          onAction={() => inputRef.current?.click()}
          disabled={busy}
        />
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={CAPTURE_ACCEPT[area]}
        multiple
        className="hidden"
        onChange={onPick}
        aria-hidden="true"
        tabIndex={-1}
      />
    </div>
  );
}

export default function NestSection({ t, devices }: { t: TFn; devices: LinkedDevice[] }) {
  // Browser-Grenze (577k, Punkt 4): die Byte-Bereiche (Fotos/Videos/Dokumente)
  // gibt es NUR in der nativen App, NICHT im Browser (Tracker-Risiko bei
  // Datei-Zugriff im Web). Im Browser werden diese Bereiche gar nicht angeboten;
  // die Metadaten-Bereiche (Menschen/Alltag) bleiben überall sichtbar.
  const native = isTauri();
  const areas = useMemo(
    () => NEST_AREAS.filter((a) => native || !isByteArea(a)),
    [native],
  );
  const ownDeviceId = useMemo(() => loadIdentity()?.deviceId ?? null, []);
  // 3835m: the map is card 10's (cards module, after the first paint); the
  // area rows wait for it rather than show a choice that is not stored.
  const [placements, setPlacements] = useState<NestPlacementMap | null>(() => (cardsReady() ? getNestPlacements() : null));
  const [openArea, setOpenArea] = useState<NestArea | null>(null);
  const [retrieveOpen, setRetrieveOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const reload = useCallback(() => setPlacements(getNestPlacements()), []);
  useEffect(() => {
    let alive = true;
    if (!cardsReady()) void whenCards().then(() => { if (alive) reload(); });
    window.addEventListener(NEST_PLACEMENTS_CHANGED_EVENT, reload);
    return () => { alive = false; window.removeEventListener(NEST_PLACEMENTS_CHANGED_EVENT, reload); };
  }, [reload]);

  // Echtes Transport-Wissen für den „im Gleichstand"-Status der Byte-Bereiche:
  // ob ein Halter-Gerät wirklich per Nest-Byte-Mesh erreichbar ist (direkter Kanal
  // ODER Notweg), nicht nur ob der Server es „online" meldet. Leichter Takt, da die
  // Mesh-Erreichbarkeit asynchron wechselt (kein Lärm — der Status bleibt klein).
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!native) return;
    const id = setInterval(() => setTick((n) => n + 1), 4000);
    return () => clearInterval(id);
  }, [native]);

  // Geräte-Universum = die verknüpften (nicht abgelösten) Geräte + dieses Gerät.
  // Online-Karte für den „im Gleichstand"-Status.
  const deviceIds = useMemo(() => {
    const ids = new Set(devices.map((d) => d.deviceId));
    if (ownDeviceId) ids.add(ownDeviceId);
    return [...ids];
  }, [devices, ownDeviceId]);
  const onlineMap = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const d of devices) m.set(d.deviceId, d.online);
    return m;
  }, [devices]);

  // Halter-Geräte, die GERADE per Nest-Byte-Mesh erreichbar sind (echtes Wissen,
  // neu berechnet bei jedem Takt). Nur nativ relevant (Byte-Bereiche).
  const reachableByteHolders = native ? getNestByteTransport().reachableHolders(deviceIds) : [];
  // Rückholweg (843) nur zeigen, wenn ein Nest-Speicher-Gerät eingetragen ist —
  // die Rückhol-Liste kommt von dessen HTTP-Endpunkt. Re-evaluiert im 4-s-Takt.
  const hasNestDevice = native && getNestByteTransport().getEndpoints().length > 0;
  // Alle Adressen als ein Schlüssel — kommt eine dazu oder fällt eine weg, prüft
  // die Rettungs-Karte ihren Stand neu (re-evaluiert im 4-s-Takt wie oben).
  const endpointKey = native ? getNestByteTransport().getEndpoints().map((e) => e.url).join("|") : "";

  const optionLabel = (p: NestPlacement) =>
    p === "all" ? t("settings.nestOptAll") : p === "only-this" ? t("settings.nestOptOnlyThis") : t("settings.nestOptNotThis");


  return (
    <div className="space-y-2">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t("settings.nestSectionTitle")}</h3>
      <p className="text-xs text-fg-muted px-2 pb-1">{t("settings.nestSectionDesc")}</p>

      <div className="space-y-4">
        {/* Nest-Speicher-Gerät (577q, 578: ganz nach oben): die erreichbare
            Adresse des immer-an Speicher-Geräts eintragen. Sitzt mit in der
            `space-y-4`-Liste, damit der Abstand zu den Bereichs-Karten gleich
            ist. Nur nativ — der Byte-Transport, der die Adresse nutzt, läuft
            nur in der App. */}
        {native && <NestStorageDevicesCard t={t} />}

        {/* Konto-Rettung (867): den Weg zurück hinterlegen, falls das EINZIGE
            Gerät verloren geht. Braucht ein Nest — dort liegt der verschlossene
            Tresor. */}
        {hasNestDevice && (
          <NestRecoveryCard
            t={t}
            isOpen={recoveryOpen}
            onToggle={() => setRecoveryOpen((o) => !o)}
            endpointKey={endpointKey}
          />
        )}

        {/* Vom Nest zurückholen (843): sichtbar machen, was auf dem Speicher-Gerät
            liegt, mit „Zurückholen". Nur mit eingetragenem Nest-Speicher-Gerät. */}
        {hasNestDevice && (
          <NestRetrievalCard t={t} isOpen={retrieveOpen} onToggle={() => setRetrieveOpen((o) => !o)} />
        )}

        {placements && areas.map((area) => {
          const meta = AREA_META[area];
          const name = t(meta.nameKey);
          const own = placementFor(placements, ownDeviceId ?? "", area);
          const holders = holderDeviceIds(placements, area, deviceIds);
          // Byte-Bereiche: echte Mesh-Erreichbarkeit aus dem Nest-Byte-Transport.
          // Metadaten-Bereiche (Menschen/Alltag): der Server-Online-Status genügt.
          const isInSync = (id: string): boolean =>
            isByteArea(area) && native
              ? reachableByteHolders.includes(id)
              : !!onlineMap.get(id);
          const safety = computeSafety(t, own, holders, ownDeviceId, isInSync);
          const subtitle = `${optionLabel(own)} · ${safety.short}`;
          const Icon = safety.icon;
          return (
            <CollapsibleSection
              key={area}
              variant="card"
              title={name}
              subtitle={subtitle}
              leading={<SectionTile icon={meta.icon} tone={meta.tone} />}
              isOpen={openArea === area}
              onToggle={() => setOpenArea((cur) => (cur === area ? null : area))}
            >
              <div className="p-3 space-y-3">
                <StatusCard
                  tone={safety.tone}
                  icon={<Icon size={20} aria-hidden="true" />}
                  title={safety.title}
                  description={safety.line}
                />
                {/* 851aq: HIER stand die Drei-Wege-Wahl je Bereich. Sie ist weg —
                    es gibt genau EINE Wahl pro Gerät („behalten / nur Vorschau",
                    Wolke → Geräte), die Wolke und Nest gemeinsam treibt. Die
                    Bereichs-Feinheit (Fotos anders als Dokumente) war für die
                    Zielgruppe Ballast; der Bereich zeigt jetzt nur noch seinen
                    Sicher-Status und die Aufnahme-Schalter. */}
                {/* Auto-Aufnahme-Schalter + bewusster Weg „In mein Nest legen"
                    (577s) — nur für die Byte-Bereiche (Fotos/Videos/Dokumente),
                    die es ohnehin nur nativ gibt. */}
                {native && isByteArea(area) && (
                  <NestCaptureControls t={t} area={area} areaName={name} ownDeviceId={ownDeviceId} />
                )}
              </div>
            </CollapsibleSection>
          );
        })}
      </div>

      {!native && (
        <p className="text-xs text-fg-muted px-2 pt-1">
          {t("settings.nestByteAreasAppOnly")}
        </p>
      )}
    </div>
  );
}
