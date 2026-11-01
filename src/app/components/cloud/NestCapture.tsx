/**
 * NestCapture — how files get into the Nest by this device (577s), split in
 * 4225y (designer 4225ae) between two places:
 *   * the switch „Automatisch ins Nest aufnehmen" per byte area is per device
 *     (localStorage per deviceId), so it stands on THIS device's own page in
 *     the Geräte list, with its permission notices right under it;
 *   * „In mein Nest legen" is one add button at the top of the Fotos /
 *     Videos / Dokumente page.
 * The logic is the one from the old Nest section, unchanged.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Plus } from "lucide-react";
import {
  isNestAutoCapture, nestCaptureUsesGallery, setNestAutoCapture, type NestCaptureArea,
} from "@/app/lib/nest/nest-capture-settings";
import { enableNestAutoCapture } from "@/app/lib/nest/nest-capture-manager";
import {
  ensureMediaPermission, getLastMediaAccessMode, isMediaAccessDenied,
  MEDIA_ACCESS_CHANGED_EVENT, type MediaPermissionOutcome,
} from "@/app/lib/native/media-permission";
import {
  hasMediaPermissions, isPhotoBackupAvailable, type MediaAccessMode,
} from "@/app/lib/native/photo-backup-bridge";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import ActionRow from "../ActionRow";
import SettingRow from "../SettingRow";
import AddEntryButton from "../AddEntryButton";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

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
export function NestCaptureControls({
  t, area, areaName, ownDeviceId, part,
}: {
  t: TFn; area: NestCaptureArea; areaName: string; ownDeviceId: string | null;
  /**
   * 4225y (designer 4225ae): `switch` = the auto-capture switch with its
   * permission notices — on this device's own page; `add` = „In mein Nest
   * legen" as one full-width add button — at the top of the area's page.
   */
  part: "switch" | "add";
}) {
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

  if (part === "add") {
    return (
      <div className="space-y-2">
        <AddEntryButton
          label={busy ? t("settings.nestManualBusy") : t("settings.nestManualTitle")}
          icon={Plus}
          block
          disabled={busy}
          ariaLabel={t("settings.nestManualButtonAria", { area: areaName })}
          onClick={() => inputRef.current?.click()}
        />
        <LiveRegion tone="assertive">
          {pickFailed.length > 0 && (
            <NoticeBox tone="danger">
              {t("settings.nestManualFailed", { count: pickFailed.length, names: pickFailed.join(", ") })}
            </NoticeBox>
          )}
        </LiveRegion>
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

  return (
    <div className="space-y-3">
      <SettingRow
        title={`${areaName} · ${t("settings.nestAutoCaptureTitle")}`}
        description={t(`settings.nestAutoCaptureDesc_${area}`)}
        checked={auto}
        onChange={toggle}
      />
      {/* Ansage-Bereiche stehen vorher schon da (0.1.64). */}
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
      </LiveRegion>
      {usesGallery && missing && !asking && !denied && (
        <div className="rounded-xl border border-line overflow-hidden">
          <ActionRow
            title={t("settings.nestAutoCaptureGrantTitle")}
            subtitle={t("settings.nestAutoCaptureGrantHint")}
            actionLabel={t("settings.nestAutoCaptureGrantButton")}
            actionAriaLabel={t("settings.nestAutoCaptureGrantButtonAria")}
            onAction={() => { void ask(() => ensureMediaPermission()); }}
          />
        </div>
      )}
      {usesGallery && auto && !missing && !asking && !denied && accessMode === "partial" && (
        <div className="rounded-xl border border-line overflow-hidden">
          <ActionRow
            title={t("settings.nestAutoCaptureExtendTitle")}
            subtitle={t("settings.nestAutoCaptureExtendHint")}
            actionLabel={t("settings.nestAutoCaptureExtendButton")}
            actionAriaLabel={t("settings.nestAutoCaptureExtendButtonAria")}
            onAction={() => { void ask(() => ensureMediaPermission()); }}
          />
        </div>
      )}
    </div>
  );
}
