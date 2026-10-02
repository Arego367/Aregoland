/**
 * Die Stelle eines Anhangs, dessen Bytes auf diesem Gerät fehlen — eine Bauform
 * für die Chat-Blase (1830, Rückholweg ohne Nest), die Anhang-Stellen an
 * Kreis-Eintrag und Freigabe-Aufgabe (1759) und die Stellen ohne Rückholweg
 * (Moment, Tagebuch; 0.1.69).
 *
 * Aussehen wie der bisherige Platzhalter der Blase (Symbol + eine Zeile), damit
 * nichts springt. Anklickbar ist sie nur, wo das Antippen wirklich etwas tut —
 * dann ist die ganze Zeile der Knopf, wie bei der Spiegelbild-Kachel
 * („Original laden", 0.1: der Aufrufer umschließt, kein zweiter Knopf in der
 * Blase). Sonst steht dort, woran es liegt und welches Gerät die Datei hätte
 * (P14).
 *
 * ZWEI KNÖPFE, ZWEI VERSPRECHEN (P16): „Original laden" nur, wenn ein Gerät die
 * Bytes meldet UND erreichbar ist — dann kommt die Datei wirklich. Meldet
 * niemand, ist aber ein eigenes Gerät erreichbar, heißt der Knopf „Auf deinen
 * Geräten suchen": er verspricht das Suchen, nicht den Fund. Bleibt die Runde
 * leer, sagt die Zeile darunter das.
 *
 * Die Anhang-Stellen sagen dieselben sechs Zustände mit demselben Wortlaut
 * ({@link MissingAttachmentNotice}); wo es keinen Weg gibt, steht der bloße Satz
 * ({@link NotOnDeviceSentence}). Solange das Gerät noch in seinem eigenen
 * Speicher nachsieht, steht an einer Anhang-Stelle gar nichts (P13).
 */

import { useTranslation } from "@/i18n/react";
import { lineDownReasonKeys } from "@/app/lib/signaling-line-state";
import { useListenLatchFailure } from "@/app/hooks/use-listen-latch-failure";
import { useLineElsewhere } from "@/app/hooks/use-line-elsewhere";
import LiveRegion from "@/app/components/LiveRegion";
import { Image as ImageIcon, Download, Search, Loader2, AlertCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import Button from "@/app/components/Button";
import type { StorageReadFailure } from "@/app/lib/storage-read";
import { useMissingMedia, useMissingAttachment, type MissingMediaView } from "@/app/hooks/use-chat-media";
import type { TFunction } from "@/i18n/lookup";
import type { ReactNode } from "react";
import type { ChatMediaOrigin } from "@/app/lib/chat-media";
import type { AttachmentBlob } from "@/app/lib/group-attachments";
import type { MediaHolderDevice } from "@/app/lib/media-retrieval";

const DEFAULT_ROW = "flex items-center gap-2 p-2 rounded-lg mb-1 bg-current/10 text-xs";

export function MissingMediaNotice({
  msg,
  origin,
  className = DEFAULT_ROW,
}: {
  msg: { mediaId?: string; type?: string };
  origin: ChatMediaOrigin;
  className?: string;
}) {
  const { t } = useTranslation();
  // 1966z: neu zeichnen, wenn der Empfang ausfällt oder wieder steht — der Satz
  // hängt daran (`missingStateText`).
  useListenLatchFailure();
  useLineElsewhere(); // 1902r: der Grund wechselt auch mit dem haltenden Fenster
  const view = useMissingMedia(msg, origin);
  const { phase, state, failed } = view;

  // Noch nicht nachgesehen, oder die Bytes sind inzwischen da (die Blase liest
  // gleich neu): der bisherige Platzhalter.
  if (!msg.mediaId || phase !== "absent") {
    return (
      <div className={`${className} opacity-70`} role="img" aria-label={t("chat.mediaLoading")}>
        <ImageIcon size={16} aria-hidden="true" />
        <span>{t("chat.mediaLoading")}</span>
      </div>
    );
  }

  if (state.kind === "reachable" || state.kind === "ask") {
    return <MediaFetchButton view={view} className={className} />;
  }

  const text = missingStateText(t, state);

  return (
    <div className={`${className} opacity-80`}>
      <ImageIcon size={16} className="shrink-0" aria-hidden="true" />
      <span>
        {text}
        {failed && <> {t("chat.mediaMissing.failed")}</>}
      </span>
    </div>
  );
}

/**
 * Die Stelle eines Anhangs, dessen Bytes hier fehlen (Pinnwand-Foto,
 * Kosten-Beleg, Stundenplan-Bild, Foto-Beweis). `className` ist die Fläche, die
 * der Anhang mit Bytes hätte — sie steht immer da und behält ihre Größe.
 *
 * Darin steht, solange nachgesehen wird, nichts; danach der Zustand aus 10.14a,
 * Wort für Wort wie an der Chat-Blase: in `reachable`/`ask` der Knopf, sonst
 * der Satz. Ein zweiter Satz der Stelle daneben wäre dieselbe Tatsache zweimal
 * (0.1.69, „Wo ein Rückholweg besteht, spricht 10.14a").
 */
export function MissingAttachmentNotice({
  attachmentId,
  groupId,
  scope,
  className,
}: {
  attachmentId: string;
  groupId: string;
  scope?: AttachmentBlob["scope"];
  className?: string;
}) {
  const { t } = useTranslation();
  useListenLatchFailure(); // 1966z: wie bei der Chat-Blase
  useLineElsewhere(); // 1902r
  const view = useMissingAttachment({ attachmentId, groupId, scope });
  const { phase, state, failed } = view;
  let inner: ReactNode = null;
  if (phase === "absent") {
    inner = state.kind === "reachable" || state.kind === "ask"
      ? <MediaFetchButton view={view} className={ATTACHMENT_ROW} />
      : <NotOnDeviceSentence text={failed ? `${missingStateText(t, state)} ${t("chat.mediaMissing.failed")}` : missingStateText(t, state)} />;
  }
  return <div className={className}>{inner}</div>;
}

/**
 * Der bloße Satz einer Stelle, deren Bytes hier fehlen (0.1.69): Bild-Glyph und
 * Satz, gedämpfte Rolle. Keine Warn-Farbe, kein `role="alert"` — es ist ein
 * normaler Zustand, auf einem zweiten Gerät der Regelfall.
 */
export function NotOnDeviceSentence({ text, className = "", glyph = true }: {
  text: string;
  className?: string;
  /** `false`, wo die Stelle schon ein eigenes Symbol führt (Sprachnotiz: Mikrofon) — ein zweites käme nicht dazu (0.1.69). */
  glyph?: boolean;
}) {
  return (
    <p className={`flex items-center justify-center gap-2 text-xs text-fg-muted ${className}`}>
      {glyph && <ImageIcon size={16} className="shrink-0" aria-hidden="true" />}
      <span>{text}</span>
    </p>
  );
}

const NOT_CHECKED_REASON = {
  held: "common.notChecked.held",
  denied: "common.notChecked.denied",
  failed: "common.notChecked.failed",
} as const satisfies Record<StorageReadFailure, string>;

/**
 * A spot whose medium this device could not look for (0.1.69, „Wenn das Gerät
 * nicht nachsehen konnte") — moment full view and diary photo row. With
 * `failure` it says two sentences: that the app could not check (`question`,
 * naming the thing), then why and who resolves it (P14). „Noch einmal
 * nachsehen" stands only where a new read can change something: not at
 * `denied`, which reads the same in the same session.
 *
 * Without `failure` the spot was checked and the medium is not here: the bare
 * sentence (`notThere`). That is also what a new look may end in — then it is
 * true and is read out.
 *
 * The announcement (0.1.64, `polite`): the area stands from the start, but the
 * sentences only move into it once a re-check has ended — on merely opening
 * nothing is announced, after a tap the new reason or the now-true sentence
 * is. The button stays outside the area, so it keeps its focus across the move.
 */
export function StorageCheckNotice({ failure, question, notThere, busy, onRetry, align = "center", className = "" }: {
  failure: StorageReadFailure | null;
  question: string;
  notThere: string;
  busy: boolean;
  onRetry: () => void;
  align?: "center" | "start";
  className?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [spoken, setSpoken] = useState(false);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) setSpoken(true);
    wasBusy.current = busy;
  }, [busy]);
  const start = align === "start";
  const body = failure ? (
    <div className={`flex flex-col gap-1 text-xs text-fg-muted ${start ? "items-start text-start" : "items-center text-center"}`}>
      <p id={`${id}-q`} className="flex items-start gap-2">
        <AlertCircle size={16} className="shrink-0" aria-hidden="true" />
        <span>{question}</span>
      </p>
      <p id={`${id}-r`}>{t(NOT_CHECKED_REASON[failure])}</p>
    </div>
  ) : (
    <NotOnDeviceSentence text={notThere} className={start ? "justify-start" : ""} />
  );
  return (
    <div className={`flex flex-col gap-2 ${start ? "items-start" : "items-center"} ${className}`}>
      {!spoken && body}
      <LiveRegion tone="polite">{spoken && body}</LiveRegion>
      {failure && failure !== "denied" && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onRetry}
          disabled={busy}
          aria-busy={busy}
          aria-describedby={`${id}-q ${id}-r`}
        >
          {t("common.notChecked.retry")}
        </Button>
      )}
    </div>
  );
}

const ATTACHMENT_ROW = "flex items-center gap-2 p-2 rounded-lg bg-current/10 text-xs";

/** Der Satz der vier Zustände ohne Knopf — eine Stelle für Blase und Anhang (10.14a). */
function missingStateText(t: TFunction, state: MissingMediaView["state"]): string {
  const label = (d: MediaHolderDevice): string =>
    d.name ? t("chat.mediaMissing.deviceNamed", { name: d.name }) : t("chat.mediaMissing.deviceUnnamed");
  const labels = (ds: MediaHolderDevice[]): string => ds.map(label).join(", ");
  switch (state.kind) {
    case "unreachable":
    case "others-offline": {
      // 1966z: „nicht erreichbar" ist bei bekannt ausgefallenem Empfang falsch —
      // die eigenen Geräte laufen womöglich, erreicht werden sie über die
      // gemeinsame Leitung, und die geht nicht auf. Dann steht der Grund des
      // Hinweises da, nicht der Gegenseite ihrer (A22: derselbe Text).
      // 1902r: ebenso, wenn ein anderes Fenster dieses Geräts die Leitung hält.
      const latch = lineDownReasonKeys();
      if (latch) return t(latch.desc);
      break;
    }
  }
  switch (state.kind) {
    case "unreachable":
      return t(state.holders.length > 1 ? "chat.mediaMissing.unreachableMany" : "chat.mediaMissing.unreachableOne", {
        devices: labels(state.holders),
      });
    case "app-only":
      return state.holders.length
        ? t("chat.mediaMissing.appOnly", { devices: labels(state.holders) })
        : t("chat.mediaMissing.appOnlyUnknown");
    case "others-offline":
      return t("chat.mediaMissing.othersOffline");
    default:
      return t("chat.mediaMissing.none");
  }
}

/**
 * Der Hol-Knopf der Chat-Blase und der Anhang-Stellen. Die beiden Zweige, in
 * denen das Antippen etwas bewirkt, holen über dieselbe Runde `fetchHeldMedia`;
 * sie versprechen nur Verschiedenes.
 */
function MediaFetchButton({ view, className }: { view: MissingMediaView; className: string }) {
  const { t } = useTranslation();
  const { state, busy, failed, fetch } = view;
  const label = (d: MediaHolderDevice): string =>
    d.name ? t("chat.mediaMissing.deviceNamed", { name: d.name }) : t("chat.mediaMissing.deviceUnnamed");

  const action =
    state.kind === "reachable"
      ? {
          // Beim Laden kein Gerätename: gefragt werden alle erreichbaren eigenen
          // Geräte, geliefert hat vielleicht ein anderes (P16).
          label: t("chat.mediaMissing.reachable", { device: label(state.holder) }),
          aria: t("chat.mediaMissing.loadAria", { device: label(state.holder) }),
          busyLabel: t("chat.mediaLoading"),
          icon: <Download size={16} aria-hidden="true" />,
        }
      : state.kind === "ask"
        ? {
            label: t("chat.mediaMissing.ask"),
            aria: t("chat.mediaMissing.askAria"),
            busyLabel: t("chat.mediaMissing.searching"),
            icon: <Search size={16} aria-hidden="true" />,
          }
        : null;

  if (!action) return null;
  return (
    <FetchRowButton
      {...action}
      busy={busy}
      failedText={failed ? t("chat.mediaMissing.failed") : null}
      onClick={fetch}
      className={className}
    />
  );
}

/**
 * Der Knopf, der eine Runde anstößt — hier der einzige der Datei. Die ganze
 * Zeile ist der Knopf; darunter steht der Ansage-Bereich für die leere Runde.
 * Genutzt vom Hol-Knopf oben und von „In deiner Wolke suchen" am Tagebuch
 * (0.1.69) — dieselbe Zeile, dasselbe Verhalten, nur ein anderes Versprechen.
 */
export function FetchRowButton({ label, aria, busyLabel, icon, busy, failedText, onClick, className = DEFAULT_ROW }: {
  label: string;
  aria: string;
  busyLabel: string;
  icon: ReactNode;
  busy: boolean;
  /** Der Satz unter der Zeile nach einer leeren Runde, sonst `null`. */
  failedText: string | null;
  onClick: () => void;
  className?: string;
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        aria-busy={busy}
        aria-label={aria}
        className={`${className} w-full text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
      >
        {busy
          ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
          : icon}
        <span>{busy ? busyLabel : label}</span>
      </button>
      {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach dem
          Tippen auf „Nachladen" — sonst bliebe sie beim Erscheinen stumm.
          Gefunden vom Prüflauf `tests/live-region-guard.smoke.mjs` (1745d). */}
      <LiveRegion tone="assertive">
        {failedText && !busy && (
          <p className="text-xs opacity-80 px-2 pb-1">{failedText}</p>
        )}
      </LiveRegion>
    </div>
  );
}
