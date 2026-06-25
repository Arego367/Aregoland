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
 * Struktur A (0 App Modul.md): Karten-Liste aus `CollapsibleSection variant="card"`
 * mit `SectionTile`, Optionen als kanonische `RadioCardGroup`, Status als
 * `StatusCard`.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Image as ImageIcon, Video, FileText, Users, CalendarDays,
  Layers, Smartphone, Send, CircleCheck, Clock, TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { loadIdentity, type LinkedDevice } from "@/app/auth/identity";
import { isTauri } from "@/app/lib/tauri-bridge";
import {
  NEST_AREAS, isByteArea, type NestArea, type NestPlacement,
} from "@/app/lib/nest/nest-types";
import {
  getNestPlacements, setOwnPlacement, NEST_PLACEMENTS_CHANGED_EVENT,
} from "@/app/lib/nest/nest-placement-sync";
import { placementFor, holderDeviceIds } from "@/app/lib/nest/nest-distribution";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import type { NestPlacementMap } from "@/app/lib/nest/nest-types";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import RadioCardGroup from "../RadioCardGroup";
import StatusCard, { type StatusTone } from "../StatusCard";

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
  const [placements, setPlacements] = useState<NestPlacementMap>(() => getNestPlacements());
  const [openArea, setOpenArea] = useState<NestArea | null>(null);

  const reload = useCallback(() => setPlacements(getNestPlacements()), []);
  useEffect(() => {
    window.addEventListener(NEST_PLACEMENTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(NEST_PLACEMENTS_CHANGED_EVENT, reload);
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

  const optionLabel = (p: NestPlacement) =>
    p === "all" ? t("settings.nestOptAll") : p === "only-this" ? t("settings.nestOptOnlyThis") : t("settings.nestOptNotThis");

  const change = (area: NestArea, next: NestPlacement) => {
    setOwnPlacement(area, next);
    reload();
  };

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2">{t("settings.nestSectionTitle")}</h3>
      <p className="text-xs text-fg-muted px-2 pb-1">{t("settings.nestSectionDesc")}</p>

      <div className="space-y-4">
        {areas.map((area) => {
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
                <RadioCardGroup<NestPlacement>
                  ariaLabel={t("settings.nestChoiceAria", { area: name })}
                  value={own}
                  onChange={(next) => change(area, next)}
                  options={[
                    { value: "all", label: t("settings.nestOptAll"), description: t("settings.nestOptAllDesc"), icon: <Layers size={18} aria-hidden="true" /> },
                    { value: "only-this", label: t("settings.nestOptOnlyThis"), description: t("settings.nestOptOnlyThisDesc"), icon: <Smartphone size={18} aria-hidden="true" /> },
                    { value: "not-this", label: t("settings.nestOptNotThis"), description: t("settings.nestOptNotThisDesc"), icon: <Send size={18} aria-hidden="true" /> },
                  ]}
                />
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
