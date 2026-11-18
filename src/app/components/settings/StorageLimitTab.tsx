import { useState, useEffect, useCallback } from "react";
import { useTranslation } from "@/i18n/react";
import { TriangleAlert } from "lucide-react";
import NumberField from "../NumberField";
import { Group, Row } from "./SettingsGroup";
import { AutoFetchRows } from "./AutoFetchLimitTab";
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
 * 4937l — the SPEICHER group of Einstellungen › Wolke (sheet
 * App-Einstellungen-Fassung4-4937; was the „Speicher-Limit" card of the App
 * settings, Aufgabe 851): „Platz höchstens" and the rows of „Große Dateien"
 * (870i, `AutoFetchRows`). Approaching the cap, the group warns — and the app
 * no longer keeps new large media twice (policy in `storage-limit.ts` /
 * `cloud-file-cache.ts`). No explanation sentences (Aras' settings principle).
 *
 * 4952g (sheet Wolke-Einstellungen-Fassung2-4952): the „Belegt" lines left the
 * group — they stand under „Dieses Gerät" in „Wo liegen deine Daten?"
 * (`useStorageUsed` + `StorageUsedLines`, below).
 */
const BYTES_PER_GB = 1024 * 1024 * 1024;

/**
 * What „Belegt" counts: the browser estimate of files and media (`pressure`)
 * and the counted key store (`keyStore`, 1445r) — both kept fresh while the
 * caller is on screen. `totalBytes` = both together (null while the estimate
 * is still out).
 */
export function useStorageUsed() {
  const [limit, setLimit] = useState<StorageLimit>(() => loadStorageLimit());
  const [pressure, setPressure] = useState(() => computeStoragePressure());
  // 1445r: Der Schlüssel-Speicher wird ABGEZÄHLT, nicht geschätzt — `estimate()`
  // sieht ihn gar nicht. Gezählt wird, solange die Anzeige auf dem Schirm steht.
  const [keyStore, setKeyStore] = useState<ReturnType<typeof measureKeyStore> | null>(null);

  const recompute = useCallback(() => {
    setLimit(loadStorageLimit());
    setPressure(computeStoragePressure());
  }, []);

  // Auf Limit-Änderungen (auch aus einem anderen Screen) hören.
  useEffect(() => subscribeStorageLimit(recompute), [recompute]);

  // Die Belegung frisch ziehen, dann neu rechnen — und erneut, wenn sich der
  // Schlüssel-Speicher ändert. Der Umzug (1461) räumt genau dort aus und legt
  // die Bytes in den Medien-Speicher: BEIDE Zahlen bewegen sich dabei.
  useEffect(() => {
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
  }, []);

  // Den Schlüssel-Speicher abzählen — und erneut, sobald sich dort etwas
  // ändert. ZWEI Ereignisse (1483): WIE VIEL dort liegt (`subscribeLocalStore`)
  // und OB es gerade voll ist (`subscribeLocalWrite`) — bis 1483 hing nur das
  // zweite, und nach dem Momente-Umzug stand weiter „4.9 MB" da (**A17**).
  useEffect(() => {
    const read = () => setKeyStore(measureKeyStore());
    read();
    const offWrite = subscribeLocalWrite(read);
    const offStore = subscribeLocalStore(read);
    return () => {
      offWrite();
      offStore();
    };
  }, []);

  const totalBytes = pressure.usageBytes === null ? null : pressure.usageBytes + (keyStore?.chars ?? 0);
  return { limit, setLimit, pressure, setPressure, keyStore, totalBytes };
}

export type StorageUsed = ReturnType<typeof useStorageUsed>;

/** The „Belegt" lines: Dateien und Medien, Kleindaten and the breakdown — with the write-full notice. */
export function StorageUsedLines({ used }: { used: StorageUsed }) {
  const { t } = useTranslation();
  const { limit, pressure, keyStore } = used;

  const filesText =
    pressure.usageBytes === null
      ? t("settings.storageLimit.usageUnknown")
      : limit === null
        ? formatBytes(pressure.usageBytes)
        : t("settings.storageLimit.usedOfLimit", { used: formatBytes(pressure.usageBytes), limit: formatBytes(limit) });
  const filesTone = pressure.over ? "text-danger" : pressure.near ? "text-warning" : "text-fg";

  return (
    <>
      {/* 1445: ohne Schlüssel-Filter — hier zählt jeder abgelehnte
          Schreibvorgang der App; die Zahl darunter sieht den
          Schlüssel-Speicher nicht (1445b). Kein Knopf: der führte hierher. */}
      <StorageFailureNotice
        keys={[]}
        hideAction
        title={t("settings.storageLimit.writeFullTitle")}
        fullBody={t("settings.storageLimit.writeFullBody")}
      />
      <ul className="space-y-1">
        <li className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-fg">{t("settings.storageLimit.filesMedia")}</span>
          <span className={`tabular-nums ${filesTone}`}>{filesText}</span>
        </li>
        {/* 1445r: Kleindaten als EIGENE Zeile — eigener Deckel, den die Zahl
            darüber nicht sieht. Keine Prozentzahl: wie viel hineinpasst, sagt
            kein Browser an (**A17**); „voll" nur nach einer echten Ablehnung. */}
        {keyStore && (
          <li className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-fg">{t("settings.storageLimit.smallData")}</span>
            <span className={`tabular-nums ${keyStore.full ? "text-danger" : "text-fg"}`}>
              {keyStore.full
                ? t("settings.storageLimit.smallDataFull", { used: formatBytes(keyStore.chars) })
                : formatBytes(keyStore.chars)}
            </span>
          </li>
        )}
      </ul>
      {/* Wofür der Platz draufgeht — gezählt, nicht behauptet. Als Liste,
          damit eine Sprachausgabe sie als Liste ansagt. */}
      {keyStore && keyStore.groups.length > 0 && (
        <ul className="space-y-1 ps-3" aria-label={t("settings.storageLimit.keyStoreBreakdown")}>
          {keyStore.groups.map((g) => (
            <li key={g.labelKey} className="flex items-baseline justify-between gap-3 text-xs">
              <span className="text-fg-muted">{t(g.labelKey)}</span>
              <span className="text-fg tabular-nums">{formatBytes(g.chars)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function StorageSettingsGroup() {
  const { t } = useTranslation();
  const { limit, setLimit, pressure, setPressure } = useStorageUsed();

  const handleLimitChange = useCallback((gb: number | null) => {
    // Leeres Feld ODER 0/negativ = Unbegrenzt (Aras: „leer = unbegrenzt").
    const next: StorageLimit = gb === null || gb <= 0 ? null : Math.round(gb * BYTES_PER_GB);
    // 1409h: Nichts abgelegt ⇒ das Feld zeigt weiter den alten Wert. Warum es
    // nicht ging, steht als Speicher-Karte unter „Dieses Gerät"
    // (`StorageFailureNotice`, 0.1.13) — `writeLocal` setzt ihren Merker.
    if (!saveStorageLimit(next)) return;
    setLimit(next);
    setPressure(computeStoragePressure());
  }, [setLimit, setPressure]);

  // Feld-Wert in GB (leer/Unbegrenzt = null); auf 2 Stellen gerundet.
  const limitGb = limit === null ? null : Math.round((limit / BYTES_PER_GB) * 100) / 100;

  return (
    <Group title={t("settings.storageLimit.groupTitle")}>
      <Row label={t("settings.storageLimit.maxSpace")}>
        <NumberField
          value={limitGb}
          onChange={handleLimitChange}
          ariaLabel={t("settings.storageLimit.fieldAria")}
          unit={t("settings.storageLimit.unit")}
          placeholder={t("settings.storageLimit.unlimited")}
          min={0}
          decimal
        />
        {(pressure.near || pressure.over) && (
          <NoticeBox tone="warning" icon={<TriangleAlert size={14} aria-hidden="true" />}>
            {t("settings.storageLimit.warnBox")}
          </NoticeBox>
        )}
      </Row>

      <AutoFetchRows />
    </Group>
  );
}
