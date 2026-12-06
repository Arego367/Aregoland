import { useCallback, useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { FSK_LEVELS, GUARDIAN_FSK_LEVELS, loadFsk, type AccountFskLevel } from "@/app/auth/fsk";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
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

/** Der Grund, den die Oberfläche hinschreibt — je Server-Antwort einer. */
function reasonKey(code: string): string {
  if (code === "guardian_sets_fsk") return "settings.fskChoiceErrGuardian";
  if (code === "self_set_disabled") return "settings.fskChoiceErrPhase";
  if (code === "offline") return "settings.fskChoiceErrOffline";
  if (code === "sign") return "settings.fskChoiceErrSign";
  // 2955cz: the server refuses a signed stamp more than 5 min off. On a
  // device whose clock is wrong every signed request fails this way, and
  // „Das hat gerade nicht geklappt" gave no hint what to do about it.
  if (code === "timestamp_expired" || code === "timestamp_skew") return "settings.fskChoiceErrClock";
  return "settings.fskChoiceErrOther";
}

/** Nothing to save while no card of this choice is picked (the start 0, 5685; a stored 6, 5022). */
function notChoosable(l: number): boolean {
  return !(FSK_LEVELS as readonly number[]).includes(l);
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
   * 2990: Ein betreutes Kind unter Stufe 12. 0 und 6 setzt sein Verwalter —
   * beide stehen nicht in dieser Wahl (6 seit 5022, 0 seit 5685). 12, 14, 16,
   * 18 und 21 wählt und speichert es
   * wie jedes andere Konto: das ist der Platz des EUDI-Altersnachweises, den
   * in der Entwicklungsphase die Selbstwahl ohne Prüfung vertritt. Kommt der
   * echte Rundlauf, ändert sich hier nichts am Weg des Kindes.
   *
   * Kein Hinweis, kein Phasen-Satz: ein Kind unter 12 kann ihn nicht lesen
   * (Aras, 2990).
   */
  supervised?: boolean;
  /** Überschrift + Vorspann zeigen (Eingang ja, Einstellungen nein — dort trägt sie der Header). */
  withHeading?: boolean;
  /**
   * 4945h: the settings page — the choice stands as the rows of the group card
   * „Deine Stufe" (card 0.1.5): notice, the levels and the save row, each a row
   * of that card, no box inside it. The caller gives the card (`Group`).
   */
  embedded?: boolean;
  className?: string;
}

export default function FskLevelChoice({ t, onDone, continueLabel, withHeading = true, allowContinueOnError = false, supervised = false, embedded = false, className }: Props) {
  // A stored 0 (the start level, 5685) or 6 (a guardian's, 5022) is no card of
  // this choice: none stands active until the person picks one.
  const [level, setLevel] = useState<AccountFskLevel>(() => loadFsk()?.level ?? 0);
  // The selection starts at the stored level and FOLLOWS it when the stored
  // level changes underneath (a link puts a child under 12 at 0, the guardian
  // sets one, the account sync lifts one): a list whose active card is no
  // longer the current level is the bug (0.1.16, one active). A pick the person
  // has not saved yet stays as long as the stored level does not move.
  const storedLevelRef = useRef<AccountFskLevel>(loadFsk()?.level ?? 0);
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

  /** 0 und 6 setzt bei einem betreuten Kind der Verwalter (`guardian_sets_fsk` am Server). */
  const byGuardian = useCallback(
    (l: number) => supervised && (GUARDIAN_FSK_LEVELS as readonly number[]).includes(l),
    [supervised],
  );

  const options: RadioCardOption<string>[] = FSK_LEVELS.map((l) => ({
    value: String(l),
    label: t(`settings.fskChoice${l}`),
    description: t(`settings.fskChoice${l}Desc`),
    disabled: byGuardian(l),
  }));

  /** Beschriftung UND vorgelesener Name des Knopfes — bewusst dieselbe (**R5**). */
  const knopfName = continueLabel ?? t("settings.fskChoiceContinue");

  const submit = useCallback(async () => {
    if (busy || byGuardian(level) || notChoosable(level)) return;
    const identity = loadIdentity();
    if (!identity) { setErrorCode("sign"); return; }
    setBusy(true);
    setErrorCode(null);
    try {
      const res = await setOwnFskLevel(identity, level);
      if (!res.ok) { setErrorCode(res.errorCode); return; }
      onDone?.();
    } catch {
      // 6008: a throw (signing, key store) names the general reason.
      setErrorCode("other");
    } finally {
      setBusy(false);
    }
  }, [busy, byGuardian, level, onDone]);

  const errorRegion = (
    <LiveRegion tone="assertive">
      {errorCode && (
        <p className="text-sm text-danger">{t(reasonKey(errorCode))}</p>
      )}
    </LiveRegion>
  );

  if (embedded) {
    // Rows of the caller's card (divide-y): the notice, the levels, the save
    // row with its error region. What the button does is the same as below.
    return (
      <>
        {!supervised && (
          <div className="p-3">
            <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
              <p>{t("settings.fskPhaseNotice")}</p>
            </NoticeBox>
          </div>
        )}
        <RadioCardGroup
          embedded
          options={options}
          value={String(level)}
          onChange={(v) => { setLevel(Number(v) as AccountFskLevel); setErrorCode(null); }}
          ariaLabel={t("settings.fskChoiceAria")}
          disabled={busy}
        />
        <div className="p-3 flex flex-col gap-3">
          {errorRegion}
          <Button block disabled={busy || byGuardian(level) || notChoosable(level)} aria-label={knopfName} onClick={submit}>
            {busy ? t("settings.fskChoiceSaving") : knopfName}
          </Button>
        </div>
      </>
    );
  }

  return (
    <div className={`space-y-4 ${className ?? ""}`}>
      {withHeading && (
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-fg">{t("settings.fskChoiceTitle")}</h2>
          <p className="text-sm text-fg-muted">{t("settings.fskChoiceIntro")}</p>
        </div>
      )}

      {!supervised && (
        <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
          <p>{t("settings.fskPhaseNotice")}</p>
        </NoticeBox>
      )}

      <RadioCardGroup
        options={options}
        value={String(level)}
        onChange={(v) => { setLevel(Number(v) as AccountFskLevel); setErrorCode(null); }}
        ariaLabel={t("settings.fskChoiceAria")}
        disabled={busy}
      />

      {/* Der Grund steht DORT, wo es nicht ging, und bleibt stehen (**P14**). */}
      {/* Ansage-Bereich steht vorher schon da (0.1.64): die Absage kommt nach dem
          Speichern — sonst bliebe sie beim Erscheinen stumm (im Betrieb beobachtet). */}
      {errorRegion}

      {/* **R5**: der vorgelesene Name ist derselbe wie der sichtbare; nur der
          Arbeits-Zustand steht allein im Text, denn benannt wird die HANDLUNG,
          nicht der Zustand. Steht ein betreutes Kind auf einer Stufe seines
          Verwalters, gibt es nichts zu speichern. */}
      <Button block disabled={busy || byGuardian(level) || notChoosable(level)} aria-label={knopfName} onClick={submit}>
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
