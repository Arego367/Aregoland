/**
 * Was beim Verbinden draußen blieb — der Ort, an dem die Wahl der
 * Neuverbinden-Abfrage steht (2757, Baustein 0.1.72, Entwurf
 * `Weg-zurueck-1927.html`).
 *
 * Die Wahl beim Verbinden gilt weiter: was der Mensch damals weggelassen hat,
 * kommt auf dieses Gerät nicht mehr, gleich welches Geschwister es wann bringt
 * (2.7.16). Hier steht sie, solange sie noch etwas festhält — dieselbe
 * Bedingung, an der der Empfänger hängt (`heldBackRows`). Hält sie nichts fest,
 * ist die Karte nicht da.
 *
 * Ton neutral: nichts ist gescheitert, der Mensch hat es selbst gewählt. Keine
 * Mengen — ein Teil liegt längst hier, und wie viel, weiß niemand (**A17**).
 * Gemessen ist, welche Geschwister sich gerade melden; das steht am Fuß.
 *
 * „Holen" öffnet dieselbe Frage ein zweites Mal (`RestoreChoiceDialog` mit
 * `wayBack`) — kein zweites Bauteil für dieselbe Wahl (0.1.61).
 */

import { useEffect, useState } from "react";
import { ArrowDownToLine } from "lucide-react";
import i18n from "@/i18n/i18n";
import SettingsCard from "../SettingsCard";
import SectionTile from "../SectionTile";
import ActionRow from "../ActionRow";
import RestoreChoiceDialog from "../RestoreChoiceDialog";
import { GROUP_LOOK, spreadTones } from "../restore-group-look";
import { RESTORE_CHANGED_EVENT, heldBackRows, type HeldBackRow } from "@/app/lib/restore-choice";
import { formatNameList } from "@/app/lib/list-format";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

function rowState(row: HeldBackRow, t: TFn): string {
  if (row.state === "fetching") return t("restore.heldBack.fetching");
  if (row.state === "older") return t("restore.heldBack.older", { count: row.days ?? 0 });
  return t("restore.heldBack.whole");
}

export default function HeldBackCard({ t, siblingsOnline }: {
  t: TFn;
  /** Names of the own other devices answering right now. */
  siblingsOnline: string[];
}) {
  const [rows, setRows] = useState<HeldBackRow[]>(() => heldBackRows());
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const refresh = () => setRows(heldBackRows());
    window.addEventListener(RESTORE_CHANGED_EVENT, refresh);
    // Die Antwort eines Geschwisters kann in einem anderen Fenster übernommen werden.
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(RESTORE_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const shown = spreadTones(rows.filter((row) => GROUP_LOOK[row.id]));
  if (!shown.length) return null;

  const answering = siblingsOnline.length
    ? t("restore.heldBack.answering", {
        count: siblingsOnline.length,
        devices: formatNameList(i18n.language, siblingsOnline),
      })
    : t("restore.heldBack.noneAnswering");

  return (
    <>
      <SettingsCard padding="none">
        <div className="p-4 pb-2">
          <h3 className="text-sm font-semibold text-fg">{t("restore.heldBack.title")}</h3>
          <p className="mt-1 text-xs text-fg-muted">{t("restore.heldBack.intro")}</p>
        </div>
        <ul className="px-4">
          {shown.map((row) => {
            const look = GROUP_LOOK[row.id];
            return (
              <li key={row.id} className="flex min-h-[44px] items-center gap-3 py-1.5">
                <SectionTile icon={look.icon} tone={look.tone} />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-fg">{t(`restore.group.${row.id}`)}</div>
                  <div className="text-xs text-fg-muted">{rowState(row, t)}</div>
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 border-t border-line">
          <ActionRow
            icon={<ArrowDownToLine size={18} aria-hidden="true" />}
            title={t("restore.heldBack.action")}
            subtitle={answering}
            actionLabel={t("restore.heldBack.actionButton")}
            onAction={() => setAsking(true)}
          />
        </div>
      </SettingsCard>
      {asking && (
        <RestoreChoiceDialog
          wayBack={{ onClose: () => setAsking(false), siblingsOnline: siblingsOnline.length }}
        />
      )}
    </>
  );
}
