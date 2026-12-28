/**
 * The sheets of a timetable that come from a photo or a house, and the weekday
 * rows of a photo plan (11.31).
 *
 * Since 5113 (Aras: nothing may change by an unwanted tap in the group) they
 * are opened only on the page „Plan bearbeiten“ (`GroupTimetablePage`): the
 * card „Tage“ with {@link BildTage} and the sheet {@link TagBlatt}, „Bild
 * wechseln“ with {@link BildBlatt}, „Neu holen“ with {@link HausBlatt}. The
 * group area shows {@link BildTage} without `onTag` — only to read.
 *
 * A file of its own so the area and the page share them without importing
 * each other at run time.
 */
import { useMemo, useId, useState } from "react";
import { Image as ImageIcon, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import SelectField from "@/app/components/SelectField";
import SettingRow from "@/app/components/SettingRow";
import TextField from "@/app/components/TextField";
import { tagName } from "@/app/components/TimetableWeekGrid";
import { dayInfo, type TimetablePlan } from "@/app/lib/group-timetable";
import { compressPhotoToDataUrl } from "@/app/lib/moments";
import { getEntriesBySpace } from "@/app/lib/timetable";
import { loadSpaces } from "@/app/lib/spaces-domain";

/** Häuser und Räume auf DIESEM Gerät, für die ein Stundenplan vorliegt. */
function hausKandidaten(): { spaceId: string; spaceName: string; anzahl: number }[] {
  const out: { spaceId: string; spaceName: string; anzahl: number }[] = [];
  for (const space of loadSpaces()) {
    const eigen = getEntriesBySpace(space.id);
    if (eigen.length > 0) out.push({ spaceId: space.id, spaceName: space.name, anzahl: eigen.length });
    // Räume liegen flach am Haus; ein Stundenplan kann an einem Raum hängen
    // (die Klasse) statt an der ganzen Schule.
    for (const room of space.rooms ?? []) {
      const drin = getEntriesBySpace(room.id);
      if (drin.length > 0) {
        out.push({ spaceId: room.id, spaceName: `${space.name} · ${room.name}`, anzahl: drin.length });
      }
    }
  }
  return out;
}

/**
 * Die Tage eines BILD-Plans: wann Schluss ist und was mitmuss.
 *
 * Aus einem Foto liest die App nichts heraus, also trägt der Mensch das ein,
 * wonach abends wirklich gefragt wird — mehr nicht. Der heutige Tag steht
 * hervorgehoben, und zwar mit einem WORT, nicht nur in Farbe (**R5**).
 */
export function BildTage({ plan, heute, onTag }: {
  plan: TimetablePlan;
  heute: number;
  onTag?: (weekday: number) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <ul className="divide-y divide-line">
      {[0, 1, 2, 3, 4].map((i) => {
        const name = tagName(t, i);
        const tag = dayInfo(plan, i);
        const zeile = (
          <>
            <span className="shrink-0 w-24 text-start text-sm text-fg">
              {name}
              {i === heute && <span id={`${id}-today`} className="sr-only"> · {t("kreis.timetableTodayWord")}</span>}
            </span>
            <span id={`${id}-${i}`} className="min-w-0 flex-1 text-start text-[11px] text-fg-muted">
              {tag?.endTime ? t("kreis.timetableEndsAt", { time: tag.endTime }) : t("kreis.timetableNoEndTime")}
              {tag?.bring?.length ? ` · ${t("kreis.timetableBringWith", { items: tag.bring.join(", ") })}` : ""}
            </span>
          </>
        );
        const markiert = i === heute ? "bg-surface-2" : "";
        if (!onTag) return <li key={name} className={`flex items-center gap-2 py-1.5 px-1 ${markiert}`}>{zeile}</li>;
        return (
          <li key={name}>
            <button
              type="button"
              onClick={() => onTag(i)}
              aria-label={t("kreis.timetableEditDayAria", { day: name })}
              aria-describedby={i === heute ? `${id}-today ${id}-${i}` : `${id}-${i}`}
              className={`w-full min-h-[44px] flex items-center gap-2 py-1.5 px-1 rounded-lg hover:bg-surface-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${markiert}`}
            >
              {zeile}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Blatt: das Foto des Plans wählen (Bild + Name). */
export function BildBlatt({ plan, onClose, onSave, onRemove }: {
  plan: TimetablePlan;
  onClose: () => void;
  onSave: (bild: { dataUrl: string; mime: string; name: string }) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [foto, setFoto] = useState<{ dataUrl: string; mime: string } | null>(null);
  const [name, setName] = useState(plan.image?.name ?? "");
  const kannSpeichern = foto !== null && name.trim().length > 0;
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableImageTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle>{t("kreis.timetableImageTitle")}</DialogTitle>
        {/* Kein PDF — die App zeigt nirgends eines (**S16**), und ein eigener
            Betrachter wäre eine Fremd-Abhängigkeit (**P2**). Hier steht darum
            der WEG, nicht eine Absage ohne Grund (**P14**). */}
        <p className="text-xs text-fg-muted">{t("kreis.timetableImageHint")}</p>
        {foto ? (
          <div className="flex items-center gap-2">
            <img src={foto.dataUrl} alt={name || t("kreis.timetableImageAlt")} className="h-20 w-20 rounded-lg border border-line object-cover" />
            <button
              type="button"
              onClick={() => setFoto(null)}
              className="min-h-[44px] px-2 text-xs font-semibold text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg"
            >
              {t("kreis.timetableImagePick")}
            </button>
          </div>
        ) : (
          <label className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-dashed border-line text-xs font-medium text-fg-muted hover:text-fg hover:bg-surface cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-accent">
            <ImageIcon size={14} aria-hidden="true" /> {t("kreis.timetableImagePick")}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label={t("kreis.timetableImagePick")}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                try {
                  // Ein Stundenplan wird GELESEN, nicht angeschaut: er darf
                  // deutlich mehr Kantenlänge behalten als ein Moment-Foto,
                  // sonst sind die Fächer nicht mehr zu entziffern.
                  const dataUrl = await compressPhotoToDataUrl(file, 2000);
                  setFoto({ dataUrl, mime: "image/jpeg" });
                } catch { /* Foto-Fehler ignorieren */ }
              }}
            />
          </label>
        )}
        <TextField
          value={name}
          onChange={setName}
          maxLength={80}
          placeholder={t("kreis.timetableImageNamePlaceholder")}
          ariaLabel={t("kreis.timetableImageName")}
        />
        <p className="text-[11px] text-fg-muted">{t("kreis.timetableImageNameWhy")}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { if (foto) { onSave({ ...foto, name: name.trim() }); onClose(); } }}
            disabled={!kannSpeichern}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
        {plan.image && (
          <button
            type="button"
            onClick={() => { onRemove(); onClose(); }}
            className="w-full min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-muted hover:text-danger transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Trash2 size={14} aria-hidden="true" /> {t("kreis.timetableImageRemove")}
          </button>
        )}
      </div>
    </AdaptiveSheet>
  );
}

/** Blatt: einen Wochentag des Bild-Plans füllen (Schluss-Zeit + was mitmuss). */
export function TagBlatt({ plan, weekday, onClose, onSave }: {
  plan: TimetablePlan;
  weekday: number;
  onClose: () => void;
  onSave: (patch: { endTime?: string; bring: string[] }) => void;
}) {
  const { t } = useTranslation();
  const tag = dayInfo(plan, weekday);
  const [ende, setEnde] = useState(tag?.endTime ?? "");
  const [mit, setMit] = useState((tag?.bring ?? []).join(", "));
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={tagName(t, weekday)}>
      <div className="p-4 space-y-3">
        <DialogTitle>{tagName(t, weekday)}</DialogTitle>
        <label className="block">
          <span className="text-[11px] font-medium text-fg-muted">{t("kreis.timetableEndTime")}</span>
          <input
            type="time"
            value={ende}
            onChange={(e) => setEnde(e.target.value)}
            aria-label={t("kreis.timetableEndTime")}
            className="mt-1 w-full min-w-0 min-h-[44px] rounded-lg border border-line bg-surface px-2 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
        <TextField
          value={mit}
          onChange={setMit}
          maxLength={200}
          placeholder={t("kreis.timetableBringPlaceholder")}
          ariaLabel={t("kreis.timetableBring")}
        />
        <p className="text-[11px] text-fg-muted">{t("kreis.timetableBringDayHint")}</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => {
              onSave({ endTime: ende || undefined, bring: mit.split(",").map((x) => x.trim()).filter(Boolean) });
              onClose();
            }}
            className="flex-1"
          >
            {t("common.save")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Blatt: den Plan aus einem Haus holen.
 *
 * Gelesen wird nur, was auf DIESEM Gerät ohnehin liegt — am Haus wird nichts
 * geändert (6.40–6.45 gehört den Lehrkräften).
 */
export function HausBlatt({ plan, onClose, onTake }: {
  plan: TimetablePlan;
  onClose: () => void;
  onTake: (spaceId: string, spaceName: string, withDetails: boolean) => void;
}) {
  const { t } = useTranslation();
  const kandidaten = useMemo(() => hausKandidaten(), []);
  const [wahl, setWahl] = useState(plan.spaceLink?.spaceId ?? kandidaten[0]?.spaceId ?? "");
  // Standard ist WENIG (**R6**): Lehrkraft und Raum reisen nur mit, wenn der
  // Mensch es einschaltet — beim erneuten Holen so, wie er es zuletzt wollte.
  const [details, setDetails] = useState(plan.spaceLink?.withDetails === true);
  const gewaehlt = kandidaten.find((k) => k.spaceId === wahl);
  return (
    <AdaptiveSheet open onClose={onClose} size="md" ariaLabel={t("kreis.timetableFromSpaceTitle") as string}>
      <div className="p-4 space-y-3">
        <DialogTitle>{t("kreis.timetableFromSpaceTitle")}</DialogTitle>
        {kandidaten.length === 0 ? (
          // **P14**: „geht nicht" ohne Grund ist keine Antwort. Hier steht,
          // warum nichts kommt und wer es auflösen kann.
          <p className="text-xs text-fg-muted">{t("kreis.timetableNoSpaces")}</p>
        ) : (
          <>
            <SelectField
              value={wahl}
              onChange={setWahl}
              ariaLabel={t("kreis.timetableFromSpacePick")}
              options={kandidaten.map((k) => ({
                value: k.spaceId,
                label: t("kreis.timetableSpaceOption", { name: k.spaceName, count: k.anzahl }),
              }))}
            />
            <SettingRow
              title={t("kreis.timetableWithDetails")}
              description={t("kreis.timetableWithDetailsDesc")}
              checked={details}
              onChange={setDetails}
            />
            <p className="text-[11px] text-fg-muted">{t("kreis.timetableFromSpaceCopyHint")}</p>
          </>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} className="flex-1">{t("common.cancel")}</Button>
          <Button
            onClick={() => { if (gewaehlt) { onTake(gewaehlt.spaceId, gewaehlt.spaceName, details); onClose(); } }}
            disabled={!gewaehlt}
            className="flex-1"
          >
            {t("kreis.timetableFromSpaceTake")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}

