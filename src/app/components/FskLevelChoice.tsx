import { useCallback, useEffect, useRef, useState } from "react";
import { Info, Check } from "lucide-react";
import { FSK_LEVELS, GUARDIAN_FSK_LEVELS, loadFsk, type FskLevel } from "@/app/auth/fsk";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { guardianAskReasonKey } from "@/app/lib/parent-inbox";
import { askGuardiansForLevel } from "@/app/lib/guardian-bitte-state";
import { useGuardianBitten } from "@/app/hooks/use-guardian-bitten";
import GuardianBitteStateLine from "./GuardianBitteStateLine";

/** Ab dieser Stufe entscheidet das Kind selbst (`isChildSelfDetermined`, 12). */
const SELF_DETERMINATION_LEVEL = 12;
import { loadIdentity } from "@/app/auth/identity";
import { setOwnFskLevel } from "@/app/lib/fsk-actions";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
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

/**
 * Der Grund, den die Oberfläche hinschreibt — je Server-Antwort einer. 2158:
 * und die Absage der Bitte an die Verwalter, deren Satz schon fertig kommt
 * (`guardianAskReasonKey`) — erkennbar am Punkt, den kein Server-Code trägt.
 */
function reasonKey(code: string): string {
  if (code.includes(".")) return code;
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
  /**
   * 1714w: Ein betreutes Kind unter Stufe 12 **wählt nicht, es bittet**.
   *
   * Die Wahl steht trotzdem da — sie verschwindet nicht. Was der Verwalter
   * erlaubt hat, ist normal wählbar; was darüber liegt, führt nicht ins Leere,
   * sondern zur Bitte, und das steht als Schildchen daneben statt als
   * ausgegrauter Eintrag (Entwurf des Designers, Abschnitt 1).
   *
   * Der Wert ist die höchste Stufe, die der Verwalter setzen kann — alles
   * darüber ist gar keine Bitte, die dieser Weg trägt.
   */
  guardianAsks?: boolean;
  /** Überschrift + Vorspann zeigen (Eingang ja, Einstellungen nein — dort trägt sie der Header). */
  withHeading?: boolean;
  className?: string;
}

export default function FskLevelChoice({ t, onDone, continueLabel, withHeading = true, allowContinueOnError = false, guardianAsks = false, className }: Props) {
  const [level, setLevel] = useState<FskLevel>(() => loadFsk()?.level ?? 0);
  // The selection starts at the stored level and FOLLOWS it when the stored
  // level changes underneath (a link puts a child under 12 at 0, the guardian
  // sets one, the account sync lifts one): a list whose active card is no
  // longer the current level is the bug (0.1.16, one active). A pick the person
  // has not saved yet stays as long as the stored level does not move.
  const storedLevelRef = useRef<FskLevel>(loadFsk()?.level ?? 0);
  useEffect(() => {
    const follow = () => {
      const stored = loadFsk()?.level ?? 0;
      if (stored === storedLevelRef.current) return;
      storedLevelRef.current = stored;
      setLevel(stored);
    };
    window.addEventListener(FSK_UPDATED_EVENT, follow);
    return () => window.removeEventListener(FSK_UPDATED_EVENT, follow);
  }, []);
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  /**
   * 2758 (0.1.74): Die stehende Stufen-Bitte. Bis dahin hing sie an `useState`
   * und war nach einem Neuladen weg, während die Bitte weiterlief. Es steht
   * immer nur eine da, die jüngste — noch einmal fragen ersetzt sie, und das
   * ist auch der Weg hinaus (kein eigenes „zurückziehen" hier).
   */
  const asked = useGuardianBitten("level")[0] ?? null;

  // 1714w: Für ein betreutes Kind unter 12 endet die eigene Wahl bei der Stufe
  // darunter — darüber wird gebeten. Angeboten wird trotzdem ALLES, was der
  // Verwalter setzen kann: was er nicht setzen darf (16, 18), erscheint für ein
  // betreutes Kind gar nicht erst, denn dafür gibt es weder Wahl noch Bitte
  // (Katalog-Regel 1 — kein Eintrag, der ins Leere führt).
  const sichtbar = guardianAsks
    ? FSK_LEVELS.filter((l) => (GUARDIAN_FSK_LEVELS as readonly number[]).includes(l))
    : FSK_LEVELS;
  const bittenAb = SELF_DETERMINATION_LEVEL;

  const options: RadioCardOption<string>[] = sichtbar.map((l) => ({
    value: String(l),
    // Das Schildchen sagt, dass es eine BITTE wird — es graut nichts aus. Der
    // Unterschied ist der ganze Entwurf: „führt nicht ins Leere, sondern zur
    // Anfrage — erkennbar am Schildchen, nicht am Ausgrauen."
    label: guardianAsks && l >= bittenAb
      ? `${t(`settings.fskChoice${l}`)} · ${t("settings.fskChoiceAskBadge")}`
      : t(`settings.fskChoice${l}`),
    description: t(`settings.fskChoice${l}Desc`),
  }));

  /** Wird aus der Wahl eine Bitte? Genau dann, wenn ein Verwalter zuständig ist. */
  const wirdBitte = guardianAsks && level >= bittenAb;

  /** Beschriftung UND vorgelesener Name des Knopfes — bewusst dieselbe (**R5**). */
  const knopfName = wirdBitte
    ? t("settings.fskChoiceAsk")
    : (continueLabel ?? t("settings.fskChoiceContinue"));

  const submit = useCallback(async () => {
    if (busy) return;
    const identity = loadIdentity();
    if (!identity) { setErrorCode("sign"); return; }
    setBusy(true);
    setErrorCode(null);
    try {
      // 1714w: Über der Verwalter-Grenze wird gebeten, nicht gesetzt. Der Server
      // wiese das Setzen ohnehin ab (`guardian_sets_fsk`) — die App fragt hier
      // also nicht anders, sie fragt jemand anderen.
      if (wirdBitte) {
        // 2158: „Deine Verwalter wurden gefragt … du musst nichts weiter tun"
        // nur, wenn die Bitte wirklich wartet. Liegt sie nirgends, steht der
        // Grund an derselben Stelle wie jede andere Absage dieser Wahl.
        const askReason = guardianAskReasonKey(askGuardiansForLevel(level));
        if (askReason) { setErrorCode(askReason); return; }
        return;
      }
      const res = await setOwnFskLevel(identity, level);
      if (!res.ok) { setErrorCode(res.errorCode); return; }
      onDone?.();
    } finally {
      setBusy(false);
    }
  }, [busy, level, onDone, wirdBitte]);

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
      {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach dem
          Speichern — sonst bliebe sie beim Erscheinen stumm (im Betrieb beobachtet). */}
      <LiveRegion tone="assertive">
        {errorCode && (
          <p className="text-sm text-danger">{t(reasonKey(errorCode))}</p>
        )}
      </LiveRegion>

      {/* Nach dem Bitten: eine ruhige Bestätigung, kein Dialog, der etwas
          verlangt. Der letzte Satz ist der wichtige — das Kind soll wissen, dass
          jetzt nichts weiter zu tun ist (Entwurf des Designers).
          2758 (0.1.74): Sie bleibt stehen, auch nach einem Neuladen, und trägt
          als letzte Zeile den Zustand. Kein Schildchen — die Überschrift der
          Box trägt die Sorte. Ob die Bitte angekommen ist, sagt nur diese
          Zeile; der Satz „Sie sehen deine Frage …" behauptete es, bevor es
          stimmte, und ist weg. */}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): die Bestätigung kommt nach dem
          Bitten — sonst bliebe sie stumm. */}
      <LiveRegion tone="polite">
        {guardianAsks && asked !== null && (
          <NoticeBox tone="accent" icon={<Check size={20} aria-hidden="true" />}>
            <p className="font-medium">{t("settings.fskChoiceAsked")}</p>
            <p className="mt-1">{t("settings.fskChoiceAskedBody")}</p>
            <GuardianBitteStateLine sign={asked.sign} className="mt-2" />
          </NoticeBox>
        )}
      </LiveRegion>

      {/* **R5**: der vorgelesene Name ist derselbe wie der sichtbare — sonst
          hörte ein betreutes Kind „Speichern", während „Fragen" dasteht, und
          bekäme die Handlung falsch angesagt. Der Name folgt darum demselben
          Zweig wie der Text; nur der Arbeits-Zustand steht allein im Text, denn
          benannt wird die HANDLUNG, nicht der Zustand. */}
      <Button block disabled={busy} aria-label={knopfName} onClick={submit}>
        {busy ? t("settings.fskChoiceSaving") : knopfName}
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
