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
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { lineDownReasonKeys } from "@/app/lib/signaling-line-state";
import { useLineElsewhere } from "@/app/hooks/use-line-elsewhere";
import { useListenLatchFailure } from "@/app/hooks/use-listen-latch-failure";
import i18nInstance from "@/i18n/i18n";
import {
  CalendarDays,
  CheckSquare,
  Cloud,
  Globe2,
  MessageSquare,
  NotebookPen,
  Package,
  PiggyBank,
  Users,
} from "lucide-react";
import CircleOfPeople from "@/app/components/icons/CircleOfPeople";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import ChoicePills from "@/app/components/ChoicePills";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";
import SectionTile from "@/app/components/SectionTile";
import SettingRow from "@/app/components/SettingRow";
import {
  RESTORE_CHANGED_EVENT,
  isRestoreQuestionOpen,
  listRestoreOffers,
  saveRestoreChoice,
  selectableGroupIds,
  summarizeOffers,
  type RestoreGroupSummary,
} from "@/app/lib/restore-choice";
import { getDeviceSync } from "@/app/lib/device-sync";
import StorageFailureNotice from "@/app/components/StorageFailureNotice";
import { RESTORE_STORAGE_KEYS } from "@/app/lib/restore-choice";

/**
 * Symbol + Farbton je Datenart (Kachel aus der 8er-Palette, 0.1.11). Steht eine
 * Zeile für ein ganzes Modul, trägt sie dessen Symbol und Ton (0.1.71).
 *
 * `hint`: die Zeile hält mehrere Arten, die ihr Titel nicht alle nennt — dann
 * sagt `restore.groupHint.<id>` darunter, was mitgeht. Keine Zeile darf mehr
 * wegwerfen, als dasteht (**P14**).
 */
const GROUP_LOOK: Record<string, { icon: typeof Users; tone: "amber" | "green" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "pink"; hint?: true }> = {
  people: { icon: Users, tone: "pink" },
  chats: { icon: MessageSquare, tone: "indigo" },
  calendar: { icon: CalendarDays, tone: "violet" },
  tasks: { icon: CheckSquare, tone: "amber", hint: true },
  diary: { icon: NotebookPen, tone: "pink" },
  money: { icon: PiggyBank, tone: "green" },
  cloud: { icon: Cloud, tone: "cyan" },
  world: { icon: Globe2, tone: "teal" },
  circles: { icon: CircleOfPeople, tone: "blue", hint: true },
  other: { icon: Package, tone: "teal", hint: true },
};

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

export default function RestoreChoiceDialog(): JSX.Element | null {
  const { t, i18n } = useTranslation();
  // 1902r: auch ein anderes Fenster, das die Leitung hält, lässt kein Gerät
  // antworten — der Hook sorgt dafür, dass der Grund mit dem Zustand wechselt.
  const listenFailure = useListenLatchFailure();
  useLineElsewhere();
  const latchReason = lineDownReasonKeys(listenFailure);
  const [open, setOpen] = useState(() => isRestoreQuestionOpen());
  const [summaries, setSummaries] = useState<RestoreGroupSummary[]>(
    // 1187: Gerät ohne Namen bekommt „Gerät" — nie den Anfang seiner Kennung.
    () => summarizeOffers(listRestoreOffers(), unnamedDeviceLabel()),
  );
  const [deviceCount, setDeviceCount] = useState(() => listRestoreOffers().length);
  // Vorbelegung: alles an. Wer nichts anfasst, bekommt den bisherigen Stand —
  // die Frage soll etwas WEGLASSEN können, nicht heimlich etwas vorenthalten.
  const [selected, setSelected] = useState<string[]>(() => selectableGroupIds());
  const [days, setDays] = useState<DayOption>("all");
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
      if (!isRestoreQuestionOpen()) setOpen(false);
      const offers = listRestoreOffers();
      setDeviceCount(offers.length);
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
  }, []);

  const rows = useMemo(() => {
    const known = summaries.filter((s) => s.id !== "basics" && GROUP_LOOK[s.id]);
    // Hat sich ein Gerät gemeldet, zeigen wir nur, was es auch wirklich hat —
    // sonst stünden acht leere Zeilen da. Ohne Auskunft (niemand erreichbar
    // oder Geschwister auf altem Stand) bleiben alle Zeilen stehen, damit die
    // Wahl trotzdem möglich ist. Ausgeblendete Zeilen bleiben ausgewählt: sie
    // sind leer, es kann also nichts unbemerkt wegfallen.
    if (deviceCount === 0) return known;
    const withData = known.filter((s) => s.items > 0);
    return withData.length ? withData : known;
  }, [summaries, deviceCount]);

  const toggle = useCallback((id: string, next: boolean) => {
    setSelected((cur) => (next ? [...new Set([...cur, id])] : cur.filter((x) => x !== id)));
  }, []);

  const decide = useCallback(
    (groups: string[]) => {
      if (saving) return;
      setSaving(true);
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
    [days, saving],
  );

  if (!open) return null;

  return (
    <CenteredDialog
      open
      onClose={() => { /* Es gibt keinen Weg vorbei: erst entscheiden. */ }}
      dismissable={false}
      size="lg"
      radius="3xl"
      layer="stacked"
    >
      <DialogTitle className="text-lg font-bold text-fg">{t("restore.title")}</DialogTitle>
      <p className="mt-1 text-sm text-fg-muted">{t("restore.intro")}</p>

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
          ) : graceOver ? (
            <NoticeBox tone="warning">{t("restore.noDevices")}</NoticeBox>
          ) : (
            <NoticeBox tone="info">{t("restore.searchingDevices")}</NoticeBox>
          )}
        </LiveRegion>

        <div>
          <div className="text-sm font-medium text-fg">{t("restore.periodTitle")}</div>
          <p className="mb-2 text-xs text-fg-muted">{t("restore.periodHint")}</p>
          <ChoicePills<DayOption>
            options={DAY_OPTIONS.map((value) => ({
              value,
              label: value === "all" ? t("restore.periodAll") : t("restore.periodDays", { count: Number(value) }),
            }))}
            value={days}
            onChange={setDays}
            ariaLabel={t("restore.periodTitle")}
          />
        </div>

        <div className="space-y-2">
          <div className="text-sm font-medium text-fg">{t("restore.kindsTitle")}</div>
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
                    row.items > 0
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

        {/* Kein Ansage-Bereich nötig (1745): stehender Erklärsatz im Blatt, keine Ansage. */}
        <NoticeBox tone="info">{t("restore.basicsHint")}</NoticeBox>
      </div>

      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={() => decide([])} disabled={saving}>
          {t("restore.nothing")}
        </Button>
        <Button variant="primary" onClick={() => decide(selected)} disabled={saving}>
          {t("restore.confirm")}
        </Button>
      </div>
    </CenteredDialog>
  );
}
