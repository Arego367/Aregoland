import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import { Boxes, HardDrive, TriangleAlert } from "lucide-react";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import NumberField from "../NumberField";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import StorageFailureNotice from "../StorageFailureNotice";
import {
  loadStorageLimit,
  saveStorageLimit,
  subscribeStorageLimit,
  computeStoragePressure,
  formatBytes,
  measureKeyStore,
  type StorageLimit,
} from "@/app/lib/storage-limit";
import { subscribeLocalStore, subscribeLocalWrite } from "@/app/lib/local-store";
import { refreshStorageEstimate } from "@/app/lib/storage-persist";

/**
 * Speicher-Limit-Karte (Aufgabe 851, Stufe 1) — Struktur A, eingebettet in die
 * App-Einstellungen (teilt deren Akkordeon-Zustand, wie Startseite/App-Sperre).
 * Der Nutzer wählt eine Obergrenze für den lokalen Platz dieses Geräts; die
 * Belegung kommt aus derselben Schätzung wie die Technischen Infos. Nähert sich
 * die Belegung dem Limit, warnt die Karte — und die App legt neue große Medien
 * nicht mehr doppelt lokal ab (Politik in `storage-limit.ts`/`cloud-file-cache.ts`).
 */
const BYTES_PER_GB = 1024 * 1024 * 1024;

export function StorageLimitSettingsSections({
  openSection,
  onToggle,
}: {
  openSection: string | null;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const isOpen = openSection === "storageLimit";

  const [limit, setLimit] = useState<StorageLimit>(() => loadStorageLimit());
  const [pressure, setPressure] = useState(() => computeStoragePressure());
  // 1445r: Der Schlüssel-Speicher wird ABGEZÄHLT, nicht geschätzt — `estimate()`
  // sieht ihn gar nicht. Nur zählen, wenn die Karte offen ist: es läuft über
  // alle Schlüssel, und niemand braucht das im Hintergrund.
  const [keyStore, setKeyStore] = useState<ReturnType<typeof measureKeyStore> | null>(null);

  const recompute = useCallback(() => {
    setLimit(loadStorageLimit());
    setPressure(computeStoragePressure());
  }, []);

  // Auf Limit-Änderungen (auch aus einem anderen Screen) hören.
  useEffect(() => subscribeStorageLimit(recompute), [recompute]);

  // Beim Öffnen die Belegung frisch ziehen, dann neu rechnen — und erneut, wenn
  // sich der Schlüssel-Speicher ändert. Der Umzug (1461) räumt genau dort aus
  // und legt die Bytes in den Medien-Speicher: BEIDE Zahlen dieser Karte
  // bewegen sich dabei, und die obere sähe sonst zu, wie die untere schrumpft.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const pull = () => {
      void refreshStorageEstimate().then(() => {
        if (!cancelled) setPressure(computeStoragePressure());
      });
    };
    pull();
    const off = subscribeLocalStore(pull);
    return () => {
      cancelled = true;
      off();
    };
  }, [isOpen]);

  // Den Schlüssel-Speicher abzählen, solange die Karte offen ist — und erneut,
  // sobald sich dort etwas ändert. Sonst stünde hier eine Zahl von vorhin,
  // während der Mensch nebenan aufräumt.
  //
  // ZWEI Ereignisse, weil diese Karte zwei Dinge zeigt (1483): WIE VIEL dort
  // liegt (ändert sich bei jeder Ablage — `subscribeLocalStore`) und OB es
  // gerade voll ist (`keyStore.full`; ändert sich, ohne dass der Inhalt wächst
  // — `subscribeLocalWrite`). Bis 1483 hing hier nur das zweite, und darum
  // stand nach dem Momente-Umzug weiter „4.9 MB" da, obwohl nur noch 22.2 KB
  // lagen: abgelehnt worden war ja nichts (**A17**).
  useEffect(() => {
    if (!isOpen) { setKeyStore(null); return; }
    const read = () => setKeyStore(measureKeyStore());
    read();
    const offWrite = subscribeLocalWrite(read);
    const offStore = subscribeLocalStore(read);
    return () => {
      offWrite();
      offStore();
    };
  }, [isOpen]);

  const handleLimitChange = useCallback((gb: number | null) => {
    // Leeres Feld ODER 0/negativ = Unbegrenzt (Aras: „leer = unbegrenzt").
    const next: StorageLimit = gb === null || gb <= 0 ? null : Math.round(gb * BYTES_PER_GB);
    // 1409h: Nichts abgelegt ⇒ das Feld zeigt weiter den alten Wert. Ein
    // Speicher-Melder, der ausgerechnet am vollen Speicher stumm scheitert,
    // versagt in dem Fall, für den es ihn gibt. Warum es nicht ging, steht als
    // Speicher-Karte auf derselben Seite (`StorageFailureNotice`, 0.1.13) —
    // `writeLocal` setzt ihren Merker im selben Zug.
    if (!saveStorageLimit(next)) return;
    setLimit(next);
    setPressure(computeStoragePressure());
  }, []);

  // Feld-Wert in GB (leer/Unbegrenzt = null); auf 2 Stellen gerundet für die
  // Lesbarkeit — ganze/halbe GB gehen sauber hin und zurück.
  const limitGb = limit === null ? null : Math.round((limit / BYTES_PER_GB) * 100) / 100;

  const usageText =
    pressure.usageBytes === null
      ? t("settings.storageLimit.usageUnknown")
      : limit === null
        ? t("settings.storageLimit.usageUnlimited", { used: formatBytes(pressure.usageBytes) })
        : t("settings.storageLimit.usageOfLimit", {
            used: formatBytes(pressure.usageBytes),
            limit: formatBytes(limit),
          });

  const tone = pressure.over ? "danger" : pressure.near ? "warning" : "neutral";

  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.storageLimit.title")}
      leading={<SectionTile icon={HardDrive} tone="cyan" />}
      isOpen={isOpen}
      onToggle={() => onToggle("storageLimit")}
    >
      <div className="p-3 space-y-3">
        <p className="text-xs text-fg-muted">{t("settings.storageLimit.intro")}</p>

        {/* 1445: GANZ oben, und ohne Schlüssel-Filter — hier zählt jeder
            abgelehnte Schreibvorgang der App. Diese Seite ist die eine, die
            bisher aktiv falsch informierte: die Zahl darunter kommt aus
            `navigator.storage.estimate()`, und die zählt den Schlüssel-Speicher
            GAR NICHT mit (gemessen in 1445b: „0 B belegt von 480 MB", während
            nichts mehr hineinging). Der Hinweis sagt genau das — sonst
            widerspräche er der Zahl unter ihm, ohne den Widerspruch aufzulösen
            (**P14**). Kein Knopf: der führte hierher zurück. */}
        <StorageFailureNotice
          keys={[]}
          hideAction
          title={t("settings.storageLimit.writeFullTitle")}
          fullBody={t("settings.storageLimit.writeFullBody")}
        />

        <StatusCard
          tone={tone}
          icon={<HardDrive size={18} aria-hidden="true" />}
          title={usageText}
          description={
            pressure.quotaBytes !== null
              ? t("settings.storageLimit.quotaNote", { quota: formatBytes(pressure.quotaBytes) })
              : undefined
          }
        />

        {/* 1445r: Der Schlüssel-Speicher als EIGENE Zeile — er hat seinen eigenen
            Deckel, und die Zahl darüber sieht ihn nicht. Ohne diese Karte sagte
            die Seite „0 B belegt von 480 MB", während nichts mehr hineinging
            (gemessen 1445b, in 1445n im echten Browser bestätigt): 243.568 Bytes
            gemeldet bei 5,2 Mio. Zeichen im Speicher.
            KEINE Prozentzahl und KEIN Deckel: wie viel hineinpasst, sagt kein
            Browser an, und es ist je Browser verschieden — das wäre geraten
            (**A17**). Gezeigt wird, was WIRKLICH liegt, und ob es gerade voll
            ist; „voll" steht nur da, wenn ein Schreibvorgang wirklich abgelehnt
            wurde. */}
        {keyStore && (
          <StatusCard
            tone={keyStore.full ? "danger" : "neutral"}
            icon={<Boxes size={18} aria-hidden="true" />}
            title={
              keyStore.full
                ? t("settings.storageLimit.keyStoreFull", { used: formatBytes(keyStore.chars) })
                : t("settings.storageLimit.keyStoreUsage", { used: formatBytes(keyStore.chars) })
            }
            description={t("settings.storageLimit.keyStoreNote")}
          />
        )}

        {/* Wofür der Platz draufgeht — gezählt, nicht behauptet. Wer aufräumen
            soll, muss wissen, wo es bei IHM klemmt. Als Liste, damit eine
            Sprachausgabe sie als Liste ansagt. */}
        {keyStore && keyStore.groups.length > 0 && (
          <ul className="space-y-1" aria-label={t("settings.storageLimit.keyStoreBreakdown")}>
            {keyStore.groups.map((g) => (
              <li key={g.labelKey} className="flex items-baseline justify-between gap-3 text-xs">
                <span className="text-fg-muted">{t(g.labelKey)}</span>
                <span className="text-fg tabular-nums">{formatBytes(g.chars)}</span>
              </li>
            ))}
          </ul>
        )}

        <NumberField
          value={limitGb}
          onChange={handleLimitChange}
          ariaLabel={t("settings.storageLimit.fieldAria")}
          unit={t("settings.storageLimit.unit")}
          placeholder={t("settings.storageLimit.unlimited")}
          min={0}
          decimal
        />
        <p className="text-[11px] text-fg-muted">{t("settings.storageLimit.fieldHint")}</p>

        {(pressure.near || pressure.over) && (
          <NoticeBox tone="warning" icon={<TriangleAlert size={14} aria-hidden="true" />}>
            {t("settings.storageLimit.warnBox")}
          </NoticeBox>
        )}

        <p className="text-[11px] text-fg-muted leading-relaxed">{t("settings.storageLimit.note")}</p>
      </div>
    </CollapsibleSection>
  );
}
