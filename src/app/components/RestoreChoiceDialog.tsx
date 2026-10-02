/**
 * Neuverbinden-Abfrage (Aufgabe 869) — „was willst du zurückholen?"
 *
 * Erscheint EINMALIG, wenn dieses Gerät sich neu mit dem Profil verbunden hat,
 * und zwar BEVOR irgendein Bestand nachgeladen wird (die Sperre sitzt im
 * Abgleich selbst, siehe `restore-choice.ts`). Angezeigt wird, was die anderen
 * eigenen Geräte anbieten — welches Gerät, welche Datenart, wie viel. Der Nutzer
 * schaltet jede Datenart einzeln und wählt einen Zeitraum; nur das Gewählte
 * wird geholt.
 *
 * Bausteine ausschließlich aus `0 App Module.md` 0.1: CenteredDialog (0.1.8),
 * SettingRow (0.1.17), ChoicePills (0.1.15), NoticeBox (0.1.12), Button (0.1.7),
 * SectionTile (0.1.11), LiveRegion (0.1.64).
 *
 * 2757 (0.1.72): the same dialog is the way back. Opened a second time from
 * the place where the choice stands (`HeldBackCard` in „Geräte & Sicherung"),
 * it differs in exactly three points: it can be dismissed (the second button
 * cancels and changes nothing), it shows only the rows still held back, and it
 * offers no period narrower than the one in force.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { lineDownReasonKeys } from "@/app/lib/signaling-line-state";
import { useLineElsewhere } from "@/app/hooks/use-line-elsewhere";
import { useListenLatchFailure } from "@/app/hooks/use-listen-latch-failure";
import i18nInstance from "@/i18n/i18n";
import { X } from "lucide-react";
import { CenteredDialog, DialogClose, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";
import SectionTile from "@/app/components/SectionTile";
import SettingRow from "@/app/components/SettingRow";
import {
  RESTORE_CHANGED_EVENT,
  heldBackGroupIds,
  isRestoreQuestionOpen,
  restorePeriodInForce,
  widenRestoreChoice,
  listRestoreOffers,
  saveRestoreChoice,
  selectableGroupIds,
  summarizeOffers,
  type RestoreGroupSummary,
} from "@/app/lib/restore-choice";
import { getDeviceSync } from "@/app/lib/device-sync";
import { fetchAgainAfterRestoreChoice } from "@/app/lib/sync-engine";
import { GROUP_LOOK, spreadTones } from "@/app/components/restore-group-look";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { RESTORE_STORAGE_KEYS } from "@/app/lib/restore-choice";

/**
 * So lange nach dem Öffnen gilt „noch keine Antwort" als „wird gesucht", nicht
 * als „niemand da". Die Angebote kommen über das Mesh einen Augenblick NACH dem
 * Öffnen (gemessen 24–651 ms) — ohne diese Frist stand die Warnung eine halbe
 * Sekunde da und nahm sich dann selbst zurück (**P13**). Sie hält nur die
 * Warnung zurück, nie die Daten und nie die Wahl.
 */
const SEARCH_GRACE_MS = 2_000;

/** Auswahl-Zeiträume in Tagen; `all` = alles. */
const DAY_OPTIONS = ["7", "30", "90", "365", "all"] as const;
type DayOption = (typeof DAY_OPTIONS)[number];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 1187: Beschriftung eines Geräts, das keinen Namen gesetzt hat. Bewusst außerhalb
 * der Komponente (der Merker im Ereignis-Höhrer bräuchte den Übersetzer sonst in
 * seiner Abhängigkeits-Liste). Vorher stand dort der Anfang der Geräte-Kennung.
 */
function unnamedDeviceLabel(): string {
  return i18nInstance.t("settings.deviceFallbackUnknown");
}

/** Periods not narrower than the one in force (0.1.72); `null` = everything. */
function periodsFrom(inForce: number | null): DayOption[] {
  return DAY_OPTIONS.filter((v) => v === "all" || (inForce != null && Number(v) >= inForce));
}

interface WayBack {
  onClose: () => void;
  /** How many of the own other devices are answering right now. */
  siblingsOnline: number;
}

export default function RestoreChoiceDialog({ wayBack }: { wayBack?: WayBack } = {}): JSX.Element | null {
  const { t, i18n } = useTranslation();
  // 1902r: auch ein anderes Fenster, das die Leitung hält, lässt kein Gerät
  // antworten — der Hook sorgt dafür, dass der Grund mit dem Zustand wechselt.
  const listenFailure = useListenLatchFailure();
  useLineElsewhere();
  const latchReason = lineDownReasonKeys(listenFailure);
  const isWayBack = !!wayBack;
  const [open, setOpen] = useState(() => isWayBack || isRestoreQuestionOpen());
  // The way back: only what is still held back, and no narrower period.
  const [heldBack, setHeldBack] = useState<string[]>(() => (isWayBack ? heldBackGroupIds() : []));
  const periods = useMemo(() => (isWayBack ? periodsFrom(restorePeriodInForce()) : [...DAY_OPTIONS]), [isWayBack]);
  const [summaries, setSummaries] = useState<RestoreGroupSummary[]>(
    // 1187: Gerät ohne Namen bekommt „Gerät" — nie den Anfang seiner Kennung.
    () => summarizeOffers(listRestoreOffers(), unnamedDeviceLabel()),
  );
  const [offerCount, setOfferCount] = useState(() => listRestoreOffers().length);
  const deviceCount = wayBack ? wayBack.siblingsOnline : offerCount;
  // Vorbelegung: alles an. Wer nichts anfasst, bekommt den bisherigen Stand —
  // die Frage soll etwas WEGLASSEN können, nicht heimlich etwas vorenthalten.
  const [selected, setSelected] = useState<string[]>(() => (isWayBack ? heldBackGroupIds() : selectableGroupIds()));
  // Vorbelegung des Zeitraums: beim Verbinden alles, auf dem Rückweg der geltende.
  const [days, setDays] = useState<DayOption>(() => (isWayBack ? periods[0] : "all"));
  const [saving, setSaving] = useState(false);
  // Einmal vorbei, bleibt vorbei: „wird gesucht" kommt nach der Warnung nie
  // zurück — sonst pumpte der Kasten, und das wäre schlimmer als das Flackern.
  const [graceOver, setGraceOver] = useState(false);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setGraceOver(true), SEARCH_GRACE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    const refresh = () => {
      // Nur SCHLIESSEN, nie von selbst aufgehen: die Frage entsteht immer beim
      // Koppeln, und darauf folgt ohnehin ein Neustart. Ginge sie schon beim
      // Setzen des Merkers auf, blitzte sie für ein, zwei Sekunden über der
      // gerade laufenden Kopplung auf.
      if (isWayBack) { setHeldBack(heldBackGroupIds()); return; }
      if (!isRestoreQuestionOpen()) setOpen(false);
      const offers = listRestoreOffers();
      setOfferCount(offers.length);
      setSummaries(summarizeOffers(offers, unnamedDeviceLabel()));
    };
    window.addEventListener(RESTORE_CHANGED_EVENT, refresh);
    // Der Abgleich läuft in einem anderen Tab/Fenster genauso — dessen
    // Angebote landen über `storage` hier.
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(RESTORE_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [isWayBack]);

  const rows = useMemo(() => {
    if (isWayBack) {
      return spreadTones(summaries.filter((s) => heldBack.includes(s.id) && GROUP_LOOK[s.id]));
    }
    const known = summaries.filter((s) => s.id !== "basics" && GROUP_LOOK[s.id]);
    // Hat sich ein Gerät gemeldet, zeigen wir nur, was es auch wirklich hat —
    // sonst stünden acht leere Zeilen da. Ohne Auskunft (niemand erreichbar
    // oder Geschwister auf altem Stand) bleiben alle Zeilen stehen, damit die
    // Wahl trotzdem möglich ist. Ausgeblendete Zeilen bleiben ausgewählt: sie
    // sind leer, es kann also nichts unbemerkt wegfallen.
    if (deviceCount === 0) return known;
    const withData = known.filter((s) => s.items > 0);
    return withData.length ? withData : known;
  }, [summaries, deviceCount, heldBack, isWayBack]);

  const toggle = useCallback((id: string, next: boolean) => {
    setSelected((cur) => (next ? [...new Set([...cur, id])] : cur.filter((x) => x !== id)));
  }, []);

  const decide = useCallback(
    (groups: string[]) => {
      if (saving) return;
      setSaving(true);
      if (wayBack) {
        // Replaces the choice in force; nothing ticked changes nothing.
        const chosen = groups.filter((g) => heldBack.includes(g));
        if (chosen.length) {
          if (!widenRestoreChoice(chosen, days === "all" ? null : Number(days))) {
            setSaving(false);
            return;
          }
          fetchAgainAfterRestoreChoice();
        }
        wayBack.onClose();
        return;
      }
      // 1409f: Nichts abgelegt ⇒ die Frage bleibt stehen. Die Wahl liegt sonst
      // nirgends, und der Abgleich holte ALLES statt der gewählten Gruppen. Der
      // Speicher-Hinweis darüber sagt, woran es liegt und was hilft.
      if (!saveRestoreChoice(groups, days === "all" ? null : Number(days))) {
        setSaving(false);
        return;
      }
      // Sofort weitermachen statt auf den 30-s-Heiltakt zu warten.
      try { getDeviceSync().resumeAfterRestoreChoice(); } catch { /* Sync noch nicht gestartet */ }
      setOpen(false);
    },
    [days, saving, wayBack, heldBack],
  );

  if (!open) return null;

  return (
    <CenteredDialog
      open
      // Beim Verbinden gibt es keinen Weg vorbei: erst entscheiden. Auf dem
      // Rückweg hat der Mensch selbst geöffnet und darf es sich anders überlegen.
      onClose={wayBack ? wayBack.onClose : () => {}}
      dismissable={!!wayBack}
      size="lg"
      radius="3xl"
      layer="stacked"
    >
      {wayBack ? (
        <div className="flex items-start justify-between gap-3">
          <DialogTitle className="text-lg font-bold text-fg">{t("restore.wayBackTitle")}</DialogTitle>
          <DialogClose asChild>
            <button
              aria-label={t("common.close")}
              className="p-2 text-fg-muted hover:text-fg hover:bg-fg/10 rounded-full focus-visible:ring-2 focus-visible:ring-accent focus:outline-none min-w-[44px] min-h-[44px] flex items-center justify-center"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </DialogClose>
        </div>
      ) : (
        <DialogTitle className="text-lg font-bold text-fg">{t("restore.title")}</DialogTitle>
      )}
      <p className="mt-1 text-sm text-fg-muted">{t(wayBack ? "restore.wayBackIntro" : "restore.intro")}</p>

      <div className="mt-4 space-y-3">
        {/* 1409f: Nimmt der Speicher die Wahl nicht an, bleibt das Blatt stehen —
            ohne diesen Hinweis wäre „Fertig" ein Knopf, der nichts tut und
            nichts sagt (**P14**, Card 0.1.13). */}
        <StorageFailureNotice
          keys={RESTORE_STORAGE_KEYS}
          title={t("restore.storageFullTitle")}
          fullBody={t("restore.storageFullBody")}
        />
        {/* Der Kasten springt um, während der Mensch schon vor der Frage sitzt
            („wird gesucht" → gefunden oder Warnung) — das ist eine Ansage,
            kein Erklärkasten (0.1.64). */}
        <LiveRegion tone="polite">
          {deviceCount > 0 ? (
            <NoticeBox tone="accent">
              {t("restore.foundDevices", { count: deviceCount })}
            </NoticeBox>
          ) : latchReason ? (
            // 1966z/1966ah: Bei bekannt ausgefallenem Empfang wird nichts gesucht
            // und meldet sich kein Gerät, weil die Leitung nicht aufgeht — nicht,
            // weil keines da wäre. Dann steht SOFORT der Grund des Hinweises da,
            // auch vor dem Ablauf der Frist (A22: derselbe Text).
            <NoticeBox tone="warning">{t(latchReason.desc)}</NoticeBox>
          ) : isWayBack ? (
            // 2779c: Auf dem Rückweg hat die Karte schon gesucht und „Gerade
            // meldet sich kein Gerät" gesagt — kein „wird gesucht", kein Warnton.
            // Die Region bleibt leer stehen, damit der Riegel-Fall angesagt wird.
            null
          ) : graceOver ? (
            <NoticeBox tone="warning">{t("restore.noDevices")}</NoticeBox>
          ) : (
            <NoticeBox tone="info">{t("restore.searchingDevices")}</NoticeBox>
          )}
        </LiveRegion>

        {/* Bleibt nur eine Stufe übrig, ist die Reihe keine Wahl mehr und fällt
            samt Überschrift weg (0.1.72). */}
        {periods.length > 1 && <div>
          <div className="text-sm font-medium text-fg">{t("restore.periodTitle")}</div>
          <p className="mb-2 text-xs text-fg-muted">{t("restore.periodHint")}</p>
          <ChoicePills<DayOption>
            options={periods.map((value) => ({
              value,
              label: value === "all" ? t("restore.periodAll") : t("restore.periodDays", { count: Number(value) }),
            }))}
            value={days}
            onChange={setDays}
            ariaLabel={t("restore.periodTitle")}
          />
        </div>}

        <div className="space-y-2">
          <div className="text-sm font-medium text-fg">{t(wayBack ? "restore.wayBackKindsTitle" : "restore.kindsTitle")}</div>
          {rows.map((row) => {
            const look = GROUP_LOOK[row.id];
            const Icon = look.icon;
            return (
              <div key={row.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3">
                <SectionTile icon={Icon} tone={look.tone} />
                <SettingRow
                  className="flex-1"
                  title={t(`restore.group.${row.id}`)}
                  description={
                    // Auf dem Rückweg keine Mengen: ein Teil liegt längst hier,
                    // wie viel, weiß niemand (0.1.72, **A17**).
                    wayBack ? undefined
                    : row.items > 0
                      ? t("restore.groupAmount", {
                          // `count` wählt die Ein-/Mehrzahl, `items` ist die
                          // ANGEZEIGTE Zahl (mit Tausender-Punkt) — i18next
                          // reicht `count` roh durch, „1200 Einträge" liest
                          // sich auf Deutsch schlecht. Die Zahl folgt der
                          // APP-Sprache, nicht der Geräte-Sprache: sonst stünde
                          // in der deutschen App „1,200" (englisches Komma),
                          // wenn das Handy auf Englisch steht.
                          count: row.items,
                          items: row.items.toLocaleString(i18n.language),
                          size: formatBytes(row.bytes),
                          devices: row.devices.join(", "),
                        })
                      : t("restore.groupEmpty")
                  }
                  hint={look.hint ? t(`restore.groupHint.${row.id}`) : undefined}
                  checked={selected.includes(row.id)}
                  onChange={(next) => toggle(row.id, next)}
                />
              </div>
            );
          })}
        </div>

        {/* Kein Ansage-Bereich nötig (1745): stehender Erklärsatz im Blatt, keine
            Ansage. Auf dem Rückweg liegen die Grundlagen längst hier. */}
        {!wayBack && <NoticeBox tone="info">{t("restore.basicsHint")}</NoticeBox>}
      </div>

      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {wayBack ? (
          <Button variant="secondary" onClick={wayBack.onClose} disabled={saving}>
            {t("common.cancel")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => decide([])} disabled={saving}>
            {t("restore.nothing")}
          </Button>
        )}
        <Button variant="primary" onClick={() => decide(selected)} disabled={saving}>
          {t("restore.confirm")}
        </Button>
      </div>
    </CenteredDialog>
  );
}
