import { useCallback, useState } from "react";
import { Info } from "lucide-react";
import { FSK_LEVELS, loadFsk, type FskLevel } from "@/app/auth/fsk";
import { loadIdentity } from "@/app/auth/identity";
import { setOwnFskLevel } from "@/app/lib/fsk-actions";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import RadioCardGroup, { type RadioCardOption } from "./RadioCardGroup";

/**
 * 1714 — Die freie Stufen-Wahl. EIN Baustein für beide Orte, an denen sie steht:
 * den dritten Schritt des Eingangs (nach „Neues Konto anlegen") und die
 * FSK-Seite in den Einstellungen. Entwurf: `Doku/Designer/FSK-Testwahl-1702.html`,
 * Fassung A (von Aras gewählt).
 *
 * **Was hier NICHT steht, ist so entschieden wie das, was dasteht:**
 *
 * Keine Erklärung „ab 18 verfügbar". Der FSK-Katalog, Regel 1: wer die Stufe
 * nicht hat, sieht die Funktion gar nicht — „nicht gesperrt, nicht ausgegraut,
 * sondern gar nicht, weil ein Hinweis ‚ab 18 verfügbar' nur Begehrlichkeiten
 * weckt" (**P1**). Darum sagt jede Zeile, was man BEKOMMT, nie was fehlt.
 *
 * Keine Warnfarbe. Der Phasen-Satz ist ein Zustand, kein Fehler (0.1.12), und er
 * steht genau hier, weil er hier eine Folge hat — nicht gesammelt am Eingang
 * (0.1.59, „nicht lauter, sondern näher").
 *
 * **Der Server entscheidet, diese Wahl fragt nur** (**S17**). Geschrieben wird
 * erst, wenn er zugestimmt hat; scheitert es, bleibt die alte Stufe stehen UND
 * der Grund steht darunter (**P14**, **P16**). Ein stilles Zurückspringen wäre
 * die schlimmere Hälfte: der Mensch hielte seine Wahl für angekommen.
 */

/** Der Grund, den die Oberfläche hinschreibt — je Server-Antwort einer. */
function reasonKey(code: string): string {
  if (code === "guardian_sets_fsk") return "settings.fskChoiceErrGuardian";
  if (code === "self_set_disabled") return "settings.fskChoiceErrPhase";
  if (code === "offline") return "settings.fskChoiceErrOffline";
  if (code === "sign") return "settings.fskChoiceErrSign";
  return "settings.fskChoiceErrOther";
}

interface Props {
  t: (key: string, opts?: Record<string, unknown>) => string;
  /** Läuft nach einer ANGENOMMENEN Wahl. Im Eingang: weiter zum nächsten Schritt. */
  onDone?: () => void;
  /** Beschriftung des Knopfes; Vorgabe „Weiter". */
  continueLabel?: string;
  /**
   * Im EINGANG: scheitert die Wahl, darf der Mensch trotzdem hinein.
   *
   * Ohne das säße er fest — der Server ist gerade nicht erreichbar, sein Konto
   * steht aber schon, und er käme nie in die App. Die Stufe bleibt dann auf dem
   * sicheren Stand, auf dem sie ohnehin ist (0), und der Grund steht daneben
   * (**P14**). In den EINSTELLUNGEN gibt es das nicht: dort ist er schon drin,
   * ein „trotzdem weiter" führte nirgendwohin und behauptete nur, es sei etwas
   * passiert (**P16**).
   */
  allowContinueOnError?: boolean;
  /** Überschrift + Vorspann zeigen (Eingang ja, Einstellungen nein — dort trägt sie der Header). */
  withHeading?: boolean;
  className?: string;
}

export default function FskLevelChoice({ t, onDone, continueLabel, withHeading = true, allowContinueOnError = false, className }: Props) {
  const [level, setLevel] = useState<FskLevel>(() => loadFsk()?.level ?? 0);
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const options: RadioCardOption<string>[] = FSK_LEVELS.map((l) => ({
    value: String(l),
    label: t(`settings.fskChoice${l}`),
    description: t(`settings.fskChoice${l}Desc`),
  }));

  const submit = useCallback(async () => {
    if (busy) return;
    const identity = loadIdentity();
    if (!identity) { setErrorCode("sign"); return; }
    setBusy(true);
    setErrorCode(null);
    try {
      const res = await setOwnFskLevel(identity, level);
      if (!res.ok) { setErrorCode(res.errorCode); return; }
      onDone?.();
    } finally {
      setBusy(false);
    }
  }, [busy, level, onDone]);

  return (
    <div className={`space-y-4 ${className ?? ""}`}>
      {withHeading && (
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-fg">{t("settings.fskChoiceTitle")}</h2>
          <p className="text-sm text-fg-muted">{t("settings.fskChoiceIntro")}</p>
        </div>
      )}

      <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
        <p>{t("settings.fskPhaseNotice")}</p>
      </NoticeBox>

      <RadioCardGroup
        options={options}
        value={String(level)}
        onChange={(v) => { setLevel(Number(v) as FskLevel); setErrorCode(null); }}
        ariaLabel={t("settings.fskChoiceAria")}
        disabled={busy}
      />

      {/* Der Grund steht DORT, wo es nicht ging, und bleibt stehen (**P14**). */}
      {errorCode && (
        <p role="alert" className="text-sm text-danger">{t(reasonKey(errorCode))}</p>
      )}

      <Button block disabled={busy} aria-label={continueLabel ?? t("settings.fskChoiceContinue")} onClick={submit}>
        {busy ? t("settings.fskChoiceSaving") : (continueLabel ?? t("settings.fskChoiceContinue"))}
      </Button>

      {/* Erst NACH einem Fehlschlag, nie vorher: ein „später" neben einer Wahl,
          die gerade funktioniert, wäre ein Knopf ohne Anlass. */}
      {allowContinueOnError && errorCode && (
        <Button variant="ghost" block aria-label={t("settings.fskChoiceContinueAnyway")} onClick={() => onDone?.()}>
          {t("settings.fskChoiceContinueAnyway")}
        </Button>
      )}
    </div>
  );
}
